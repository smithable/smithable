import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promptTokens } from "@smithable/ai";
import { expect, test, vi } from "vitest";
import {
  aiProviders,
  applyProposal,
  ask,
  folderStore,
  proposalOutcome,
  proposeFor,
  providersFor,
  speechProviders,
  usageLine,
} from "./ask.js";
import * as operations from "./op.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { loadSpec } from "./validate.js";

test.each([false, true])(
  "a proposal carries the last operation's revision (another writer: %s)",
  async (interleaved) => {
    const dir = tempDir("smithable-proposal-");
    const io = captureIo();
    let current = "original";
    const run = vi
      .spyOn(operations, "runOperation")
      .mockImplementation(async (_dir, _io, op, _args, flags) => {
        if (flags.expectedRevision !== current) return 1;
        current = op;
        flags.onSuccessRevision?.(current);
        if (interleaved && op === "first") current = "external";
        return 0;
      });
    try {
      const planned = ["first", "second"].map((op) => ({
        op,
        args: {},
        description: op,
        destructive: false,
      }));
      expect(
        await applyProposal(
          dir,
          io,
          "Two changes",
          {
            kind: "change",
            files: { spec: "" },
            operations: planned,
            usage: [],
          },
          "original",
        ),
      ).toBe(interleaved ? 1 : 0);
      expect(run.mock.calls.map((call) => call[4].expectedRevision)).toEqual(["original", "first"]);
      expect(current).toBe(interleaved ? "external" : "second");
      if (interleaved) expect(io.stderr).toContain("The first 1 operation(s) were applied");
    } finally {
      run.mockRestore();
    }
  },
);

test("a change's record leaves an unknown cost out, never as 0", async () => {
  const run = vi.spyOn(operations, "runOperation").mockResolvedValue(0);
  const call = { provider: "smithable", model: "m", tier: "smithable", currency: "EUR" } as const;
  const recorded = async (cost?: number) => {
    const usage = [{ ...call, inputTokens: 1, outputTokens: 1, ...(cost ? { cost } : {}) }];
    const operation = { op: "addField", args: {}, description: "", destructive: false };
    await applyProposal(
      tempDir("smithable-proposal-"),
      captureIo(),
      "A field",
      { kind: "change", files: { spec: "" }, operations: [operation], usage },
      "original",
    );
    const trailer = run.mock.lastCall?.[4].trailer ?? "";
    return JSON.parse(trailer.slice("Smithable-AI: ".length));
  };
  try {
    expect(await recorded(0.25)).toMatchObject({ tokens: 2, cost: 0.25 });
    const unknown = await recorded();
    expect(unknown).toMatchObject({ tokens: 2 });
    expect(unknown).not.toHaveProperty("cost");
  } finally {
    run.mockRestore();
  }
});

test("a change a wording rule read says so, not that no model was used", () => {
  expect(usageLine([], "required-field")).toBe("Generator (required-field) · 0 tokens");
  expect(usageLine([])).toBe("No model was used");
});

test("what a request used: tokens in and out, the cost, and the calls the cache answered", () => {
  const call = {
    provider: "smithable",
    model: "m",
    tier: "smithable" as const,
    currency: "USD" as const,
  };
  expect(
    usageLine([
      { ...call, inputTokens: 1000, outputTokens: 200, cost: 0.003 },
      { ...call, inputTokens: 0, outputTokens: 0, cost: 0, cached: true },
    ]),
  ).toBe(
    "Smithable model (m) · 1,200 tokens (1,000 in, 200 out) · $0.0030 · 1 of 2 calls from the cache",
  );
  const unknown = { ...call, inputTokens: 10, outputTokens: 0 };
  expect(usageLine([unknown])).toBe(
    "Smithable model (m) · 10 tokens (10 in, 0 out) · unknown cost",
  );
  expect(usageLine([{ ...unknown, cost: 0.003 }, unknown])).toBe(
    "Smithable model (m) · 20 tokens (20 in, 0 out) · $0.0030 + unknown cost",
  );
});

test("a request half of which can be done says both; only --part does the half (T4693)", async () => {
  const dir = tempDir("smithable-plan-");
  const example = new URL("../../../examples/crm/", import.meta.url);
  for (const name of ["smithable.yml", "smithable.auth.yml", "smithable.content.yml"])
    if (existsSync(new URL(name, example)))
      writeFileSync(join(dir, name), readFileSync(new URL(name, example)));
  const wants = "the route between the customers";
  const partly = {
    kind: "operations",
    operations: [{ op: "addField", args: { model: "Customer", field: "mobile", type: "phone" } }],
    leaves: [{ wants, why: "Nothing works out a route." }],
    work: [{ does: "asks a map service for the order", place: "action" }],
    risks: ["Addresses the service does not find."],
  };
  const cannot = { kind: "none", reason: "I can't.", leaves: partly.leaves };
  let answer: object = partly;
  vi.stubEnv("SMITHABLE_MODEL", "stand-in");
  vi.stubEnv("SMITHABLE_MODEL_URL", "http://model.invalid/v1");
  vi.stubEnv("SMITHABLE_MODEL_KEY", "none");
  vi.stubGlobal("fetch", async () =>
    Response.json({
      model: "stand-in",
      choices: [{ message: { content: JSON.stringify(answer) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    }),
  );
  const run = vi.spyOn(operations, "runOperation").mockResolvedValue(0);
  const request = "Add a mobile number to customers and show the route between them";
  const tried = async (flags: { yes: boolean; part?: boolean; build?: boolean }) => {
    const io = captureIo();
    return { code: await ask(dir, io, request, flags), out: io.stdout, err: io.stderr };
  };
  try {
    // A yes to everything is no yes to a half.
    const yes = await tried({ yes: true });
    expect(yes.code, yes.err).toBe(1);
    for (const said of [
      "I can do a part of this:",
      `I can't do this part:\n  - ${wants}: Nothing works out a route.`,
      "It could be built as custom code:\n  - asks a map service for the order",
      "What may still not work:\n  - Addresses the service does not find.",
      "Add --part",
    ])
      expect(yes.out).toContain(said);
    expect(run).not.toHaveBeenCalled();
    const part = await tried({ yes: true, part: true });
    expect(part.code, part.err).toBe(0);
    expect(part.out).toContain(`Not in it: ${wants}.`);
    expect(run.mock.calls.map((call) => call[2])).toEqual(["addField"]);
    // Building the rest is said where it cannot be, and offered where a coder is set up (T4695).
    const none = await tried({ yes: true, build: true });
    expect(none).toMatchObject({ code: 1, err: expect.stringContaining("No coder is set up") });
    expect(none.out).not.toContain("--build");
    vi.stubEnv("SMITHABLE_CODER_COMMAND", "exit 1");
    vi.stubEnv("SMITHABLE_CODER_LOCATION", "local");
    const steps = [{ op: "addAction", args: { action: "planRoute" } }];
    answer = { ...partly, work: [{ ...partly.work[0], at: "action:planRoute", steps }] };
    const offered = await tried({ yes: true });
    expect(offered.code).toBe(1);
    expect(offered.out).toContain("Building it also does this to the app:\n  - Add the custom");
    expect(offered.out).toContain("I have too few earlier builds like it");
    expect(offered.out).toContain("--build to build the rest");
    // The part may be a build itself, which changes the estimate: said again, and only then (T4897).
    const few = "I have too few earlier builds like it";
    const taken = (builds: number) => {
      run.mockImplementationOnce(async (_dir, _io, _op, _args, given) => {
        for (let i = 0; i < builds; i++)
          execFileSync("git", [
            ...["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.test"],
            ...["commit", "-q", "--allow-empty", "-m", "smithable: Write the code of action:other"],
            ...["-m", 'Smithable-Code: {"places":["action:other"]}\nSmithable-Duration: 120000 ms'],
          ]);
        given.onSuccessRevision?.("after the part");
        return 0;
      });
      return tried({ yes: true, part: true });
    };
    execFileSync("git", ["init", "-q", dir]);
    const same = await taken(0);
    expect(same.code, same.err).toBe(0);
    expect(same.out.split(few)).toHaveLength(2);
    const changed = await taken(3);
    expect(changed.code, changed.err).toBe(0);
    const [before = "", after = ""] = changed.out.split("Not in it:");
    expect(before).toContain(few);
    expect(after).toContain("Building it also does this to the app:\n  - Add the custom");
    expect(after).toContain("2 min");
    expect(after).not.toContain(few);
    vi.stubEnv("SMITHABLE_CODER_COMMAND", "");
    // With no part that can be done, asking for it does nothing: an answer, as any "I can't" is.
    answer = cannot;
    for (const flags of [{ yes: true, part: true }, { yes: true }, { yes: false }])
      expect((await tried(flags)).code).toBe(0);
    // A rest he did not manage is no answer: a script must not read it as settled.
    answer = {
      ...partly,
      operations: [{ op: "addField", args: { model: "Nobody", field: "mobile", type: "phone" } }],
    };
    const unsettled = await tried({ yes: true, part: true });
    expect(unsettled.out).toContain("I didn't manage the rest of it.");
    expect(unsettled.code).toBe(1);
    expect(run).toHaveBeenCalledTimes(3);
  } finally {
    run.mockRestore();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

test("the largest example's change request stays under 85,000 tokens in the engine's own count", async () => {
  vi.stubEnv("SMITHABLE_MODEL", "stand-in");
  vi.stubEnv("SMITHABLE_MODEL_URL", "http://model.invalid/v1");
  vi.stubEnv("SMITHABLE_MODEL_KEY", "none");
  // A coder is set up, so the prompt also asks where each piece of custom code goes.
  vi.stubEnv("SMITHABLE_CODER_COMMAND", "exit 1");
  vi.stubEnv("SMITHABLE_CODER_LOCATION", "local");
  let size = 0;
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    const { messages, response_format } = JSON.parse(init.body);
    const [system, user] = messages.map((m: { content: string }) => m.content);
    size = promptTokens({ system, user, schema: response_format.json_schema.schema });
    return Response.json({
      model: "stand-in",
      choices: [{ message: { content: '{"kind":"none","reason":"No."}' }, finish_reason: "stop" }],
    });
  });
  // As much of a conversation as Studio sends: six turns, each side cut at 500 characters.
  const said = "words ".repeat(100).slice(0, 500);
  const conversation = Array.from({ length: 6 }, () => ({ request: said, reply: said }));
  const examples = new URL("../../../examples/", import.meta.url);
  const sizes: Record<string, number> = {};
  try {
    for (const name of readdirSync(examples)) {
      const from = new URL(`${name}/`, examples);
      if (!existsSync(new URL("smithable.yml", from))) continue;
      const dir = tempDir("smithable-size-");
      for (const file of readdirSync(from).filter((f) => /^smithable\..*yml$/.test(f)))
        writeFileSync(join(dir, file), readFileSync(new URL(file, from)));
      const io = captureIo();
      const { ir } = loadSpec(dir, io);
      size = 0;
      // Every kind of record and every page is named: in the largest, every operation fits then.
      const names = [
        ...(ir?.models ?? []).map((m) => m.name),
        ...(ir?.pages ?? []).map((p) => p.id),
      ];
      const request = `Rework ${names.join(", ")} for the new season`;
      if (name === "ultra") {
        // Ultra allows local models only. Check that first, then measure the full
        // hosted prompt (the local tier gets a shorter one) in this temporary copy.
        await proposeFor(dir, io, request, name, { conversation });
        expect(size).toBe(0);
        const context = join(dir, "smithable.context.yml");
        writeFileSync(
          context,
          readFileSync(context, "utf8").replace("policy: local-only", "policy: best-available"),
        );
      }
      await proposeFor(dir, io, request, name, { conversation });
      expect(size, `${name}: ${io.stderr}`).toBeGreaterThan(0);
      sizes[name] = size;
    }
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
  const [largest] = Object.entries(sizes).sort(([, a], [, b]) => b - a);
  // Past it, list fewer operations with their arguments; the provider refuses 100,000.
  expect(largest?.[1], `${largest?.[0]} is the largest`).toBeLessThanOrEqual(85_000);
});

test("a proposal's outcome is logged under its id, for training data", () => {
  const dir = tempDir("smithable-ask-");
  proposalOutcome(dir, "p1", "declined");
  const log = readFileSync(join(dir, "data/.smithable/token-log.jsonl"), "utf8");
  expect(JSON.parse(log.trim())).toMatchObject({
    source: "ask-outcome",
    id: "p1",
    outcome: "declined",
  });
});

test("Smith's notice says processed in the EU only when the service says so and only its model is allowed (T876)", async () => {
  const { aiInEu } = await import("./ask.js");
  const hosted = { SMITHABLE_MODEL: "m", SMITHABLE_MODEL_URL: "https://x" };
  expect(aiInEu({ ...hosted, ASSISTANT_EU: "1" }, ".")).toBe(true);
  expect(aiInEu(hosted, ".")).toBe(false);
  expect(aiInEu({ ...hosted, ASSISTANT_REGION: "the EU" }, ".")).toBe(false);
  expect(aiInEu({ ASSISTANT_EU: "1" }, ".")).toBe(false);
  // A frontier model beside it: not every model runs where the service says.
  expect(
    aiInEu(
      {
        ...hosted,
        ASSISTANT_EU: "1",
        SMITHABLE_FRONTIER: "anthropic",
        SMITHABLE_FRONTIER_MODEL: "c",
        ANTHROPIC_API_KEY: "k",
      },
      ".",
    ),
  ).toBe(false);
});

test("Smith's AI notice names where the policy's models run, and nothing without a model (legal-1.0 U6)", async () => {
  const { aiDestinations } = await import("./ask.js");
  expect(aiDestinations({}, ".")).toEqual([]);
  expect(
    aiDestinations(
      {
        SMITHABLE_MODEL: "mistral-medium-latest",
        SMITHABLE_MODEL_URL: "https://api.mistral.ai/v1",
        SMITHABLE_FRONTIER: "bedrock",
        SMITHABLE_FRONTIER_MODEL: "eu.anthropic.claude-sonnet-5-5",
      },
      ".",
    ),
  ).toEqual([
    "the Smithable model, where the Smithable service runs it",
    "Anthropic's Claude on Amazon Bedrock, in the EU",
  ]);
  // The service's words for the hosted model, as given; never a place of the engine's own (T864).
  expect(
    aiDestinations(
      {
        SMITHABLE_MODEL: "m",
        SMITHABLE_MODEL_URL: "https://x",
        ASSISTANT_PROVIDER: "the provider the service names",
        ASSISTANT_REGION: "the region it names",
      },
      ".",
    ),
  ).toEqual(["the provider the service names, in the region it names"]);
  expect(
    aiDestinations(
      {
        SMITHABLE_MODEL: "m",
        SMITHABLE_MODEL_URL: "https://x",
        SMITHABLE_MODEL_LOCATION: "eu",
      },
      ".",
    ),
  ).toEqual(["the Smithable model, where the Smithable service runs it"]);
  expect(
    aiDestinations(
      {
        SMITHABLE_MODEL: "m",
        SMITHABLE_MODEL_URL: "https://x",
        SMITHABLE_AI_POLICY: "local-only",
      },
      ".",
    ),
  ).toEqual([]);
  // An inference profile's prefix decides, whatever the region the calls start from.
  expect(
    aiDestinations(
      {
        SMITHABLE_FRONTIER: "bedrock",
        SMITHABLE_FRONTIER_MODEL: "global.anthropic.claude-sonnet-5-5",
        AWS_REGION: "eu-north-1",
      },
      ".",
    ),
  ).toEqual(["Anthropic's Claude on Amazon Bedrock, outside the EU"]);
});

test("the stronger model behind the Smithable model's address is named by the settings (T4692)", () => {
  const env = { SMITHABLE_MODEL: "m", SMITHABLE_MODEL_URL: "https://x" };
  const stronger = (more: Record<string, string>) => aiProviders({ ...env, ...more })[0]?.stronger;
  expect(stronger({})).toBeUndefined();
  expect(stronger({ SMITHABLE_MODEL_STRONGER: "" })).toBeUndefined();
  expect(stronger({ SMITHABLE_MODEL_STRONGER: " " })).toBeUndefined();
  const named = { SMITHABLE_MODEL_STRONGER: "big" };
  expect(stronger({ ...named, SMITHABLE_MODEL_STRONGER_LOCATION: "eu" })).toEqual({
    model: "big",
    location: "eu",
  });
  // Not said, or not a place it knows: no location, so only best-available allows it.
  expect(stronger(named)).toEqual({ model: "big" });
  expect(stronger({ ...named, SMITHABLE_MODEL_STRONGER_LOCATION: "EU?" })).toEqual({
    model: "big",
  });
  const under = (location: string) =>
    providersFor(
      {
        ...env,
        ...named,
        SMITHABLE_MODEL_LOCATION: "eu",
        SMITHABLE_MODEL_STRONGER_LOCATION: location,
        SMITHABLE_AI_POLICY: "eu-only",
      },
      ".",
    )[0]?.stronger;
  expect(under("eu")).toEqual({ model: "big", location: "eu" });
  expect(under("elsewhere")).toBeUndefined();
});

test("the drafting model is named by the settings, and runs only where the address may (T7316)", () => {
  const env = { SMITHABLE_MODEL: "m", SMITHABLE_MODEL_URL: "https://x" };
  const named = { SMITHABLE_DESCRIBE_MODEL: "big" };
  const drafting = (more: Record<string, string>) => aiProviders({ ...env, ...more })[0]?.drafting;
  expect(drafting({})).toBeUndefined();
  expect(drafting({ SMITHABLE_DESCRIBE_MODEL: " " })).toBeUndefined();
  // The host may put it in the other's place itself, as it does at a workspace's own start.
  expect(drafting({ SMITHABLE_DESCRIBE_MODEL: "m" })).toBeUndefined();
  expect(drafting(named)).toEqual({ model: "big", currency: "EUR" });
  expect(drafting({ ...named, SMITHABLE_DESCRIBE_PRICE: "3/9" })).toEqual({
    model: "big",
    price: { input: 3, output: 9 },
    currency: "EUR",
  });
  const under = (location: string) =>
    providersFor(
      {
        ...env,
        ...named,
        SMITHABLE_MODEL_LOCATION: location,
        SMITHABLE_AI_POLICY: "eu-only",
      },
      ".",
    ).map((p) => p.drafting?.model);
  expect(under("eu")).toEqual(["big"]);
  expect(under("elsewhere")).toEqual([]);
  expect(under("")).toEqual([]);
});

test("Smith hears and speaks where the AI policy lets his requests go (smith-speech.md §3)", () => {
  expect(speechProviders({}, ".")).toEqual([{ name: "browser" }]);
  expect(speechProviders({ SMITHABLE_AI_POLICY: "eu-only" }, ".")).toEqual([
    { name: "browser", onDeviceOnly: true },
  ]);
  expect(speechProviders({ SMITHABLE_AI_POLICY: "local-only" }, ".")).toEqual([]);
  expect(speechProviders({ SMITHABLE_AI_POLICY: "allow:anthropic" }, ".")).toEqual([]);
  expect(
    speechProviders(
      {
        SMITHABLE_AI_POLICY: "eu-only",
        SMITHABLE_SPEECH_SERVICE: "/_smithable/speech",
      },
      ".",
    ),
  ).toEqual([{ name: "browser", onDeviceOnly: true }, { name: "service" }]);
});

test("a replay answers from the recording only, and a fixture keeps what it read from it", async () => {
  const fixture = tempDir("replay-fixture-");
  const recording = tempDir("replay-recording-");
  const env = {
    SMITHABLE_FRONTIER: "anthropic",
    SMITHABLE_FRONTIER_MODEL: "claude-haiku-5-5",
    ANTHROPIC_API_KEY: "replay-asks-no-model",
    SMITHABLE_LLM_CACHE: fixture,
    SMITHABLE_LLM_REPLAY: "1",
    SMITHABLE_LLM_CACHE_FROM: recording,
  };
  const request = { system: "s", user: "u", schema: { type: "object" } };
  const [model] = aiProviders(env);
  if (!model) throw new Error("No provider made from the replay environment");
  // Not recorded: the model is not asked.
  await expect(model.complete(request)).rejects.toThrow("Not in the recording");
  // Record the request's answer under its key by a fresh cache pointed at the recording.
  const key = await crypto.subtle
    .digest(
      "SHA-256",
      new TextEncoder().encode(
        JSON.stringify(["anthropic", "claude-haiku-5-5", "s", "u", { type: "object" }, null]),
      ),
    )
    .then((d) => [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join(""));
  mkdirSync(join(recording, key.slice(0, 2)), { recursive: true });
  writeFileSync(
    join(recording, key.slice(0, 2), `${key}.json`),
    JSON.stringify({ text: "{}", model: "claude-haiku-5-5", inputTokens: 1, outputTokens: 1 }),
  );
  expect(await model.complete(request)).toMatchObject({ text: "{}", cached: true });
  expect(existsSync(join(fixture, key.slice(0, 2), `${key}.json`))).toBe(true);
  // Recorded before the output allowance was in the key: it answers a request with an allowance
  // its answer fits in, and not one it would have overrun.
  writeFileSync(
    join(recording, key.slice(0, 2), `${key}.json`),
    JSON.stringify({ text: "{}", model: "claude-haiku-5-5", inputTokens: 1, outputTokens: 900 }),
  );
  rmSync(fixture, { recursive: true, force: true });
  expect(await model.complete({ ...request, maxOutputTokens: 4096 })).toMatchObject({ text: "{}" });
  await expect(model.complete({ ...request, maxOutputTokens: 500 })).rejects.toThrow(
    "Not in the recording",
  );
});

test("a recording keeps each request; a loose replay answers a changed system prompt by model and user text", async () => {
  const recording = tempDir("loose-recording-");
  const store = folderStore(recording);
  const request = {
    provider: "anthropic",
    model: "claude-haiku-5-5",
    system: "rules v1",
    user: "a booking app",
    schema: { type: "object" },
  };
  await store.set(
    "ab12",
    JSON.stringify({ text: '{"v":1}', model: "claude-haiku-5-5", inputTokens: 1, outputTokens: 1 }),
    request,
  );
  // What was asked is kept, the long parts once by their hash.
  const kept = JSON.parse(readFileSync(join(recording, "requests", "ab12.json"), "utf8"));
  expect(kept).toMatchObject({ user: "a booking app", model: "claude-haiku-5-5" });
  expect(readFileSync(join(recording, "parts", `${kept.system}.txt`), "utf8")).toBe("rules v1");
  const log = join(tempDir("loose-log-"), "loose.log");
  const env = {
    SMITHABLE_FRONTIER: "anthropic",
    SMITHABLE_FRONTIER_MODEL: "claude-haiku-5-5",
    ANTHROPIC_API_KEY: "replay-asks-no-model",
    SMITHABLE_LLM_CACHE: tempDir("loose-fixture-"),
    SMITHABLE_LLM_CACHE_FROM: recording,
    SMITHABLE_LLM_LOOSE_LOG: log,
  };
  const changed = { system: "rules v2", user: "a booking app", schema: { type: "object" } };
  // An exact replay refuses the changed prompt; a loose one answers it and says so in its log.
  const [exact] = aiProviders({ ...env, SMITHABLE_LLM_REPLAY: "1" });
  await expect(exact?.complete(changed)).rejects.toThrow("Not in the recording");
  const [loose] = aiProviders({ ...env, SMITHABLE_LLM_REPLAY: "loose" });
  expect(await loose?.complete(changed)).toMatchObject({ text: '{"v":1}' });
  expect(readFileSync(log, "utf8").trim().split("\n")).toHaveLength(1);
  // Another description is still not in the recording.
  await expect(loose?.complete({ ...changed, user: "a shop" })).rejects.toThrow(
    "Not in the recording",
  );
});
