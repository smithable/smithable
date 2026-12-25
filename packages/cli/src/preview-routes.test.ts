import { EventEmitter } from "node:events";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { keepRoutesListed } from "./preview-routes.js";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/**
 * A dev server whose router lists the files as the real one does: a look that fails drops what was
 * said to it meanwhile, and the list stays as it was.
 */
function served(files: Set<string>) {
  let list = [...files];
  let running: Promise<void> | undefined;
  const invalidated: string[] = [];
  const watchChange = vi.fn((_id: string, _change: { event: string }): Promise<void> => {
    running ??= (async () => {
      const found = [...files];
      await new Promise((r) => setTimeout(r, 50));
      if (found.every((f) => files.has(f))) list = found;
      running = undefined;
    })();
    return running;
  });
  const watcher = new EventEmitter();
  const server = {
    config: { plugins: [{ name: "tanstack:router-generator", watchChange }] },
    watcher,
    environments: {
      client: {
        moduleGraph: {
          getModulesByFile: (file: string) => [file],
          invalidateModule: (file: string) => invalidated.push(file),
        },
      },
    },
  };
  const again = keepRoutesListed(server as never, "/app");
  // The dev server tells its own plugin of each file, and the watcher's other listeners.
  const gone = (name: string) => {
    files.delete(name);
    void watchChange(`/app/src/routes/${name}`, { event: "delete" });
    watcher.emit("unlink", `/app/src/routes/${name}`);
  };
  return { again, gone, watcher, watchChange, invalidated, list: () => list };
}

test("a route file that goes while the router looks at them is not left in its list", async () => {
  const s = served(new Set(["__root.tsx", "a.tsx", "b.tsx", "c.tsx"]));
  s.gone("a.tsx");
  await vi.advanceTimersByTimeAsync(20);
  s.gone("b.tsx");
  await vi.advanceTimersByTimeAsync(100);
  // The look that ran as b went failed, and nothing looks again by itself.
  expect(s.list()).toContain("b.tsx");
  await vi.advanceTimersByTimeAsync(1000);
  expect(s.list()).toEqual(["__root.tsx", "c.tsx"]);
  expect(s.invalidated).toEqual(["/app/src/routeTree.gen.ts"]);
});

test("whoever waits for a change to settle has the routes looked at at once, joined to a failing look or not", async () => {
  const s = served(new Set(["__root.tsx", "a.tsx", "b.tsx"]));
  s.gone("a.tsx");
  await vi.advanceTimersByTimeAsync(20);
  s.gone("b.tsx");
  const done = s.again();
  await vi.advanceTimersByTimeAsync(150);
  await done;
  expect(s.list()).toEqual(["__root.tsx"]);
  // Nothing moved since: not looked at again.
  const looks = s.watchChange.mock.calls.length;
  await s.again();
  await vi.advanceTimersByTimeAsync(1000);
  expect(s.watchChange.mock.calls.length).toBe(looks);
});

test("a look that fails out loud stops neither the preview nor whoever waits, and is made again", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    const s = served(new Set(["__root.tsx", "a.tsx"]));
    // By the timer, both times: a rejection nobody caught would fail this run.
    s.watchChange.mockRejectedValueOnce(new Error("gone")).mockRejectedValueOnce(new Error("gone"));
    s.watcher.emit("add", "/app/src/routes/b.tsx");
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.watchChange).toHaveBeenCalledTimes(2);
    expect(logged).toHaveBeenCalledTimes(2);
    // For whoever waits, the first time: the second look still finds what is there.
    s.watchChange.mockRejectedValueOnce(new Error("gone"));
    s.watcher.emit("add", "/app/src/routes/c.tsx");
    const done = s.again();
    await vi.advanceTimersByTimeAsync(100);
    await expect(done).resolves.toBeUndefined();
    expect(s.watchChange).toHaveBeenCalledTimes(4);
    expect(s.invalidated).toHaveLength(2);
  } finally {
    logged.mockRestore();
  }
});

test("a file that is no route is not looked at", async () => {
  const s = served(new Set(["__root.tsx"]));
  s.watcher.emit("add", "/app/src/kit/Chart.tsx");
  s.watcher.emit("change", "/app/src/routes/a.tsx");
  await vi.advanceTimersByTimeAsync(1000);
  expect(s.watchChange).not.toHaveBeenCalled();
});
