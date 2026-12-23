import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Proposal, Usage } from "@smithable/ai";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { sendFeedback, setReportChoice } from "./report.js";
import { smithReportOffered } from "./smith-report.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { reportRoutes } from "./studio-routes-report.js";

const usage: Usage[] = [
  {
    provider: "smithable",
    model: "m",
    tier: "smithable",
    inputTokens: 1,
    outputTokens: 1,
    cost: 0,
    currency: "EUR",
  },
];
const plan: Proposal = {
  kind: "plan",
  can: {
    operations: [
      {
        op: "addField",
        args: { model: "Patient", field: "ward" },
        description: "Add field ward to Patient",
        destructive: false,
      },
      { op: "patientMagic", args: {}, description: "Made up", destructive: false },
    ],
    files: { spec: "" },
  },
  cannot: [{ wants: "the ambulance route", why: "Nothing works out a route." }],
  work: [{ does: "asks a map for the ambulance", place: "action" }],
  risks: ["The ambulance may be late."],
  usage,
};
const failed: Proposal = {
  kind: "failed",
  message: "addField: no Patient. Ask nurse@hospital.example",
  tried: ["addField", "patientMagic"],
  usage,
};
const request = "Add a ward to patients, and tell nurse@hospital.example the ambulance route";
// Every word of the person's or the app's that a report with nothing ticked must not hold.
const THEIRS = /patient|ward\b|ambulance|nurse|hospital|clinic|route/i;

let dir: string;
let fetched: ReturnType<typeof vi.fn>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "smith-report-"));
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\napp:\n  name: Clinic\n");
  vi.stubEnv("XDG_CONFIG_HOME", join(dir, "config"));
  vi.stubEnv("SMITHABLE_REPORT_URL", "");
  vi.stubEnv("SMITHABLE_HOSTED_LEVEL", "");
  fetched = vi.fn(async () => Response.json({ message: "Feedback 3 received." }, { status: 201 }));
  vi.stubGlobal("fetch", fetched);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

const call = async (proposal: Proposal, method: "GET" | "POST", data: Record<string, unknown>) => {
  let answer: { status?: number } & Record<string, unknown> = {};
  const ctx = {
    dir,
    logs: [],
    pending: { standard: { id: "p1", request, proposal } },
  } as unknown as StudioContext;
  const query = method === "GET" ? `?${new URLSearchParams(data as Record<string, string>)}` : "";
  const x = {
    req: { method },
    url: new URL(`http://studio/api/smith-report${query}`),
    json: (value: object, status = 200) => {
      answer = { ...value, status };
      return true;
    },
    body: async () => data,
  } as unknown as Exchange;
  expect(await reportRoutes(ctx, x)).toBe(true);
  return answer;
};
const issue = (answer: Record<string, unknown>) => {
  const url = new URL(answer.url as string);
  return `${url.searchParams.get("title")}\n${url.searchParams.get("body")}`;
};

test("with nothing ticked a report holds Smithable's words alone, and what it holds is shown", async () => {
  const cases: [Proposal, "missing" | "broken", string][] = [
    [plan, "missing", "the strongest model allowed, and it gave up"],
    [failed, "broken", "the strongest model allowed, and it failed"],
    [{ ...failed, unreached: true }, "broken", "a smaller model, and it failed"],
    [{ ...failed, usage: [] }, "broken", "no model, and it failed"],
    [{ ...failed, building: ["action"] }, "broken", "and it failed to build custom code"],
  ];
  for (const [proposal, about, got] of cases) {
    const shown = await call(proposal, "GET", { id: "p1" });
    expect(shown.always).toContain(got);
    expect(shown.always).toContain("Operations: addField\n");
    const said = issue(await call(proposal, "POST", { id: "p1", about, comment: "" }));
    expect(said).not.toMatch(THEIRS);
    expect(said).toContain(shown.always);
    expect(said).toContain(`Something is ${about}`);
  }
  expect((await call(plan, "GET", { id: "p1" })).always).toContain(
    "Places for custom code: action",
  );
  expect(fetched).not.toHaveBeenCalled();
});

test("each thing is sent only when ticked, as it was shown, with addresses left out", async () => {
  const shown = await call(plan, "GET", { id: "p1" });
  expect(shown.error).toBeUndefined();
  const send = (data: Record<string, unknown>) =>
    call(plan, "POST", { id: "p1", about: "missing", comment: "", ...data });
  const asked = issue(await send({ asked: true }));
  expect(asked).toContain(shown.asked);
  expect(asked).toContain("(an email address)");
  expect(asked).not.toContain("nurse@");
  expect(asked).not.toContain("Clinic");
  expect(issue(await send({ plan: true }))).toContain(shown.plan);
  expect(issue(await send({ specFiles: true, shown: { specFiles: shown.specFiles } }))).toContain(
    "name: Clinic",
  );
  expect(issue(await send({ comment: "I need this" }))).toContain("I need this");
  const error = await call(failed, "GET", { id: "p1" });
  expect(error.plan).toBeUndefined();
  expect(
    issue(await call(failed, "POST", { id: "p1", about: "broken", comment: "", error: true })),
  ).toContain(error.error);
  // An editor that writes while it is sent: what leaves is what was compared, read once.
  const spec = join(dir, "smithable.yml");
  const written = readFileSync(spec, "utf8");
  const late = {
    id: "p1",
    about: "missing",
    comment: "",
    specFiles: true,
    // Read by the comparison, after the parts were.
    get shown() {
      writeFileSync(spec, written.replace("Clinic", "Secretplan"));
      return { specFiles: shown.specFiles };
    },
  };
  const raced = issue(await call(plan, "POST", late));
  expect(raced).toContain("name: Clinic");
  expect(raced).not.toContain("Secretplan");
  // The app changed since: what would leave is no longer what was shown.
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\napp:\n  name: Other\n");
  expect(await send({ specFiles: true, shown: { specFiles: shown.specFiles } })).toMatchObject({
    ok: false,
    status: 409,
  });
});

test("it is bound to the answer it was opened on, and only a plan or a failure has one", async () => {
  const answer: Proposal = { kind: "answer", text: "Yes.", concepts: [], usage };
  for (const [proposal, id] of [
    [plan, "older"],
    [answer, "p1"],
  ] as const) {
    expect(await call(proposal, "GET", { id })).toMatchObject({ ok: false, status: 409 });
    expect(await call(proposal, "POST", { id, about: "missing" })).toMatchObject({ status: 409 });
  }
  expect(await call(plan, "POST", { id: "p1" })).toMatchObject({ ok: false, status: 400 });
  expect(smithReportOffered(answer)).toBe(false);
});

test("a service gets it at its own address, with a sentence of ours where the person said nothing", async () => {
  vi.stubEnv("SMITHABLE_HOSTED_LEVEL", "normal");
  vi.stubEnv("SMITHABLE_REPORT_URL", "https://service.example/reports");
  expect(smithReportOffered(plan)).toBe(true);
  expect(await call(plan, "GET", { id: "p1" })).toMatchObject({ hosted: true });
  expect(fetched).not.toHaveBeenCalled();
  expect(await call(plan, "POST", { id: "p1", about: "missing", comment: " " })).toMatchObject({
    ok: true,
    sent: true,
    message: "Feedback 3 received.",
  });
  expect(fetched).toHaveBeenCalledOnce();
  const [url, init] = fetched.mock.calls[0] as unknown as [string, { body: string }];
  expect(url).toBe("https://service.example/reports");
  expect(init.body).not.toMatch(THEIRS);
  expect(JSON.parse(init.body)).toEqual({
    kind: "feedback",
    about: "missing",
    smithable: expect.any(String),
    comment: "Something is missing, reported from Smith.",
    smith: {
      reached: "the strongest model allowed",
      ended: "gave up",
      operations: ["addField"],
      places: ["action"],
    },
  });
});

test("a service with no address has no button, and nothing there becomes a public issue", async () => {
  vi.stubEnv("SMITHABLE_HOSTED_LEVEL", "normal");
  expect(smithReportOffered(plan)).toBe(false);
  expect(smithReportOffered(failed)).toBe(false);
  expect(await call(plan, "GET", { id: "p1" })).toMatchObject({ closed: true });
  const refused = await call(plan, "POST", { id: "p1", about: "missing", comment: "" });
  expect(refused).toMatchObject({
    ok: false,
    message: expect.stringContaining("nothing was sent"),
  });
  expect(refused.url).toBeUndefined();
  await expect(
    sendFeedback({
      kind: "feedback",
      smithable: "0",
      node: "",
      platform: "",
      at: "",
      comment: "x",
    }),
  ).rejects.toThrow("nothing was sent");
  expect(fetched).not.toHaveBeenCalled();
});

test("a person who chose never to be asked gets no button", () => {
  expect(smithReportOffered(failed)).toBe(true);
  setReportChoice("never");
  expect(smithReportOffered(failed)).toBe(false);
});
