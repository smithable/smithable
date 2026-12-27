import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "./api";
import { RuntimeProgressText, readRuntimeProgress } from "./RuntimeProgress";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("shows the named step and whole seconds since it started", () => {
  vi.useFakeTimers();
  vi.setSystemTime(2_000);
  const progress = readRuntimeProgress({
    stage: "typecheck",
    startedAt: 12_800,
    observedAt: 20_000,
  });
  if (!progress) throw new Error("Missing progress");
  const markup = () =>
    renderToStaticMarkup(<RuntimeProgressText progress={progress} />).replaceAll("&#x27;", "'");
  expect(markup()).toContain("Checking the app's code…");
  expect(markup()).toContain(" · 7s");
  vi.setSystemTime(80_000);
  vi.advanceTimersByTime(1800);
  expect(markup()).toContain(" · 9s");
});

test("receives the original stage start when the event stream reconnects", () => {
  vi.useFakeTimers();
  const stream = new EventTarget();
  const close = vi.fn();
  vi.stubGlobal(
    "EventSource",
    class {
      addEventListener = stream.addEventListener.bind(stream);
      close = close;
    },
  );
  vi.stubGlobal("document", new EventTarget());
  const events = vi.fn();
  const unsubscribe = api.events(events);
  const stage = { stage: "tests", startedAt: 12_800, observedAt: 14_000 };
  const replay = { ...stage, observedAt: 18_000 };
  const send = (event: string, data: unknown) =>
    stream.dispatchEvent(new MessageEvent(event, { data: JSON.stringify(data) }));
  send("runtime", true);
  send("runtime-progress", stage);
  stream.dispatchEvent(new Event("error"));
  stream.dispatchEvent(new Event("open"));
  send("runtime", true);
  send("runtime-progress", replay);
  send("runtime-progress", null);
  expect(events.mock.calls).toEqual([
    ["runtime", true],
    ["runtime-progress", stage],
    ["disconnect", null],
    ["open", null],
    ["runtime", true],
    ["runtime-progress", replay],
    ["runtime-progress", null],
  ]);
  expect(readRuntimeProgress(replay)).toEqual({ stage: "tests", startedLocallyAt: -5200 });
  expect(readRuntimeProgress({ ...stage, stage: "unexpected" })).toBeNull();
  expect(readRuntimeProgress({ ...stage, startedAt: Infinity })).toBeNull();
  expect(readRuntimeProgress(null)).toBeNull();
  unsubscribe();
  expect(close).toHaveBeenCalledOnce();
});

// T3934: a person making a first app sees these steps, so no developer words.
test.each([
  ["routes", "Preparing app pages…"],
  ["typecheck", "Checking the app's code…"],
  ["tests", "Running the app's checks…"],
])("names the %s step in plain words", (stage, text) => {
  const progress = readRuntimeProgress({ stage, startedAt: 1_000, observedAt: 1_000 });
  if (!progress) throw new Error("Missing progress");
  const markup = renderToStaticMarkup(<RuntimeProgressText progress={progress} />).replaceAll(
    "&#x27;",
    "'",
  );
  expect(markup).toContain(text);
  expect(markup).not.toMatch(/routes|types|tests/i);
});
