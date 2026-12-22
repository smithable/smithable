import { expect, test, vi } from "vitest";
import { applyProposal, proposeFor } from "./ask.js";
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
vi.mock("./ask.js", () => ({
  proposeFor: vi.fn(async () => ({
    kind: "question",
    question:
      "To do this as planned, staff can no longer create Employee records. Is that what you want?",
    options: ["Yes, take it away: staff can no longer create Employee records", "No, keep it"],
    usage: [],
    keep,
  })),
  proposalOutcome: vi.fn(),
  providersFor: vi.fn(() => []),
  applyProposal: vi.fn(),
  usageLine: vi.fn(() => ""),
}));

function studio() {
  const ctx = {
    dir: "/nowhere",
    log: () => {},
    pending: {},
    proposalVerification: () => ({ base: "the revision after the plan is made" }),
  } as unknown as StudioContext;
  const call = async (path: string, data: Record<string, unknown>) => {
    let answer: unknown;
    const x = {
      req: { method: "POST" },
      res: { setHeader: vi.fn() },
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
  // An edit while the question was open: Apply must see that the plan was made before it.
  revision.now = "r2";
  const kept = await call("/api/ask", { request: `${request} (No, keep it)` });
  expect(vi.mocked(proposeFor)).toHaveBeenCalledTimes(1);
  expect(kept).toMatchObject({ kind: "change", note: keep.note, operations: keep.operations });
  // It is the latest proposal, so Apply finds it.
  expect(ctx.pending.standard?.proposal.kind).toBe("change");
  expect(ctx.pending.standard?.base).toBe("r1");
  // Another answer, or other words, go to the model as before.
  await call("/api/ask", {
    request: `${request} (Yes, take it away: staff can no longer create Employee records)`,
  });
  expect(vi.mocked(proposeFor)).toHaveBeenCalledTimes(2);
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
