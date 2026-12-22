import {
  type AuthIR,
  camel,
  type KeptMoment,
  type KeptRule,
  keptModel,
  type ModelIR,
  plural,
  readMoment,
  type SpecIR,
} from "@smithable/core";
import { accessTestSource } from "./access-test.js";

// The kept rules as a test run of their own (docs/design/keep-checking.md §4): one test per
// example, made again for each revision and written in a disposable copy of the app only. The app
// itself never has these files.

/** Where the run writes what it found when it has ended: a JSON list of core's KeptFound. */
export const KEPT_REPORT = "SMITHABLE_KEPT_REPORT";
/** The report of a run whose code tried to go out after the last example. */
export const KEPT_REACHED = '"outside"';
const REACHED =
  "the app's own code tried to reach something outside the app, which this check stops.";
export const KEPT_CONFIG = "kept.vitest.config.ts";
const TEST = "src/generated/kept.test.ts";
const GUARD = "src/generated/kept-guard.ts";

/** The files of a run, to be written into the copy; run with `vitest run --config kept.vitest.config.ts`. */
export function keptRunFiles(
  ir: SpecIR,
  auth: AuthIR,
  rules: readonly KeptRule[],
): { path: string; content: string }[] {
  const examples = rules.flatMap((rule) => {
    const model = ir.models.find((m) => m.name === keptModel(rule.about));
    return model
      ? rule.examples.flatMap((example, index) => {
          const moment = readMoment(example.at);
          return moment ? [exampleTest(model, rule, index, moment)] : [];
        })
      : [];
  });
  return [
    {
      path: TEST,
      content: accessTestSource(ir, auth, [], undefined, {
        imports: IMPORTS,
        tests: [HELPERS, ...examples],
      }),
    },
    { path: GUARD, content: GUARD_SOURCE },
    { path: KEPT_CONFIG, content: CONFIG },
  ];
}

/** One example: the record its date is on, placed around the real time, a place held by the person, and their cancel. */
function exampleTest(
  model: ModelIR,
  rule: KeptRule,
  index: number,
  { ref, field, minutes }: KeptMoment,
): string {
  const type = model.fields.find((f) => f.name === ref)?.type;
  const on = type?.kind === "relation" ? type.model : "";
  const holds = Object.fromEntries(
    Object.entries(model.capacity?.where ?? {}).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  // Who takes up a place, where the capacity says so (`where`).
  const counts = Object.entries(model.capacity?.where ?? {})
    .map(([k, v]) => ` && ${JSON.stringify(Array.isArray(v) ? v : [v])}.includes(r.${k} as never)`)
    .join("");
  const table = `schema.${camel(plural(model.name))}`;
  const name = JSON.stringify(rule.name);
  return `test(${JSON.stringify(`${rule.name} ${index}`)}, () =>
  tried(${name}, ${index}, async () => {
    const viewer = signedIn(${JSON.stringify(rule.as)});
    const on = insert${on}(stranger.id, { ${field}: new Date(Date.now() - ${minutes} * 60_000) });
    const row = insert${model.name}(viewer.id, { ...${JSON.stringify(holds)}, ${ref}Id: on.id });
    return cancelled({
      at: (on.${field} as Date).getTime() + ${minutes} * 60_000,
      remove: () => ${camel(model.name)}Data.remove(viewer, row.id),
      read: () => db.select().from(${table}).all().find((r) => r.id === row.id),
      held: () => db.select().from(${table}).all().filter((r) => r.${ref}Id === on.id${model.trash ? " && r.deletedAt === null" : ""}${counts}).length,
    });
  }),
);`;
}

const IMPORTS = `import { writeFileSync } from "node:fs";
import { afterAll, vi } from "vitest";
import { Conflict as Refused } from "#/kit/access";
import { setClockAt as holdClock, setClockOffset as releaseClock } from "#/kit/now";`;

const HELPERS = `type Found = { found: "allowed" | "refused" | "nothing" | "unclear"; says?: string };
const attempts = (globalThis as { keptAttempts?: string[] }).keptAttempts as string[];

const all: (Found & { rule: string; index: number })[] = [];
const reached: Found = { found: "unclear", says: ${JSON.stringify(REACHED)} };
/** Runs one example and keeps what it found, whatever happens in it. */
async function tried(rule: string, index: number, run: () => Promise<Found>) {
  let one: Found;
  try {
    one = await run();
  } catch {
    one = { found: "unclear", says: "the records to try it with could not be made." };
  }
  all.push({ rule, index, ...one });
}

// Written once, at the end: a run that is cut off has no report, and so no answer. What tried to go
// out counts for every example: something left running may belong to one before the one it ran in.
afterAll(async () => {
  await new Promise((done) => setTimeout(done, 100));
  writeFileSync(
    process.env.${KEPT_REPORT} as string,
    JSON.stringify(all.map(({ rule, index, ...one }) => ({ rule, index, ...(attempts.length ? reached : one) }))),
  );
});

/** The person cancels at that instant, by the app's clock and the computer's. What counts is what is stored. */
async function cancelled(place: {
  at: number;
  remove(): Promise<unknown>;
  read(): unknown;
  held(): number;
}): Promise<Found> {
  const was = place.read();
  if (!was) return { found: "unclear", says: "the records to try it with could not be made." };
  const before = JSON.stringify(was);
  let refusal: unknown;
  let said = false;
  vi.useFakeTimers({ toFake: ["Date"], now: place.at });
  holdClock(place.at);
  try {
    await place.remove();
    said = true;
  } catch (error) {
    refusal = error;
  } finally {
    vi.useRealTimers();
    releaseClock(0);
  }
  const after = place.read() as { deletedAt?: Date | null } | undefined;
  if (said) {
    const gone = !after || Boolean(after.deletedAt);
    return { found: gone && place.held() === 0 ? "allowed" : "nothing" };
  }
  if (!(refusal instanceof Refused) || refusal.message !== "cancel-closed")
    return { found: "unclear", says: "cancelling was refused for another reason than the deadline." };
  return JSON.stringify(after) === before
    ? { found: "refused" }
    : { found: "unclear", says: "cancelling was refused, and the record was changed all the same." };
}`;

const GUARD_SOURCE = `// Nothing goes out of a kept rule's run: a connection, a name asked for or another program started
// is refused, and the example that tried it says so.
import childProcess from "node:child_process";
import dgram from "node:dgram";
import dns from "node:dns";
import { writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import workers from "node:worker_threads";

const attempts: string[] = [];
(globalThis as { keptAttempts?: string[] }).keptAttempts = attempts;
const refused = (what: string) => {
  attempts.push(what);
  // A report already written says so instead: this may come after the last example.
  try {
    writeFileSync(process.env.${KEPT_REPORT} as string, ${JSON.stringify(KEPT_REACHED)});
  } catch {}
  return new Error("Nothing goes out while a kept rule is checked.");
};
const throws = (what: string) =>
  function () {
    throw refused(what);
  };

// Under http, https, fetch, tls and the mail client alike.
net.Socket.prototype.connect = function (this: net.Socket) {
  this.destroy(refused("connect"));
  return this;
} as never;
dgram.createSocket = throws("dgram") as never;
for (const name of ["bind", "connect", "send"] as const)
  (dgram.Socket.prototype as never as Record<string, unknown>)[name] = throws("dgram");
(childProcess.ChildProcess.prototype as never as Record<string, unknown>).spawn = throws("spawn");
for (const from of [dns, dns.promises, dns.Resolver.prototype, dns.promises.Resolver.prototype])
  for (const name of Object.getOwnPropertyNames(from))
    if (/^(lookup|resolve|reverse)/.test(name)) (from as never as Record<string, unknown>)[name] = throws(name);
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"] as const)
  (childProcess as never as Record<string, unknown>)[name] = throws(name);
workers.Worker = throws("worker") as never;
syncBuiltinESMExports();
`;

const CONFIG = `import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: ["${TEST}"],
    setupFiles: ["./${GUARD}"],
    env: { DATA_DIR: "data/kept" },
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
`;
