import { join } from "node:path";
import { STACK_PINS_HASH } from "@smithable/adapter-tanstack";
import { treeText } from "./secrets.js";

export function readGenerationLock(
  dir: string,
  text = () => treeText(join(dir, "smithable.lock")),
): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(text());
    return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The ids of the fixes the app was generated with; undefined in a lock from before they were listed. */
export function recordedFixes(dir: string, text?: () => string): Set<string> | undefined {
  const fixes = readGenerationLock(dir, text)?.fixes;
  return Array.isArray(fixes) ? new Set(fixes.filter((id) => typeof id === "string")) : undefined;
}

export function recordedStackPins(lock: Record<string, unknown> | undefined): string | undefined {
  const pins = lock?.stackPinsHash;
  return typeof pins === "string" && /^[a-f0-9]{64}$/.test(pins) ? pins : undefined;
}

export function stackPinsNotice(pins: string | undefined): string | undefined {
  if (pins !== undefined && pins !== STACK_PINS_HASH)
    return "Stack pins changed since this project's lock.";
}
