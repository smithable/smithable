import type { Plugin } from "vite";

/** The most the Look part of Studio may weigh, in bytes of code before compression. */
export const LOOK_LIMIT = 150_000;

/** What opens the Look part: the look editor, and the adapter's writer of a theme's CSS. */
const LOOK = [
  /[\\/]LookEditorDialog\.tsx$/,
  /[\\/]adapter-tanstack[\\/](dist|src)[\\/]themes\.[jt]s$/,
];

/**
 * Fails the build when the Look part is over the limit: every file that opening Look loads and the
 * first page has not loaded already. It fails too when a module it starts from is in no file of its
 * own, so that a renamed or no longer lazily loaded one does not leave the check with nothing to hold.
 */
export const lookSize = (from = LOOK, limit = LOOK_LIMIT): Plugin => ({
  name: "smithable:look-size",
  generateBundle(_options, bundle) {
    const files = Object.values(bundle).filter((file) => file.type === "chunk");
    const named = new Map(files.map((file) => [file.fileName, file]));
    /** The files the given ones load, without going into those of `known`. */
    const reach = (start: string[], later: boolean, known = new Set<string>()) => {
      const found = new Set<string>();
      const visit = (name: string) => {
        const file = named.get(name);
        if (!file || known.has(name) || found.has(name)) return;
        found.add(name);
        for (const next of file.imports) visit(next);
        if (later) for (const next of file.dynamicImports) visit(next);
      };
      for (const name of start) visit(name);
      return found;
    };
    const first = reach(
      files.filter((file) => file.isEntry).map((file) => file.fileName),
      false,
    );
    const starts = from.map((module) => {
      const file = files.find((f) => f.moduleIds.some((id) => module.test(id)));
      if (!file || first.has(file.fileName))
        this.error(
          `${module} is in no file that loads with Look: apps/studio/look-size.ts names it.`,
        );
      return file.fileName;
    });
    const look = [...reach(starts, true, first)];
    const size = look.reduce(
      (sum, name) => sum + Buffer.byteLength(named.get(name)?.code ?? ""),
      0,
    );
    if (size > limit)
      this.error(`Look loads ${size} bytes of code, over ${limit}: ${look.join(", ")}.`);
  },
});
