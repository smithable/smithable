// biome-ignore lint/correctness/noNodejsModules: the test runs on Node and strips the types of generated code
import { stripTypeScriptTypes } from "node:module";
import { expect, test, vi } from "vitest";
import { viewerModule } from "./auth.js";

// The kit's caller.server.ts, as the generated apps get it (a path the build does not follow).
const path: string = "../templates/src/kit/caller.server.ts";
const tracePath: string = "../templates/src/kit/trace.server.ts";
type Viewer = { id: string; name: string; email: string; role: string; system?: true };
const kit = (await import(path)) as {
  handOut(viewer: Viewer | null): Viewer | null;
  asCaller<T>(viewer: Viewer | null, run: (caller: Viewer | null) => T, contract?: object): T;
  contracted<V extends object>(model: string, how: string, values: V): V;
  accepted(caller: unknown): Viewer | null;
  asApp<T>(job: string, run: () => T): T;
  currentRun(): { viewer: Viewer | null } | undefined;
  testCaller(viewer: Viewer): Viewer;
};
const { traced, outsideTrace } = (await import(tracePath)) as {
  traced(request: Request, address: undefined, run: () => Promise<Response>): Promise<Response>;
  outsideTrace<T>(run: () => T): T;
};

const member: Viewer = { id: "u1", name: "Maja", email: "maja@example.com", role: "member" };
const app: Viewer = { id: "timer:daily", name: "", email: "", role: "", system: true };

/** Runs inside a request of its own, as src/start.ts does. */
async function request<T>(run: () => T | Promise<T>): Promise<T> {
  let out: T | undefined;
  await traced(new Request("http://app.test/"), undefined, async () => {
    out = await run();
    return new Response();
  });
  return out as T;
}

const HAND_MADE = /not handed out by the app/;
const ELSEWHERE = /handed out for another request/;

test("a caller handed out is accepted in its request, and a visitor is null (T4720)", () =>
  request(() => {
    const caller = kit.handOut(member);
    expect(kit.accepted(caller)).toEqual(member);
    expect(kit.handOut(null)).toBeNull();
    expect(kit.accepted(null)).toBeNull();
  }));

test("a caller built by hand, copied or made from another one is refused", () =>
  request(() => {
    const caller = kit.handOut(member) as Viewer;
    for (const made of [
      member,
      { ...member, role: "admin" },
      { ...caller },
      { ...caller, role: "admin" },
      Object.create(caller),
      new Proxy(caller, {}),
      structuredClone(caller),
      undefined,
      "u1",
    ])
      expect(() => kit.accepted(made)).toThrow(HAND_MADE);
  }));

test("a caller cannot be changed, and is not the viewer it was made from", () =>
  request(() => {
    const viewer = { ...member };
    const caller = kit.handOut(viewer) as Viewer;
    expect(() => {
      caller.role = "admin";
    }).toThrow(TypeError);
    expect(() => Object.defineProperty(caller, "role", { value: "admin" })).toThrow(TypeError);
    expect(() => Object.setPrototypeOf(caller, { system: true })).toThrow(TypeError);
    viewer.role = "admin";
    expect(kit.accepted(caller)?.role).toBe("member");
  }));

test("a caller counts in no other request, also while its own still runs", async () => {
  let kept: Viewer | null = null;
  let end: () => void = () => {};
  const first = request(async () => {
    kept = kit.handOut(member);
    await new Promise<void>((resolve) => {
      end = resolve;
    });
    // Its own request still takes it, after the other one was refused it.
    expect(kit.accepted(kept)).toEqual(member);
  });
  await request(() => expect(() => kit.accepted(kept)).toThrow(ELSEWHERE));
  expect(() => kit.accepted(kept)).toThrow(ELSEWHERE);
  end();
  await first;
  await request(() => expect(() => kit.accepted(kept)).toThrow(ELSEWHERE));
});

test("code that follows in the same request gets the same caller", () =>
  request(() => {
    const caller = kit.handOut(member);
    kit.asCaller(caller, (hook) => {
      expect(hook).toBe(caller);
      expect(kit.accepted(hook)).toEqual(member);
    });
  }));

test("a job without a request is a run of its own: the app's caller is not kept for the next", async () => {
  let kept: Viewer | null = null;
  await kit.asCaller(app, async (caller) => {
    kept = caller;
    await Promise.resolve();
    expect(kit.accepted(caller)?.system).toBe(true);
    // A hook of what the job changed is part of the run.
    await kit.asCaller(caller, async (hook) => expect(hook).toBe(caller));
  });
  expect(() => kit.accepted(kept)).toThrow(ELSEWHERE);
  await kit.asCaller(app, async () => expect(() => kit.accepted(kept)).toThrow(ELSEWHERE));
  await request(() => expect(() => kit.accepted(kept)).toThrow(ELSEWHERE));
});

test("outside a request and a job nobody is handed a caller, and a request's counts no more", () =>
  request(() => {
    const caller = kit.handOut(member);
    outsideTrace(() => {
      expect(() => kit.accepted(caller)).toThrow(ELSEWHERE);
      expect(() => kit.handOut(member)).toThrow(/within a request or a job/);
    });
  }));

/** The app's own src/lib/viewer.server.ts, where `session` is what the request at hand is signed in as. */
function viewerOf(session: () => { user: object } | null) {
  type Auth = Parameters<typeof viewerModule>[0];
  const source = viewerModule({ signIn: { providers: ["google"] } } as unknown as Auth)
    .replace(/^import .*$/gm, "")
    .replace("export async function", "async function");
  const read = vi.fn(async () => session());
  const currentViewer = new Function(
    "currentRun",
    "traceWho",
    "getRequestHeaders",
    "auth",
    `${stripTypeScriptTypes(source)}\nreturn currentViewer;`,
  )(
    kit.currentRun,
    () => {},
    () => new Headers(),
    { api: { getSession: read } },
  ) as () => Promise<Viewer | null>;
  return { currentViewer, read };
}

test("a timer or a job is asked for whom it runs, never for the session its clock began in (T5605)", async () => {
  // A clock keeps what the request that started it held, its session too.
  const { currentViewer, read } = viewerOf(() => ({ user: member }));
  await request(async () => {
    expect(await currentViewer()).toMatchObject({ id: "u1" });
    expect(await kit.asApp("daily", currentViewer)).toEqual(app);
    await outsideTrace(async () => {
      expect(await kit.asCaller(app, currentViewer)).toEqual(app);
      // What follows a change nobody is named for: nobody, and not that person.
      expect(await kit.asCaller(null, currentViewer)).toBeNull();
      expect(await kit.asCaller(member, currentViewer)).toEqual(member);
    });
    expect(read).toHaveBeenCalledTimes(1);
    // In a request the session says who asks, also in code that runs as somebody else.
    expect(await kit.asCaller(app, currentViewer)).toMatchObject({ id: "u1" });
  });
});

test("a test's caller counts in every request of the test, and is made in a test run only", async () => {
  const caller = kit.testCaller(member);
  expect(kit.accepted(caller)).toEqual(member);
  await request(() => expect(kit.accepted(caller)).toEqual(member));
  vi.stubEnv("MODE", "production");
  try {
    expect(() => kit.testCaller(member)).toThrow(/test run only/);
  } finally {
    vi.unstubAllEnvs();
  }
});

test("an action's contract holds its run and what it waits for, not what comes through asCaller again", async () => {
  const contract = { action: "tidy", writes: { Order: ["status"], Note: true } };
  const refused = /The action tidy may not/;
  await kit.asCaller(
    member,
    async (caller) => {
      await Promise.resolve();
      expect(kit.contracted("Order", "update", { status: "closed", total: undefined })).toEqual({
        status: "closed",
      });
      expect(() => kit.contracted("Order", "update", { status: "x", total: 1 })).toThrow(refused);
      expect(() => kit.contracted("Order", "update", () => ({ total: 1 }))).toThrow(
        "The action tidy may not update Order: its touches name only Order.status.",
      );
      expect(() => kit.contracted("Order", "create", { status: "x" })).toThrow(refused);
      expect(() => kit.contracted("Order", "remove", {})).toThrow(refused);
      expect(() => kit.contracted("Other", "update", {})).toThrow(refused);
      for (const how of ["create", "update", "remove"]) kit.contracted("Note", how, { any: 1 });
      // A value read twice is not another the second time.
      let reads = 0;
      const shifty = {
        get status() {
          return ++reads;
        },
      };
      expect(kit.contracted("Order", "update", shifty)).toEqual({ status: 1 });
      const hook = await kit.asCaller(caller, async () => {
        await Promise.resolve();
        return kit.contracted("Other", "create", { free: true });
      });
      expect(hook).toEqual({ free: true });
      kit.asApp("daily", () => kit.contracted("Other", "create", {}));
      expect(() => kit.contracted("Other", "create", {})).toThrow(refused);
    },
    contract,
  );
  expect(kit.contracted("Other", "create", { free: true })).toEqual({ free: true });
});
