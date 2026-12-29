// Flags that no other test passes: each goes through the command line, and what the command's own
// function was given is what is checked. The functions themselves have their own tests.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, expect, test, vi } from "vitest";
import { run } from "./cli.js";
import { COMMANDS, commandHelp } from "./help.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

const given = vi.hoisted(() => ({ calls: [] as unknown[][] }));
const record = vi.hoisted(() => (name: string) => async (...args: unknown[]) => {
  given.calls.push([name, ...args]);
  return 0;
});

vi.mock("./new.js", () => ({ create: record("new") }));
vi.mock("./content-draft.js", () => ({ restyleDraft: record("restyle") }));
vi.mock("./preview.js", () => ({ preview: record("preview") }));
vi.mock("./dev.js", () => ({ runDev: record("run") }));
vi.mock("./studio.js", () => ({ studio: record("studio") }));
vi.mock("./validate.js", () => ({ validate: record("validate") }));
vi.mock("./context.js", () => ({ context: record("context") }));
vi.mock("./static.js", () => ({ staticPages: record("static") }));
vi.mock("./report.js", () => ({ report: record("report") }));
vi.mock("./style-rules.js", () => ({ styleRules: record("style") }));
vi.mock("./kept-run.js", () => ({ checkKept: record("kept") }));
vi.mock("./from-page.js", () => ({ readPageCommand: record("read-page") }));
vi.mock("./website-input.js", () => ({ installWebsiteInputCommand: record("website-input") }));

// Most commands refuse a folder that is no project before their function is reached.
const app = tempDir("smithable-flags-");
writeFileSync(join(app, "smithable.yml"), "");

beforeEach(() => {
  given.calls.length = 0;
});

/** What the command's function was given, the Io left out. */
async function reached(...argv: string[]) {
  const io = captureIo();
  given.calls.length = 0;
  expect(await run(argv, io), io.stderr).toBe(0);
  expect(given.calls, argv.join(" ")).toHaveLength(1);
  return given.calls[0]?.filter((a) => !(typeof a === "object" && a !== null && "out" in a));
}

test("new passes on --area, --seed and --interpret-site-images", async () => {
  const [, , , options] =
    (await reached("new", "app", "--area", "trades", "--seed", "1", "--interpret-site-images")) ??
    [];
  expect(options).toMatchObject({ area: "trades", seed: 1, interpretSiteImages: true });
});

test("content passes on --style once the draft is made", async () => {
  const io = captureIo();
  expect(await run(["content", "a tool library", "app", "--style", "line"], io), io.stderr).toBe(0);
  const [draft, restyle] = given.calls;
  expect([draft?.[0], draft?.[1]]).toEqual(["new", "app"]);
  expect(restyle?.slice(0, 3)).toEqual(["restyle", "app", "line"]);
});

test("preview passes on --fast, --everything and --for, each its own", async () => {
  // One at a time: two switches given together would pass with their wires crossed.
  const said = async (...flags: string[]) =>
    (await reached("preview", app, "--live", ...flags))?.[2];
  expect(await said("--fast")).toMatchObject({ fast: true, everything: false, minutes: 60 });
  expect(await said("--everything")).toMatchObject({ fast: false, everything: true });
  expect(await said("--for", "5")).toMatchObject({ fast: false, everything: false, minutes: 5 });
});

test("run passes on --no-open", async () => {
  expect(await reached("run", app, "--no-open")).toEqual(["run", app, false, false]);
  expect(await reached("run", app, "--yes")).toEqual(["run", app, true, true]);
});

test("studio passes on --preview-url", async () => {
  const call = await reached("studio", app, "--preview-url", "https://preview.example");
  expect(call?.at(-1)).toEqual({ previewUrl: "https://preview.example" });
});

test("validate passes on --plugin", async () => {
  expect(await reached("validate", app, "--plugin", "newsletter")).toEqual([
    "validate",
    app,
    ["newsletter"],
    false,
    false,
    false,
  ]);
});

test("context passes on --implementation", async () => {
  const call = await reached("context", "add a phone", "--implementation", "--dir", app);
  expect(call?.at(-1)).toEqual({ implementation: true, json: false });
});

test("static passes on --states", async () => {
  const call = await reached("static", app, "--states");
  expect(call?.at(-1)).toEqual({ states: true });
});

test("report passes on --send and --never, each its own", async () => {
  const said = async (flag: string) => (await reached("report", flag, "--dir", app))?.at(-1);
  expect(await said("--send")).toEqual({ send: true, never: false, ask: false });
  expect(await said("--never")).toEqual({ send: false, never: true, ask: false });
});

test("style passes on --words and --hash", async () => {
  const call = await reached(
    "style",
    "remove",
    "a",
    "--words",
    "less round",
    "--hash",
    "abc",
    "--dir",
    app,
  );
  expect(call?.at(-1)).toEqual({ words: "less round", hash: "abc" });
});

test("verify --kept passes on --revision", async () => {
  const call = await reached("verify", app, "--kept", "--revision", "abc", "--where", "studio");
  expect(call).toEqual(["kept", app, "studio", { revision: "abc" }]);
});

test("read-page passes on --facts and --bundle, each its own", async () => {
  expect((await reached("read-page", "--facts"))?.slice(-2)).toEqual([true, false]);
  expect((await reached("read-page", "--bundle"))?.slice(-2)).toEqual([false, true]);
});

test("website-input passes on --generation and --sha256", async () => {
  const call = await reached("website-input", app, "--generation", "job-1", "--sha256", "abc");
  expect(call?.slice(0, 4)).toEqual(["website-input", app, "job-1", "abc"]);
});

test("every option a command lists has a sentence in that command's help", () => {
  const unsaid = COMMANDS.flatMap(({ name, options = [] }) => {
    // The sentences alone: not the usage line, nor the list of options under them.
    const said = (commandHelp(name) ?? "").split("\nOptions:")[0]?.split("\n").slice(1).join("\n");
    return options
      .filter((o) => !new RegExp(`--${o}(?![\\w-])`).test(said ?? ""))
      .map((o) => `${name} --${o}`);
  });
  expect(unsaid).toEqual([]);
});
