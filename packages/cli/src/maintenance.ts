import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { kitSources, STACK_PINS_HASH, STACK_PROFILE } from "@smithable/adapter-tanstack";
import { FIXES } from "./fixes.gen.js";
import {
  readGenerationLock,
  recordedFixes,
  recordedStackPins,
  stackPinsNotice,
} from "./generation-lock.js";
import { git } from "./git.js";
import { hasOlderRules } from "./older-rules.js";
import { VERSION } from "./version.js";
export const templateKitRevision = createHash("sha256")
  .update(
    JSON.stringify(Object.entries(kitSources).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
  )
  .digest("hex");

/**
 * A fingerprint of the generator's built code in `dist`; the kit's files have their own above. Not
 * of the core's, which is mostly reading and operations: the few texts it gives an app (its
 * initials, say) can still change inside the next edit.
 */
export function generatorRevisionOf(dist: string): string {
  const files = readdirSync(dist, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".js") && file !== "templates.gen.js")
    .map((file) => [file.split(sep).join("/"), readFileSync(join(dist, file), "utf8")] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash("sha256").update(JSON.stringify(files)).digest("hex");
}

/** Read at start, with the code itself: a build made while this process runs is not what it runs. */
export const generatorRevision = generatorRevisionOf(
  fileURLToPath(new URL(".", import.meta.resolve("@smithable/adapter-tanstack"))),
);

/** What generateApp writes in smithable.lock about the engine that made the app. */
export const engineRecord = {
  smithableVersion: VERSION,
  kitRevision: templateKitRevision,
  generatorRevision,
  /** The ids of the fixes it carries, in one order on every machine. */
  fixes: Object.keys(FIXES)
    .map((file) => file.replace(/\.yml$/, ""))
    .sort(),
};

/**
 * An absent value in an old lock is unknown, not a difference by itself; titles or rights the app
 * would lose by today's rules are one.
 */
export function runtimeDrift(dir: string): { compatible: boolean; differences: string[] } {
  const lock = readGenerationLock(dir);
  const differences = [
    ["engine version", lock?.smithable, VERSION],
    ["kit revision", lock?.kitRevision, templateKitRevision],
    ["generator revision", lock?.generatorRevision, generatorRevision],
    ["stack pins", recordedStackPins(lock), STACK_PINS_HASH],
  ].flatMap(([name, recorded, current]) =>
    typeof name === "string" && typeof recorded === "string" && recorded && recorded !== current
      ? [name]
      : [],
  );
  // Told in an update of its own, never brought by the next edit unseen. A lock without the list is
  // from an engine before it, whatever else the lock leaves out.
  const had = recordedFixes(dir);
  if (lock && !engineRecord.fixes.every((id) => had?.has(id))) differences.push("fixes");
  if (hasOlderRules(dir)) differences.push("rules version");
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
  const { differences } = runtimeDrift(dir);
  const status = !lock
    ? "Generation metadata unavailable"
    : generatedProfile !== STACK_PROFILE.id
      ? "Stack profile differs; test a staged upgrade"
      : !generatedKit
        ? "Template revision unknown; test a staged upgrade"
        : generatedKit !== templateKitRevision
          ? "Template revision differs; test a staged upgrade"
          : generatedEngine !== VERSION || differences.includes("generator revision")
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
