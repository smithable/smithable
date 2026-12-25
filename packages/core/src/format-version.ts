// The format version each project file starts with: the spec (spec.ts) and its companions, the
// content file and the ux file, say an old and a new one alike.
import type { At, ParseContext } from "./context.js";

export function compareVersions(a: string, b: string): number {
  const [aMajor = 0, aMinor = 0] = a.split(".").map(Number);
  const [bMajor = 0, bMinor = 0] = b.split(".").map(Number);
  return aMajor - bMajor || aMinor - bMinor;
}

/**
 * Reports a file of another format version than this Smithable reads, and what to do about it:
 * `file` is what a message calls it ("spec"), `codes` its codes for an old and for a new one.
 * False when `found` is no version at all, for the caller to say how the file starts.
 */
export function reportOtherVersion(
  ctx: ParseContext,
  at: At,
  file: string,
  found: string | undefined,
  reads: string,
  codes: { old: string; newer: string } = { old: "invalid-version", newer: "invalid-version" },
): boolean {
  if (found === undefined || !/^\d+\.\d+$/.test(found)) return false;
  if (compareVersions(found, reads) < 0)
    ctx.error(
      at,
      codes.old,
      `This ${file} uses format version ${found}; this Smithable reads ${reads}.`,
      `Run \`smithable upgrade\` to migrate the ${file}.`,
    );
  else
    ctx.error(
      at,
      codes.newer,
      `This ${file} uses format version ${found}, which is newer than this Smithable supports (${reads}).`,
      "Update Smithable.",
    );
  return true;
}
