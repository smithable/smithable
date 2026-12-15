import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { kitSources, STACK_PINS_HASH, STACK_PROFILE } from "@smithable/adapter-tanstack";
import { readGenerationLock, recordedStackPins, stackPinsNotice } from "./generation-lock.js";
import { git } from "./git.js";
import { VERSION } from "./version.js";
export const templateKitRevision = createHash("sha256")
  .update(
    JSON.stringify(Object.entries(kitSources).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
  )
  .digest("hex");

/** An absent value in an old lock is unknown, not a difference by itself. */
export function runtimeDrift(dir: string): { compatible: boolean; differences: string[] } {
  const lock = readGenerationLock(dir);
  const differences = [
    ["engine version", lock?.smithable, VERSION],
    ["kit revision", lock?.kitRevision, templateKitRevision],
    ["stack pins", recordedStackPins(lock), STACK_PINS_HASH],
  ].flatMap(([name, recorded, current]) =>
    typeof name === "string" && typeof recorded === "string" && recorded && recorded !== current
      ? [name]
      : [],
  );
  return { compatible: lock?.stackProfile === STACK_PROFILE.id, differences };
}

export function runtimeUpgradeInstruction(dir: string): string | undefined {
  const { differences } = runtimeDrift(dir);
  return differences.length
    ? `The project's ${differences.join(", ")} ${differences.length === 1 ? "differs" : "differ"}. Run "smithable upgrade" to update and check the app first.`
    : undefined;
}
function json(dir: string, file: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(readFileSync(join(dir, file), "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
}
export function maintenanceInfo(dir: string) {
  const lock = readGenerationLock(dir),
    pkg = json(dir, "package.json");
  const generatedEngine = typeof lock?.smithable === "string" ? lock.smithable : undefined;
  const generatedProfile = typeof lock?.stackProfile === "string" ? lock.stackProfile : undefined;
  const generatedKit = typeof lock?.kitRevision === "string" ? lock.kitRevision : undefined;
  const generatedPins = recordedStackPins(lock);
  const dependencies = Object.fromEntries(
    Object.entries({
      ...((pkg?.dependencies ?? {}) as object),
      ...((pkg?.devDependencies ?? {}) as object),
    }).filter(([, version]) => typeof version === "string"),
  );
  let upgrade: { commit: string; from: string; to: string; engine: string } | undefined;
  const history = git(dir, ["log", "-1", "--format=%H%n%b", "--grep=Smithable-Upgrade:"]);
  if (history.ok)
    try {
      const commit = history.out.split("\n")[0] ?? "",
        text = /^Smithable-Upgrade: (.+)$/m.exec(history.out)?.[1];
      const record = text ? JSON.parse(text) : undefined;
      if (
        /^[a-f0-9]{40}$/.test(commit) &&
        typeof record?.from === "string" &&
        typeof record.to === "string" &&
        typeof record.smithable === "string"
      )
        upgrade = { commit, from: record.from, to: record.to, engine: record.smithable };
    } catch {}
  const status = !lock
    ? "Generation metadata unavailable"
    : generatedProfile !== STACK_PROFILE.id
      ? "Stack profile differs; test a staged upgrade"
      : !generatedKit
        ? "Template revision unknown; test a staged upgrade"
        : generatedKit !== templateKitRevision
          ? "Template revision differs; test a staged upgrade"
          : generatedEngine !== VERSION
            ? "Generator version differs; test a staged upgrade"
            : VERSION === "0.0.0"
              ? "Development version; source compatibility needs verification"
              : "Recorded versions match this tool; verify changes before releasing";
  return {
    generatedEngine,
    generatedProfile,
    generatedKit,
    generatedPins,
    currentEngine: VERSION,
    currentProfile: STACK_PROFILE.id,
    currentKit: templateKitRevision,
    currentPins: STACK_PINS_HASH,
    pinsNotice: stackPinsNotice(generatedPins),
    status,
    dependencies,
    upgrade,
  };
}
