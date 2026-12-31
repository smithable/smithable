// A setup change through Studio's own Apply: the hosted service's alone, and no change of the owner's.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { IncomingHttpHeaders } from "node:http";
import { join } from "node:path";
import { generateApp } from "@smithable/adapter-tanstack";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ensureRepository, git } from "./git.js";
import type { MediaSource } from "./media-cache.js";
import { projectRevision } from "./project-revision.js";
import { redo } from "./redo.js";
import { holdSecrets, releaseSecretsForTests } from "./secrets.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { SETUP_TOKEN_HEADER, setupTokenFor } from "./studio-op-checks.js";
import { opRoute } from "./studio-routes-op.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undoLatest } from "./undo.js";
import { loadSpec } from "./validate.js";

vi.mock("./generate.js", () => ({ generate: vi.fn(async () => 0) }));

const TOKEN = "studio-token";
const PROOF = { [SETUP_TOKEN_HEADER]: setupTokenFor(TOKEN) };
const ZONE = { name: "setApp", args: { timezone: "Europe/Mariehamn" } };
let dir = "";
const git1 = (...args: string[]) => git(dir, args).out;

beforeEach(() => {
  dir = tempDir("smithable-op-route-");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Customer: { fields: { name: string! } }\npages:\n  customers: { crud: Customer }\n",
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  ensureRepository(dir);
  holdSecrets({ SMITHABLE_STUDIO_TOKEN: TOKEN });
});
afterEach(releaseSecretsForTests);

async function op(
  data: Record<string, unknown>,
  headers: IncomingHttpHeaders = {},
  mediaSource?: MediaSource,
) {
  let answer: Record<string, unknown> = {};
  let status = 200;
  const ctx = {
    dir,
    lookProject: "this",
    pictureOffers: new Map(),
    mediaSource,
    inkWash: { read: () => undefined, clear: () => {} },
    installed: () => "",
    timeChange: () => ({}),
    capture: async (work: (io: object) => Promise<number>) => {
      const io = captureIo();
      const code = await work(io);
      return { ok: code === 0, output: io.stdout + io.stderr };
    },
    restored: vi.fn(),
    changed: vi.fn(),
    offerReport: () => undefined,
  } as unknown as StudioContext;
  const x = {
    req: { method: "POST", headers },
    url: new URL("http://studio/api/op"),
    json: (value: Record<string, unknown>, code = 200) => {
      answer = value;
      status = code;
      return true;
    },
    body: async () => data,
  } as unknown as Exchange;
  expect(await opRoute(ctx, x)).toBe(true);
  return { answer, status };
}

test("the service's setup change is made, and undo passes over it", async () => {
  const start = git1("rev-parse", "HEAD");
  const { answer } = await op({ setup: ZONE }, PROOF);
  expect(answer, String(answer.output)).toMatchObject({ ok: true, setup: true });
  expect(git1("rev-parse", "HEAD^")).toBe(start);
  expect(git1("show", "HEAD:smithable.yml")).toContain("Europe/Mariehamn");
  expect(git1("log", "-1", "--format=%B")).toMatch(/^Smithable-Setup: /m);
  const made = git1("rev-parse", "HEAD");
  await undoLatest(dir, captureIo());
  expect(git1("rev-parse", "HEAD")).toBe(made);
});

test("the same change without the word is the owner's own, whatever its headers", async () => {
  expect((await op(ZONE, PROOF)).answer).toMatchObject({ ok: true });
  expect(git1("log", "-1", "--format=%B")).not.toContain("Smithable-Setup");
});

test("nobody else can ask for one: Studio's token itself is on a person's requests too", async () => {
  const start = git1("rev-parse", "HEAD");
  for (const headers of [
    {},
    { "x-smithable-studio-token": TOKEN },
    { [SETUP_TOKEN_HEADER]: TOKEN },
    { [SETUP_TOKEN_HEADER]: setupTokenFor("another") },
  ])
    for (const setup of [ZONE, {}, true, false, "yes"])
      expect((await op({ ...ZONE, setup }, headers)).status).toBe(403);
  // On a person's own machine there is no token, and so no service.
  releaseSecretsForTests();
  expect((await op({ setup: ZONE }, PROOF)).status).toBe(403);
  expect(git1("rev-parse", "HEAD")).toBe(start);
});

test("only what sets a project up may be asked for so", async () => {
  const start = git1("rev-parse", "HEAD");
  const field = { model: "Customer", field: "phone", type: "phone" };
  expect((await op({ setup: { name: "addField", args: field } }, PROOF)).status).toBe(400);
  const batch = { operations: [{ op: "setApp", args: ZONE.args }] };
  expect((await op({ setup: { name: "batch", args: batch } }, PROOF)).status).toBe(400);
  expect(git1("rev-parse", "HEAD")).toBe(start);
});

test("the footer's line may be turned on as a setup change, and undo passes over it", async () => {
  const start = git1("rev-parse", "HEAD");
  const { answer } = await op(
    { setup: { name: "setBuiltWith", args: { value: "on" } }, confirm: true },
    PROOF,
  );
  expect(answer, String(answer.output)).toMatchObject({ ok: true, setup: true });
  expect(git1("rev-parse", "HEAD^")).toBe(start);
  expect(git1("show", "HEAD:smithable.ux.yml")).toContain("builtWith: true");
  expect(git1("log", "-1", "--format=%B")).toMatch(/^Smithable-Setup: /m);
  const made = git1("rev-parse", "HEAD");
  await undoLatest(dir, captureIo());
  expect(git1("rev-parse", "HEAD")).toBe(made);
});

test("a setup change never takes the footer's line off, nor brings anything beside it", async () => {
  const start = git1("rev-parse", "HEAD");
  for (const args of [{ value: "off" }, undefined, {}, { value: "on", more: 1 }, { value: true }])
    expect(
      (await op({ setup: { name: "setBuiltWith", args } }, PROOF)).status,
      JSON.stringify(args),
    ).toBe(400);
  const beside = { setup: { name: "setBuiltWith", args: { value: "on" } }, args: {} };
  expect((await op(beside, PROOF)).status).toBe(400);
  expect(git1("rev-parse", "HEAD")).toBe(start);
});

test("a setup request names its change inside the word, and holds nothing beside it", async () => {
  const start = git1("rev-parse", "HEAD");
  const picture = { path: "public/a.png", data: "" };
  for (const asks of [
    { ...ZONE, setup: ZONE },
    { ...ZONE, setup: null },
    { "": 1, ...ZONE, setup: ZONE },
    { setup: ZONE, args: {} },
    { setup: { name: { toString: null } } },
    { setup: ZONE, file: picture },
    { setup: ZONE, pictureOffer: "1" },
    { setup: null },
    { setup: "setApp" },
    { setup: [ZONE] },
    { setup: { ...ZONE, name: ["setApp"] } },
  ])
    expect((await op(asks, PROOF)).status, JSON.stringify(asks)).toBe(400);
  expect(git1("rev-parse", "HEAD")).toBe(start);
});

test("a Studio that does not know the word finds no change in the same request", async () => {
  const start = git1("rev-parse", "HEAD");
  // As such a one reads it: the name and the arguments beside `setup`, and there are none.
  const { answer, status } = await op({});
  // What the service tells such a one by: an ordinary answer, no refusal.
  expect(status).toBe(200);
  expect(answer.ok).toBe(false);
  expect(answer).not.toHaveProperty("setup");
  expect(git1("rev-parse", "HEAD")).toBe(start);
});

test("the administrator is set as the service asks for it, with nothing to confirm", async () => {
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nadmins: [first@example.com]\n",
  );
  git1("commit", "-qam", "sign-in");
  const setup = { name: "setAdmins", args: { admins: ["owner@example.com"] } };
  const { answer } = await op({ setup, confirm: true }, PROOF);
  expect(answer, String(answer.output)).toMatchObject({ ok: true, setup: true });
  expect(git1("show", "HEAD:smithable.auth.yml")).toContain("owner@example.com");
  expect(git1("log", "-1", "--format=%B")).toMatch(/^Smithable-Setup: /m);
});

test("a refusal comes with its hint, and with plain words beside what the tool printed", async () => {
  const { answer } = await op({ name: "removePage", args: { page: "customer" } });
  expect(answer).toMatchObject({
    ok: false,
    output: 'There is no page named "customer".\n    hint: Did you mean "customers"?\n',
    plain: "There is no page called “Customer”. Did you mean “Customers”?",
  });
  // Refused for the file it would make: the errors' own plain words.
  const search = await op({ name: "setSearch", args: { page: "customers", fields: ["nam"] } });
  expect(search.answer).toMatchObject({
    ok: false,
    plain: "“Customer” has no field called “Nam”. Did you mean “Name”?",
  });
});

function landing() {
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  git1("add", ".gitignore");
  writeFileSync(
    join(dir, "smithable.yml"),
    `smithable: 0.1
app: { name: Pots }
pages:
  home:
    route: /
    landing:
      hero: {}
      studio: { mediaText: true }
`,
  );
  git1("commit", "-qam", "Landing page");
}

function generated() {
  const io = captureIo();
  const { ir, auth, ux, content } = loadSpec(dir, io);
  if (!ir || !auth) throw new Error(io.stderr);
  return generateApp(ir, {
    smithableVersion: "0.0.0",
    auth,
    ...(ux ? { ux } : {}),
    ...(content ? { content } : {}),
  });
}

const page = "home";
const looks = [
  { op: "setTheme", args: { page, preset: "corporate", motion: "subtle", background: "#f5efe6" } },
  { op: "setSectionLook", args: { page, section: "page", key: "field", value: "aurora" } },
  { op: "setSectionLook", args: { page, section: "hero", key: "layout", value: "split" } },
];
const pictures = ["hero", "studio"].map((section) => ({
  op: "setSectionPicture",
  args: { page, section, src: `images/${section}.webp`, alt: `Pots in the ${section}` },
}));
const uploads = pictures.map(({ args }, i) => ({
  path: `public/${args.src}`,
  data: Buffer.from(`RIFF0000WEBP123${i}`).toString("base64"),
}));
const offer = (operations: unknown[], files: unknown[] = []) => ({
  name: "applyPageChoices",
  lookProject: "this",
  expectedRevision: projectRevision(dir),
  args: { operations },
  files,
});

test("one page offer persists its choices and files, regenerates identically and undoes in one step", async () => {
  landing();
  const before = generated();
  const start = git1("rev-parse", "HEAD");
  const { answer } = await op(offer([...looks, ...pictures], uploads));
  expect(answer, String(answer.output)).toMatchObject({ ok: true, revision: projectRevision(dir) });
  expect(git1("rev-parse", "HEAD^")).toBe(start);
  expect(git1("log", "-1", "--format=%B")).toContain("Smithable-Snapshot: none");
  const ux = git1("show", "HEAD:smithable.ux.yml");
  for (const setting of ["corporate", "subtle", "#f5efe6", "aurora", "split"])
    expect(ux).toContain(setting);
  expect(ux).not.toContain("seed");
  const content = git1("show", "HEAD:smithable.content.yml");
  for (const { path, data } of uploads) {
    expect(content).toContain(path.slice(7));
    expect(readFileSync(join(dir, path)).toString("base64")).toBe(data);
    expect(git1("log", "-1", "--format=%B")).not.toContain(data);
  }
  const after = generated();
  expect(after).not.toEqual(before);
  expect(generated()).toEqual(after);
  const io = captureIo();
  expect(await undoLatest(dir, io), io.stderr).toBe(0);
  for (const path of ["smithable.ux.yml", "smithable.content.yml", ...uploads.map((f) => f.path)])
    expect(existsSync(join(dir, path))).toBe(false);
  expect(generated()).toEqual(before);
  expect(await redo(dir, io), io.stderr).toBe(0);
  expect(generated()).toEqual(after);
});

test("later pictures have their own Undo and both offers expire on an intervening edit", async () => {
  landing();
  const first = offer(looks);
  const applied = await op(first);
  expect(applied.answer, String(applied.answer.output)).toMatchObject({ ok: true });
  const saved = git1("show", "HEAD:smithable.ux.yml");
  expect((await op(first)).answer).toMatchObject({
    ok: false,
    output: expect.stringMatching(/changed/),
  });
  const later = offer(pictures, uploads);
  const kept = await op(later);
  expect(kept.answer, String(kept.answer.output)).toMatchObject({ ok: true });
  expect(await undoLatest(dir, captureIo())).toBe(0);
  expect(git1("show", "HEAD:smithable.ux.yml")).toBe(saved);
  expect(existsSync(join(dir, "smithable.content.yml"))).toBe(false);
  const pending = offer(pictures, uploads);
  const own = await op({
    name: "setSectionPicture",
    args: { page, section: "studio", src: "images/mine.webp", alt: "My studio" },
  });
  expect(own.answer, String(own.answer.output)).toMatchObject({ ok: true });
  const at = projectRevision(dir);
  for (const stale of [first, later, pending]) {
    expect((await op(stale)).answer).toMatchObject({
      ok: false,
      output: expect.stringMatching(/changed/),
    });
    expect(projectRevision(dir)).toBe(at);
  }
  expect(git1("show", "HEAD:smithable.content.yml")).toContain("mine.webp");
  for (const { path } of uploads) expect(existsSync(join(dir, path))).toBe(false);
});

test("incomplete pictures, invalid steps, another page or missing guards leave no partial choices", async () => {
  landing();
  const start = projectRevision(dir);
  const valid = offer([...looks, ...pictures], uploads);
  for (const request of [
    { ...valid, expectedRevision: undefined },
    { ...valid, lookProject: undefined },
    offer([...looks, ...pictures], uploads.slice(0, 1)),
    offer([...pictures, pictures[0]], uploads),
    offer(looks, uploads),
    offer([...looks, ...pictures], [...uploads, uploads[0]]),
    offer([...looks, ...pictures], [uploads[0], { ...uploads[1], data: "bad" }]),
    offer([
      ...looks,
      { op: "setSectionLook", args: { page, section: "missing", key: "layout", value: "split" } },
    ]),
    offer([...looks, { op: "setTheme", args: { page: "other", motion: "none" } }]),
    offer([...looks, { op: "removePage", args: { page } }]),
  ]) {
    expect((await op(request)).answer).toMatchObject({ ok: false });
    expect(projectRevision(dir)).toBe(start);
    expect(git1("status", "--porcelain")).toBe("");
  }
});

test("stored page pictures use the host's records again on Redo", async () => {
  landing();
  const ids = ["m_01hz8k3q4r5s6t7v8w9x0y1z2a", "m_01hz8k3q4r5s6t7v8w9x0y1z2b"];
  const media: MediaSource = {
    record: async () => undefined,
    fetch: async () => undefined,
    sizes: async () => ({ width: 1600, widths: [480] }),
  };
  const choices = pictures.map(({ op, args: { page, section, alt } }, i) => ({
    op,
    args: { page, section, alt, asset: ids[i], rendition: { width: 123 } },
  }));
  const { answer } = await op(offer(choices), {}, media);
  expect(answer, String(answer.output)).toMatchObject({ ok: true });
  const content = git1("show", "HEAD:smithable.content.yml");
  expect(content).toContain("width: 1600");
  expect(content).not.toContain("width: 123");
  const io = captureIo();
  expect(await undoLatest(dir, io), io.stderr).toBe(0);
  const at = projectRevision(dir);
  const missing = {
    ...media,
    sizes: async (asset: string) => (asset === ids[0] ? { width: 1600, widths: [] } : undefined),
  };
  expect(await redo(dir, io, { media: missing })).not.toBe(0);
  expect(projectRevision(dir)).toBe(at);
  expect(await redo(dir, io, { media }), io.stderr).toBe(0);
  expect(git1("show", "HEAD:smithable.content.yml")).toBe(content);
});
