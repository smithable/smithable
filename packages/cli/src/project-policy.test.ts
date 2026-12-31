import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { aiDestinations, proposeFor, providersFor, speechProviders } from "./ask.js";
import { canBuild } from "./build-work.js";
import { type Coder, coderRefusal, writeCode } from "./code.js";
import { ensureRepository } from "./git.js";
import { clarify, create, openQuestions } from "./new.js";
import { reloadSamples } from "./proposal.js";
import { askRoutes } from "./studio-routes-ask.js";
import { teach } from "./teach.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { translate } from "./translate.js";

const { selected, stop } = vi.hoisted(() => ({
  selected: vi.fn(),
  stop: new Error("selection recorded"),
}));
vi.mock("@smithable/ai", async (original) => {
  const record = async ({ providers }: { providers: { name: string }[] }) => {
    selected(providers.map((p) => p.name));
    throw stop;
  };
  return {
    ...(await original<typeof import("@smithable/ai")>()),
    proposeChange: record,
    clarifyProject: record,
    draftProjectByOperations: record,
    draftProject: record,
    draftSamples: record,
    draftTranslation: record,
    searchPhrases: async (p: { name: string }) => record({ providers: [p] }),
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  selected.mockClear();
});

function context(dir: string, ai: string) {
  writeFileSync(join(dir, "smithable.context.yml"), `smithableContext: 0.1\nai: { ${ai} }\n`);
}

const models = {
  SMITHABLE_LOCAL_MODEL: "small",
  SMITHABLE_LOCAL_URL: "http://localhost:1234",
  SMITHABLE_MODEL: "medium",
  SMITHABLE_MODEL_URL: "https://model.invalid",
  SMITHABLE_MODEL_LOCATION: "eu",
  SMITHABLE_MODEL_STRONGER: "large",
  SMITHABLE_MODEL_STRONGER_LOCATION: "elsewhere",
  SMITHABLE_FRONTIER: "claude-code",
  SMITHABLE_SPEECH_SERVICE: "1",
};

const local = ["local"],
  eu = ["local", "smithable"],
  any = [...eu, "claude-code"];
const browser = [{ name: "browser" }, { name: "service" }];
const device = [{ name: "browser", onDeviceOnly: true }, { name: "service" }];

// Expected decisions are literal, including the separate repair and speech decisions.
test.each([
  ["best-available", "best-available", any, true, browser],
  ["best-available", "eu-only", eu, false, device],
  ["eu-only", "best-available", eu, false, device],
  ["eu-only", "local-only", local, false, []],
  ["local-only", "eu-only", local, false, []],
  ["local-only", "best-available", local, false, []],
  ["best-available", "local-only", local, false, []],
  ["custom", "best-available", local, false, []],
  ["custom, allow: [smithable]", "eu-only", ["smithable"], false, []],
  ["custom, allow: [smithable]", "best-available", ["smithable"], false, []],
  ["custom, allow: [smithable]", "local-only", [], false, []],
  ["custom, allow: [local, smithable, claude-code]", "eu-only", eu, false, []],
  ["custom", "allow:smithable,large", ["smithable"], true, []],
  ["custom, allow: [smithable]", "allow:local,smithable,large", ["smithable"], false, []],
  ["custom, allow: [local]", "allow:smithable", [], false, []],
  ["eu-only", "allow:smithable,large,claude-code", ["smithable"], false, []],
  ["local-only", "allow:smithable", [], false, []],
] as const)("project %s with host %s", (file, host, names, repair, speech) => {
  const dir = tempDir();
  context(dir, `policy: ${file}`);
  const env = { ...models, SMITHABLE_AI_POLICY: host };
  vi.stubEnv("SMITHABLE_AI_POLICY", host);
  const providers = providersFor(env, dir);
  expect(providers.map((p) => p.name)).toEqual(names);
  expect(providers.some((p) => p.stronger)).toBe(repair);
  expect(aiDestinations(env, dir)).toHaveLength(names.length);
  expect(speechProviders(env, dir)).toEqual(speech);
  for (const [name, location] of [
    ["local", "local"],
    ["smithable", "eu"],
    ["claude-code", "elsewhere"],
  ] as const) {
    const coder: Coder = { name, location, run: vi.fn() };
    const expected = names.some((n) => n === name);
    expect(canBuild(coder, dir)).toBe(expected);
    expect(coderRefusal(coder, dir) === undefined).toBe(expected);
  }
});

const description = "Create a cabinet of curiosities for a harbour keeper";
function project(file: string, host: string) {
  const dir = tempDir();
  for (const [key, value] of Object.entries({
    ...models,
    SMITHABLE_AI_POLICY: host,
    SMITHABLE_FRONTIER: "",
    SMITHABLE_LLM_CACHE: "",
    SMITHABLE_LOCAL_LOCATION: "local",
  }))
    vi.stubEnv(key, value);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("unexpected model call");
    }),
  );
  context(dir, `policy: ${file}`);
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Shop }\nmodels: { Item: { fields: { name: string! } } }\npages: { items: { crud: Item } }\n",
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(
    join(dir, "smithable.content.yml"),
    "smithableContent: 0.1\nlanguage: en\nlanguages: [sv]\nmodels: { Item: { label: Item, pluralLabel: Items } }\n",
  );
  writeFileSync(join(dir, "smithable.content.sv.yml"), "smithableContent: 0.1\n");
  mkdirSync(join(dir, "samples"));
  writeFileSync(join(dir, "samples/Item.yml"), "- name: Box\n");
  return dir;
}

function studio(dir: string, path: string) {
  return askRoutes(
    { dir, pending: {}, log: vi.fn() } as unknown as Parameters<typeof askRoutes>[0],
    {
      req: { method: "POST" },
      res: { on: vi.fn() },
      url: { pathname: path },
      body: async () => ({ text: description, request: description }),
      json: () => true,
    } as unknown as Parameters<typeof askRoutes>[1],
  );
}

test.each([
  ["local-only", "best-available", local],
  ["best-available", "local-only", local],
  ["eu-only", "best-available", eu],
  ["custom, allow: [smithable]", "eu-only", ["smithable"]],
  ["custom, allow: [smithable]", "allow:local,smithable", ["smithable"]],
] as const)("builder routes use project %s and host %s", async (file, host, names) => {
  const dir = project(file, host);
  ensureRepository(dir);
  const io = captureIo();
  const routes = {
    samples: () => reloadSamples(dir, io, "Item"),
    translation: () => translate(dir, io, "sv"),
    ask: () => proposeFor(dir, io, description),
    studioAsk: () => studio(dir, "/api/ask"),
    phrases: () => studio(dir, "/api/docs-phrases"),
    clarify: () => clarify(io, description, true, dir),
    questions: () => openQuestions(description, undefined, dir),
    draft: () => create(tempDir(), io, "crm", { policyDir: dir, describe: description, yes: true }),
  };
  for (const [name, run] of Object.entries(routes)) {
    selected.mockClear();
    try {
      await run();
    } catch (error) {
      if (error !== stop) throw error;
    }
    expect(selected.mock.calls, name + io.stderr).toEqual([
      [name === "phrases" ? names.slice(0, 1) : names],
    ]);
  }
  expect(fetch).not.toHaveBeenCalled();
});

test("each new decision checks ai.policy and reports an unreadable setting before selection", async () => {
  const dir = project("best-available", "best-available");
  expect(providersFor(process.env, dir)).toHaveLength(2);
  context(dir, "policy: local-only");
  expect(providersFor(process.env, dir).map((p) => p.name)).toEqual(local);
  for (const invalid of [
    "policy: other",
    "policy: null",
    "policy: custom, allow: bad",
    "policy: [",
  ]) {
    context(dir, invalid);
    expect(() => providersFor(process.env, dir)).toThrow("ai.policy");
    expect(() => speechProviders(process.env, dir)).toThrow("ai.policy");
    expect(() => coderRefusal({ name: "local", location: "local", run: vi.fn() }, dir)).toThrow(
      "ai.policy",
    );
    await expect(studio(dir, "/api/docs-phrases")).rejects.toThrow("ai.policy");
    await expect(clarify(captureIo(), description, true, dir)).rejects.toThrow("ai.policy");
    await expect(
      create(tempDir(), captureIo(), "crm", { policyDir: dir, describe: description, yes: true }),
    ).rejects.toThrow("ai.policy");
  }
  context(dir, "policy: best-available");
  expect(() => providersFor({ SMITHABLE_AI_POLICY: "other" }, dir)).toThrow("SMITHABLE_AI_POLICY");
  expect(selected).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

test.each([
  ["local-only", "best-available"],
  ["best-available", "local-only"],
  ["custom, allow: [local]", "allow:command"],
])("code and teach honour project %s and host %s", async (file, host) => {
  const dir = project(file, host);
  const coder: Coder = { name: "command", location: "eu", run: vi.fn() };
  mkdirSync(join(dir, "src/custom"), { recursive: true });
  writeFileSync(join(dir, "src/custom/hooks.ts"), "export {};\n");
  const code = captureIo();
  expect(await writeCode(dir, code, "hooks", "Label the order", coder)).toBe(1);
  expect(code.stderr).toContain("ai.policy");
  appendFileSync(join(dir, "smithable.yml"), "pets: {}\n");
  const plugin = captureIo();
  expect(await teach(dir, plugin, "pets", coder)).toBe(1);
  expect(plugin.stderr).toContain("ai.policy");
  expect(coder.run).not.toHaveBeenCalled();
});

test("translation distinguishes no configured model from models held by policy", async () => {
  const dir = project("local-only", "best-available");
  vi.stubEnv("SMITHABLE_LOCAL_MODEL", "");
  const restricted = captureIo();
  expect(await translate(dir, restricted, "sv")).toBe(1);
  expect(restricted.stderr).toContain("Check ai.policy");
  vi.stubEnv("SMITHABLE_MODEL", "");
  const missing = captureIo();
  expect(await translate(dir, missing, "sv")).toBe(1);
  expect(missing.stderr).toContain("No model is configured");
  expect(missing.stderr).not.toContain("Check ai.policy");
  expect(fetch).not.toHaveBeenCalled();
});
