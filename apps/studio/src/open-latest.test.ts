import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type LookChange, LookSession } from "./first-look";
import { keptOrAnew, loadedOrLate, lookInPane } from "./open-latest";
import { draftOver } from "./studio/Code";

// The daemon's project and the page's copy of it. A pane takes its starting values from the page's
// copy as it is made, as the Look panel and a section's form do with the revision.
const studio = (page: string, disk: string) => {
  const shown = { revision: page };
  const write = async (revision: string): Promise<LookChange> =>
    revision === disk
      ? { ok: true, output: "", change: "c1", revision: "after" }
      : { ok: false, output: "The project changed while this change waited." };
  return {
    shown,
    load: async () => {
      await new Promise((answered) => setTimeout(answered, 300));
      shown.revision = disk;
    },
    open: () => new LookSession({ values: {}, revision: shown.revision }, write),
    write,
  };
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test("an older copy: the pane opens on the loaded project, and its first change is taken", async () => {
  const { load, open, write } = studio("older", "now");
  const pane = loadedOrLate(load).then(open);
  await vi.advanceTimersByTimeAsync(300);
  await expect((await pane).set("font", "Inter", write)).resolves.toBeUndefined();
});

test("the same copy: the pane opens as soon as the load has answered", async () => {
  const { load, open, write } = studio("now", "now");
  const pane = loadedOrLate(load).then(open);
  await vi.advanceTimersByTimeAsync(300);
  expect(vi.getTimerCount()).toBe(0);
  await expect((await pane).set("font", "Inter", write)).resolves.toBeUndefined();
});

test("a load that failed: the pane still opens, on what the page has", async () => {
  const { shown } = studio("older", "now");
  await loadedOrLate(() => Promise.reject(new Error("The daemon did not answer.")));
  expect(shown.revision).toBe("older");
  expect(vi.getTimerCount()).toBe(0);
});

test("a load that throws at once counts as failed: the pane still opens", async () => {
  await loadedOrLate(() => {
    throw new Error("No daemon.");
  });
  expect(vi.getTimerCount()).toBe(0);
});

test("a load that does not answer holds the pane for the wait, and no longer", async () => {
  const opened = vi.fn<() => void>();
  void loadedOrLate(() => new Promise(() => {}), 5000).then(opened);
  await vi.advanceTimersByTimeAsync(4999);
  expect(opened).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(opened).toHaveBeenCalledOnce();
});

test("an answer after the wait does not open the pane a second time", async () => {
  const opened = vi.fn<() => void>();
  let answer = () => {};
  void loadedOrLate(() => new Promise<void>((done) => (answer = done)), 5000).then(opened);
  await vi.advanceTimersByTimeAsync(5000);
  answer();
  await vi.runAllTimersAsync();
  expect(opened).toHaveBeenCalledOnce();
});

test("an unsaved edit stays over the loaded file, with the file it began on", () => {
  const draft = { text: "typed", base: "older" };
  expect(draftOver(draft, "now")).toEqual({ text: "typed", base: "older" });
  expect(draftOver(undefined, "now")).toEqual({ text: "now", base: "now" });
});

test("a place in a pane is found however long the pane waited for the project", async () => {
  let row: string | undefined;
  // The form still has to be drawn once the pane stops waiting.
  void loadedOrLate(() => new Promise(() => undefined)).then(() => {
    setTimeout(() => {
      row = "the field's row";
    }, 2000);
  });
  const found = vi.fn();
  const missing = vi.fn();
  lookInPane(() => row, found, missing);
  await vi.advanceTimersByTimeAsync(7200);
  expect(found).toHaveBeenCalledExactlyOnceWith("the field's row");
  expect(missing).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

test("a place that never comes is given up once, and a stopped look says nothing", async () => {
  const missing = vi.fn();
  lookInPane(() => undefined, vi.fn(), missing);
  const stopped = vi.fn();
  const stop = lookInPane(() => undefined, stopped, stopped);
  await vi.advanceTimersByTimeAsync(1000);
  stop();
  await vi.advanceTimersByTimeAsync(8500);
  expect(missing).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(5000);
  expect(missing).toHaveBeenCalledTimes(1);
  expect(stopped).not.toHaveBeenCalled();
});

test("a place is kept while it is on the page, and the one that replaced it is taken after", () => {
  const first = { isConnected: true };
  const second = { isConnected: true };
  let onPage: typeof first | undefined = second;
  const came = vi.fn<(it: typeof first) => void>();
  const locate = keptOrAnew(first, () => onPage, came);
  expect(locate()).toBe(first);
  expect(came).not.toHaveBeenCalled();

  // The pane makes its form anew: for a moment there is neither row.
  first.isConnected = false;
  onPage = undefined;
  expect(locate()).toBeUndefined();
  onPage = second;
  expect(locate()).toBe(second);
  expect(locate()).toBe(second);
  expect(came).toHaveBeenCalledExactlyOnceWith(second);
});
