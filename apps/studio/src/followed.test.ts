import { afterEach, expect, test, vi } from "vitest";
import {
  followedNow,
  keepFollowed,
  keptFollowed,
  onFollowedElsewhere,
  stillFollowed,
} from "./followed";

afterEach(() => vi.unstubAllGlobals());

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
