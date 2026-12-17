import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  checkFollowed,
  FOLLOW_CHECK,
  followedNow,
  keepFollowed,
  keptFollowed,
  onFollowedElsewhere,
  refreshPeople,
  stillFollowed,
} from "./followed";

afterEach(() => vi.unstubAllGlobals());
// A storage the later tests keep followed people in.
beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
});

test("whom the preview is signed in as is kept for its project alone, until nobody is followed (T3805)", () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  expect(keptFollowed("/apps/shop")).toBeUndefined();
  keepFollowed("/apps/shop", "sample-maja");
  expect(keptFollowed("/apps/shop")).toBe("sample-maja");
  expect(keptFollowed("/apps/another-shop")).toBeUndefined();
  keepFollowed("/apps/shop");
  expect(keptFollowed("/apps/shop")).toBeUndefined();
  expect(storage.size).toBe(0);
});

test("a browser without storage follows as before", () => {
  vi.stubGlobal("localStorage", undefined);
  keepFollowed("/apps/shop", "sample-maja");
  expect(keptFollowed("/apps/shop")).toBeUndefined();
  expect(stillFollowed("/apps/shop", "sample-maja")).toBe(true);
});

test("a storage that is full follows as before, until a write is kept again", () => {
  let full = true;
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (full) throw new Error("QuotaExceededError");
      storage.set(key, value);
    },
    removeItem: (key: string) => storage.delete(key),
  });
  keepFollowed("/apps/shop", "sample-maja");
  expect(stillFollowed("/apps/shop", "sample-maja")).toBe(true);
  full = false;
  keepFollowed("/apps/shop", "sample-maja");
  storage.clear();
  expect(stillFollowed("/apps/shop", "sample-maja")).toBe(false);
});

test("another tab's sign-out or follow is heard, and the person followed here no longer counts (T3805)", () => {
  const storage = new Map<string, string>();
  const heard: ((e: Partial<StorageEvent>) => void)[] = [];
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.stubGlobal("window", {
    addEventListener: (_: string, listen: (typeof heard)[0]) => heard.push(listen),
    removeEventListener: (_: string, listen: (typeof heard)[0]) =>
      heard.splice(heard.indexOf(listen), 1),
  });
  const told: (string | undefined)[] = [];
  const stop = onFollowedElsewhere("/apps/shop", (id) => told.push(id));
  keepFollowed("/apps/shop", "sample-maja");
  const [key] = [...storage.keys()];
  // Replaced by the other tab.
  storage.set(key, "sample-emil");
  heard[0]({ key });
  expect(stillFollowed("/apps/shop", "sample-maja")).toBe(false);
  // Signed out there; then the whole storage cleared; another project's change is not ours.
  storage.delete(key);
  heard[0]({ key });
  heard[0]({ key: null });
  heard[0]({ key: "smithable:followed:/apps/another-shop" });
  expect(told).toEqual(["sample-emil", undefined, undefined]);
  expect(stillFollowed("/apps/shop", "sample-emil")).toBe(false);
  stop();
  expect(heard).toEqual([]);
});

test("gone is said only after a fresh read of this project, with what is kept looked at after it (T3805)", async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  const shop = "/apps/shop";
  const read =
    (ids: string[], project = shop, meanwhile = () => {}) =>
    async () => {
      await Promise.resolve();
      meanwhile();
      return { project, ids };
    };
  // Followed in another tab a moment ago: this tab's list was older, the fresh one knows them.
  keepFollowed(shop, "sample-emil");
  expect(await followedNow(shop, "sample-emil", read(["sample-emil"]))).toBe("here");
  // Really removed.
  expect(await followedNow(shop, "sample-emil", read([]))).toBe("gone");
  // Replaced, or signed out, in another tab while the list was read.
  const replaced = read([], shop, () => keepFollowed(shop, "sample-maja"));
  expect(await followedNow(shop, "sample-emil", replaced)).toBe("elsewhere");
  const signedOut = read([], shop, () => keepFollowed(shop));
  expect(await followedNow(shop, "sample-maja", signedOut)).toBe("elsewhere");
  // Another project was opened meanwhile.
  keepFollowed(shop, "sample-maja");
  expect(await followedNow(shop, "sample-maja", read([], "/apps/other"))).toBe("elsewhere");
  // A read that fails says nothing.
  await expect(
    followedNow(shop, "sample-maja", () => Promise.reject(new Error("503"))),
  ).rejects.toThrow("503");
  expect(keptFollowed(shop)).toBe("sample-maja");
});

test("a read that hangs is given up and the next one decides; its late answer is dropped (T3990)", async () => {
  vi.useFakeTimers();
  try {
    const shop = "/apps/shop";
    keepFollowed(shop, "sample-maja");
    let reads = 0;
    const read = () => {
      reads++;
      // The first read answers only after the second one has.
      return reads === 1
        ? new Promise<{ project: string; ids: string[] }>((resolve) =>
            setTimeout(() => resolve({ project: shop, ids: ["sample-maja"] }), 30_000),
          )
        : Promise.resolve({ project: shop, ids: [] });
    };
    const checked = checkFollowed(shop, "sample-maja", read, () => true);
    await vi.advanceTimersByTimeAsync(FOLLOW_CHECK.readMs + FOLLOW_CHECK.wait);
    expect((await checked).now).toBe("gone");
    expect(reads).toBe(2);
    // The late answer of the first read changes nothing, and nothing is read again.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reads).toBe(2);
  } finally {
    vi.useRealTimers();
  }
});

test("a check that gets no answer says so after its reads, and reads no more (T3990)", async () => {
  vi.useFakeTimers();
  try {
    const shop = "/apps/shop";
    keepFollowed(shop, "sample-maja");
    let reads = 0;
    const hangs = () => {
      reads++;
      return new Promise<{ project: string; ids: string[] }>(() => {});
    };
    const checked = checkFollowed(shop, "sample-maja", hangs, () => true);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect((await checked).now).toBe("unsure");
    expect(reads).toBe(FOLLOW_CHECK.tries);
    const failing = checkFollowed(
      shop,
      "sample-maja",
      () => Promise.reject(new Error("503")),
      () => true,
    );
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect((await failing).now).toBe("unsure");
  } finally {
    vi.useRealTimers();
  }
});

test("a removal is not acted on once the person followed, the project or the check has changed (T3990)", async () => {
  const shop = "/apps/shop";
  keepFollowed(shop, "sample-maja");
  // The check is given up (another person followed, another project) while the read is out.
  let held = true;
  const gone = async () => {
    held = false;
    return { project: shop, ids: [] };
  };
  expect((await checkFollowed(shop, "sample-maja", gone, () => held)).now).toBe("stale");
  // Another tab signed out or followed someone else meanwhile: kept for that tab, not restored here.
  const elsewhere = async () => {
    keepFollowed(shop, "sample-emil");
    return { project: shop, ids: [] };
  };
  expect((await checkFollowed(shop, "sample-maja", elsewhere, () => true)).now).toBe("elsewhere");
  // A read of another project says nothing about this one's people.
  keepFollowed(shop, "sample-maja");
  const other = async () => ({ project: "/apps/other", ids: [] });
  expect((await checkFollowed(shop, "sample-maja", other, () => true)).now).toBe("elsewhere");
  // Still there: here, with the read handed back.
  const here = async () => ({ project: shop, ids: ["sample-maja"] });
  expect(await checkFollowed(shop, "sample-maja", here, () => true)).toMatchObject({ now: "here" });
});

test("the sample users read again after a change: none answering is said, and a later ask recovers (T3990)", async () => {
  vi.useFakeTimers();
  try {
    let healthy = false;
    let reads = 0;
    const read = () => {
      reads++;
      return healthy ? Promise.resolve(["sample-emil"]) : new Promise<string[]>(() => {});
    };
    const first = refreshPeople(read, () => true);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(await first).toEqual({ unsure: true });
    expect(reads).toBe(FOLLOW_CHECK.tries);
    // Asked again, with the server back: the list is the answer, and a given-up ask says nothing.
    healthy = true;
    expect(await refreshPeople(read, () => true)).toEqual({ people: ["sample-emil"] });
    expect(await refreshPeople(read, () => false)).toEqual({ stale: true });
  } finally {
    vi.useRealTimers();
  }
});

test("what a read given up on says later is not the answer of the attempt after it (T3990)", async () => {
  vi.useFakeTimers();
  try {
    const shop = "/apps/shop";
    keepFollowed(shop, "sample-maja");
    const late: ((answer: { project: string; ids: string[] }) => void)[] = [];
    const read = () =>
      new Promise<{ project: string; ids: string[] }>((resolve) => late.push(resolve));
    const checked = checkFollowed(shop, "sample-maja", read, () => true);
    // The first read times out; the second starts.
    await vi.advanceTimersByTimeAsync(FOLLOW_CHECK.readMs + FOLLOW_CHECK.wait);
    expect(late).toHaveLength(2);
    // The second answers, then the first, late, with an older list of another project.
    late[1]({ project: shop, ids: ["sample-maja"] });
    late[0]({ project: "/apps/old", ids: [] });
    const got = await checked;
    expect(got.now).toBe("here");
    expect(got.fresh).toEqual({ project: shop, ids: ["sample-maja"] });
  } finally {
    vi.useRealTimers();
  }
});
