import { afterEach, expect, test, vi } from "vitest";
import { api, onCutOff } from "./api";

const cutOff = { digest: "d1", question: "An earlier change was interrupted." };
const refused = { ok: false, output: cutOff.question, cutOff };
afterEach(() => vi.unstubAllGlobals());

/** Studio's answers in turn; returns what was asked of it. */
function answers(...given: object[]) {
  const asked: [string, unknown][] = [];
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("fetch", async (path: string, init: { body: string }) => {
    asked.push([path, JSON.parse(init.body)]);
    return Response.json(given.shift());
  });
  return asked;
}

test("a yes goes back, and the same change is sent again", async () => {
  const asked = answers(
    refused,
    { ok: true, output: "", recovered: "It went back." },
    { ok: true, output: "Done." },
  );
  const ask = vi.fn(async () => true);
  const stop = onCutOff(ask);
  expect(await api.undo("c1")).toMatchObject({
    ok: true,
    output: "Done.",
    recovered: "It went back.",
  });
  stop();
  expect(ask).toHaveBeenCalledWith(cutOff.question);
  expect(asked.map(([path]) => path)).toEqual(["/api/undo", "/api/recover", "/api/undo"]);
  expect(asked[1]?.[1]).toEqual({ digest: "d1" });
  expect(asked[2]).toEqual(asked[0]);
});

test("not now leaves everything as it is", async () => {
  const asked = answers(refused);
  const stop = onCutOff(async () => false);
  const left = await api.operation("setApp", {});
  expect(left.ok).toBe(false);
  expect(left.output).toMatch(/^Nothing was changed\./);
  stop();
  expect(asked).toHaveLength(1);
});

test("more was entered while the question stood: it is asked again", async () => {
  const again = { digest: "d2", question: "Now 2 records." };
  const asked = answers(
    refused,
    { ok: false, output: "", cutOff: again },
    { ok: true, output: "" },
    { ok: true, output: "Done." },
  );
  const ask = vi.fn(async (_: string) => true);
  const stop = onCutOff(ask);
  expect((await api.redo()).ok).toBe(true);
  stop();
  expect(ask.mock.calls.map(([text]) => text)).toEqual([cutOff.question, again.question]);
  expect(asked[2]?.[1]).toEqual({ digest: "d2" });
});

test.each([
  ["/api/ask/apply", () => api.applyProposal("p1")],
  ["/api/ask/build", () => api.buildPlan("p1")],
  ["/api/apply-version", () => api.applyVersion("c1", "r1", "d1")],
  ["/api/lab/texts", () => api.reloadTexts("home", "hero")],
  ["/api/translate", () => api.translate("sv")],
  ["/api/customize", () => api.customize("home")],
  ["/api/proposal/picture", () => api.reloadPicture("hero.webp")],
  ["/api/proposal/samples", () => api.reloadSamples("Customer")],
  ["/api/style", () => api.styleRemove("s1")],
] as const)("%s asks too, and is sent again after a yes", async (path, send) => {
  const asked = answers(refused, { ok: true, output: "" }, { ok: true, output: "Done." });
  const stop = onCutOff(async () => true);
  expect((await send()).ok).toBe(true);
  stop();
  expect(asked.map(([to]) => to)).toEqual([path, "/api/recover", path]);
  expect(asked[2]).toEqual(asked[0]);
});
