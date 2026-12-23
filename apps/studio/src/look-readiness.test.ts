import { parseLookCommand } from "@smithable/core";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LOOK_FRAME_BODY } from "../../../packages/cli/src/look-frame-runtime";
import { useLookFrames as createLookFrames } from "../../../packages/look-editor/src/useLookFrames";

vi.mock("react", () => ({
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void) => effect(),
  useRef: (current: unknown) => ({ current }),
  useState: () => ["", vi.fn()],
}));

const parentOrigin = "https://studio.example";
const frameOrigin = "https://app.example";
const project = "project-1";
const generation = "boot:abcdef";
const generationResponse = (value = { project, generation }) =>
  Promise.resolve({ ok: true, json: async () => value });
type GenerationRead = (signal: AbortSignal) => ReturnType<typeof generationResponse>;
const stalled = () => new Promise<never>(() => {});

function preview(
  readGeneration: GenerationRead = () => generationResponse(),
  rendered = generation,
) {
  let parentListener: (event: MessageEvent) => void;
  let childListener: (event: MessageEvent) => void;
  const postToParent = vi.fn((data: unknown, origin: string) => {
    expect(origin).toBe(parentOrigin);
    queueMicrotask(() => receive(data));
  });
  const postToChild = vi.fn((data: { type: string; challenge?: string }, origin: string) => {
    expect(origin).toBe(frameOrigin);
    queueMicrotask(() =>
      childListener?.(new MessageEvent("message", { data, origin: parentOrigin })),
    );
  });
  const frameWindow = { postMessage: postToChild };
  function receive(data: unknown, origin = frameOrigin, source: object | null = frameWindow) {
    parentListener({ data, origin, source } as MessageEvent);
  }
  vi.stubGlobal("window", {
    addEventListener: (_: string, listener: typeof parentListener) => {
      parentListener = listener;
    },
  });
  const element = (contentWindow: object) =>
    ({
      contentWindow,
      isConnected: true,
      src: `${frameOrigin}/private-page?__sm_look=1`,
      dataset: { frame: "Private label" },
    }) as unknown as HTMLIFrameElement;
  const frame = element(frameWindow);
  const frames = new Set([frame]);
  const replace = vi.fn();
  const hook = createLookFrames(
    {
      kind: "local",
      request: vi.fn(async (_url, init) => {
        const binding = { ...JSON.parse(String(init?.body)), session: "session-1" };
        return Response.json({ ticket: "test-ticket", binding });
      }),
    },
    project,
    frameOrigin,
    { current: frames },
    undefined,
    "light",
    vi.fn(),
    vi.fn(),
    vi.fn(),
    replace,
  );
  const result = hook.waitCommitted(generation).catch((error: Error) => error.message);
  const loaded = () => hook.loaded(frame);
  function boot() {
    const parent = { postMessage: postToParent };
    const browser = {
      AbortController,
      Date,
      URL,
      clearTimeout,
      crypto,
      parseLookCommand,
      performance,
      setTimeout,
      lookConfig: { project, boot: "boot", parentOrigins: [parentOrigin] },
      window: {
        parent,
        addEventListener: (type: string, listener: typeof childListener) => {
          if (type !== "message") return;
          // The runtime authorizes the parent window as well as its origin.
          childListener = (event) =>
            listener({
              data: event.data,
              origin: event.origin,
              source: parent,
            } as unknown as MessageEvent);
        },
      },
      MutationObserver: class {
        observe() {}
      },
      location: new URL(frame.src),
      document: {
        body: { dataset: { hydrated: "true" } },
        documentElement: {},
        querySelector: () => null,
      },
      getComputedStyle: () => ({ getPropertyValue: () => rendered }),
      history: {},
      fetch: async (url: string, options: { signal: AbortSignal; body: string }) => {
        if (url !== "/__smithable/look/verify") return readGeneration(options.signal);
        const { document, generation } = JSON.parse(options.body);
        return Response.json({
          version: 1,
          project,
          document,
          generation,
          parentOrigin,
          ttl: 120000,
          session: "session-1",
        });
      },
    };
    new Function(...Object.keys(browser), LOOK_FRAME_BODY)(...Object.values(browser));
  }
  return {
    boot,
    element,
    frame,
    frames,
    hook,
    loaded,
    postToChild,
    postToParent,
    receive,
    replace,
    result,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test.each(["headers", "body"])(
  "a stalled generation %s read spends only the shared budget",
  async (part) => {
    const requests: AbortSignal[] = [];
    const f = preview(async (signal) => {
      requests.push(signal);
      if (part === "headers") return stalled();
      await new Promise((resolve) => setTimeout(resolve, 19000));
      return { ok: true, json: stalled };
    });
    f.boot();
    await vi.advanceTimersByTimeAsync(1);
    f.loaded();
    await vi.advanceTimersByTimeAsync(19999);
    expect(requests[0]?.aborted).toBe(true);
    expect(requests[1]?.aborted).toBe(false);
    expect(
      f.postToParent.mock.calls.filter(
        ([data]) => (data as { type: string }).type === "look-ready",
      ),
    ).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(requests[1]?.aborted).toBe(true);
    expect(await f.result).toContain("generation-timeout");
    expect(f.postToParent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "look-ready",
        status: "error",
        challenge: expect.stringMatching(/^.{8,}$/),
        detail: { phase: "generation-timeout", hydrated: true, css: "", endpoint: "" },
      }),
      parentOrigin,
    );
  },
);

test("a fresh challenge aborts the older challenged read without publishing its result", async () => {
  const signals: AbortSignal[] = [];
  const f = preview((signal) => {
    signals.push(signal);
    if (signals.length === 2) {
      return new Promise((resolve) => setTimeout(() => resolve(generationResponse()), 21000));
    }
    return generationResponse();
  });
  f.boot();
  await vi.advanceTimersByTimeAsync(1);
  f.loaded();
  await vi.advanceTimersByTimeAsync(100);
  const oldHello = f.postToChild.mock.lastCall?.[0];
  expect(oldHello?.type).toBe("look-hello");
  f.loaded();
  await vi.advanceTimersByTimeAsync(22000);
  expect(signals[1]?.aborted).toBe(true);
  expect(f.postToParent).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: "look-ready", challenge: oldHello?.challenge }),
    parentOrigin,
  );
  expect(f.postToParent).toHaveBeenLastCalledWith(
    expect.objectContaining({ type: "look-bound", generation }),
    parentOrigin,
  );
});

test("late iframe load retains awake and rejected readiness without issuing a challenge", async () => {
  const f = preview();
  f.boot();
  await vi.advanceTimersByTimeAsync(30000);
  expect(f.postToChild).not.toHaveBeenCalled();
  const failure = await f.result;
  expect(failure).toContain("waiting-for-load, awake-seen, ready-rejected");
  expect(failure).not.toMatch(/project-1|private-page|Private label|abcdef/);
});

test("load without awake or ready reports hello", async () => {
  const f = preview();
  f.loaded();
  f.receive(
    { type: "look-awake", source: "smithable-preview", version: 1, project },
    "https://other.example",
  );
  f.receive(
    { type: "look-ready", source: "smithable-preview", version: 1, project },
    frameOrigin,
    {},
  );
  f.receive(
    { type: "look-awake", source: "smithable-preview", version: 1, project },
    frameOrigin,
    null,
  );
  await vi.advanceTimersByTimeAsync(30000);
  expect(await f.result).toContain("waiting-for-ready, iframe-loaded, hello-sent.");
  expect(f.postToChild).toHaveBeenCalledTimes(1);
});

test.each(["awake-first", "load-first"])("a valid generation binds in %s order", async (order) => {
  const signals: AbortSignal[] = [];
  const f = preview((signal) => {
    signals.push(signal);
    return generationResponse();
  });
  const [first, second] = order === "awake-first" ? [f.boot, f.loaded] : [f.loaded, f.boot];
  first();
  await vi.advanceTimersByTimeAsync(1);
  second();
  await vi.advanceTimersByTimeAsync(20000);
  expect(f.postToChild).toHaveBeenCalledWith(
    expect.objectContaining({ type: "look-bind", project }),
    frameOrigin,
  );
  expect(f.postToParent).toHaveBeenLastCalledWith(
    expect.objectContaining({ type: "look-bound", generation, project }),
    parentOrigin,
  );
  expect(signals).toHaveLength(2);
  expect(signals.at(-1)?.aborted).toBe(false);
});

test.each([
  ["project", { project: "other-project", generation }, generation],
  ["boot", { project, generation: "old:abcdef" }, "old:abcdef"],
  ["CSS", { project, generation }, "boot:older"],
] as const)("a mismatch in %s prevents binding", async (_, value, rendered) => {
  const f = preview(() => generationResponse(value), rendered);
  f.loaded();
  f.boot();
  await vi.advanceTimersByTimeAsync(30000);
  expect(f.postToChild).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: "look-bind" }),
    frameOrigin,
  );
  expect(await f.result).toContain("The draft is kept");
});

test("a frame that never begins to load is replaced once, and its replacement confirms the save (T4840)", async () => {
  const f = preview();
  const firstLoad = f.frame.src;
  await vi.advanceTimersByTimeAsync(9999);
  expect(f.replace).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(f.replace).toHaveBeenCalledExactlyOnceWith(f.frame);
  expect(f.frame.src).toBe(firstLoad);
  // React takes the old element away and mounts the new one, which loads its own address.
  const child = { postMessage: vi.fn() };
  const next = f.element(child);
  const address = next.src;
  f.hook.detach(f.frame);
  f.frames.delete(f.frame);
  f.frames.add(next);
  f.hook.connect(next);
  const answer = (data: object) =>
    f.receive({ version: 1, source: "smithable-preview", project, ...data }, frameOrigin, child);
  // It answers before the next look at the frames, a second later.
  f.hook.loaded(next);
  const { challenge } = child.postMessage.mock.lastCall?.[0] ?? {};
  const ready = { document: "document-2", page: "/private-page", generation, navigation: 1 };
  answer({ type: "look-ready", ...ready, status: "ready", challenge });
  await vi.advanceTimersByTimeAsync(20000);
  expect(child.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: "look-bind", document: "document-2" }),
    frameOrigin,
  );
  expect(next.src).toBe(address);
  expect(f.replace).toHaveBeenCalledTimes(1);
  // The rest of the way is any frame's; here it stops after the binding, and the line says so.
  expect(await f.result).toContain("After 30.0 s: ready.");
});

test("a frame that has answered at all is not replaced (T4840)", async () => {
  const f = preview();
  await vi.advanceTimersByTimeAsync(5000);
  f.loaded();
  await vi.advanceTimersByTimeAsync(25000);
  expect(f.replace).not.toHaveBeenCalled();
  expect(await f.result).toContain("iframe-loaded");
});
