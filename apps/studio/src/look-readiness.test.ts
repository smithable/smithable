import { parseLookCommand } from "@smithable/core";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LOOK_FRAME_BODY } from "../../../packages/cli/src/look-frame-runtime";
import { useLookFrames as createLookFrames } from "../../../packages/look-editor/src/useLookFrames";

/** What the editor's status line is told. */
const said = vi.hoisted(() => vi.fn());
vi.mock("react", () => ({
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void) => effect(),
  useRef: (current: unknown) => ({ current }),
  useState: () => ["", said],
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
  css?: string,
  {
    saving = true,
    ticketMs = 0,
    refuse,
  }: { saving?: boolean; ticketMs?: number; refuse?: () => Promise<Response | undefined> } = {},
) {
  let drawn = { page: "private", notice: "" };
  let redrawn = () => {};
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
  const element = (contentWindow: object, copy = "wide-0") =>
    ({
      contentWindow,
      isConnected: true,
      src: `${frameOrigin}/private-page?__sm_look=1`,
      dataset: { frame: "Private label", copy },
    }) as unknown as HTMLIFrameElement;
  const frame = element(frameWindow);
  const frames = new Set([frame]);
  const replace = vi.fn(() => "wide-1");
  const hook = createLookFrames(
    {
      kind: "local",
      request: vi.fn(async (_url, init) => {
        if (ticketMs) await new Promise((resolve) => setTimeout(resolve, ticketMs));
        const binding = { ...JSON.parse(String(init?.body)), session: "session-1" };
        return Response.json({ ticket: "test-ticket", binding });
      }),
    },
    project,
    frameOrigin,
    { current: frames },
    css,
    "light",
    vi.fn(),
    vi.fn(),
    vi.fn(),
    replace,
  );
  const result = saving
    ? hook.waitCommitted(generation).catch((error: Error) => error.message)
    : undefined;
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
        constructor(heard: () => void) {
          redrawn = heard;
        }
        observe() {}
        disconnect() {}
      },
      location: new URL(frame.src),
      document: {
        body: {
          dataset: {
            hydrated: "true",
            get page() {
              return drawn.page;
            },
          },
        },
        documentElement: {},
        querySelector: (selector: string) =>
          selector === `[data-kit="${drawn.notice}"]` ? {} : null,
      },
      getComputedStyle: () => ({ getPropertyValue: () => rendered }),
      history: {},
      fetch: async (url: string, options: { signal: AbortSignal; body: string }) => {
        if (url !== "/__smithable/look/verify") return readGeneration(options.signal);
        const refused = await refuse?.();
        if (refused) return refused;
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
    /** The app draws something else in the same document. */
    draw(next: Partial<typeof drawn>) {
      drawn = { ...drawn, ...next };
      redrawn();
    },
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
  said.mockClear();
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

/**
 * A page that says it is ready, then draws something else while its ticket is made: the ticket comes
 * while the page still reads its generation for the second answer.
 */
async function drawnAgain(next: { page?: string; notice?: string }) {
  let slow = false;
  const f = preview(
    async () => {
      if (slow) await new Promise((resolve) => setTimeout(resolve, 50));
      return generationResponse();
    },
    undefined,
    undefined,
    { saving: false, ticketMs: 20 },
  );
  f.boot();
  await vi.advanceTimersByTimeAsync(1);
  f.loaded();
  await vi.advanceTimersByTimeAsync(1);
  const answers = (type: string) =>
    f.postToParent.mock.calls
      .map(([data]) => data as { type: string; status?: string; challenge?: string })
      .filter((data) => data.type === type && data.challenge !== "");
  expect(answers("look-ready").map((data) => data.status)).toEqual(["ready"]);
  slow = true;
  f.draw(next);
  await vi.advanceTimersByTimeAsync(25);
  expect(f.postToChild).toHaveBeenLastCalledWith(
    expect.objectContaining({ type: "look-bind" }),
    frameOrigin,
  );
  await vi.advanceTimersByTimeAsync(200);
  return answers;
}

test("a page refused just after it was ready is said to be, also when its ticket comes meanwhile (T5084)", async () => {
  const answers = await drawnAgain({ notice: "denied" });
  expect(answers("look-ready").map((data) => data.status)).toEqual(["ready", "denied"]);
  expect(answers("look-bound")).toEqual([]);
  expect(said).toHaveBeenLastCalledWith("This page is unavailable to the current viewer.");
});

test("a page ready again before its ticket came is given a new one (T5084)", async () => {
  const answers = await drawnAgain({ page: "other" });
  expect(answers("look-ready").map((data) => data.status)).toEqual(["ready", "ready"]);
  expect(answers("look-bound")).toHaveLength(1);
});

test("a ticket refused while the page reads its generation again leaves that answer to take the next (T5339)", async () => {
  let slow = false;
  let verifies = 0;
  const f = preview(
    async () => {
      if (slow) await new Promise((resolve) => setTimeout(resolve, 50));
      return generationResponse();
    },
    undefined,
    undefined,
    {
      saving: false,
      refuse: async () => {
        if (++verifies > 1) return undefined;
        await new Promise((resolve) => setTimeout(resolve, 20));
        return new Response(null, { status: 403 });
      },
    },
  );
  f.boot();
  await vi.advanceTimersByTimeAsync(1);
  f.loaded();
  await vi.advanceTimersByTimeAsync(1);
  expect(verifies).toBe(1);
  slow = true;
  f.draw({ page: "other" });
  await vi.advanceTimersByTimeAsync(200);
  const answers = f.postToParent.mock.calls
    .map(([data]) => data as { type: string; status?: string; challenge?: string })
    .filter((data) => data.challenge !== "");
  expect(answers.filter((data) => data.type === "look-ready").map((data) => data.status)).toEqual([
    "ready",
    "ready",
  ]);
  expect(answers.filter((data) => data.type === "look-bound")).toHaveLength(1);
});

/** Replaces the silent frame as React does; `answer` is what the new one's document says. */
async function replaced(f: ReturnType<typeof preview>, meanwhile = () => {}) {
  await vi.advanceTimersByTimeAsync(10000);
  const child = { postMessage: vi.fn() };
  meanwhile();
  const next = f.element(child, "wide-1");
  f.hook.detach(f.frame);
  f.frames.delete(f.frame);
  f.frames.add(next);
  f.hook.connect(next);
  f.hook.loaded(next);
  const told = () => child.postMessage.mock.lastCall?.[0] ?? {};
  const answer = async (data: object) => {
    f.receive({ version: 1, source: "smithable-preview", project, ...data }, frameOrigin, child);
    await vi.advanceTimersByTimeAsync(1);
  };
  const page = { document: "document-2", page: "/private-page", navigation: 1 };
  return { next, told, answer, page };
}

test("a frame that never begins to load is replaced once, and its replacement confirms the save (T4840)", async () => {
  const f = preview(undefined, undefined, ":root{}");
  await vi.advanceTimersByTimeAsync(9999);
  expect(f.replace).not.toHaveBeenCalled();
  const { next, told, answer, page } = await replaced(f);
  const address = next.src;
  expect(f.replace).toHaveBeenCalledExactlyOnceWith(f.frame);
  // All of it before the next look at the frames, a second later: no answer is missed.
  const { challenge } = told();
  await answer({ type: "look-ready", ...page, generation, status: "ready", challenge });
  expect(told()).toMatchObject({ type: "look-bind", document: "document-2" });
  const { type: _, ticket: __, ...binding } = told();
  const at = { ...binding, ...page, generation };
  await answer({ ...at, type: "look-bound" });
  expect(told()).toMatchObject({ type: "look-style" });
  await answer({ ...at, type: "look-applied", revision: told().revision });
  expect(told()).toMatchObject({ type: "look-reset", reason: "apply" });
  await answer({ ...at, type: "look-reset-done", revision: told().revision });
  await vi.advanceTimersByTimeAsync(1000);
  expect(await f.result).toBeUndefined();
  expect(next.src).toBe(address);
  await vi.advanceTimersByTimeAsync(60000);
  expect(f.replace).toHaveBeenCalledTimes(1);
});

test("a page opened just before the replacement comes does not take its place (T4840)", async () => {
  const f = preview(undefined, undefined, ":root{}");
  const other = f.element({ postMessage: vi.fn() });
  const address = other.src;
  const { next } = await replaced(f, () => {
    f.frames.add(other);
    f.hook.connect(other);
    // Loaded as any new frame is, and the replacement is still awaited.
    vi.advanceTimersByTime(1000);
    expect(other.src).not.toBe(address);
    f.hook.detach(other);
    f.frames.delete(other);
  });
  const own = next.src;
  await vi.advanceTimersByTimeAsync(3000);
  expect(next.src).toBe(own);
  expect(own).toBe(address);
});

test("the other view keeps its frame and its answers while one is replaced (T4840)", async () => {
  const f = preview(undefined, undefined, ":root{}");
  const phone = f.element({ postMessage: vi.fn() }, "phone-0");
  f.frames.add(phone);
  f.hook.connect(phone);
  await vi.advanceTimersByTimeAsync(5000);
  const address = phone.src;
  f.hook.loaded(phone);
  // As React does it: every ref is let go, and the new wide frame comes before the old phone one.
  await vi.advanceTimersByTimeAsync(5000);
  const next = f.element({ postMessage: vi.fn() }, "wide-1");
  for (const frame of [f.frame, phone]) {
    f.frames.delete(frame);
    f.hook.detach(frame);
  }
  for (const frame of [next, phone]) {
    f.frames.add(frame);
    f.hook.connect(frame);
  }
  const own = next.src;
  await vi.advanceTimersByTimeAsync(3000);
  expect(phone.src).toBe(address);
  expect(next.src).toBe(own);
  await vi.advanceTimersByTimeAsync(20000);
  expect(await f.result).toContain("waiting-for-ready, iframe-loaded");
  expect(f.replace).toHaveBeenCalledExactlyOnceWith(f.frame);
});

test("a replacement that shows the look of an earlier save does not confirm this one (T4840)", async () => {
  const f = preview(undefined, undefined, ":root{}");
  const { next, told, answer, page } = await replaced(f);
  const address = next.src;
  const { challenge } = told();
  const detail = { phase: "stale-css", hydrated: true, css: "boot:older0", endpoint: generation };
  await answer({ type: "look-ready", ...page, generation, status: "error", challenge, detail });
  // As any frame's: loaded once more, and then the wait says why it failed.
  expect(next.src).not.toBe(address);
  await vi.advanceTimersByTimeAsync(20000);
  expect(await f.result).toContain("After 30.0 s: waiting-for-load.");
  expect(f.replace).toHaveBeenCalledTimes(1);
});

test("a frame told to load again has its own ten seconds (T4840)", async () => {
  const f = preview();
  await vi.advanceTimersByTimeAsync(9500);
  f.loaded();
  const { challenge } = f.postToChild.mock.lastCall?.[0] ?? {};
  const detail = { phase: "stale-css", hydrated: true, css: "boot:older0", endpoint: generation };
  const page = { document: "document-1", page: "/private-page", navigation: 1 };
  f.receive({
    version: 1,
    source: "smithable-preview",
    project,
    type: "look-ready",
    ...page,
    generation,
    status: "error",
    challenge,
    detail,
  });
  await vi.advanceTimersByTimeAsync(9000);
  expect(f.replace).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(2000);
  expect(f.replace).toHaveBeenCalledExactlyOnceWith(f.frame);
  await vi.advanceTimersByTimeAsync(9000);
  expect(f.replace).toHaveBeenCalledTimes(1);
});

test("a frame that has answered at all is not replaced (T4840)", async () => {
  const f = preview();
  await vi.advanceTimersByTimeAsync(5000);
  f.loaded();
  await vi.advanceTimersByTimeAsync(25000);
  expect(f.replace).not.toHaveBeenCalled();
  expect(await f.result).toContain("iframe-loaded");
});
