// A generated app's file, by the zone that owns it.
import type { GeneratedFile } from "../shared.js";

export const generated = (path: string, content: string): GeneratedFile => ({
  path,
  content,
  zone: "generated",
});

/** Created once; its code belongs to the project from then on. */
export const custom = (path: string, content: string): GeneratedFile => ({
  path,
  content,
  zone: "custom",
});
