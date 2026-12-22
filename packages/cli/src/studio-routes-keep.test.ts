import { expect, test, vi } from "vitest";
import { proposeFor } from "./ask.js";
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
  const revision = { now: "r1" };
  const ctx = {
    dir: "/nowhere",
    log: () => {},
    pending: {},
    proposalVerification: () => ({ base: revision.now }),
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
  return { ctx, call, revision };
}

test('"No, keep it" offers the plan without the access it took, with no second model call (T4661)', async () => {
  const { ctx, call, revision } = studio();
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
