import type { SectionGenerator } from "../../shared.js";
import { generated } from "../file.js";

export const plugins: SectionGenerator = {
  // A plugin's own files, only in its folder: everything else is built from its expansion.
  files: ({ ir, options }) =>
    (options.plugins ?? []).flatMap((plugin) => {
      const value = ir.extensions?.[plugin.key];
      if (value === undefined || !plugin.generate) return [];
      const folder = `src/generated/plugins/${plugin.key}/`;
      // Copied at once: a plugin may keep its file objects and change them the next time.
      const generate = plugin.generate.bind(plugin);
      const make = () => generate(value, ir).map(({ path, content }) => ({ path, content }));
      // First, so that a date a plugin keeps from its first run is never one of the two below.
      const files = make();
      const one = onDay(Date.UTC(2001, 1, 3, 4, 5, 6), make);
      const other = onDay(Date.UTC(2099, 10, 24, 15, 16, 17, 18), make);
      const at = Array.from({ length: Math.max(one.length, other.length) }).findIndex(
        (_, i) => one[i]?.path !== other[i]?.path || one[i]?.content !== other[i]?.content,
      );
      if (at >= 0)
        throw new Error(
          `The ${plugin.key} plugin does not write the same ${(one[at] ?? other[at])?.path} twice for the same spec, so the app would change by itself. Take out of its generate what comes from the date, a random value or an earlier run.`,
        );
      return files.map((file) => {
        if (!file.path.startsWith(folder) || file.path.includes(".."))
          throw new Error(
            `The ${plugin.key} plugin may only write files in ${folder}, not ${file.path}.`,
          );
        return generated(file.path, file.content);
      });
    }),
};

/**
 * Runs `make` with `Date` at a fixed moment, a millisecond later each time it is read, so that a
 * plugin that waits for the clock comes to an end. A plugin's files are compared between two such
 * days, one long past and one far ahead, since a file with today's date in it looks the same when
 * it is made twice in one moment; the files that are written come from a run with the real `Date`.
 * The stand-in is a function of its own: what a plugin sets on it is gone with it.
 */
function onDay<T>(moment: number, make: () => T): T {
  const Real = globalThis.Date;
  let at = moment;
  const now = () => at++;
  function Other(...args: unknown[]): unknown {
    if (!new.target) return new Real(now()).toString();
    const made = new.target === Other ? Real : new.target;
    return Reflect.construct(Real, args.length ? args : [now()], made);
  }
  Object.assign(Other, { now, parse: Real.parse, UTC: Real.UTC, prototype: Real.prototype });
  globalThis.Date = Other as unknown as DateConstructor;
  try {
    return make();
  } finally {
    globalThis.Date = Real;
  }
}
