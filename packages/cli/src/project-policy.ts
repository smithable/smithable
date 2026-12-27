import { lstatSync } from "node:fs";
import { join } from "node:path";
import { type Policy, parsePolicy } from "@smithable/ai";
import { validateContext, YamlEditor } from "@smithable/core";
import { treeText } from "./secrets.js";

export class PolicyError extends Error {}

// Read the project each time a route is selected. Studio can stay open across edits.
export function projectPolicy(dir: string, env: NodeJS.ProcessEnv = process.env): Policy {
  let host: Policy;
  try {
    host = parsePolicy(env.SMITHABLE_AI_POLICY);
  } catch {
    throw new PolicyError(
      "Cannot apply SMITHABLE_AI_POLICY. Check the host setting before asking a model.",
    );
  }
  const path = join(dir, "smithable.context.yml");
  const invalid = "Cannot apply ai.policy. Check ai.policy and ai.allow in smithable.context.yml.";
  let ai: { policy?: string; allow?: string[] } | undefined;
  try {
    const file = lstatSync(path, { throwIfNoEntry: false });
    if (!file) return host;
    if (!file.isFile()) throw new Error();
    const text = treeText(path);
    if (validateContext({ path, text }).some((d) => d.severity === "error")) throw new Error();
    ai = new YamlEditor(text).get(["ai"]) as typeof ai;
  } catch {
    throw new PolicyError(invalid);
  }
  switch (ai?.policy) {
    case undefined:
    case "best-available":
      return host;
    case "local-only":
    case "eu-only":
      if (typeof host !== "string") return { allow: host.allow, limit: ai.policy };
      return host === "local-only" ? host : ai.policy;
    case "custom": {
      const names: string[] | undefined = ai.allow;
      if (typeof host === "string") {
        if (!names) return "local-only";
        return host === "best-available" ? { allow: names } : { allow: names, limit: host };
      }
      return names ? { allow: host.allow.filter((name) => names.includes(name)) } : host;
    }
    default:
      throw new PolicyError(invalid);
  }
}
