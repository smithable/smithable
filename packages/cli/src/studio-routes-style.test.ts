import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scopeStyleRule } from "@smithable/core";
import { afterEach, expect, test, vi } from "vitest";
import { goBackFirst } from "./ask.js";
import { git } from "./git.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { askRoutes } from "./studio-routes-ask.js";
import {
  selectorOf,
  styleQuestion,
  styleRoutes,
  styleWarnings,
  styleWhere,
} from "./studio-routes-style.js";
import { captureIo } from "./test-io.js";
import { undoLatest } from "./undo.js";

// Smith's answer is a style rule each time; the model is not what is tested here.
const proposed = vi.hoisted(() => ({ rule: '[data-kit="card"] { color: #777777 }' }));
vi.mock("./ask.js", () => ({
  proposeFor: vi.fn(async () => ({
    kind: "style",
    rule: proposed.rule,
    note: "Grey card text.",
    usage: [],
  })),
  proposalOutcome: vi.fn(),
  providersFor: vi.fn(() => []),
  applyProposal: vi.fn(),
  usageLine: vi.fn(() => ""),
  goBackFirst: vi.fn(async () => true),
}));

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function project(): string {
  const dir = mkdtempSync(join(tmpdir(), "smithable-style-routes-"));
  dirs.push(dir);
  git(dir, ["init", "-q"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  git(dir, ["config", "user.name", "Test"]);
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\napp:\n  name: Shop\n");
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, "smithable.ux.yml"), "smithableUx: 0.1\ntheme:\n  preset: workbench\n");
  mkdirSync(join(dir, "src", "custom"), { recursive: true });
  writeFileSync(join(dir, "src", "custom", "styles.css"), "/* mine */\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "smithable: start of history"]);
  return dir;
}

/** Studio's context for these routes, and a way to call one. */
function studio(dir: string) {
  const ctx = {
    dir,
    log: () => {},
    pending: {},
    proposalVerification: () => ({ base: "" }),
    capture: async (fn: (io: ReturnType<typeof captureIo>) => number | Promise<number>) => {
      const io = captureIo();
      const code = await fn(io);
      return { ok: code === 0, output: (io.stdout + io.stderr).trim() };
    },
    changed: vi.fn(async () => {}),
  } as unknown as StudioContext;
  const call = async (method: string, path: string, data: Record<string, unknown> = {}) => {
    let answer: unknown;
    const x = {
      req: { method },
      res: { on: vi.fn(), setHeader: vi.fn() },
      url: new URL(`http://studio${path}`),
      json: (value: unknown) => {
        answer = value;
        return true;
      },
      body: async () => data,
    } as unknown as Exchange;
    const handled = (await askRoutes(ctx, x)) || (await styleRoutes(ctx, x));
    expect(handled).toBe(true);
    return answer as Record<string, unknown>;
  };
  return { ctx, call };
}

test("where a style rule applies is asked each time, with the page and section the preview shows", async () => {
  const { call } = studio(project());
  const place = { page: "home", section: "hero" };
  for (const request of ["make the cards' text grey", "the same, darker"]) {
    const asked = await call("POST", "/api/ask", { request, place });
    expect(asked).toMatchObject({
      kind: "question",
      style: true,
      question: "Where should this look apply?",
      options: ["Everywhere", "On this page (home)", "In this section (hero)"],
    });
  }
  // With no page shown, only Everywhere is offered.
  expect(styleQuestion({}).options).toEqual(["Everywhere"]);
  expect(styleQuestion({ page: "home" }).options).toEqual(["Everywhere", "On this page (home)"]);
  expect(styleWhere("In this section (hero)", place)).toEqual({
    kind: "section",
    page: "home",
    section: "hero",
  });
  expect(styleWhere("In this section (hero)", { page: "home" })).toBeUndefined();
  expect(styleWhere("somewhere", place)).toBeUndefined();
});

test("Studio restores a waiting question until it is dismissed or answered", async () => {
  const { ctx, call } = studio(project());
  const request = "grey card text";
  const first = await call("POST", "/api/ask", { request });
  expect(await call("GET", "/api/ask/question")).toEqual({ request, question: first });

  const other = await call("POST", "/api/ask", { request, scope: "reference-help" });
  await call("POST", "/api/ask/question", { id: other.id });
  expect(await call("GET", "/api/ask/question")).toEqual({ request, question: first });

  await call("POST", "/api/ask/question", { id: first.id });
  expect(await call("GET", "/api/ask/question")).toEqual({});

  const second = await call("POST", "/api/ask", { request });
  await call("POST", "/api/ask/question", { id: first.id });
  expect(await call("GET", "/api/ask/question")).toEqual({ request, question: second });
  await call("POST", "/api/style/place", { id: second.id, answer: "Everywhere" });
  expect(await call("GET", "/api/ask/question")).toEqual({});
  await call("POST", "/api/ask/question", { id: second.id });
  expect(ctx.pending.standard?.placed).toBeDefined();
});

test("restoring a regular question carries its request and choices", async () => {
  const { ctx, call } = studio(project());
  const request = "add a date";
  const question = {
    kind: "question",
    question: "On what?",
    options: ["Order"],
    usage: [],
  } as const;
  ctx.pending.standard = {
    id: "question",
    request,
    proposal: { ...question, options: [...question.options], usage: [] },
  };
  expect(await call("GET", "/api/ask/question")).toEqual({
    request,
    question: { ...question, usage: "", id: "question" },
  });
});

test("the answer places the rule there, with its selector and warnings; an old id is refused", async () => {
  const { call } = studio(project());
  const asked = await call("POST", "/api/ask", {
    request: "grey card text",
    place: { page: "home" },
  });
  const placed = await call("POST", "/api/style/place", {
    id: asked.id,
    answer: "On this page (home)",
  });
  expect(placed).toMatchObject({
    kind: "style",
    where: { kind: "page", page: "home" },
    selector: '[data-page="home"] [data-kit="card"]',
    note: "Grey card text.",
  });
  expect(String(placed.css)).toContain("color: #777777");
  // Grey on the theme's light background is under the floor: said in each mode it shows.
  expect((placed.warnings as string[]).some((w) => /contrast/i.test(w))).toBe(true);
  expect(await call("POST", "/api/style/place", { id: "old", answer: "Everywhere" })).toMatchObject(
    { kind: "failed" },
  );
});

test("apply writes only the rule placed and shown, once, on the revision shown; undo takes it out", async () => {
  const dir = project();
  const { call, ctx } = studio(dir);
  const ask = async () => {
    const asked = await call("POST", "/api/ask", { request: "grey card text", place: {} });
    return call("POST", "/api/style/place", { id: asked.id, answer: "Everywhere" });
  };
  const styles = () => readFileSync(join(dir, "src", "custom", "styles.css"), "utf8");
  // The client names the proposal, never the CSS: another id is refused, nothing written.
  const placed = await ask();
  expect(
    (await call("POST", "/api/style", { id: "other", css: "[data-kit] { color: #000 }" })).ok,
  ).toBe(false);
  expect(styles()).toBe("/* mine */\n");
  // The app moved since it was shown: refused by the command, nothing written.
  writeFileSync(join(dir, "notes.txt"), "moved\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "smithable: moved"]);
  expect(
    (
      await call("POST", "/api/style", {
        id: placed.id,
        hash: placed.hash,
        revision: placed.revision,
      })
    ).ok,
  ).toBe(false);
  expect(styles()).toBe("/* mine */\n");
  // Shown again on this revision: applied once, then the same id is no longer the one shown.
  const shown = await ask();
  expect(
    await call("POST", "/api/style", {
      id: shown.id,
      hash: shown.hash,
      revision: shown.revision,
      words: "grey card text",
    }),
  ).toMatchObject({ ok: true, change: git(dir, ["rev-parse", "HEAD"]).out });
  expect(ctx.changed).toHaveBeenCalled();
  expect((await call("GET", "/api/style")).rules).toHaveLength(1);
  expect(
    (await call("POST", "/api/style", { id: shown.id, hash: shown.hash, revision: shown.revision }))
      .ok,
  ).toBe(false);
  expect(await undoLatest(dir, captureIo(), { yes: true })).toBe(0);
  expect(styles()).toBe("/* mine */\n");
  expect((await call("GET", "/api/style")).rules).toEqual([]);
});

test("a rule Smith wrote for one page is refused when placed, with the part named", async () => {
  proposed.rule = '[data-page="shop"] [data-kit="card"] { font-weight: bold }';
  const { call } = studio(project());
  const asked = await call("POST", "/api/ask", { request: "bold cards", place: {} });
  const placed = await call("POST", "/api/style/place", { id: asked.id, answer: "Everywhere" });
  expect(placed).toMatchObject({ kind: "none" });
  expect(String(placed.reason)).toContain("shop");
  proposed.rule = '[data-kit="card"] { color: #777777 }';
});

test("the selector the preview counts is the rule set's, inside its media query too", () => {
  expect(selectorOf('[data-kit="card"] {\n  color: red;\n}\n')).toBe('[data-kit="card"]');
  expect(
    selectorOf('@media (max-width: 640px) {\n  [data-part="title"] {\n    color: red;\n  }\n}\n'),
  ).toBe('[data-part="title"]');
});

test("placed again elsewhere, the earlier placement is no longer the one Apply writes", async () => {
  const { call } = studio(project());
  const asked = await call("POST", "/api/ask", {
    request: "grey card text",
    place: { page: "home" },
  });
  const everywhere = await call("POST", "/api/style/place", { id: asked.id, answer: "Everywhere" });
  const page = await call("POST", "/api/style/place", {
    id: asked.id,
    answer: "On this page (home)",
  });
  expect(everywhere.hash).not.toBe(page.hash);
  expect(
    (
      await call("POST", "/api/style", {
        id: asked.id,
        hash: everywhere.hash,
        revision: everywhere.revision,
      })
    ).ok,
  ).toBe(false);
  expect(
    (await call("POST", "/api/style", { id: asked.id, hash: page.hash, revision: page.revision }))
      .ok,
  ).toBe(true);
});

test("Apply with no placement, or another revision, is refused and removes nothing", async () => {
  const { call } = studio(project());
  const asked = await call("POST", "/api/ask", { request: "grey card text", place: {} });
  expect((await call("POST", "/api/style", { id: asked.id })).ok).toBe(false);
  const placed = await call("POST", "/api/style/place", { id: asked.id, answer: "Everywhere" });
  expect(
    (await call("POST", "/api/style", { id: asked.id, hash: placed.hash, revision: "old" })).ok,
  ).toBe(false);
});

test("over an interrupted change the question is told, and the same rule can be sent again", async () => {
  const dir = project();
  const { call } = studio(dir);
  const asked = await call("POST", "/api/ask", { request: "grey card text", place: {} });
  const { id, hash, revision } = await call("POST", "/api/style/place", {
    id: asked.id,
    answer: "Everywhere",
  });
  const cutOff = { digest: "d1", question: "An earlier change was interrupted." };
  vi.mocked(goBackFirst).mockImplementationOnce(async (_dir, _io, flags) => {
    expect(flags?.cutOffApart).toBe(true);
    if (flags?.outcome) flags.outcome.cutOff = cutOff;
    return 1;
  });
  const apply = () => call("POST", "/api/style", { id, hash, revision });
  expect(await apply()).toMatchObject({ ok: false, cutOff });
  expect(await apply()).toMatchObject({ ok: true });
});

test("each contrast warning is said once, as a whole sentence", () => {
  const dir = project();
  const warn = (rule: string) => {
    const scoped = scopeStyleRule(rule, { kind: "everywhere" });
    if (!("rule" in scoped)) throw new Error("refused");
    return styleWarnings(dir, scoped);
  };
  const low = warn('[data-kit="card"] { color: #eeeeee; background-color: #ffffff }');
  expect(low.length).toBeGreaterThan(0);
  for (const line of low)
    expect(line).toMatch(
      /^Low contrast in (light|dark) mode: \d+\.\d:1, text needs 4\.5:1 to read\.$/,
    );
  expect(warn('[data-kit="card"] { color: #777777 }')).toContain(
    "Contrast in light mode is unknown: the rule sets only one of text and background, the other is inherited.",
  );
});
