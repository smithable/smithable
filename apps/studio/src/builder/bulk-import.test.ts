import { expect, test } from "vitest";
import { AT_ONCE, createImports, type ImportService } from "./bulk-import";
import type { StoredFile } from "./photo-library";

const file = (name: string) => new File(["x"], name, { type: "image/jpeg", lastModified: 1 });
const stored = (id: string, state: StoredFile["state"], error?: string): StoredFile => ({
  id,
  name: id,
  kind: "image",
  state,
  ...(error ? { error } : {}),
  here: false,
});
const memory = () => {
  const kept = new Map<string, string>();
  return {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
  };
};
const ids = () => {
  let n = 0;
  return () => `i${++n}`;
};
const settled = () => new Promise((r) => setTimeout(r, 0));
async function until(check: () => boolean) {
  for (let i = 0; i < 100 && !check(); i++) await settled();
  expect(check()).toBe(true);
}

/** A fake service that keeps one item per import id, as T1891 will, and counts what it stores. */
function fakeService({ refuse = new Set<string>() } = {}) {
  const items = new Map<string, string>();
  let inFlight = 0;
  let most = 0;
  const service: ImportService = {
    async upload(f, importId) {
      inFlight++;
      most = Math.max(most, inFlight);
      await settled();
      inFlight--;
      if (refuse.has(f.name)) return { why: "This file is too large." };
      const id = items.get(importId) ?? `m_${f.name.replace(/\W/g, "")}`;
      items.set(importId, id);
      return { id };
    },
    ready: async (id) => stored(id, "ready"),
    states: async () => new Map(),
  };
  return { service, items, most: () => most };
}

test("a rejected file in a batch fails alone; the others are ready, at most three at once", async () => {
  const fake = fakeService({ refuse: new Set(["big.jpg"]) });
  const imports = createImports(fake.service, { storage: memory(), newId: ids() });
  imports.add(["a.jpg", "b.jpg", "big.jpg", "c.jpg", "d.jpg"].map(file));
  await until(() => imports.entries().every((e) => e.state === "ready" || e.state === "failed"));
  expect(imports.entries().map((e) => [e.name, e.state, e.why])).toEqual([
    ["a.jpg", "ready", undefined],
    ["b.jpg", "ready", undefined],
    ["big.jpg", "failed", "This file is too large."],
    ["c.jpg", "ready", undefined],
    ["d.jpg", "ready", undefined],
  ]);
  expect(fake.most()).toBeLessThanOrEqual(AT_ONCE);
  expect(fake.items.size).toBe(4);
});

test("a retry sends only the failed files, under the import id each kept", async () => {
  const refuse = new Set(["b.jpg"]);
  const fake = fakeService({ refuse });
  const sent: string[] = [];
  const upload = fake.service.upload;
  fake.service.upload = (f, importId) => {
    sent.push(`${f.name}:${importId}`);
    return upload(f, importId);
  };
  const imports = createImports(fake.service, { storage: memory(), newId: ids() });
  imports.add([file("a.jpg"), file("b.jpg")]);
  await until(() =>
    imports
      .entries()
      .every((e) => e.state !== "queued" && e.state !== "uploading" && e.state !== "processing"),
  );
  const first = imports.entries().find((e) => e.name === "b.jpg")?.importId;
  refuse.clear();
  imports.retry();
  imports.retry(); // A second press while it is on its way sends nothing more.
  await until(() => imports.entries().every((e) => e.state === "ready"));
  expect(sent.filter((s) => s.startsWith("a.jpg"))).toHaveLength(1);
  expect(sent.filter((s) => s.startsWith("b.jpg"))).toEqual([`b.jpg:${first}`, `b.jpg:${first}`]);
  expect(fake.items.size).toBe(2);
});

test("the same import id sent twice is one library item", async () => {
  const fake = fakeService();
  const a = await fake.service.upload(file("a.jpg"), "same");
  const b = await fake.service.upload(file("a.jpg"), "same");
  expect(a).toEqual(b);
  expect(fake.items.size).toBe(1);
});

test("a reopened panel finds its batch: ready stays, processing is asked, missing is gone", async () => {
  const storage = memory();
  let finish: (f: StoredFile) => void = () => {};
  const first = createImports(
    {
      upload: async (f) => ({ id: `m_${f.name.replace(/\W/g, "")}` }),
      ready: (id) =>
        id === "m_slowjpg"
          ? new Promise((r) => {
              finish = r;
            })
          : Promise.resolve(stored(id, "ready")),
      states: async () => new Map(),
    },
    { storage, newId: ids() },
  );
  first.add([file("quick.jpg"), file("slow.jpg"), file("other.jpg")]);
  await until(() => first.entries().filter((e) => e.state === "processing").length === 1);
  void finish;
  // The panel closed and Studio was reloaded: a new store from the same tab's storage.
  const asked: string[][] = [];
  const again = createImports(
    {
      upload: async () => ({ why: "not asked" }),
      ready: async (id) => stored(id, "ready"),
      states: async (list) => {
        asked.push(list);
        return new Map([["m_slowjpg", stored("m_slowjpg", "ready")]]);
      },
    },
    { storage, newId: ids() },
  );
  expect(again.entries().map((e) => [e.name, e.state])).toEqual([
    ["quick.jpg", "ready"],
    ["slow.jpg", "processing"],
    ["other.jpg", "ready"],
  ]);
  await again.refresh();
  expect(asked).toEqual([["m_slowjpg"]]);
  expect(again.entries().map((e) => e.state)).toEqual(["ready", "ready", "ready"]);
});

test("after a reload a file still being sent fails, and one the service no longer shows is gone", async () => {
  const storage = memory();
  storage.setItem(
    "smithable.media-import",
    JSON.stringify([
      { key: "k1", importId: "x1", name: "half.jpg", state: "uploading" },
      { key: "k2", importId: "x2", name: "away.jpg", state: "processing", id: "m_away" },
      { key: 3, name: "broken" },
    ]),
  );
  const imports = createImports(
    {
      upload: async () => ({ why: "" }),
      ready: async (id) => stored(id, "ready"),
      states: async () => new Map(),
    },
    { storage, newId: ids() },
  );
  await imports.refresh();
  expect(imports.entries().map((e) => [e.name, e.state, e.why])).toEqual([
    ["half.jpg", "failed", "The upload stopped when Studio was reloaded. Add the file again."],
    ["away.jpg", "failed", "This file is no longer in the media library. Add it again."],
  ]);
  imports.retry(); // No bytes left to send: it says so and sends nothing.
  expect(imports.entries()[0]?.state).toBe("failed");
  imports.clear();
  expect(imports.entries()).toEqual([]);
});

test("a file added again after a reload stopped it is sent under its old import id", async () => {
  const storage = memory();
  storage.setItem(
    "smithable.media-import",
    JSON.stringify([
      { key: "k1", importId: "x1", name: "half.jpg", state: "uploading", print: "1:1" },
    ]),
  );
  const sent: string[] = [];
  const imports = createImports(
    {
      upload: async (f, importId) => {
        sent.push(`${f.name}:${importId}`);
        return { id: "m_half" };
      },
      ready: async (id) => stored(id, "ready"),
      states: async () => new Map(),
    },
    { storage, newId: ids() },
  );
  imports.add([file("half.jpg")]);
  await until(() => imports.entries()[0]?.state === "ready");
  expect(sent).toEqual(["half.jpg:x1"]);
  expect(imports.entries()).toHaveLength(1);
});

test("files waiting to be made ready leave room for the next uploads", async () => {
  const sent: string[] = [];
  const imports = createImports(
    {
      upload: async (f) => {
        sent.push(f.name);
        return { id: `m_${f.name.replace(/\W/g, "")}` };
      },
      ready: () => new Promise(() => {}),
      states: async () => new Map(),
    },
    { storage: memory(), newId: ids() },
  );
  imports.add(["a.jpg", "b.jpg", "c.jpg", "d.jpg", "e.jpg"].map(file));
  await until(() => sent.length === 5);
  expect(imports.entries().every((e) => e.state === "processing")).toBe(true);
});

test("after a reload more than 50 waiting files are asked about in parts; none is wrongly gone", async () => {
  const storage = memory();
  const saved = Array.from({ length: 51 }, (_, i) => ({
    key: `k${i}`,
    importId: `x${i}`,
    name: `f${i}.jpg`,
    state: "processing",
    id: `m_${i}`,
  }));
  storage.setItem("smithable.media-import", JSON.stringify(saved));
  const asked: number[] = [];
  const imports = createImports(
    {
      upload: async () => ({ why: "" }),
      ready: async (id) => stored(id, "ready"),
      states: async (list) => {
        asked.push(list.length);
        return new Map(list.map((id) => [id, stored(id, "ready")]));
      },
    },
    { storage, newId: ids() },
  );
  await imports.refresh();
  expect(asked).toEqual([50, 1]);
  expect(imports.entries().every((e) => e.state === "ready")).toBe(true);
});
