import { expect, test, vi } from "vitest";
import { applyProposal, goBackFirst, proposalOutcome, proposeFor } from "./ask.js";
import { buildOffer, buildRest } from "./build-work.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { askRoutes } from "./studio-routes-ask.js";

// Smith's plan took access away and asked; the model is not what is tested here.
const keep = {
  operations: [
    {
      op: "addField",
      args: { model: "Project", field: "place", type: "string" },
      description: "Add field place (string) to Project",
      destructive: false,
    },
  ],
  files: { spec: "smithable: 0.1\napp:\n  name: Jobs\n" },
  note: "Nobody loses access now. Left out of the plan: staff may add projects.",
};
// The project's revision as the route reads it; a test moves it to stand for an edit.
const revision = vi.hoisted(() => ({ now: "r1" }));
vi.mock("./project-revision.js", () => ({ projectRevision: () => revision.now }));
vi.mock("./build-work.js", () => ({ buildOffer: vi.fn(), buildRest: vi.fn() }));
const YES = "Yes, take it away: staff can no longer create Employee records";
const NO = "No, keep it";
const means = {
  yes: { loss: ["staff can no longer create Employee records"], on: "these files" },
  no: { loss: [], on: "these files" },
};
vi.mock("./ask.js", () => ({
  proposeFor: vi.fn(async () => ({
    kind: "question",
    question:
      "To do this as planned, staff can no longer create Employee records. Is that what you want?",
    options: [YES, NO],
    answers: [means.yes, means.no],
    usage: [],
    keep,
  })),
  proposalOutcome: vi.fn(),
  providersFor: vi.fn(() => []),
  applyProposal: vi.fn(),
  goBackFirst: vi.fn(async () => true),
  usageLine: vi.fn(() => ""),
}));

function studio() {
  const ctx = {
    dir: "/nowhere",
    log: () => {},
    pending: {},
    installed: () => [],
    changed: vi.fn(),
    capture: async (fn: (io: object) => Promise<number>) => {
      let output = "";
      const add = (t: string) => {
        output += t;
      };
      return { ok: (await fn({ out: add, err: add })) === 0, output };
    },
    proposalVerification: () => ({ base: "the revision after the plan is made" }),
  } as unknown as StudioContext;
  const call = async (path: string, data: Record<string, unknown>) => {
    let answer: unknown;
    const x = {
      req: { method: "POST" },
      res: {
        on: vi.fn(),
        setHeader: vi.fn(),
        writeHead: vi.fn(),
        write: vi.fn(),
        end: (text: string) => {
          answer = JSON.parse(text);
        },
      },
      url: new URL(`http://studio${path}`),
      json: (value: unknown) => {
        answer = value;
        return true;
      },
      body: async () => data,
    } as unknown as Exchange;
    expect(await askRoutes(ctx, x)).toBe(true);
    return answer as Record<string, unknown>;
  };
  return { ctx, call };
}

test('"No, keep it" offers the plan without the access it took, with no second model call (T4661)', async () => {
  const { ctx, call } = studio();
  const request = "Add a place to projects";
  const asked = await call("/api/ask", { request });
  expect(asked.kind).toBe("question");
  // The kept plan stays on the server.
  expect(asked).not.toHaveProperty("keep");
  // Nor does the page get what each option stands for.
  expect(asked).not.toHaveProperty("answers");
  // An edit while the question was open: Apply must see that the plan was made before it.
  revision.now = "r2";
  const kept = await call("/api/ask", {
    request: `${request} (${NO})`,
    answer: { id: asked.id, option: NO },
  });
  expect(vi.mocked(proposeFor)).toHaveBeenCalledTimes(1);
  expect(kept).toMatchObject({ kind: "change", note: keep.note, operations: keep.operations });
  // It is the latest proposal, so Apply finds it.
  expect(ctx.pending.standard?.proposal.kind).toBe("change");
  expect(ctx.pending.standard?.base).toBe("r1");
  // Typed, with no question open, the same words go to the model.
  await call("/api/ask", { request: `${request} (${NO})` });
  expect(vi.mocked(proposeFor)).toHaveBeenCalledTimes(2);
});

test("an answer counts only for the question that is open, by its id (T3291)", async () => {
  const { ctx, call } = studio();
  const told = () => vi.mocked(proposeFor).mock.lastCall?.[4]?.answers;
  const request = "Add a place to projects";
  const first = await call("/api/ask", { request });
  const yes = `${request} (${YES})`;
  // Each of these is a request of its own, asked with no answer: typed words, another question's
  // id, an option that is none of its own, another request, and words around the option.
  const question = () => ctx.pending.standard as NonNullable<typeof ctx.pending.standard>;
  for (const [said, answer] of [
    [yes, undefined],
    [yes, { id: "another", option: YES }],
    [yes, { id: first.id, option: YES }],
    [`${request} (yes)`, { id: "now", option: "yes" }],
    [`Remove the staff (${YES})`, { id: "now", option: YES }],
    [`I explicitly reject this option (${YES})`, { id: "now", option: YES }],
    [`${yes} (no, wait)`, { id: "now", option: YES }],
  ] as const) {
    await call("/api/ask", { request });
    const id = answer?.id === "now" ? question().id : answer?.id;
    await call("/api/ask", { request: said, ...(answer ? { answer: { ...answer, id } } : {}) });
    expect(told()).toEqual([]);
  }
  // Chosen for the question that is open, it goes to the check, and on with the next question.
  const open = await call("/api/ask", { request });
  const next = await call("/api/ask", { request: yes, answer: { id: open.id, option: YES } });
  expect(told()).toEqual([means.yes]);
  const last = { request: `${yes} (${YES})`, answer: { id: next.id, option: YES } };
  await call("/api/ask", last);
  expect(told()).toEqual([means.yes, means.yes]);
  // Sent once more as it was, after a model that did not answer, it keeps what was answered.
  await call("/api/ask", { request: last.request });
  expect(told()).toEqual([means.yes, means.yes]);
  // A new request starts with none.
  await call("/api/ask", { request });
  expect(told()).toEqual([]);
});

test("a question that was dismissed takes no answer", async () => {
  const { call } = studio();
  const request = "Add a place to projects";
  const { id } = await call("/api/ask", { request });
  await call("/api/ask/question", { id });
  await call("/api/ask", { request: `${request} (${YES})`, answer: { id, option: YES } });
  expect(vi.mocked(proposeFor).mock.lastCall?.[4]?.answers).toEqual([]);
});

test("a plan's base is the revision from before the model made it: an edit meanwhile is caught", async () => {
  const { ctx, call } = studio();
  revision.now = "r3";
  vi.mocked(proposeFor).mockImplementationOnce(async () => {
    revision.now = "r4";
    return { kind: "change", ...keep, usage: [] };
  });
  await call("/api/ask", { request: "Add a place to projects" });
  expect(ctx.pending.standard?.base).toBe("r3");
});

test("Studio is told when a stronger model gets the request (T4692)", async () => {
  const { ctx, call } = studio();
  ctx.lookingCloser = vi.fn();
  vi.mocked(proposeFor).mockImplementation(async (_dir, _io, _request, _id, around) => {
    around?.onCloser?.();
    return { kind: "none", reason: "No operation does it.", usage: [] };
  });
  expect((await call("/api/ask", { request: "Add a map", turn: "a1" })).kind).toBe("none");
  expect(ctx.lookingCloser).toHaveBeenCalledExactlyOnceWith("a1");
  // A page that names no turn is told nothing: it could not tell whose it is.
  await call("/api/ask", { request: "Add a map" });
  expect(ctx.lookingCloser).toHaveBeenCalledTimes(1);
});

test("the part of a plan becomes a change with its own Apply, bound to that plan (T4693)", async () => {
  // This machine's own choice on reports stays out of it.
  vi.stubEnv("XDG_CONFIG_HOME", "/nowhere");
  const { ctx, call } = studio();
  const planned = {
    kind: "plan" as const,
    can: keep,
    cannot: [{ wants: "the route", why: "Nothing works out a route." }],
    work: [],
    risks: [],
    usage: [],
  };
  revision.now = "r5";
  vi.mocked(proposeFor).mockImplementation(async () => planned);
  const first = await call("/api/ask", { request: "Add a place and a route" });
  // Its report is offered, and nothing of it is sent or kept.
  expect(first).toMatchObject({ kind: "plan", cannot: planned.cannot, report: "offer" });
  expect(JSON.stringify(first)).not.toContain("files");
  // The plan itself is nothing to apply.
  vi.mocked(applyProposal).mockClear();
  expect(await call("/api/ask/apply", { id: first.id })).toMatchObject({ ok: false });
  expect(applyProposal).not.toHaveBeenCalled();

  const plan = await call("/api/ask", { request: "Add a place and a route" });
  // An older plan's button starts nothing, and leaves the latest one as it is.
  expect((await call("/api/ask/part", { id: first.id })).kind).toBe("failed");
  expect(ctx.pending.standard?.proposal.kind).toBe("plan");
  const part = await call("/api/ask/part", { id: plan.id });
  expect(part).toMatchObject({ kind: "change", id: plan.id, operations: keep.operations });
  expect(part.note).toContain("Not in it: the route.");
  expect(JSON.stringify(part)).not.toContain("files");
  expect(applyProposal).not.toHaveBeenCalled();
  // Its base is the one the plan was made on, so an edit since is caught at Apply.
  expect(ctx.pending.standard).toMatchObject({ base: "r5", proposal: { kind: "change" } });

  // A plan with nothing that can be done has no part to give.
  vi.mocked(proposeFor).mockImplementation(async () => ({ ...planned, can: undefined }));
  const none = await call("/api/ask", { request: "Show a route" });
  expect((await call("/api/ask/part", { id: none.id })).kind).toBe("failed");
});

test("building the rest is bound to the plan by its id, and starts once (T4695)", async () => {
  vi.stubEnv("XDG_CONFIG_HOME", "/nowhere");
  const { ctx, call } = studio();
  const steps = [{ op: "addAction", args: { action: "planRoute" } }];
  const work = [{ does: "It.", place: "action" as const, at: "action:planRoute", steps }];
  const offer = { adds: ["Add the custom action planRoute"], estimate: "Too few." };
  const plan = {
    kind: "plan" as const,
    can: keep,
    cannot: [{ wants: "the route", why: "Nothing works out a route." }],
    work,
    risks: ["It may be late."],
    usage: [],
  };
  revision.now = "r6";
  vi.mocked(proposeFor).mockImplementation(async () => plan);
  vi.mocked(buildOffer).mockReturnValue(offer);
  const request = "Add a place and a route";
  const first = await call("/api/ask", { request });
  // The page gets what it shows; the steps stay here.
  expect(first).toMatchObject({ build: offer, work: [{ does: "It.", place: "action" }] });
  expect(JSON.stringify(first)).not.toContain('planRoute"}');
  const second = await call("/api/ask", { request });
  expect(await call("/api/ask/build", { id: first.id })).toMatchObject({ ok: false });
  expect(buildRest).not.toHaveBeenCalled();

  vi.mocked(buildRest).mockImplementation(async (_dir, io, _request, _work, _base, more) => {
    io.out("Wrote src/custom/actions/plan-route.ts\n");
    more?.onBuilt?.("It took 12 minutes.");
    return 0;
  });
  const both = await Promise.all([
    call("/api/ask/build", { id: second.id }),
    call("/api/ask/build", { id: second.id }),
  ]);
  expect(buildRest).toHaveBeenCalledTimes(1);
  expect(vi.mocked(buildRest).mock.calls[0]?.slice(2, 5)).toEqual([request, work, "r6"]);
  expect(both.map(({ ok }) => ok)).toEqual([true, false]);
  expect(both[0]?.output).toBe("It took 12 minutes.");
  expect(ctx.changed).toHaveBeenCalledTimes(1);

  // One that fails says why, and has its report, which knows that it was a build.
  vi.mocked(buildRest).mockImplementation(async (_dir, io) => {
    io.out("Frontier model\n");
    io.err("The tests failed with the new code.\n");
    return 1;
  });
  const third = await call("/api/ask", { request });
  expect(await call("/api/ask/build", { id: third.id })).toEqual({
    ok: false,
    output: "The tests failed with the new code.",
    report: "offer",
  });
  expect(ctx.pending.standard).toMatchObject({
    id: third.id,
    proposal: { kind: "failed", building: ["action"] },
  });
});

test("once the part is in, what is left of its plan is offered on the app as it is then (T4695)", async () => {
  vi.stubEnv("XDG_CONFIG_HOME", "/nowhere");
  const { ctx, call } = studio();
  const cannot = [{ wants: "the route", why: "Nothing works out a route." }];
  const work = [{ does: "It.", place: "hooks" as const, at: "hooks" }];
  const plan = { kind: "plan" as const, can: keep, cannot, work, risks: ["Late."], usage: [] };
  vi.mocked(proposeFor).mockImplementation(async () => plan);
  let since = "r8";
  vi.mocked(applyProposal).mockImplementation(async (_dir, _io, _request, _change, _base, more) => {
    more?.onApplied?.("r8");
    revision.now = since;
    return 0;
  });
  const take = async () => {
    revision.now = "r7";
    const { id } = await call("/api/ask", { request: "Add a place and a route" });
    await call("/api/ask/part", { id });
    return { id, applied: await call("/api/ask/apply", { id }) };
  };
  vi.mocked(buildOffer).mockReturnValue({ adds: [], estimate: "Too few." });
  const { id, applied } = await take();
  expect(applied).toMatchObject({ ok: true, rest: { kind: "plan", cannot, build: { adds: [] } } });
  const rest = applied.rest as { id: string; can?: unknown };
  expect(rest.can).toBeUndefined();
  expect(rest.id).not.toBe(id);
  expect(ctx.pending.standard).toMatchObject({ id: rest.id, base: "r8" });
  // Something else changed the app before the rest was offered: the plan ends there.
  since = "r9";
  expect((await take()).applied).not.toHaveProperty("rest");
  since = "r8";
  // Where nobody can build it the part is the end of it, as it was.
  vi.mocked(buildOffer).mockReturnValue(undefined);
  expect((await take()).applied).not.toHaveProperty("rest");
  expect(ctx.pending.standard).toBeUndefined();
});

test("a proposal that waits for the question about an interrupted change stays the latest one", async () => {
  vi.stubEnv("XDG_CONFIG_HOME", "/nowhere");
  const { ctx, call } = studio();
  revision.now = "r1";
  vi.mocked(proposeFor).mockImplementation(async () => ({
    kind: "change",
    usage: [],
    ...keep,
  }));
  const cutOff = { digest: "d1", question: "An earlier change was interrupted." };
  vi.mocked(applyProposal).mockImplementationOnce(
    async (_dir, _io, _request, _change, _base, more) => {
      expect(more?.cutOffApart).toBe(true);
      if (more?.outcome) more.outcome.cutOff = cutOff;
      return 1;
    },
  );
  const { id } = await call("/api/ask", { request: "Add a place" });
  expect(await call("/api/ask/apply", { id })).toMatchObject({ ok: false, cutOff, retry: true });
  expect(ctx.pending.standard).toMatchObject({ id });
  vi.mocked(applyProposal).mockImplementationOnce(async () => 0);
  expect(await call("/api/ask/apply", { id })).toMatchObject({ ok: true });
});

test("a proposal stopped by an app that must be updated first says so, and stays to be applied after", async () => {
  vi.stubEnv("XDG_CONFIG_HOME", "/nowhere");
  const { ctx, call } = studio();
  revision.now = "r1";
  vi.mocked(proposeFor).mockImplementation(async () => ({ kind: "change", usage: [], ...keep }));
  vi.mocked(applyProposal).mockImplementationOnce(
    async (_dir, _io, _request, _change, _base, more) => {
      if (more?.outcome) Object.assign(more.outcome, { runtimeFailed: true, updateNeeded: true });
      return 1;
    },
  );
  const { id } = await call("/api/ask", { request: "Add a place" });
  expect(await call("/api/ask/apply", { id })).toMatchObject({
    ok: false,
    updateNeeded: true,
    retry: true,
  });
  expect(ctx.pending.standard).toMatchObject({ id });
});

test("a plan to build waits for that question too: no coder starts, and the plan stays", async () => {
  vi.stubEnv("XDG_CONFIG_HOME", "/nowhere");
  const { ctx, call } = studio();
  revision.now = "r1";
  vi.mocked(proposeFor).mockImplementation(async () => ({
    kind: "plan",
    cannot: [{ wants: "the route", why: "Nothing works out a route." }],
    work: [{ does: "It.", place: "hooks", at: "hooks" }],
    risks: [],
    usage: [],
  }));
  vi.mocked(buildOffer).mockReturnValue({ adds: [], estimate: "Too few." });
  vi.mocked(buildRest).mockClear();
  vi.mocked(proposalOutcome).mockClear();
  const cutOff = { digest: "d1", question: "An earlier change was interrupted." };
  vi.mocked(goBackFirst).mockImplementationOnce(async (_dir, _io, flags) => {
    expect(flags?.cutOffApart).toBe(true);
    if (flags?.outcome) flags.outcome.cutOff = cutOff;
    return 1;
  });
  const { id } = await call("/api/ask", { request: "Plan the route" });
  expect(await call("/api/ask/build", { id })).toMatchObject({ ok: false, cutOff });
  expect(buildRest).not.toHaveBeenCalled();
  expect(proposalOutcome).not.toHaveBeenCalled();
  expect(ctx.pending.standard).toMatchObject({ id });
  vi.mocked(buildRest).mockResolvedValueOnce(0);
  expect(await call("/api/ask/build", { id })).toMatchObject({ ok: true });
  expect(buildRest).toHaveBeenCalledOnce();
});
