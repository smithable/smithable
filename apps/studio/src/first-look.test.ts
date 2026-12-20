import { areaChoices, type UxIR } from "@smithable/core";
import { describe, expect, test, vi } from "vitest";
import {
  areaSuggestions,
  draftAfterApply,
  draftIsEmpty,
  draftSteps,
  draftWords,
  FirstLookReload,
  keepLook,
  LookSession,
  labKey,
  spendsLookDraft,
} from "./first-look";

describe("keep in the first-look picker", () => {
  test("each step runs on the revision the one before left", async () => {
    const seen: string[] = [];
    await keepLook("opening", [
      async (revision) => {
        seen.push(`pictures:${revision}`);
        return { ok: true, output: "Pictures", change: "c1", revision: "after-pictures" };
      },
      async (revision) => {
        seen.push(`theme:${revision}`);
        return { ok: true, output: "Theme", change: "c2", revision: "after-theme" };
      },
    ]);
    expect(seen).toEqual(["pictures:opening", "theme:after-pictures"]);
  });
  test("a refused step stops the rest", async () => {
    const seen: string[] = [];
    await expect(
      keepLook("opening", [
        async () => ({ ok: false, output: "Offline" }),
        async () => {
          seen.push("theme");
          return { ok: true, output: "Theme" };
        },
      ]),
    ).rejects.toThrow("Offline");
    expect(seen).toEqual([]);
  });
  test("nothing chosen makes no change", async () => {
    await expect(keepLook("opening", [])).resolves.toBeUndefined();
  });
});

describe("preview handoff after Keep", () => {
  test("a theme opens Smith immediately and its late refresh is quiet", async () => {
    const refresh = vi.fn();
    const reload = new FirstLookReload(refresh);

    reload.record("12345679abc");
    await reload.finish(true);
    expect(refresh).not.toHaveBeenCalled();
    expect(reload.changed("1234567")).toBe(true);
    expect(reload.changed("1234567")).toBe(false);
    expect(reload.changed("unrelated")).toBe(false);
    expect(refresh.mock.calls).toEqual([[true]]);
  });

  test("picture and theme changes wait for only the final frame, even with an early event", async () => {
    const refresh = vi.fn();
    const reload = new FirstLookReload(refresh);
    const openSmith = vi.fn();

    expect(reload.changed("abcdef0")).toBe(true);
    reload.record("abcdef01234");
    reload.record("12345679abc");
    expect(reload.changed("1234567")).toBe(true);
    const wait = reload.finish(true, true).then(openSmith);

    expect(refresh.mock.calls).toEqual([[true]]);
    await Promise.resolve();
    expect(openSmith).not.toHaveBeenCalled();

    reload.ready();
    await wait;
    expect(openSmith).toHaveBeenCalledOnce();
  });

  test("a refused Keep leaves an earlier picture write on the normal refresh path", async () => {
    const refresh = vi.fn();
    const reload = new FirstLookReload(refresh);
    const save = keepLook(
      "opening",
      [
        async () => {
          reload.changed("abcdef0");
          return { ok: true, output: "Pictures", change: "abcdef01234" };
        },
        async () => ({ ok: false, output: "Theme was refused" }),
      ],
      (change) => reload.record(change),
    );

    await expect(save).rejects.toThrow("Theme was refused");
    await reload.finish(false);
    expect(refresh.mock.calls).toEqual([[false]]);
    expect(reload.changed("abcdef0")).toBe(false);
  });

  test("a slow picture frame releases Smith at the deadline and still reloads quietly", async () => {
    vi.useFakeTimers();
    try {
      const refresh = vi.fn();
      const reload = new FirstLookReload(refresh);
      const openSmith = vi.fn();

      reload.record("12345679abc");
      const wait = reload.finish(true, true).then(openSmith);
      await vi.advanceTimersByTimeAsync(3999);
      expect(openSmith).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await wait;
      expect(openSmith).toHaveBeenCalledOnce();
      expect(reload.changed("1234567")).toBe(true);
      expect(refresh.mock.calls).toEqual([[true]]);
      reload.ready();
      expect(openSmith).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the Look panel's own changes", () => {
  function panel() {
    let revision = "opening";
    let counter = 0;
    const calls: string[] = [];
    const applied: string[] = [];
    const session = new LookSession(
      { values: { preset: "simple", font: "" }, revision },
      async (change, expected) => {
        calls.push(`undo:${change}`);
        if (expected !== revision || change !== applied.at(-1))
          return { ok: false, output: "Another change came between." };
        applied.pop();
        revision = `undo${++counter}`;
        return { ok: true, output: "Undone", revision };
      },
    );
    const set = (key: string, value: string) =>
      session.set(key, value, async (expected) => {
        calls.push(`${key}:${value}`);
        if (expected !== revision) return { ok: false, output: "Another change came between." };
        revision = `change${++counter}`;
        applied.push(revision);
        return { ok: true, output: "Applied", change: revision, revision };
      });
    return { session, set, calls, external: () => (revision = "someone-else") };
  }
  test("Cancel undoes each setting's change, newest first", async () => {
    const p = panel();
    await p.set("font", "Inter");
    await p.set("preset", "paper");
    await p.session.finish(false);
    expect(p.calls).toEqual(["font:Inter", "preset:paper", "undo:change2", "undo:change1"]);
    expect(p.session.changed).toBe(false);
  });
  test("choosing the latest setting again replaces its change; an earlier one stays", async () => {
    const p = panel();
    await p.set("font", "Inter");
    await p.set("font", "Lora");
    await p.set("preset", "paper");
    await p.set("font", "");
    expect(p.calls).toEqual(["font:Inter", "undo:change1", "font:Lora", "preset:paper", "font:"]);
  });
  test("a value read later counts as the opening value until it is changed", async () => {
    const p = panel();
    p.session.know("pictures", "photos");
    await p.set("pictures", "photos");
    expect(p.calls).toEqual([]);
    await p.set("pictures", "drawings");
    p.session.know("pictures", "photos");
    await p.set("pictures", "drawings");
    expect(p.calls).toEqual(["pictures:drawings"]);
  });
  test("Cancel refuses after another writer's change and undoes nothing more", async () => {
    const p = panel();
    await p.set("font", "Inter");
    p.external();
    await expect(p.session.finish(false)).rejects.toThrow("Another change");
    expect(p.session.changed).toBe(true);
  });

  test("a confirmed removal rebases a later Apply and Cancel leaves the removal in history", async () => {
    const undo = vi.fn(async () => ({ ok: true, output: "Undone", revision: "after-undo" }));
    const session = new LookSession({ values: {}, revision: "opening" }, undo);
    await session.set(
      "apply-1",
      "compact",
      async () => ({ ok: true, output: "", change: "page-change", revision: "page-revision" }),
      "home",
    );
    const removed = vi.fn(async () => ({
      ok: true,
      output: "",
      change: "removal",
      revision: "removed",
    }));
    await session.remove("page-revision", removed, "home");
    const keepDraft = vi.fn(async () => ({
      ok: true,
      output: "",
      change: "global-change",
      revision: "global-revision",
    }));
    await session.set("apply-2", "Lora", keepDraft);
    expect(keepDraft).toHaveBeenCalledWith("removed");
    await session.finish(false, undefined, "latest-observed");
    expect(undo.mock.calls).toEqual([["global-change", "latest-observed", true]]);
  });

  test("the look editor's changes in one session never share a key, visit after visit (T4298)", async () => {
    // The editor is closed by Back and opened again while the session goes on: a key it used before
    // holds the value already, and the session would skip the write yet report it done.
    expect(new Set([labKey("lab"), labKey("lab"), labKey("look-settings")]).size).toBe(3);
    const session = new LookSession({ values: {}, revision: "opening" }, vi.fn());
    const write = vi.fn(async () => ({ ok: true, output: "", change: "c", revision: "r" }));
    await session.set(labKey("look-settings"), "saved", write);
    await session.set(labKey("look-settings"), "saved", write);
    expect(write).toHaveBeenCalledTimes(2);
    const skipped = vi.fn(async () => ({ ok: true, output: "", change: "c", revision: "r" }));
    await session.set("same", "saved", write);
    await session.set("same", "saved", skipped);
    expect(skipped).not.toHaveBeenCalled();
  });

  test("an Apply spends what Look tried on only in the scope Look was in", () => {
    expect(spendsLookDraft(undefined, undefined)).toBe(true);
    expect(spendsLookDraft("home", "home")).toBe(true);
    expect(spendsLookDraft("home", undefined)).toBe(false);
    expect(spendsLookDraft(undefined, "home")).toBe(false);
    expect(spendsLookDraft("offer", "home")).toBe(false);
  });

  test("a refused replacement keeps the last choice: it is written again, and Cancel still undoes it", async () => {
    const undo = vi.fn(async () => ({ ok: true, output: "", revision: "after-undo" }));
    const session = new LookSession({ values: { field: "" }, revision: "opening" }, undo);
    const pools = vi.fn(async () => ({ ok: true, output: "", change: "pools", revision: "r1" }));
    await session.set("field", "soft-pools", pools);
    const refusedWrite = vi.fn(async () => ({ ok: false, output: "Refused: over hero." }));
    await expect(session.set("field", "none", refusedWrite)).rejects.toThrow("Refused: over hero.");
    // The earlier write was undone for the replacement and written again when it was refused.
    expect(undo).toHaveBeenCalledTimes(1);
    expect(pools).toHaveBeenCalledTimes(2);
    expect(pools).toHaveBeenLastCalledWith("after-undo");
    expect(session.refused).toBe(false);
    expect(session.changed).toBe(true);
    // The value it holds is the last good one: choosing it again writes nothing, Cancel undoes it.
    const again = vi.fn(async () => ({ ok: true, output: "", change: "x", revision: "x" }));
    await session.set("field", "soft-pools", again);
    expect(again).not.toHaveBeenCalled();
    await session.finish(false);
    expect(undo).toHaveBeenCalledTimes(2);
  });

  test("a refused replacement whose earlier choice cannot be put back stops the session", async () => {
    const undo = vi.fn(async () => ({ ok: true, output: "", revision: "after-undo" }));
    const session = new LookSession({ values: { field: "" }, revision: "opening" }, undo);
    let calls = 0;
    const pools = vi.fn(async () =>
      ++calls === 1
        ? { ok: true, output: "", change: "pools", revision: "r1" }
        : { ok: false, output: "Gone." },
    );
    await session.set("field", "soft-pools", pools);
    await expect(
      session.set("field", "none", async () => ({ ok: false, output: "Refused." })),
    ).rejects.toThrow("Refused. The choice before could not be put back: Gone.");
    expect(session.refused).toBe(true);
  });

  test("a refused removal leaves the rollback target and revision where they were", async () => {
    const p = panel();
    await p.set("font", "Inter");
    const remove = vi.fn(async () => ({ ok: false, output: "Postponed" }));
    await expect(p.session.remove("change1", remove, "home")).rejects.toThrow("Postponed");
    await p.session.finish(false);
    expect(p.calls).toEqual(["font:Inter", "undo:change1"]);
  });
});

describe("a look tried on in Look's preview (T4161)", () => {
  const name = (value: string) => value.toUpperCase();
  test("empty until something is tried on", () => {
    expect(draftIsEmpty({})).toBe(true);
    expect(draftIsEmpty({ density: "compact" })).toBe(false);
    // Back to the theme's own is a choice too: it is a reset to keep.
    expect(draftIsEmpty({ font: "" })).toBe(false);
  });
  test("keeping it: a reset for each setting put back, and one setTheme for the rest", () => {
    expect(draftSteps({})).toEqual([]);
    expect(draftSteps({ font: "Lora", density: "" }, "home")).toEqual([
      { op: "resetThemeOverride", args: { key: "density", page: "home" } },
      { op: "setTheme", args: { font: "Lora", page: "home" } },
    ]);
    expect(draftSteps({ density: "compact" })).toEqual([
      { op: "setTheme", args: { density: "compact" } },
    ]);
    expect(draftSteps({ preset: "forest", font: "", density: "compact", primary: "" })).toEqual([
      { op: "resetThemeOverride", args: { key: "font" } },
      { op: "resetThemeOverride", args: { key: "primary" } },
      { op: "setTheme", args: { preset: "forest", density: "compact" } },
    ]);
  });
  test("after an Apply only what it kept comes off: a color changed meanwhile stays tried on", () => {
    const applied = { density: "compact", font: "" };
    expect(draftAfterApply(applied, applied)).toEqual({});
    expect(draftAfterApply({ ...applied, primary: "#112233" }, applied)).toEqual({
      primary: "#112233",
    });
    // The same setting changed again while it was written is not the one kept.
    expect(draftAfterApply({ density: "comfortable", font: "" }, applied)).toEqual({
      density: "comfortable",
    });
    // A theme left tried on for the lab (Customize keeps settings only) stays.
    expect(
      draftAfterApply({ preset: "forest", density: "compact" }, { density: "compact" }),
    ).toEqual({ preset: "forest" });
  });
  test("said in a few words", () => {
    expect(draftWords({ preset: "forest" }, name)).toBe("FOREST");
    expect(draftWords({ density: "compact", font: "Lora" }, name)).toBe(
      "the font Lora and compact density",
    );
    expect(draftWords({ preset: "a", font: "", primary: "#fff" }, name)).toBe(
      "A, the theme's font and the brand color",
    );
  });
});

describe("the looks suggested for the app's area", () => {
  const theme = (more: Partial<UxIR["theme"]> = {}): UxIR["theme"] => ({
    preset: "modern",
    density: "comfortable",
    motion: "subtle",
    ...more,
  });
  const offered = ["nordic", "craft", "navy", "editorial"];
  test("none without an area; with one, areaChoices' order, the same first look as smithable new", () => {
    expect(areaSuggestions(theme(), offered)).toEqual([]);
    expect(areaSuggestions(theme({ area: "trades" }), offered)).toEqual([
      { preset: "nordic", font: "Instrument Sans" },
      { preset: "craft", font: "Instrument Sans" },
    ]);
    for (const seed of [undefined, 0, 1, 6])
      expect(areaSuggestions(theme({ area: "trades" }), offered, seed)[0]).toEqual(
        areaChoices("trades", seed)[0],
      );
  });
  test("a body face the app sets itself is kept, and a theme not offered is left out", () => {
    expect(areaSuggestions(theme({ area: "trades", font: "Inter" }), offered)).toEqual([
      { preset: "nordic" },
      { preset: "craft" },
    ]);
    expect(areaSuggestions(theme({ area: "trades" }), ["craft"])).toEqual([
      { preset: "craft", font: "Instrument Sans" },
    ]);
  });
});
