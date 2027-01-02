import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { kitSummary } from "@smithable/adapter-tanstack";
import {
  type AccessAnswer,
  allowedBy,
  answerTo,
  askedAs,
  type Completion,
  cached,
  costOf,
  heldBack,
  openAICompatible,
  type Proposal,
  type Provider,
  partOf,
  proposeByRule,
  proposeChange,
  type ResponseStore,
  route,
  type Usage,
} from "@smithable/ai";
import { PEOPLE_PATH } from "@smithable/core";
import { appParts, buildContext, specLines, summarize } from "@smithable/index";
import { anthropic } from "./anthropic.js";
import { bedrock } from "./bedrock.js";
import { type BuildOffer, buildOffer, buildRest, canBuild } from "./build-work.js";
import { claudeCode } from "./claude-code.js";
import { coderFromEnv, coderRefusal, writeCode } from "./code.js";
import { logTokens } from "./context.js";
import { oneChange } from "./hosted-change.js";
import type { Io } from "./io.js";
import { lastChanges } from "./last-changes.js";
import { localLocation, localPlace, locationNeeded, modelLocation } from "./model-location.js";
import { type NewFixes, newFixes, opensSaid } from "./new-fixes.js";
import { type OpFlags, requiredButEmpty, runOperation } from "./op.js";
import type { GoBack } from "./op-flags.js";
import { cutOffQuestion, recoverOrAsk, stillCutOff } from "./op-recovery.js";
import { pausedText } from "./paused.js";
import { loadPlugins } from "./plugins.js";
import { projectCommand } from "./project-command.js";
import { PolicyError, projectPolicy } from "./project-policy.js";
import { projectRevision } from "./project-revision.js";
import { heldOther, type ProposalShown, proposalShown, saysUnfit } from "./proposal-shown.js";
import { projectIndex } from "./rules.js";
import { modelKey, treeText } from "./secrets.js";
import { specOf } from "./spec-of.js";
import { askSpec, projectThemes } from "./validate.js";

/** Ollama's own address, the local model's when none is set. */
const LOCAL_URL = "http://localhost:11434/v1";

/**
 * The models Smithable may use, from the environment (ARCHITECTURE §9.5), so keys never end
 * up in the project. A local model (Ollama by default) and the Smithable model, an open model
 * on an EU-hosted OpenAI-compatible endpoint.
 */
/** The models the project and host allow, cheapest first: every caller's. */
export function providersFor(env: NodeJS.ProcessEnv = process.env, dir: string): Provider[] {
  return route(aiProviders(env), projectPolicy(dir, env));
}

/** What to set for the models the policy keeps out only because nothing says where they run. */
export function unsaidLocations(
  env: NodeJS.ProcessEnv = process.env,
  dir: string,
): string | undefined {
  const policy = projectPolicy(dir, env);
  const needed = aiProviders(env)
    .filter((p) => p.location === "unknown" && !allowedBy(policy, p))
    .filter((p) => typeof policy === "string" || policy.allow.includes(p.name))
    .flatMap((p) => locationNeeded(p.name, env) ?? []);
  return needed.length ? needed.join(" ") : undefined;
}

/** The stronger model the same address has, and where it runs when that is said and known. */
function strongerModel(model: string, env: NodeJS.ProcessEnv): Provider["stronger"] {
  const location = env.SMITHABLE_MODEL_STRONGER_LOCATION;
  return { model, ...(location === "eu" || location === "elsewhere" ? { location } : {}) };
}

export function aiProviders(env: NodeJS.ProcessEnv = process.env): Provider[] {
  const providers: Provider[] = [];
  const localUrl = env.SMITHABLE_LOCAL_URL ?? LOCAL_URL;
  if (env.SMITHABLE_LOCAL_MODEL)
    providers.push(
      openAICompatible({
        name: "local",
        baseUrl: localUrl,
        model: env.SMITHABLE_LOCAL_MODEL,
        tier: "local",
        location: localLocation(localUrl, env.SMITHABLE_LOCAL_LOCATION),
      }),
    );
  if (env.SMITHABLE_MODEL && env.SMITHABLE_MODEL_URL) {
    // "0.1/0.3": euros per million input and output tokens; without it, a known model's list
    // price (in dollars), or nothing.
    const priceOf = (text: string) => {
      const [input = 0, output = 0] = text.split("/").map(Number);
      return { price: { input, output } };
    };
    // The model an app's first draft is made with, at the same address: without it, the one above.
    const drafting = env.SMITHABLE_DESCRIBE_MODEL?.trim();
    providers.push(
      openAICompatible({
        name: "smithable",
        baseUrl: env.SMITHABLE_MODEL_URL,
        model: env.SMITHABLE_MODEL,
        ...((env.SMITHABLE_MODEL_KEY ?? modelKey())
          ? { apiKey: env.SMITHABLE_MODEL_KEY ?? modelKey() }
          : {}),
        tier: "smithable",
        location: modelLocation(env.SMITHABLE_MODEL_URL, env.SMITHABLE_MODEL_LOCATION),
        ...(env.SMITHABLE_MODEL_PRICE ? priceOf(env.SMITHABLE_MODEL_PRICE) : {}),
        ...(drafting && drafting !== env.SMITHABLE_MODEL
          ? {
              drafting: {
                model: drafting,
                ...(env.SMITHABLE_DESCRIBE_PRICE ? priceOf(env.SMITHABLE_DESCRIBE_PRICE) : {}),
              },
            }
          : {}),
        ...(env.SMITHABLE_MODEL_STRONGER?.trim()
          ? { stronger: strongerModel(env.SMITHABLE_MODEL_STRONGER.trim(), env) }
          : {}),
      }),
    );
  }
  // A frontier model through the user's own Claude Code: SMITHABLE_FRONTIER=claude-code.
  if (env.SMITHABLE_FRONTIER === "claude-code")
    providers.push(claudeCode(env.SMITHABLE_FRONTIER_MODEL || undefined));
  // Claude through Amazon Bedrock and the signed-in `aws` command: SMITHABLE_FRONTIER=bedrock,
  // SMITHABLE_FRONTIER_MODEL=<inference profile id> (an eu. one stays in the EU).
  if (env.SMITHABLE_FRONTIER === "bedrock" && env.SMITHABLE_FRONTIER_MODEL)
    providers.push(
      bedrock(
        env.SMITHABLE_FRONTIER_MODEL,
        env.SMITHABLE_BEDROCK_REGION || env.AWS_REGION || "eu-north-1",
        env.SMITHABLE_USAGE_LOG,
      ),
    );
  // Claude through Anthropic's own API: SMITHABLE_FRONTIER=anthropic, SMITHABLE_FRONTIER_MODEL=one
  // or more models, cheapest first (claude-haiku-5-5,claude-sonnet-5-5), the key in ANTHROPIC_API_KEY.
  if (
    env.SMITHABLE_FRONTIER === "anthropic" &&
    env.SMITHABLE_FRONTIER_MODEL &&
    env.ANTHROPIC_API_KEY
  )
    for (const model of env.SMITHABLE_FRONTIER_MODEL.split(",")
      .map((m) => m.trim())
      .filter(Boolean))
      providers.push(anthropic(model, env.ANTHROPIC_API_KEY, env.SMITHABLE_USAGE_LOG));
  // The benchmark's and tests' response cache (SMITHABLE_LLM_CACHE=<folder>): a request seen
  // before is answered from the folder. Never on unless set. SMITHABLE_LLM_REPLAY=1 replays only:
  // a request not in the folder fails and no model is asked. SMITHABLE_LLM_REPLAY=loose replays
  // too, and answers a request whose system prompt or schemas changed since the recording by the
  // answer recorded for the same model and user text (the description); each such answer is a line
  // in SMITHABLE_LLM_LOOSE_LOG, so a run says how many it took. A loose replay tests what runs
  // after the model, never the model or its prompt. SMITHABLE_LLM_CACHE_FROM=<folder> answers from
  // a second folder too and copies each answer used into the first (a fixture made from a whole
  // recording keeps only what its runs read).
  const folder = env.SMITHABLE_LLM_CACHE;
  if (!folder) return providers;
  const store = folderStore(folder, env.SMITHABLE_LLM_CACHE_FROM);
  const replay = env.SMITHABLE_LLM_REPLAY;
  return providers.map((p) =>
    cached(
      replay === "1" || replay === "loose"
        ? offline(p, store, replay === "loose" ? (env.SMITHABLE_LLM_LOOSE_LOG ?? "") : undefined)
        : p,
      store,
    ),
  );
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/**
 * A provider that never asks its model: for replays, where a request not recorded is an error.
 * A recording made before the output allowance was part of the key (2026-11-14) still answers a
 * request with an allowance, when the recorded answer is shorter than it: the model, asked with the
 * allowance, would have given the same answer. With `looseLog` set (a loose replay), a request
 * still not found is answered by the recording's answer for the same model and user text.
 */
function offline(provider: Provider, store: FolderStore, looseLog?: string): Provider {
  return {
    ...provider,
    async complete(request) {
      const { model = null } = askedAs(provider, request);
      const answer = (kept: string) => ({
        ...(JSON.parse(kept) as Completion),
        inputTokens: 0,
        outputTokens: 0,
      });
      if (request.maxOutputTokens !== undefined) {
        const before = sha256(
          JSON.stringify([
            provider.name,
            model,
            request.system,
            request.user,
            request.schema,
            request.fallbackSchema ?? null,
          ]),
        );
        const kept = await store.get(before);
        if (
          kept !== undefined &&
          (JSON.parse(kept) as Completion).outputTokens < request.maxOutputTokens
        )
          return answer(kept);
      }
      if (looseLog !== undefined) {
        const kept = await store.loose(provider.name, model, request.user);
        if (kept !== undefined) {
          if (looseLog)
            appendFileSync(
              looseLog,
              `${JSON.stringify({ model, user: sha256(request.user).slice(0, 12) })}\n`,
            );
          return answer(kept);
        }
      }
      throw new Error(
        `Not in the recording: ${model ?? provider.name} was asked something it was not asked when recorded.`,
      );
    },
  };
}

/**
 * Where the models the AI policy allows run, in words, for Smith's AI notice (legal-1.0 U6): each
 * provider and its region; none when no model is configured, so Smith answers by rule and nothing
 * leaves Studio.
 */
export function aiDestinations(env: NodeJS.ProcessEnv = process.env, dir: string): string[] {
  const bedrock = env.SMITHABLE_BEDROCK_REGION || env.AWS_REGION || "eu-north-1";
  const localUrl = env.SMITHABLE_LOCAL_URL ?? LOCAL_URL;
  const where: Record<string, string> = {
    local: localPlace(localUrl, localLocation(localUrl, env.SMITHABLE_LOCAL_LOCATION)),
    // The hosted model's provider and place are the service's to say (ASSISTANT_PROVIDER and
    // _REGION, the same words the apps' assistant shows); without them no place is guessed (T864).
    smithable: ((provider, region) =>
      provider && region
        ? `${provider}, in ${region}`
        : provider
          ? provider
          : region
            ? `the Smithable model, in ${region}`
            : "the Smithable model, where the Smithable service runs it")(
      env.ASSISTANT_PROVIDER?.trim(),
      env.ASSISTANT_REGION?.trim(),
    ),
    anthropic: "Anthropic's Claude, in the USA",
    "claude-code": "Anthropic's Claude through your Claude Code, in the USA",
    // A cross-region inference profile's prefix says where it routes (eu., us., global.…); without
    // one, the region the calls go to.
    bedrock: `Anthropic's Claude on Amazon Bedrock, ${((prefix) =>
      prefix
        ? prefix === "eu"
          ? "in the EU"
          : "outside the EU"
        : bedrock.startsWith("eu-")
          ? "in the EU"
          : `in ${bedrock}`)(/^([a-z]+)\./.exec(env.SMITHABLE_FRONTIER_MODEL ?? "")?.[1])}`,
  };
  return [...new Set(providersFor(env, dir).map((p) => where[p.name] ?? p.name))];
}

/**
 * Whether every model Smith may use runs in the EU, for his notice's "processed in the EU": only
 * when the service says so (ASSISTANT_EU=1, for its EU levels) and its model is the only one the
 * policy allows; the engine never decides it from a region's name.
 */
export function aiInEu(env: NodeJS.ProcessEnv = process.env, dir: string): boolean {
  const providers = providersFor(env, dir);
  return (
    env.ASSISTANT_EU?.trim() === "1" &&
    providers.length > 0 &&
    providers.every((p) => p.name === "smithable")
  );
}

/**
 * Where Smith may hear and speak (docs/design/smith-speech.md §3), from the same policy as his
 * requests: `browser` (the browser's own recognition and voices; under eu-only only what the
 * browser says runs on the device) and, on the hosted service, `service` (its gateway, in the EU).
 * Under local-only, or a policy that names its providers, Smith neither hears nor speaks.
 */
export function speechProviders(
  env: NodeJS.ProcessEnv = process.env,
  dir: string,
): { name: "browser" | "service"; onDeviceOnly?: true }[] {
  const policy = projectPolicy(dir, env);
  if (policy === "local-only" || typeof policy !== "string") return [];
  return [
    { name: "browser", ...(policy === "eu-only" ? { onDeviceOnly: true as const } : {}) },
    ...(env.SMITHABLE_SPEECH_SERVICE ? [{ name: "service" as const }] : []),
  ];
}

/**
 * What Studio says of the models in use. A setting that cannot be read is said in its own sentence
 * and allows none: the project opens to be seen and mended, and a route that picks a model reads the
 * setting itself and refuses with the same sentence (T6046).
 */
export function aiState(env: NodeJS.ProcessEnv = process.env, dir: string) {
  try {
    return {
      ai: aiDestinations(env, dir),
      ...(aiInEu(env, dir) ? { aiEu: true as const } : {}),
      speech: speechProviders(env, dir),
    };
  } catch (error) {
    if (!(error instanceof PolicyError)) throw error;
    return { ai: [], aiUnread: error.message, speech: [] };
  }
}

/** A response store in a folder, which can also answer loosely (by model and user text). */
interface FolderStore extends ResponseStore {
  loose(provider: string, model: string | null, user: string): Promise<string | undefined>;
}

/**
 * The folder's layout: `<2>/<key>.json` the answer; `requests/<key>.json` what was asked (the
 * system text and schemas by the hash of their file in `parts/`, written once however many
 * requests share them); `loose/<hash>.json` names the first answer to a model and user text.
 */
export function folderStore(folder: string, from?: string): FolderStore {
  const path = (dir: string, key: string) => join(dir, key.slice(0, 2), `${key}.json`);
  const write = (file: string, text: string) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  // A file from the folder, or from the second folder, copied into the first when used.
  const read = (name: string) => {
    if (existsSync(join(folder, name))) return readFileSync(join(folder, name), "utf8");
    if (!from || !existsSync(join(from, name))) return undefined;
    const text = readFileSync(join(from, name), "utf8");
    write(join(folder, name), text);
    return text;
  };
  const part = (value: unknown) => {
    if (value === undefined || value === null) return null;
    const text = typeof value === "string" ? value : JSON.stringify(value);
    const hash = sha256(text);
    const file = join(folder, "parts", `${hash}.txt`);
    if (!existsSync(file)) write(file, text);
    return hash;
  };
  const looseName = (provider: string, model: string | null, user: string) =>
    join("loose", `${sha256(JSON.stringify([provider, model, user]))}.json`);
  return {
    async get(key) {
      return read(join(key.slice(0, 2), `${key}.json`));
    },
    async set(key, value, request) {
      write(path(folder, key), value);
      if (!request) return;
      const { system, schema, fallbackSchema, ...rest } = request;
      write(
        join(folder, "requests", `${key}.json`),
        `${JSON.stringify({ ...rest, system: part(system), schema: part(schema), fallbackSchema: part(fallbackSchema) }, null, 1)}\n`,
      );
      const loose = join(folder, looseName(request.provider, request.model, request.user));
      if (!existsSync(loose)) write(loose, `${JSON.stringify({ answer: key })}\n`);
    },
    async loose(provider, model, user) {
      const index = read(looseName(provider, model, user));
      if (index === undefined) return undefined;
      const { answer: key } = JSON.parse(index) as { answer: string };
      return read(join(key.slice(0, 2), `${key}.json`));
    },
  };
}

/**
 * The proposal for a request, dry-run against the project; nothing is applied. With `rulesOnly` no
 * model is asked: undefined, and nothing logged, when the rules do not settle it.
 */
export async function proposeFor(
  dir: string,
  io: Io,
  request: string,
  id: string = randomUUID(),
  around: Pick<
    Parameters<typeof proposeChange>[0],
    "conversation" | "docs" | "dictated" | "onCloser" | "answers"
  > & { rulesOnly?: boolean; gone?: AbortSignal } = {},
): Promise<Proposal | undefined> {
  const { ir, auth, content, ux } = askSpec(dir, io);
  if (!ir || !auth) return undefined;
  const read = (name: string) =>
    existsSync(join(dir, name)) ? treeText(join(dir, name)) : undefined;
  const files = {
    spec: read("smithable.yml") as string,
    ...(read("smithable.content.yml") ? { content: read("smithable.content.yml") } : {}),
    ...(read("smithable.auth.yml") ? { auth: read("smithable.auth.yml") } : {}),
    ...(read("smithable.ux.yml") ? { ux: read("smithable.ux.yml") } : {}),
    // The sample users, so "add three customers" names new people and counts to five.
    ...(read(PEOPLE_PATH) !== undefined ? { people: read(PEOPLE_PATH) } : {}),
    plugins: loadPlugins(dir),
    themes: projectThemes(dir),
  };
  const context = buildContext(projectIndex(dir, ir, auth), request);
  // The app's own summary, the parts the request names (T755): what a question is answered from.
  const lines = specLines(files.spec, request);
  const before = around.rulesOnly ? "" : lastChanges(dir);
  const app = `${appParts(summarize(ir, auth, content, files.plugins, ux), request)}${lines ? `\n\nIts lines in smithable.yml:\n${lines}` : ""}${before ? `\n\n${before}` : ""}`;
  // Every call of this change under one id, on the hosted service.
  const one = oneChange("change", { gone: around.gone });
  const providers = one.providers(providersFor(process.env, dir));
  const configured = aiProviders();
  const unsaid = unsaidLocations(process.env, dir);
  const held = heldBack(configured, projectPolicy(dir));
  const { rulesOnly, gone: _gone, ...rest } = around;
  const options: Parameters<typeof proposeChange>[0] = {
    request,
    files,
    context,
    providers,
    anyConfigured: configured.length > 0,
    unsaid,
    heldBack: held && unsaid ? `${held} ${unsaid}` : held,
    kit: kitSummary(),
    app,
    builds: canBuild(undefined, dir),
    ...rest,
    // What only the project's data can tell: a new required field on a table with rows.
    check: (before, after, effects) => {
      const [was, will] = [before, after].map((f) => specOf({ ...f, plugins: files.plugins }));
      return was && will ? requiredButEmpty(dir, was, will, effects) : undefined;
    },
  };
  const proposal = rulesOnly
    ? proposeByRule(options)
    : await proposeChange(options).finally(one.end);
  if (!proposal) return undefined;
  const steps =
    proposal.kind === "change"
      ? proposal.operations
      : proposal.kind === "plan"
        ? proposal.can?.operations
        : undefined;
  // With the outcome logged under the same id (proposalOutcome), a request, its context, the
  // answer and whether it was applied: the start of a training set (ARCHITECTURE §9.2).
  logTokens(dir, {
    source: "ask",
    id,
    request,
    concepts: context.concepts,
    usage: proposal.usage,
    answered:
      (proposal.kind === "change" || proposal.kind === "answer") && proposal.generator
        ? "generator"
        : proposal.usage.at(-1)?.tier,
    kind: proposal.kind,
    ...(steps ? { operations: steps.map(({ op, args }) => ({ op, args })) } : {}),
  });
  return proposal;
}

/** What became of a proposal: applied, declined, or its apply failed. */
export function proposalOutcome(
  dir: string,
  id: string,
  outcome: "applied" | "declined" | "failed",
) {
  logTokens(dir, { source: "ask-outcome", id, outcome });
}

const TIER_NAMES = {
  local: "Local model",
  smithable: "Smithable model",
  frontier: "Frontier model",
};

/**
 * "Smithable model (mistral-small) · 1,234 tokens · €0.0003", for what a request used, or
 * "Generator (rule) · 0 tokens" when a wording rule read it and no model was needed (tier 0).
 */
export function usageLine(usage: Usage[], generator?: string): string {
  const last = usage.at(-1);
  if (generator && !last) return `Generator (${generator}) · 0 tokens`;
  if (!last) return "No model was used";
  const input = usage.reduce((sum, u) => sum + u.inputTokens, 0);
  const output = usage.reduce((sum, u) => sum + u.outputTokens, 0);
  const fromCache = usage.filter((u) => u.cached).length;
  // A price given in euros, a list price or Claude Code in dollars: each is totalled on its own.
  const costs = (["EUR", "USD"] as const).flatMap((currency) => {
    const list = usage.filter((u) => u.currency === currency && u.cost !== undefined);
    const sum = costOf(list) ?? 0;
    return list.length ? [`${currency === "EUR" ? "€" : "$"}${sum.toFixed(4)}`] : [];
  });
  if (costOf(usage) === undefined) costs.push("unknown cost");
  return `${TIER_NAMES[last.tier]} (${last.model}) · ${(input + output).toLocaleString("en")} tokens (${input.toLocaleString("en")} in, ${output.toLocaleString("en")} out)${costs.length ? ` · ${costs.join(" + ")}` : ""}${fromCache ? ` · ${fromCache} of ${usage.length} calls from the cache` : ""}`;
}

/**
 * Applies a confirmed proposal through the normal operation pipeline: each operation is
 * checked, regenerated, migrated and committed on its own, so each can be undone. The first
 * commit carries what the model used.
 */
export async function applyProposal(
  dir: string,
  io: Io,
  request: string,
  proposal: Extract<Proposal, { kind: "change" }>,
  /** The revision the proposal was made against. */
  base = projectRevision(dir),
  {
    onApplied,
    ...status
  }: Pick<OpFlags, "outcome" | "cutOffApart" | "runtimeChecking" | "runtimeProgress"> & {
    /** Told the revision it left, read before anything else could change the app. */
    onApplied?: (revision: string) => void;
  } = {},
): Promise<number> {
  const tokens = proposal.usage.reduce((sum, u) => sum + u.inputTokens + u.outputTokens, 0);
  const cost = costOf(proposal.usage);
  const last = proposal.usage.at(-1);
  let revision = base;
  for (const [i, { op, args }] of proposal.operations.entries()) {
    // A change a wording rule read (no model) is recorded as the generator's, with the rule.
    const trailer = `Smithable-AI: ${JSON.stringify({
      request,
      tier: last?.tier ?? (proposal.generator ? "generator" : undefined),
      model: last?.model ?? proposal.generator,
      tokens: i === 0 ? tokens : 0,
      // An unknown cost is left out, never written as 0.
      cost: i === 0 ? cost && Number(cost.toFixed(6)) : 0,
      currency: last?.currency,
    })}`;
    const code = await runOperation(dir, io, op, args, {
      yes: true,
      from: "model",
      trailer,
      expectedRevision: revision,
      ...status,
      onSuccessRevision: (after) => {
        revision = after;
      },
    });
    if (code !== 0) {
      if (i > 0)
        io.err(`The first ${i} operation(s) were applied; undo them with smithable undo.\n`);
      return code;
    }
  }
  if (revision !== base) onApplied?.(revision);
  return 0;
}

/**
 * Asks in the terminal whether to go ahead: true to go ahead, otherwise the exit code. Without
 * a terminal, only --yes goes ahead.
 */
export async function confirm(io: Io, question: string, yes: boolean): Promise<true | number> {
  if (yes) return true;
  if (!process.stdin.isTTY) {
    io.err("Run again with --yes to apply it.\n");
    return 1;
  }
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(`${question} [y/N] `);
  prompt.close();
  if (/^y(es)?$/i.test(answer.trim())) return true;
  io.out("Nothing was changed.\n");
  return 0;
}

const PLACE_WORDS = {
  query: "a list of its own",
  action: "what a button does",
  page: "a page of its own",
  hooks: "what follows when a record changes",
};

/** A plan in plain lines (docs/design/honest-plan.md §3), with what building the rest takes. */
export function planLines(plan: Extract<Proposal, { kind: "plan" }>, build?: BuildOffer): string {
  return [
    ...(plan.can
      ? ["I can do a part of this:", ...plan.can.operations.map((o) => `  - ${o.description}`)]
      : plan.note
        ? [plan.note]
        : []),
    "I can't do this part:",
    ...plan.cannot.map(({ wants, why }) => `  - ${wants}: ${why}`),
    ...(plan.unsettled
      ? ["I didn't manage the rest of it. That may still be possible: ask for it by itself."]
      : []),
    ...(plan.work.length
      ? [
          "It could be built as custom code:",
          ...plan.work.map(({ does, place }) => `  - ${does} (${PLACE_WORDS[place]})`),
          "What may still not work:",
          ...plan.risks.map((risk) => `  - ${risk}`),
          ...(build ? buildLines(build) : []),
        ]
      : ["I don't know a way to build that in this app."]),
    ...(plan.can && plan.note ? [plan.note] : []),
    "",
  ].join("\n");
}

/**
 * The yes to a change is none to what an interrupted one takes with it: that is asked by itself.
 * True to go on, otherwise the exit code (confirm).
 */
export async function confirmGoingBack(dir: string, io: Io, yes: boolean): Promise<true | number> {
  const asked = cutOffQuestion(dir);
  if (!asked) return true;
  io.out(`${asked.question}\n`);
  return confirm(io, "Go back and continue?", yes);
}

/**
 * The yes to an update that lets visitors read more records, asked before the project is taken, since
 * a person may think it over: what was asked ("" for nothing), which must still be so when the update
 * begins (stillAsked), or the exit code.
 */
export async function askReading(dir: string, io: Io, yes: boolean): Promise<string | number> {
  const asked = opensSaid(newFixes(dir));
  if (!asked) return "";
  io.out(`${asked}\n`);
  const agreed = await confirm(io, "Update the app?", yes);
  return agreed === true ? asked : agreed;
}

/** Whether the yes was to what the update brings now; said when it was not. */
export function stillAsked(news: NewFixes, asked: string, io: Io): boolean {
  if (opensSaid(news) === asked) return true;
  io.err("The app changed while you were asked. Nothing was updated: run it again.\n");
  return false;
}

/**
 * An interrupted change goes back before what is no operation writes or commits, a model's or a
 * coder's work too: asked after, a yes would be paid for twice, and committed over, the change would
 * never go back and leave the database ahead of the files. True to go on, otherwise the exit code;
 * Studio puts the question itself (`cutOffApart`), an agent answers with its plan.
 */
export async function goBackFirst(dir: string, io: Io, flags: GoBack = {}): Promise<true | number> {
  const terminal = !flags.cutOffApart && !flags.mcp;
  const shown = terminal && !flags.yes ? cutOffQuestion(dir)?.digest : undefined;
  if (terminal) {
    const agreed = await confirmGoingBack(dir, io, flags.yes === true);
    if (agreed !== true) return agreed;
  }
  const code = await projectCommand(dir, io, async (root) => {
    // The yes was to the records counted then; more may have been entered while it was thought over.
    const now = terminal && !flags.yes ? cutOffQuestion(root)?.digest : undefined;
    if (now && now !== shown) {
      io.err("More was entered in the app meanwhile. Nothing was changed: run it again.\n");
      return 1;
    }
    const went = recoverOrAsk(root, io, terminal ? { ...flags, yes: true } : flags);
    return went === "stop" || stillCutOff(root) ? 1 : 0;
  });
  return code === 0 || code;
}

/**
 * Whether an interrupted change waits to go back, or the exit code when that could not be asked. In
 * the project's turn, since a change that runs in another process has its marker there too: it is
 * waited for, and nothing is asked about it.
 */
export async function waitsToGoBack(dir: string, io: Io): Promise<boolean | number> {
  if (!stillCutOff(dir)) return false;
  const code = await projectCommand(dir, io, async () => 0);
  return code === 0 ? stillCutOff(dir) : code;
}

/**
 * goBackFirst for what only starts the app or writes its files again: nothing is asked of a project
 * without an interrupted change, one in the middle of a merge included.
 */
export async function goBackAtStart(dir: string, io: Io, flags: GoBack): Promise<true | number> {
  const waits = await waitsToGoBack(dir, io);
  if (typeof waits === "number") return waits;
  return waits ? goBackFirst(dir, io, flags) : true;
}

/** What a change does now; nothing, and why, when it cannot be worked out or no longer fits. */
function shownNow(
  dir: string,
  io: Io,
  { operations }: Extract<Proposal, { kind: "change" }>,
): ProposalShown | undefined {
  try {
    const shown = proposalShown(dir, operations);
    if (!shown.unfit) return shown;
    io.err(`${saysUnfit(shown.unfit)}\n`);
    return undefined;
  } catch (error) {
    io.err(
      `What this takes away could not be worked out, so nothing was changed: ${(error as Error).message}\n`,
    );
    return undefined;
  }
}

/** Shows a change with what to know of it, and applies it on its yes. */
async function applyShown(
  dir: string,
  io: Io,
  request: string,
  id: string,
  proposal: Extract<Proposal, { kind: "change" }>,
  base: string,
  yes: boolean,
  onApplied?: (revision: string) => void,
): Promise<number> {
  io.out("Proposed change:\n");
  for (const [i, o] of proposal.operations.entries())
    io.out(`  ${i + 1}. ${o.description}${o.destructive ? " (loses data)" : ""}\n`);
  if (proposal.note) io.out(`${proposal.note}\n`);
  // What it would leave wrong for visitors, before the yes (T4654).
  const warnings = proposal.warnings ?? [];
  for (const says of warnings) io.out(`${says}\n`);
  // What it takes away, with its counts, as Studio shows it above Apply (change-verified.md §5.2).
  const shown = shownNow(dir, io, proposal);
  if (!shown) {
    proposalOutcome(dir, id, "failed");
    return 1;
  }
  for (const { says } of shown.verification?.consequences ?? [])
    if (!warnings.includes(says)) io.out(`${says}\n`);
  const agreed = await confirm(io, "Apply it?", yes);
  const confirmed = agreed === true ? await confirmGoingBack(dir, io, yes) : agreed;
  if (confirmed !== true) {
    proposalOutcome(dir, id, "declined");
    return confirmed;
  }
  // The yes was to the records there were then; more may have been entered while it was thought over.
  const now = shownNow(dir, io, proposal);
  if (!now || heldOther(shown.held, now)) {
    if (now) io.err("Records in the app changed meanwhile. Nothing was changed: run it again.\n");
    proposalOutcome(dir, id, "failed");
    return 1;
  }
  let left: string | undefined;
  const leaves = (revision: string) => {
    left = revision;
    onApplied?.(revision);
  };
  const applied = await applyProposal(dir, io, request, proposal, base, { onApplied: leaves });
  proposalOutcome(dir, id, applied === 0 ? "applied" : "failed");
  if (applied !== 0) return applied;
  // A new query needs its code: a coder writes it when one is set up (ARCHITECTURE §9.2).
  for (const { op, args } of proposal.operations) {
    if (op !== "addQuery") continue;
    const concept = `query:${String(args.query)}`;
    const coder = coderFromEnv();
    if (!coder) {
      io.out(
        `${concept} works with a placeholder (every record, newest first). Write its code in src/custom/queries/, or set up a coder and run: smithable code ${concept} "${request}"\n`,
      );
      continue;
    }
    const code = await writeCode(
      dir,
      io,
      concept,
      `${request}${args.intent ? ` (${String(args.intent)})` : ""}`,
      coder,
      // Only what goes on from here has to know that nothing came in between.
      onApplied && left ? { revision: left, left: leaves } : undefined,
    );
    if (code !== 0) return code;
  }
  return 0;
}

const buildLines = ({ adds, note, estimate }: BuildOffer): string[] => [
  ...(adds.length
    ? ["Building it also does this to the app:", ...adds.map((a) => `  - ${a}`)]
    : []),
  ...(note ? [note] : []),
  estimate,
];

/**
 * A plan's two choices in the terminal, each with its own yes: the part he can do, and building the
 * rest. --yes answers neither, since it says yes to a whole change, never to a half taken for one.
 */
async function takePlan(
  dir: string,
  io: Io,
  request: string,
  id: string,
  plan: Extract<Proposal, { kind: "plan" }>,
  base: string,
  flags: { yes: boolean; part?: boolean; build?: boolean },
): Promise<number> {
  const part = partOf(plan);
  const offer = buildOffer(dir, plan.work, request);
  io.out(planLines(plan, offer));
  const asks = !flags.yes && process.stdin.isTTY;
  let took = false;
  let now = base;
  if (part && (flags.part || (asks && (await confirm(io, "Do the part I can?", false)) === true))) {
    const shown = { ...part, usage: plan.usage };
    const status = await applyShown(dir, io, request, id, shown, base, flags.yes, (after) => {
      now = after;
    });
    // Not taken after all, or it failed: what is left of the plan is not gone on with.
    if (status !== 0 || now === base) return status;
    took = true;
  }
  // Asked of the app as it is now: the part may be what the rest builds on, and may be a build itself.
  const rest = took ? buildOffer(dir, plan.work, request) : offer;
  const told = offer && buildLines(offer).join("\n");
  const lines = rest && buildLines(rest).join("\n");
  if (lines && lines !== told) io.out(`${lines}\n`);
  if (rest && (flags.build || (asks && (await confirm(io, "Build the rest?", false)) === true))) {
    const back = await goBackFirst(dir, io, { yes: flags.yes });
    if (back !== true) {
      if (!took) proposalOutcome(dir, id, "declined");
      return back;
    }
    const built = await buildRest(dir, io, request, plan.work, now);
    if (!took) proposalOutcome(dir, id, built === 0 ? "applied" : "failed");
    return built;
  }
  if (flags.build && !rest) {
    if (!took) proposalOutcome(dir, id, "declined");
    io.err(
      `${coderRefusal(coderFromEnv(), dir) ?? "I don't know a way to build the rest in this app."}\n`,
    );
    return 1;
  }
  if (took) return 0;
  proposalOutcome(dir, id, "declined");
  if (!asks && (part || rest)) {
    const ways = [
      ...(part ? ["--part to do the part I can"] : []),
      ...(rest ? ["--build to build the rest"] : []),
    ];
    io.out(`Nothing was changed. Add ${ways.join(", or ")}.\n`);
  }
  // Nothing that can be done is an answer, as any "I can't" is. A part not taken in a script is
  // not, nor is a rest he did not manage.
  return plan.unsettled || (part && !asks) ? 1 : 0;
}

/**
 * `smithable ask "<request>"`: a model proposes the operations a request means; they are
 * shown in plain language and applied only after confirmation (ARCHITECTURE §9.4).
 */
export async function ask(
  dir: string,
  io: Io,
  request: string | undefined,
  flags: { yes: boolean; part?: boolean; build?: boolean },
): Promise<number> {
  if (!request) {
    io.err('ask needs a request, like: smithable ask "Customers should have a website"\n');
    return 2;
  }
  return askAnswered(dir, io, request, flags, []);
}

/** Asks for one of a question's options, by its number, or the person's own words; "" for none. */
async function choose(options: readonly string[]): Promise<string> {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question("Your answer, by its number or in your own words: ");
  prompt.close();
  return options[Number(answer.trim()) - 1] ?? answer.trim();
}

/** A request with the answers given to what was asked about it in this terminal (T3291). */
async function askAnswered(
  dir: string,
  io: Io,
  request: string,
  flags: { yes: boolean; part?: boolean; build?: boolean },
  answers: readonly AccessAnswer[],
): Promise<number> {
  const id = randomUUID();
  const base = projectRevision(dir);
  const proposal = await proposeFor(dir, io, request, id, {
    onCloser: () => io.out("Looking closer…\n"),
    answers,
  });
  if (!proposal) return 1;
  io.out(
    `${usageLine(proposal.usage, proposal.kind === "change" || proposal.kind === "answer" ? proposal.generator : undefined)}\n`,
  );
  if (proposal.kind === "plan") return takePlan(dir, io, request, id, proposal, base, flags);
  switch (proposal.kind) {
    case "failed":
      io.err(`${proposal.message}\n`);
      return 1;
    case "none":
      // The reason is said as Smith says it (A 163), with the nearest thing that can be done.
      io.out(`${proposal.reason}\n`);
      // Behavior that follows a change is a hook, which a coder can write (ARCHITECTURE §6.4).
      if (
        /\b(e-?mail|message|notif|remind|schedule|daily|when |after |whenever|send)/i.test(
          `${request} ${proposal.reason}`,
        )
      )
        io.out(
          `If it should happen after a record changes, or daily, that is a hook: smithable code hooks ${JSON.stringify(request)}\n`,
        );
      return 0;
    case "question": {
      const here = !flags.yes && process.stdin.isTTY;
      const lines = proposal.options.map((o, i) => `  ${here ? `${i + 1}.` : "-"} ${o}\n`).join("");
      io.out(`${proposal.question}\n${lines}`);
      if (!here) {
        // A yes to who sees what counts only for a question that was asked, so a script cannot say it.
        io.out(
          proposal.answers
            ? "Nothing was changed. To answer it, ask in a terminal without --yes, or in Studio.\n"
            : "Ask again with the details.\n",
        );
        return 0;
      }
      const option = await choose(proposal.options);
      if (!option) {
        io.out("Nothing was changed.\n");
        return 0;
      }
      const more = `${request} (${option})`;
      const said = answerTo(proposal, option);
      // The plan without what takes access away, for "No, keep it" (T4661).
      if (proposal.keep && said?.loss?.length === 0) {
        const kept: Extract<Proposal, { kind: "change" }> = {
          kind: "change",
          ...proposal.keep,
          usage: [],
          generator: "kept access",
        };
        return applyShown(dir, io, more, id, kept, base, flags.yes);
      }
      return askAnswered(dir, io, more, flags, said ? [...answers, said] : []);
    }
    case "answer":
      io.out(`${proposal.text}\n`);
      return 0;
    case "paused":
      io.err(`${pausedText(proposal.paused)}\n`);
      return 1;
    case "style":
      // Where it applies is the person's to say (smith-style-rules.md); the host command writes it.
      io.out(
        `${proposal.note ? `${proposal.note}\n` : ""}A style rule, for any page:\n${proposal.rule}\nWrite it with: smithable style add '<rule>' (add [data-page="…"] for one page).\n`,
      );
      return 0;
  }
  return applyShown(dir, io, request, id, proposal, base, flags.yes);
}
