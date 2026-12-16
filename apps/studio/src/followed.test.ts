import { afterEach, expect, test, vi } from "vitest";
import { keepFollowed, keptFollowed } from "./followed";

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
});
