// A generated app's file, by the zone that owns it.
import type { GeneratedFile } from "../shared.js";

export const generated = (path: string, content: string): GeneratedFile => ({
  path,
  content,
  zone: "generated",
});

export const custom = (path: string, content: string): GeneratedFile => ({
  path,
  content,
  zone: "custom",
});
