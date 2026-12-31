import { expect, test, vi } from "vitest";
import type { Project } from "./api";
import { inTurn } from "./changes";
import type { Spec } from "./engine";
import { type LookChange, LookSession } from "./first-look";
import {
  BackgroundPreview,
  backgroundChange,
  onlyTextSince,
  sectionBackground,
} from "./preview-background";

const place = "pages.home.story";
const choice = (band: "primary" | "muted" | "inverse") => ({ place, background: { band } });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("rapid background choices paint immediately and a refusal takes the last saved choice back, through a pending text save", async () => {
  const paint = vi.fn();
  const preview = new BackgroundPreview(paint);
  const queue = { current: Promise.resolve() as Promise<unknown> };
  const writes: string[] = [];
  const first = deferred<LookChange>();
  const started = deferred<void>();
  const words = deferred<void>();
  const refused = deferred<LookChange>();
  const look = new LookSession(
    { values: { band: "none" }, revision: "start" },
    async (change, revision, keepText) => {
      writes.push(`undo:${change}:${revision}:${keepText}`);
      return { ok: true, output: "", revision: "cancelled" };
    },
  );
  const save = inTurn(
    queue,
    async (
      band: "primary" | "muted",
      result: Promise<LookChange>,
      settle: (saved: boolean) => void,
    ) => {
      try {
        await look.set("band", band, (revision) => {
          writes.push(`${band}:${revision}`);
          started.resolve();
          return result;
        });
        settle(true);
      } catch {
        settle(false);
      }
    },
  );
  const a = save("primary", first.promise, preview.tryOn(choice("primary"), {}));
  const typing = inTurn(queue, async () => {
    writes.push("text");
    await words.promise;
    look.followText("one", "with-text");
  })();
  const b = save("muted", refused.promise, preview.tryOn(choice("muted"), {}));
  expect(paint).toHaveBeenLastCalledWith(place, { band: "muted" });
  await started.promise;
  expect(writes).toEqual(["primary:start"]);
  first.resolve({ ok: true, output: "", revision: "one", change: "one" });
  await a;
  // A confirmation and the earlier display cannot cover the newest queued choice.
  preview.confirm(choice("inverse"));
  expect(paint).toHaveBeenLastCalledWith(place, { band: "muted" });
  words.resolve(undefined);
  await typing;
  refused.resolve({ ok: false, output: "Refused" });
  await b;
  expect(writes).toEqual(["primary:start", "text", "muted:with-text"]);
  expect(paint).toHaveBeenLastCalledWith(place, { band: "primary" });
  await look.finish(false);
  expect(writes.at(-1)).toBe("undo:one:with-text:true");
  preview.seen(place, "document");
  expect(preview.canConfirm({ place, background: {} })).toBe(false);
  preview.loaded("document");
  preview.seen(place, "document");
  expect(preview.canConfirm({ place, background: {} })).toBe(true);
  preview.confirm({ place, background: {} });
  expect(paint).toHaveBeenLastCalledWith(place, {});
});

test("only recorded text edits can advance an open section's revision", () => {
  const before = {
    files: { ux: "same", content: "before" },
    trace: [{ id: "first" }],
    lookProject: "app",
  } as Project;
  const after = {
    ...before,
    files: { ux: "same", content: "after" },
    trace: [{ id: "second", operation: { op: "setText", args: {} } }, ...before.trace],
  } as Project;
  expect(onlyTextSince(before, after)).toBe(true);
  expect(onlyTextSince(before, { ...after, files: { ...after.files, ux: "changed" } })).toBe(false);
  expect(onlyTextSince(before, { ...after, trace: after.trace.slice(0, 1) })).toBe(false);
});

test("background prediction allows plain hero shapes and retains refresh for structural choices", () => {
  const spec = {
    ir: {
      pages: [
        {
          id: "home",
          sections: [
            { name: "hero", kind: "hero" },
            { name: "story", kind: "text" },
          ],
        },
      ],
    },
    ux: { pages: { home: { looks: {} } } },
  } as unknown as Spec;
  const hero = { page: "home", section: "hero", key: "layout" } as const;
  expect(sectionBackground(spec, hero, "shapes-fan")).toEqual({
    place: "pages.home.hero",
    background: { field: "shapes-fan" },
  });
  expect(sectionBackground(spec, hero, "cover")).toBeUndefined();
  const compact = {
    ...spec,
    ux: { ...spec.ux, pages: { home: { header: { compact: "scroll" } } } },
  } as Spec;
  const story = { ...hero, section: "story", key: "band" } as const;
  expect(sectionBackground(compact, story, "inverse")).toBeUndefined();
  expect(sectionBackground(compact, story, "primary")).toEqual(choice("primary"));

  const change = {
    files: ["smithable.ux.yml"],
    operation: { op: "setSectionLook", args: { ...story, value: "primary" } },
  };
  expect(backgroundChange(change)).toEqual(story);
  expect(
    backgroundChange({ ...change, files: [...change.files, "smithable.yml"] }),
  ).toBeUndefined();
});

test("a list on a picture takes no background of its own, one beside a picture does", () => {
  const spec = (image: string) =>
    ({
      ir: { pages: [{ id: "home", sections: [{ name: "story", kind: "records" }] }] },
      ux: { pages: { home: { looks: { story: { image } } } } },
      content: {
        pages: { home: { sections: { story: { image: { src: "images/a.webp", alt: "A" } } } } },
      },
    }) as unknown as Spec;
  const story = { page: "home", section: "story", key: "band" } as const;
  expect(sectionBackground(spec("behind"), story, "primary")).toBeUndefined();
  expect(sectionBackground(spec("left"), story, "primary")).toEqual(choice("primary"));
});
