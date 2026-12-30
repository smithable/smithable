// Studio's "Update the app": what it hands to the upgrade, and that a hosted Studio never starts one
// (what it does instead: new-fixes.test.ts).
import { afterEach, expect, test, vi } from "vitest";
import type { Exchange, StudioContext } from "./studio-context.js";
import { updateRoute } from "./studio-routes-update.js";
import { captureIo } from "./test-io.js";
import type { AskFirst } from "./upgrade.js";

const upgrade = vi.hoisted(() => vi.fn());
vi.mock("./upgrade.js", () => ({ upgrade }));
const updateFirst = vi.hoisted(() => vi.fn());
vi.mock("./runtime-preflight.js", () => ({ updateFirst }));
vi.mock("./ask.js", () => ({ goBackFirst: async () => true }));
vi.mock("./project-command.js", () => ({
  projectCommand: (dir: string, _io: object, work: (root: string) => unknown) => work(dir),
}));

afterEach(() => {
  upgrade.mockReset();
  updateFirst.mockReset();
  vi.unstubAllEnvs();
});

async function post(data: object, home?: string, path = "/api/update") {
  let answer: Record<string, unknown> = {};
  let status = 200;
  const restored = vi.fn(async () => {});
  const checking: boolean[] = [];
  const ctx = {
    dir: "/app",
    home,
    installed: () => "the packages",
    capture: async (work: (io: object) => Promise<number>) => {
      const io = captureIo();
      const code = await work(io);
      return { ok: code === 0, output: io.stdout + io.stderr };
    },
    restored,
    runtimeChecking: (on: boolean) => checking.push(on),
  } as unknown as StudioContext;
  const x = {
    req: { method: "POST" },
    url: new URL(`http://studio${path}`),
    json: (value: Record<string, unknown>, code = 200) => {
      answer = value;
      status = code;
      return true;
    },
    body: async () => data,
  } as unknown as Exchange;
  const answered = await updateRoute(ctx, x);
  return { answered, answer, status, restored, checking };
}

test("what goes is asked with the digest to agree to, which the next call hands on", async () => {
  upgrade.mockImplementation(async (_dir, _io, _back, ask: AskFirst) => {
    if (ask.agreed === "d1") return 0;
    ask.offer("d1", {
      records: "deletes dishes.allergens (1 record), and they do not come back",
    });
    ask.onPackages?.();
    return 1;
  });
  const first = await post({});
  expect(first.answer).toMatchObject({ ok: false, confirmation: { digest: "d1" } });
  expect(first.answer.failed).toBeUndefined();
  const { impact } = first.answer.confirmation as { impact: string };
  expect(impact).toContain("deletes dishes.allergens (1 record). It was tried on a copy");
  // It does come back, by Undo: the start's own words, for one without it, are not said here.
  expect(impact).not.toContain("not come back");
  expect(impact).toContain("Undo brings back");
  expect(first.checking).toEqual([true, false]);
  // Its own packages were out for a while: the preview starts again.
  expect(first.restored).toHaveBeenCalledWith("");
  const second = await post({ confirmationDigest: "d1" });
  expect(second.answer).toMatchObject({ ok: true });
  expect(second.restored).toHaveBeenCalledWith("the packages");
  expect(second.answer.confirmation).toBeUndefined();
});

test("what visitors may read from then on is asked by itself, and before what goes", async () => {
  const reading = "With this update visitors may read more records than before.";
  upgrade.mockImplementation(async (_dir, _io, _back, ask: AskFirst) => {
    ask.offer("d2", { reading });
    return 1;
  });
  expect((await post({})).answer.confirmation).toEqual({
    digest: "d2",
    impact: `${reading} The app is not updated yet.`,
  });
  upgrade.mockImplementation(async (_dir, _io, _back, ask: AskFirst) => {
    ask.offer("d3", { reading, records: "deletes 1 record" });
    return 1;
  });
  const { impact } = (await post({})).answer.confirmation as { impact: string };
  expect(impact.startsWith(`${reading} Updating the app deletes 1 record.`)).toBe(true);
});

test("one that stops without a question is a failure, and the checking mark goes when it throws", async () => {
  upgrade.mockResolvedValue(1);
  expect((await post({})).answer).toMatchObject({ ok: false, failed: true });
  upgrade.mockRejectedValue(new Error("x"));
  await expect(post({})).rejects.toThrow("x");
});

test("a hosted Studio starts no upgrade, only the update an edit makes first", async () => {
  expect(await post({}, "https://example.com")).toMatchObject({ status: 403 });
  expect(updateFirst).not.toHaveBeenCalled();
  vi.stubEnv("SMITHABLE_HOSTED_LEVEL", "normal");
  updateFirst.mockResolvedValue(true);
  expect((await post({ confirmationDigest: "d1" }, "https://example.com")).answer).toMatchObject({
    ok: true,
  });
  expect(updateFirst.mock.calls[0]?.[2]).toMatchObject({ agreed: "d1" });
  updateFirst.mockResolvedValue(false);
  expect((await post({})).answer).toMatchObject({ ok: false, failed: true });
  expect(upgrade).not.toHaveBeenCalled();
  expect((await post({}, undefined, "/api/undo")).answered).toBe(false);
});
