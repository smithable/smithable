// @vitest-environment jsdom

import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, onTestFinished, test, vi } from "vitest";
import { api, type Project } from "./api";
import { type PreviewWait, previewWait } from "./preview-wait";
import { useProjectReads } from "./use-project-reads";

afterEach(() => vi.restoreAllMocks());

/** A project as the server answers it: `id` is its newest change ("" for none). */
const answer = (id = "", more: Record<string, unknown> = {}) =>
  ({
    name: "App",
    lookProject: "a",
    files: {},
    trace: id ? [{ id, at: id, description: id }] : [],
    ...more,
  }) as unknown as Project;

/** The hook as Studio holds it, with every read and event given by the test, when it likes. */
function studio() {
  const reads: { give: (project: Project) => void; fail: (error: Error) => void }[] = [];
  vi.spyOn(api, "project").mockImplementation(
    () => new Promise((give, fail) => reads.push({ give, fail })),
  );
  let send!: (event: Parameters<Parameters<typeof api.events>[0]>[0], data?: unknown) => void;
  vi.spyOn(api, "events").mockImplementation((heard) => {
    send = (event, data) => heard(event, data);
    return () => {};
  });
  vi.spyOn(api, "logs").mockResolvedValue([]);
  let preview = { version: 0, quiet: false };
  let note: PreviewWait = "none";
  const waiting = previewWait((said) => {
    note = said;
  });
  onTestFinished(() => waiting.stop());
  const given = {
    noticed: (next: Project) => next,
    setVersion: (next: unknown) => {
      preview = typeof next === "function" ? next(preview) : (next as typeof preview);
    },
    setPeople: () => {},
    waiting,
    firstLookReload: { current: undefined },
    lastShown: { current: undefined },
    arrivingBuild: { current: undefined },
  };
  let shown: Project | undefined;
  let hook!: ReturnType<typeof useProjectReads>;
  const Probe = () => {
    const [project, setProject] = useState<Project>();
    shown = project;
    hook = useProjectReads({ ...given, setProject });
    return null;
  };
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.createElement("div"));
  onTestFinished(() => act(() => root.unmount()));
  act(() => root.render(<Probe />));
  return {
    get asked() {
      return reads.length;
    },
    get shown() {
      return shown;
    },
    /** The newest change of the project on screen. */
    get change() {
      return shown?.trace[0]?.id;
    },
    get reloads() {
      return preview.version;
    },
    get quiet() {
      return preview.quiet;
    },
    /** The note that the preview is updating. */
    get note() {
      return note;
    },
    waiting,
    get hook() {
      return hook;
    },
    event: (...args: Parameters<typeof send>) => act(async () => send(...args)),
    give: (read: number, project: Project) => act(async () => reads[read]?.give(project)),
    fail: (read: number) => act(async () => reads[read]?.fail(new Error("gone"))),
    run: (what: () => unknown) => act(async () => void what()),
  };
}

test("events heard before the first read has answered win over its answer", async () => {
  const s = studio();
  await s.event("making", { since: "now" });
  await s.event("waiting", ["later"]);
  await s.event("beta", null);
  expect(s.shown).toBeUndefined();
  await s.give(0, answer("", { beta: { limit: true }, waiting: ["first"] }));
  expect(s.shown?.making).toEqual({ since: "now" });
  expect(s.shown?.waiting).toEqual(["later"]);
  expect(s.shown?.beta).toBeUndefined();
});

test("a making that ended before the read answered is not put on it", async () => {
  const s = studio();
  await s.event("making", { since: "now" });
  await s.event("making", null);
  await s.give(0, answer("a", { making: { since: "now" } }));
  expect(s.shown?.making).toBeUndefined();
});

test("a read answering after the making ended leaves it as shown until the replacement", async () => {
  const s = studio();
  await s.give(0, answer("a"));
  await s.event("changed", { change: "b" });
  await s.event("making", { since: "now", stage: "later" });
  await s.event("making", null);
  await s.give(1, answer("b", { making: { since: "now", stage: "earlier" } }));
  expect(s.change).toBe("b");
  expect(s.shown?.making).toEqual({ since: "now", stage: "later" });
  await s.event("changed", { change: "c" });
  await s.give(2, answer("c"));
  expect(s.change).toBe("c");
  expect(s.shown?.making).toBeUndefined();
});

test("a change heard before the first read has answered asks again, and the newer answer stays", async () => {
  const s = studio();
  await s.event("changed", { change: "b" });
  expect(s.asked).toBe(2);
  await s.give(1, answer("b"));
  expect(s.change).toBe("b");
  // The first read taken loads the preview.
  expect(s.reloads).toBe(1);
  await s.give(0, answer("a"));
  expect(s.change).toBe("b");
  expect(s.hook.lastRead.current?.trace[0]?.id).toBe("b");
  // The late answer is dropped: it does not load the preview once more.
  expect(s.reloads).toBe(1);
});

test("two reads that answer in order are both shown", async () => {
  const s = studio();
  await s.give(0, answer("a"));
  await s.event("changed", { change: "b" });
  await s.event("changed", { change: "c" });
  await s.give(1, answer("b"));
  expect(s.change).toBe("b");
  await s.give(2, answer("c"));
  expect(s.change).toBe("c");
});

test("of two reads that answer in the wrong order the one asked for last stays", async () => {
  const s = studio();
  await s.give(0, answer("a"));
  await s.event("changed", { change: "b" });
  await s.run(() => s.hook.catchUp(undefined));
  await s.give(2, answer("c"));
  await s.give(1, answer("b"));
  expect(s.change).toBe("c");
});

test("a first read that fails is said, and a later event's read shows the project", async () => {
  const s = studio();
  await s.fail(0);
  expect(s.hook.unread).toBeDefined();
  await s.event("changed", { change: "a" });
  await s.give(1, answer("a"));
  expect(s.change).toBe("a");
  // Nothing clears what was said: it is only shown while there is no project.
  expect(s.hook.unread).toBeDefined();
});

test("a read that fails once a project is shown says nothing and leaves it", async () => {
  const s = studio();
  await s.give(0, answer("a"));
  await s.event("changed", { change: "b" });
  await s.fail(1);
  expect(s.change).toBe("a");
  expect(s.hook.unread).toBeUndefined();
});

test("a read that fails does not count: an older one answering after it is shown", async () => {
  const s = studio();
  await s.give(0, answer("a"));
  await s.event("changed", { change: "b" });
  await s.event("changed", { change: "c" });
  await s.fail(2);
  await s.give(1, answer("b"));
  expect(s.change).toBe("b");
});

test("an older read's answer after the app changed to another project is dropped", async () => {
  const s = studio();
  await s.give(0, answer("a"));
  await s.event("changed", { change: "old" });
  await s.event("changed", { change: "new" });
  await s.give(2, answer("new", { lookProject: "b" }));
  await s.give(1, answer("old"));
  expect(s.shown?.lookProject).toBe("b");
  expect(s.change).toBe("new");
});

test("an older read's answer before the newer one is shown until that comes", async () => {
  const s = studio();
  await s.give(0, answer("a"));
  await s.event("changed", { change: "old" });
  await s.event("changed", { change: "new" });
  await s.give(1, answer("old"));
  expect(s.shown?.lookProject).toBe("a");
  await s.give(2, answer("new", { lookProject: "b" }));
  expect(s.shown?.lookProject).toBe("b");
});

test("the stream's opening asks again only when something may have been missed", async () => {
  const same = studio();
  await same.event("open");
  await same.event("at", "1");
  await same.give(0, answer("a", { at: "1" }));
  expect(same.asked).toBe(1);

  const other = studio();
  await other.event("open");
  await other.event("at", "2");
  await other.give(0, answer("a", { at: "1" }));
  expect(other.asked).toBe(2);
});

test("a first read that fails is asked again once the stream has said where it is", async () => {
  const s = studio();
  await s.event("open");
  await s.event("at", "1");
  await s.fail(0);
  expect(s.asked).toBe(2);
  await s.give(1, answer("a", { at: "1" }));
  expect(s.change).toBe("a");
});

test("after a reconnect the server's waiting requests are shown, without a preview reload", async () => {
  const s = studio();
  await s.give(0, answer("a", { waiting: ["one"] }));
  await s.event("open");
  await s.event("open");
  await s.give(1, answer("b", { waiting: [] }));
  expect(s.change).toBe("b");
  expect(s.shown?.waiting).toEqual([]);
  // Only the first read's.
  expect(s.reloads).toBe(1);
});

test("a read after a change or an event keeps the page's waiting requests", async () => {
  const s = studio();
  await s.give(0, answer("a"));
  await s.event("waiting", ["heard"]);
  await s.run(() => s.hook.catchUp(undefined));
  await s.give(1, answer("b", { waiting: ["old"] }));
  expect(s.shown?.waiting).toEqual(["heard"]);
  await s.event("changed", { change: "c" });
  await s.give(2, answer("c", { waiting: ["old"] }));
  expect(s.shown?.waiting).toEqual(["heard"]);
});

test("a read asked for before a beta event carries the event's word", async () => {
  const s = studio();
  await s.give(0, answer("a", { beta: { limit: true } }));
  await s.event("changed", { change: "b" });
  await s.event("beta", null);
  await s.give(1, answer("b", { beta: { limit: true } }));
  expect(s.shown?.beta).toBeUndefined();
  await s.run(() => s.hook.catchUp(undefined));
  await s.event("beta", null);
  await s.give(2, answer("c", { beta: { limit: true } }));
  expect(s.change).toBe("c");
  expect(s.shown?.beta).toBeUndefined();
});

test("a dropped read after a change still gives its caller the newest project", async () => {
  const s = studio();
  await s.give(0, answer("a"));
  const read = vi.fn();
  let got: Promise<Project | undefined> | undefined;
  await s.run(() => {
    got = s.hook.catchUp(undefined, read);
  });
  await s.event("changed", { change: "c" });
  await s.give(2, answer("c"));
  await s.give(1, answer("b"));
  expect(s.change).toBe("c");
  expect((await got)?.trace[0]?.id).toBe("c");
  expect(read).toHaveBeenCalledWith(expect.objectContaining({ trace: s.shown?.trace }));
});

test("a waiting event heard while the read after a reconnect was going wins", async () => {
  const s = studio();
  await s.give(0, answer("a", { waiting: ["one"] }));
  await s.event("open");
  await s.event("open");
  await s.event("waiting", ["heard"]);
  await s.give(1, answer("b", { waiting: ["old"] }));
  expect(s.change).toBe("b");
  expect(s.shown?.waiting).toEqual(["heard"]);
});

test("a read after a change tells its caller, and marks the project with it", async () => {
  const s = studio();
  await s.give(0, answer("a"));
  const stamped = vi.fn();
  const read = vi.fn();
  await s.run(() => s.hook.catchUp(stamped, read));
  await s.give(1, answer("b"));
  expect(stamped).toHaveBeenCalledWith(1);
  expect(read).toHaveBeenCalledWith(expect.objectContaining({ readAfterTextSave: 1 }));
  expect(s.shown).toMatchObject({ readAfterTextSave: 1 });
});

test("a change whose read a read after it overtook still loads the preview, once", async () => {
  const s = studio();
  await s.give(0, answer("a"));
  await s.run(() => s.waiting.expect());
  await s.event("changed", { change: "b" });
  await s.run(() => s.hook.catchUp(undefined));
  await s.give(2, answer("b"));
  expect(s.note).toBe("updating");
  await s.give(1, answer("old"));
  expect(s.reloads).toBe(2);
  expect(s.note).toBe("none");
  expect(s.change).toBe("b");
});

test("two changes' reads that a reconnect's read overtook load the preview once", async () => {
  const s = studio();
  await s.give(0, answer("a"));
  await s.event("open");
  await s.run(() => s.waiting.expect());
  await s.event("changed", { change: "b" });
  await s.event("changed", { change: "c" });
  await s.event("open");
  await s.give(3, answer("c"));
  await s.give(2, answer("c"));
  await s.give(1, answer("b"));
  expect(s.reloads).toBe(2);
  expect(s.note).toBe("none");
});

test("a newer change loaded for an overtaken read is not loaded again by its own event", async () => {
  const s = studio();
  await s.give(0, answer("a"));
  await s.event("changed", { change: "b" });
  await s.run(() => s.hook.catchUp(undefined));
  const trace = ["c", "b", "a"].map((id) => ({ id, at: id, description: id, files: [] }));
  await s.give(2, answer("c", { trace }));
  await s.give(1, answer("b"));
  expect(s.reloads).toBe(2);
  await s.event("changed", { change: "c" });
  await s.give(3, answer("c", { trace }));
  expect(s.reloads).toBe(2);
});

test("the quiet reload after a kept first look still comes when a later read overtook it", async () => {
  const s = studio();
  await s.give(0, answer("a"));
  await s.run(() => s.hook.refresh(true));
  await s.run(() => s.hook.catchUp(undefined));
  await s.give(2, answer("b"));
  await s.give(1, answer("b"));
  expect(s.reloads).toBe(2);
  expect(s.quiet).toBe(true);
});
