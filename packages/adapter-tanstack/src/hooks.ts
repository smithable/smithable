// Part of the TanStack adapter's generator (generate.ts): the hook points of a generated app
// (ARCHITECTURE §6.3). After a record is created, changed or deleted, and once a day, the app
// calls what src/custom/hooks.ts (and a plugin's hooks file) put there: the one place for
// "when this happens, do that", so behavior needs no new construct in the spec.
import type { SpecIR, SpecPlugin } from "@smithable/core";
import { HEADER, names, type Texts } from "./shared.js";

/** Plugins that emit a hooks file in their folder, which the generated hooks import. */
export function pluginsWithHooks(ir: SpecIR, plugins: readonly SpecPlugin[] = []): SpecPlugin[] {
  return plugins.filter((plugin) => {
    const value = ir.extensions?.[plugin.key];
    if (value === undefined || !plugin.generate) return false;
    return plugin
      .generate(value, ir)
      .some((f) => f.path === `src/generated/plugins/${plugin.key}/hooks.ts`);
  });
}

/** src/generated/hooks.ts: the hook types, one per model's row, and what runs them. */
export function hooksModule(ir: SpecIR, t: Texts, plugins: readonly SpecPlugin[] = []): string {
  const models = ir.models.map((m) => ({ model: m, n: names(m, t) }));
  // Named by position: a key ("a-b" beside "a_b", "9x", "custom") can clash or be no name at all.
  const withHooks = pluginsWithHooks(ir, plugins).map((p, i) => ({
    key: p.key,
    name: `plugin${i + 1}`,
  }));
  return `${HEADER}// Where the app reacts to changes: after a record is created, changed or deleted, and once a
// day. Your reactions go in src/custom/hooks.ts (send an email, update another record, call a
// service); a plugin's in its own hooks file. A hook runs on the server, in the request that
// made the change and with the viewer who made it, after the change is saved; a hook that
// throws fails that request, though the others still run. Daily jobs run in production, once a
// day whatever restarts there are between, as the app itself.
import type * as schema from "#/db/schema";
import type { Viewer } from "#/kit/access";
import { asApp, asCaller, type Caller } from "#/kit/caller.server";
import { log } from "#/kit/log.server";
import { daily, nextDue } from "#/kit/next-due.server";
import * as custom from "#/custom/hooks";
${withHooks.map((p) => `import * as ${p.name} from "./plugins/${p.key}/hooks";`).join("\n")}${withHooks.length ? "\n" : ""}
export type Hook<Row> = (row: Row, viewer: Caller | null) => void | Promise<void>;

/** Each model's record as it is stored. */
export interface Rows {
${models.map(({ model, n }) => `  ${model.name}: typeof ${n.table}.$inferSelect;`).join("\n")}
}

export interface Hooks {
  /** After a record is created, by model. */
  afterCreate?: { [M in keyof Rows]?: Hook<Rows[M]> };
  /** After a record is changed, with its new values. */
  afterUpdate?: { [M in keyof Rows]?: Hook<Rows[M]> };
  /** After a record is deleted; only its id is left. */
  afterDelete?: { [M in keyof Rows]?: Hook<{ id: number }> };
  /** Once a day, as the app itself: it may read and change every record, and owns none. */
  daily?: ((caller: Caller) => void | Promise<void>)[];
}

// Read when a hook runs, not when this module loads: custom code may import the data functions,
// which import this file.
const sources = (): Hooks[] => [custom.hooks${withHooks.map((p) => `, ${p.name}.hooks`).join("")}];

/**
 * Errors a hook threw after its change was committed: the change stands, so a caller that must
 * not do it twice (an incoming call's id, T2187) keeps it as done.
 */
const afterCommit = new WeakMap<object, unknown>();

/**
 * The id of the record a hook failed after, when this error is one (Astra on #1595): taken once,
 * so an error object a hook throws again on a later call is not read as that call's.
 */
export function committed(error: unknown): { id: unknown } | undefined {
  if (error === null || typeof error !== "object" || !afterCommit.has(error)) return undefined;
  const id = afterCommit.get(error);
  afterCommit.delete(error);
  return { id };
}

/**
 * Runs what follows a change to the record: each source's hook, also after another one failed.
 * The first failure is then thrown, marked as one that came after the change was saved.
 */
async function follow(id: unknown, viewer: Viewer | null, run: (source: Hooks, caller: Caller | null) => void | Promise<void>): Promise<void> {
  let failed: { error: unknown } | undefined;
  await asCaller(viewer, async (caller) => {
    for (const source of sources())
      try {
        await run(source, caller);
      } catch (error) {
        failed ??= { error };
      }
  });
  if (!failed) return;
  const { error } = failed;
  // A hook may throw anything. What is not an object, or an object another call already marked
  // (one error thrown by overlapping calls), is wrapped: each failure carries its own mark. The
  // wrapper's message is fixed, so a thrown string is never shown to a caller (Astra on #1595).
  const thrown =
    error !== null && typeof error === "object" && !afterCommit.has(error)
      ? error
      : new Error("The change was saved, but what follows it failed.", { cause: error });
  afterCommit.set(thrown, id);
  throw thrown;
}

export async function afterChange<M extends keyof Rows>(
  event: "afterCreate" | "afterUpdate",
  model: M,
  row: Rows[M],
  viewer: Viewer | null,
): Promise<void> {
  // The id is taken before any hook runs: a hook cannot change which record the mark names.
  await follow((row as { id?: unknown }).id, viewer, (source, caller) => {
    // One model's hook at a time: TypeScript cannot narrow the lookup by a generic key.
    const hook = source[event]?.[model] as Hook<Rows[M]> | undefined;
    return hook?.(row, caller);
  });
}

export async function afterDelete<M extends keyof Rows>(
  model: M,
  id: number,
  viewer: Viewer | null,
): Promise<void> {
  await follow(id, viewer, (source, caller) => {
    const hook = source.afterDelete?.[model] as Hook<{ id: number }> | undefined;
    return hook?.({ id }, caller);
  });
}

/** Every daily job, in order; a failing one is reported and the rest still run. */
export async function runDaily(): Promise<void> {
  for (const source of sources())
    for (const job of source.daily ?? []) {
      try {
        await asApp("daily", async (caller) => job(caller));
      } catch (error) {
        log.error("A daily job failed", { error }, "daily.job");
      }
    }
}

// In production, once a day, the first time a day after the app first ran with a daily job. Looked at a
// minute after the server starts, so a job whose time passed while the app was down runs then. The
// timer never keeps the process alive by itself, so the server still stops when asked to.
if (import.meta.env.SSR && import.meta.env.PROD) {
  const look = async () => {
    if (!sources().some((source) => source.daily?.length)) return nextDue("daily", undefined);
    let next = Date.now() + 60 * 60 * 1000;
    try {
      next = await daily(runDaily);
    } catch (error) {
      log.error("The daily jobs could not be looked at", { error }, "daily.look");
    }
    nextDue("daily", next);
    setTimeout(look, Math.max(next - Date.now(), 1000)).unref();
  };
  nextDue("daily", "starting");
  setTimeout(look, 60_000).unref();
}
`;
}

/** src/custom/hooks.ts, created once: where the project's reactions go. */
export function hooksStub(): string {
  return `// What happens after records change, and once a day: send an email, update another record,
// call a service. Smithable created this file once and never changes it. The types come from
// src/generated/hooks.ts, so a renamed model or field shows up here as a type error.
// A hook runs on the server after the change is saved, with the viewer who made it. Read and
// change other records with the functions in #/generated/use/<model>.server, which keep the
// access rules; pass them the caller the hook is given. Send mail with tellMail from
// #/kit/tell.server, which an app has once smithable.yml has an entry under outgoing (a
// visitor's request mails a role's name, not an address); without one, with sendMail from
// #/kit/mail. Without SMTP settings in the environment, mails go to data/mail/outbox. A hook
// that throws fails the request that made the change.
import type { Hooks } from "#/generated/hooks";

export const hooks: Hooks = {
  // afterCreate: {
  //   Order: async (order, viewer) => {
  //     await tellMail("sales@example.com", "New order " + order.id, "…");
  //   },
  // },
  // daily: [async () => { /* e.g. remind about overdue invoices */ }],
};
`;
}
