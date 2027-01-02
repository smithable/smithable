import { randomUUID } from "node:crypto";
import {
  type AccessAnswer,
  answerTo,
  PausedError,
  type Proposal,
  partOf,
  searchPhrases,
} from "@smithable/ai";
import {
  applyProposal,
  goBackFirst,
  proposalOutcome,
  proposeFor,
  providersFor,
  usageLine,
} from "./ask.js";
import { type BuildOffer, buildOffer, buildRest } from "./build-work.js";
import { logTokens } from "./context.js";
import type { Outcome } from "./op.js";
import { projectRevision } from "./project-revision.js";
import { heldOther, saysUnfit } from "./proposal-shown.js";
import { runtimeContinues } from "./runtime-preflight.js";
import { smithReportOffered } from "./smith-report.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { styleQuestion } from "./studio-routes-style.js";

type Plan = Extract<Proposal, { kind: "plan" }>;

/** A plan as the page gets it: no files, no steps of its own, and what building the rest takes. */
const planned = ({ usage: _usage, can, work, ...plan }: Plan, build: BuildOffer | undefined) => ({
  ...plan,
  ...(can ? { can: { ...can, files: undefined } } : {}),
  work: work.map(({ does, place }) => ({ does, place })),
  ...(build ? { build } : {}),
});

/**
 * The option the person chose for the question that is open, when the page names that very question
 * and sends its request with the option after it. Undefined for anything else, typed words too.
 */
function chosen(
  open: StudioContext["pending"]["standard"],
  request: string,
  answer: unknown,
): AccessAnswer | undefined {
  const { id, option } = (answer ?? {}) as { id?: unknown; option?: unknown };
  if (open?.proposal.kind !== "question" || open.id !== id) return undefined;
  return request === `${open.request} (${option})` ? answerTo(open.proposal, option) : undefined;
}

/** Smith's: a question's search phrases, a proposal, and applying it. True when one answered. */
export async function askRoutes(ctx: StudioContext, x: Exchange): Promise<boolean> {
  const { req, url, json, body } = x;
  const { dir, log, pending, proposalVerification, capture, changed } = ctx;
  if (url.pathname === "/api/ask/question") {
    const current = pending.standard;
    const proposal = current?.proposal;
    const open =
      current && (proposal?.kind === "question" || (proposal?.kind === "style" && !current.placed));
    if (req.method === "GET") {
      x.res.setHeader("Cache-Control", "no-store");
      if (!current || !open || !proposal) return json({});
      return json({
        request: current.request,
        question: {
          kind: "question",
          id: current.id,
          usage: usageLine(proposal.usage),
          ...(proposal.kind === "question"
            ? { question: proposal.question, options: proposal.options }
            : { ...styleQuestion(current.place ?? {}), style: true }),
        },
      });
    }
    if (req.method === "POST") {
      const { id } = await body();
      // A stale dismissal cannot remove a newer question or a placed style.
      if (open && current?.id === id && pending.standard === current) delete pending.standard;
      return json({ ok: true });
    }
  }
  // Search phrases for a question no rule answered (T755): the page searches the docs with them
  // beside the question. The cheapest model the AI policy allows; with none, the question alone.
  if (req.method === "POST" && url.pathname === "/api/docs-phrases") {
    const { text } = await body();
    const cheapest = providersFor(process.env, dir)[0];
    if (!cheapest || typeof text !== "string" || !text.trim()) return json({ phrases: [] });
    const usage: Parameters<typeof searchPhrases>[2] = [];
    const result = await searchPhrases(cheapest, text, usage).then(
      (phrases) => ({ phrases }),
      (error: unknown) => {
        if (!(error instanceof PausedError)) throw error;
        return { kind: "paused", paused: error.paused, id: randomUUID(), usage: usageLine(usage) };
      },
    );
    if (usage.length)
      logTokens(dir, { source: "docs-phrases", request: text.slice(0, 200), usage });
    return json(result);
  }
  if (req.method === "POST" && url.pathname === "/api/ask") {
    // A model proposes; nothing changes until the proposal is applied. The conversation so
    // far and the docs' parts the page found go with the request (A 152), each cut short.
    const { request, conversation, docs, scope, place, dictated, turn, rulesOnly, answer } =
      await body();
    const slot = scope === "reference-help" ? "referenceHelp" : "standard";
    const text = (value: unknown, max: number) =>
      typeof value === "string" ? value.slice(0, max) : undefined;
    const turns = (Array.isArray(conversation) ? conversation.slice(-6) : []).flatMap(
      (turn: { request?: unknown; reply?: unknown } | null) => {
        const [asked, reply] = [text(turn?.request, 500), text(turn?.reply, 500)];
        return asked !== undefined && reply !== undefined ? [{ request: asked, reply }] : [];
      },
    );
    // At most five (a question's, T844 D), each with its search score when it is a number.
    const parts = (Array.isArray(docs) ? docs.slice(0, 5) : []).flatMap(
      (part: { title?: unknown; url?: unknown; text?: unknown; score?: unknown } | null) => {
        const [title, at, words] = [
          text(part?.title, 200),
          text(part?.url, 300),
          text(part?.text, 3000),
        ];
        const score =
          typeof part?.score === "number" && Number.isFinite(part.score) ? part.score : undefined;
        return title && at && words
          ? [{ title, url: at, text: words, ...(score === undefined ? {} : { score }) }]
          : [];
      },
    );
    const quiet = { out: () => {}, err: (t: string) => log(t) };
    const previous = pending[slot];
    const id = randomUUID();
    const said = chosen(previous, String(request), answer);
    // The answers so far go on with the next one, and with the same request sent once more (after
    // a model that did not answer). More words may take one back, so then it is asked again.
    const answers = said
      ? [...(previous?.answers ?? []), said]
      : previous && previous.request === String(request)
        ? (previous.answers ?? [])
        : [];
    // "No, keep it" to a question about access the plan took away: that plan without those
    // steps, kept with the question, and no second model call (T4661).
    const kept =
      previous?.proposal?.kind === "question" && said?.loss?.length === 0
        ? previous.proposal.keep
        : undefined;
    // The revision the plan is made against, taken before it is made: an edit while the model
    // answers moves it, and Apply then checks the plan again (change-verified.md §4.1).
    const asked = kept ? previous?.base : projectRevision(dir);
    // The rules alone, before the page asks a model for search phrases: when they do not settle it
    // the page is told so and asks again with the docs' parts. Nothing has changed until then.
    const ruled =
      rulesOnly === true && !kept
        ? await proposeFor(dir, quiet, String(request ?? ""), id, { rulesOnly: true, answers })
        : undefined;
    if (rulesOnly === true && !kept && !ruled) return json({ kind: "unsettled" });
    // A proposal shown and never applied was declined.
    if (previous) proposalOutcome(dir, previous.id, "declined");
    // A page that is closed while its change waits for another's turn starts nothing.
    const gone = new AbortController();
    x.res.on("close", () => gone.abort());
    const proposal: Proposal | undefined = kept
      ? { kind: "change", ...kept, usage: [], generator: "kept access" }
      : (ruled ??
        (await proposeFor(dir, quiet, String(request ?? ""), id, {
          conversation: turns,
          docs: parts,
          answers,
          dictated: dictated === true,
          gone: gone.signal,
          onCloser: () => {
            if (typeof turn === "string") ctx.lookingCloser?.(turn.slice(0, 60));
          },
        })));
    const steps =
      proposal?.kind === "change"
        ? proposal.operations
        : proposal?.kind === "question"
          ? proposal.keep?.operations
          : undefined;
    const before = steps ? proposalVerification(steps) : undefined;
    // A kept plan was made when the question was asked: its base is that one's.
    const base = steps || proposal?.kind === "plan" ? asked : undefined;
    pending[slot] = proposal
      ? {
          id,
          request: String(request),
          proposal,
          ...(answers.length ? { answers } : {}),
          ...(base ? { base } : {}),
          ...(before?.held ? { held: before.held } : {}),
          ...(before?.failed ? { unseen: true as const } : {}),
        }
      : undefined;
    if (!proposal)
      return json({
        kind: "failed",
        reason: "spec-errors",
        message: "The spec has errors.",
        usage: "",
        id,
      });
    if (proposal.kind === "failed") {
      // The pending proposal keeps the diagnostic for its report, away from the conversation.
      return json({
        kind: proposal.kind,
        reason: proposal.reason,
        message: proposal.reason === "no-model" ? proposal.message : "",
        ...(proposal.reason === "not-applied" && proposal.plain ? { plain: proposal.plain } : {}),
        id,
        usage: usageLine(proposal.usage),
        ...(smithReportOffered(proposal) ? { report: "offer" } : {}),
      });
    }
    if (proposal.kind === "style") {
      // Where it applies is asked each time, never guessed (smith-style-rules.md); the answer
      // places the rule (/api/style/place).
      const asked = (place ?? {}) as { page?: unknown; section?: unknown };
      const at = {
        ...(typeof asked.page === "string" ? { page: asked.page.slice(0, 100) } : {}),
        ...(typeof asked.section === "string" ? { section: asked.section.slice(0, 100) } : {}),
      };
      pending[slot] = { id, request: String(request), proposal, place: at };
      return json({
        kind: "question",
        ...styleQuestion(at),
        style: true,
        id,
        usage: usageLine(proposal.usage),
      });
    }
    const { usage, ...all } = proposal;
    // The kept plan and what each option stands for stay here, for the answer; the page needs the
    // question alone.
    const {
      keep: _keep,
      answers: _answers,
      ...rest
    } = all as typeof all & { keep?: unknown; answers?: unknown };
    return json({
      ...rest,
      id,
      ...(smithReportOffered(proposal) ? { report: "offer" } : {}),
      ...(before?.verification && proposal.kind === "change"
        ? { verification: before.verification }
        : {}),
      ...(rest.kind === "change" ? { files: undefined } : {}),
      ...(proposal.kind === "plan"
        ? planned(proposal, buildOffer(dir, proposal.work, String(request)))
        : {}),
      usage: usageLine(usage, rest.kind === "change" ? rest.generator : undefined),
    });
  }
  // "Do the part I can" (honest-plan.md §3): the plan's part as the ordinary change it is, with its
  // consequences and an Apply of its own. Bound to the plan by its id: an older one starts nothing.
  // This route only selects already checked operations from a plan. It never asks a model.
  if (req.method === "POST" && url.pathname === "/api/ask/part") {
    const { id, scope } = await body();
    const slot = scope === "reference-help" ? "referenceHelp" : "standard";
    const current = pending[slot];
    const part =
      current?.id === id && current?.proposal.kind === "plan"
        ? partOf(current.proposal)
        : undefined;
    if (!current || !part)
      return json({
        kind: "failed",
        reason: "not-applied",
        message: "That plan is no longer the latest one; ask again.",
        plain: "That plan is no longer the latest one. Ask again for the change.",
        usage: "",
        id,
      });
    const usage = current.proposal.usage;
    const { verification, held, failed: unseen } = proposalVerification(part.operations);
    // The plan's own base stays: an app that changed since is found at Apply, and asked again.
    pending[slot] = {
      ...current,
      ...(held ? { held } : {}),
      ...(unseen ? { unseen } : {}),
      proposal: { ...part, usage },
      ...(current.proposal.kind === "plan" ? { plan: current.proposal } : {}),
    };
    return json({
      ...part,
      files: undefined,
      id,
      ...(verification ? { verification } : {}),
      usage: usageLine(usage),
    });
  }
  // "Build the rest" (honest-plan.md §3): a yes of its own, bound to the plan by its id.
  if (req.method === "POST" && url.pathname === "/api/ask/build") {
    const { id, scope } = await body();
    const slot = scope === "reference-help" ? "referenceHelp" : "standard";
    const current = pending[slot];
    const plan = current?.id === id && current?.proposal.kind === "plan" ? current.proposal : null;
    if (!current?.base || !plan)
      return json({
        ok: false,
        output: "That plan is no longer the latest one; ask again.",
      });
    // Taken at once: a second press builds nothing.
    delete pending[slot];
    const { base } = current;
    // It takes minutes, longer than some browsers wait for a silent answer: a space now and then,
    // which JSON lets stand before the answer, keeps it coming.
    x.res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    const packages = ctx.installed();
    const outcome: Outcome = {};
    const { runtimeChecking, runtimeProgress } = ctx;
    const alive = setInterval(() => x.res.write(" "), 20_000);
    let ok = false;
    // What it took, or why it was not made: not the lines about files a terminal wants.
    let output = "";
    try {
      const built = await capture(async (io) => {
        const back = await goBackFirst(dir, io, { outcome, cutOffApart: true });
        if (back !== true) return back;
        const err = (line: string) => {
          output += line;
          io.err(line);
        };
        const onBuilt = (took: string) => {
          output = took;
        };
        return buildRest(dir, { ...io, err }, current.request, plan.work, base, {
          onBuilt,
          update: { outcome, runtimeChecking, runtimeProgress },
        });
      });
      ok = built.ok;
      output = output.trim() || built.output;
    } catch (error) {
      output = error instanceof Error ? error.message : String(error);
    } finally {
      clearInterval(alive);
    }
    // Asked about an interrupted change first: nothing was built, and the plan stays.
    if (outcome.cutOff) {
      if (!pending[slot]) pending[slot] = current;
      x.res.end(JSON.stringify({ ok, output, cutOff: outcome.cutOff }));
      return true;
    }
    proposalOutcome(dir, current.id, ok ? "applied" : "failed");
    // An update made first is there also when the build itself stopped.
    if (outcome.runtime) ctx.restored(packages);
    else if (ok) changed({ description: output });
    const failed: Proposal = {
      kind: "failed",
      message: output,
      building: plan.work.map(({ place }) => place),
      usage: plan.usage,
    };
    // Kept for its report, unless something else was asked meanwhile.
    if (!ok && !pending[slot])
      pending[slot] = { id: current.id, request: current.request, proposal: failed };
    x.res.end(
      JSON.stringify({
        ok,
        output,
        ...(outcome.recovered ? { recovered: outcome.recovered } : {}),
        ...(!ok && smithReportOffered(failed) ? { report: "offer" } : {}),
      }),
    );
    return true;
  }
  if (req.method === "POST" && url.pathname === "/api/ask/apply") {
    // The id must still be the latest proposal for the requesting surface.
    const { id, scope, again } = await body();
    const slot = scope === "reference-help" ? "referenceHelp" : "standard";
    const current = pending[slot];
    const confirmed = current?.id === id ? current : undefined;
    if (confirmed) delete pending[slot];
    if (confirmed?.proposal.kind !== "change")
      return json({
        ok: false,
        output: "That proposal is no longer the latest one; describe the change again.",
      });
    const proposal = confirmed.proposal;
    // A plan is not applied as it was shown (change-verified.md §4.1) when its base moved, or when it
    // takes something away and the records changed: worked out again on the app as it is now, and
    // asked again. Each question has a name of its own, so a second press on the one before it
    // answers nothing.
    const now = proposalVerification(proposal.operations);
    if (now.failed) {
      pending[slot] = confirmed;
      return json({
        ok: false,
        retry: true,
        output:
          "What this takes away could not be worked out, so nothing was changed. Try again in a moment.",
      });
    }
    if (now.unfit) {
      proposalOutcome(dir, confirmed.id, "failed");
      return json({ ok: false, output: saysUnfit(now.unfit) });
    }
    const moved =
      !!confirmed.base &&
      confirmed.base !== projectRevision(dir) &&
      !runtimeContinues(dir, confirmed.base);
    const what = moved
      ? "The app changed since this was proposed."
      : confirmed.unseen
        ? "What this does could not be worked out when it was proposed."
        : heldOther(confirmed.held, now)
          ? "Records in the app changed since this was proposed."
          : confirmed.again !== again
            ? "This was asked again meanwhile."
            : undefined;
    if (what) {
      const next = randomUUID();
      const { held: _held, unseen: _unseen, ...rest } = confirmed;
      pending[slot] = {
        ...rest,
        ...(confirmed.base ? { base: now.base } : {}),
        ...(now.held ? { held: now.held } : {}),
        again: next,
      };
      return json({
        ok: false,
        stale: true,
        again: next,
        why: what,
        output: `${what} Here is what it does now; apply again if you still want it.`,
        ...(now.verification ? { verification: now.verification } : {}),
      });
    }
    const packages = ctx.installed();
    const outcome: Outcome = {};
    let after: string | undefined;
    const result = await capture((io) =>
      applyProposal(dir, io, confirmed.request, proposal, confirmed.base, {
        onApplied: (revision) => {
          after = revision;
        },
        outcome,
        cutOffApart: true,
        runtimeChecking: ctx.runtimeChecking,
        runtimeProgress: ctx.runtimeProgress,
      }),
    );
    // Asked about an interrupted change first: nothing was tried, and the proposal stays.
    const asks = !result.ok && outcome.cutOff !== undefined;
    const retry =
      asks ||
      (!result.ok && (outcome.runtimeFailed || outcome.runtime?.revision === projectRevision(dir)));
    if (retry && !pending[slot]) pending[slot] = confirmed;
    if (!asks) proposalOutcome(dir, confirmed.id, result.ok ? "applied" : "failed");
    if (outcome.runtime) ctx.restored(packages);
    else if (result.ok) changed({ description: result.output });
    // The part is in: what is left of its plan can be built now, on the app the part left. One that
    // something else has changed since then ends the plan.
    let rest: Record<string, unknown> | undefined;
    const build =
      result.ok && confirmed.plan && !pending[slot] && after === projectRevision(dir)
        ? buildOffer(dir, confirmed.plan.work, confirmed.request)
        : undefined;
    if (build && confirmed.plan) {
      const { can: _done, ...left } = confirmed.plan;
      const next = randomUUID();
      pending[slot] = {
        id: next,
        request: confirmed.request,
        proposal: left,
        base: after,
      };
      rest = {
        ...planned(left, build),
        id: next,
        usage: "",
        ...(smithReportOffered(left) ? { report: "offer" } : {}),
      };
    }
    return json({
      ...result,
      ...(rest ? { rest } : {}),
      ...(result.ok && outcome.testing ? { testing: outcome.testing } : {}),
      ...(outcome.runtime ? { runtime: outcome.runtime } : {}),
      ...(outcome.plain ? { plain: outcome.plain } : {}),
      ...(outcome.cutOff ? { cutOff: outcome.cutOff } : {}),
      ...(outcome.recovered ? { recovered: outcome.recovered } : {}),
      ...(retry ? { retry } : {}),
      ...(!result.ok && outcome.updateNeeded ? { updateNeeded: true } : {}),
      ...(!result.ok && outcome.updateAsks ? { updateAsks: outcome.updateAsks } : {}),
    });
  }
  return false;
}
