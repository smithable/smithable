// A signed-in person's pages: settings, onboarding in steps, and who has access.

import type { ParsedNode } from "yaml";
import { checkKeys, mapEntries, type ParseContext, readNameList, readString } from "../context.js";
import type { OnboardingStep, SpecIR } from "../ir.js";
import { capitalize } from "../naming.js";
import type { PagePattern } from "../patterns.js";
import { missingIn } from "../plain.js";
import {
  onboardingOperations,
  settingsOperations,
  usersOperations,
} from "../sections/page-operations.js";
import { fieldEffect } from "./shared.js";

export const settings: PagePattern<"settings"> = {
  kind: "settings",
  schema: {
    type: "string",
    description:
      "A model with one record per user (private data) or per app (shared): the page edits it.",
  },
  example: "settings: <Model>",
  parse(ctx, value, where) {
    const model = readString(ctx, value, `"settings" in ${where}`);
    if (model === undefined) return undefined;
    ctx.reference("model", model, value);
    return { kind: "settings", model };
  },
  models: (p) => [p.model],
  icon: "settings",
  inMenu: true,
  operations: settingsOperations,
};

export const onboarding: PagePattern<"onboarding"> = {
  kind: "onboarding",
  schema: {
    type: "object",
    required: ["model", "steps"],
    additionalProperties: false,
    description: "Fills the settings record in steps after the first sign-in.",
    properties: {
      model: { type: "string", description: "The model of the settings record." },
      steps: {
        type: "object",
        description: "The steps in order, each with the fields it asks for.",
        additionalProperties: { type: "array", items: { type: "string" } },
      },
    },
  },
  example: "onboarding",
  parse(ctx, value, where, parsed) {
    const result = readOnboarding(ctx, value, where, parsed);
    return result && { kind: "onboarding", ...result };
  },
  models: (p) => [p.model],
  icon: "home",
  inMenu: false,
  operations: onboardingOperations,
  parts: (p) => Object.fromEntries(p.steps.map((step) => [step.name, "step"])),
  follow(spec, page, effect) {
    // A step follows a renamed field and loses a removed one; an emptied step goes.
    const f = fieldEffect(effect);
    if (!f || page.pattern.model !== f.model) return undefined;
    const { from, to } = f;
    for (const step of page.pattern.steps) {
      if (!step.fields.includes(from)) continue;
      const path = ["pages", page.id, "onboarding", "steps", step.name];
      const next = to
        ? step.fields.map((x) => (x === from ? to : x))
        : step.fields.filter((x) => x !== from);
      if (next.length) spec.set(path, next);
      else spec.remove(path);
    }
    return undefined;
  },
};

export const users: PagePattern<"users"> = {
  kind: "users",
  schema: {
    type: "string",
    enum: ["manage"],
    description:
      "Who has access: invite people by email with a role, change roles and remove users. For admins, unless the page's access says otherwise.",
  },
  example: "users: manage",
  parse(ctx, value, where) {
    const mode = readString(ctx, value, `"users" in ${where}`);
    if (mode === undefined) return undefined;
    if (mode !== "manage") {
      ctx.error(value, "invalid-value", `"users" in ${where} must be "manage".`);
      return undefined;
    }
    return { kind: "users", mode };
  },
  models: () => [],
  icon: "users",
  inMenu: true,
  access: ["admin"],
  operations: usersOperations,
};

/** Steps of an onboarding; together they must ask for every required field without a default. */
function readOnboarding(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
  parsed: Partial<SpecIR>,
): { model: string; steps: OnboardingStep[] } | undefined {
  const onboardingWhere = `the onboarding of ${where}`;
  const options = checkKeys(ctx, mapEntries(ctx, node, onboardingWhere) ?? [], onboardingWhere, {
    allowed: ["model", "steps"],
    content: ["title", "subtitle"],
  });
  const modelEntry = options.find((o) => o.key === "model");
  const stepsEntry = options.find((o) => o.key === "steps");
  if (!modelEntry || !stepsEntry) {
    ctx.error(node, "missing-key", `${capitalize(onboardingWhere)} needs "model" and "steps".`);
    return undefined;
  }
  const modelName = readString(ctx, modelEntry.value, `"model" in ${onboardingWhere}`);
  if (modelName === undefined) return undefined;
  ctx.reference("model", modelName, modelEntry.value);
  const model = parsed.models?.find((m) => m.name === modelName);
  const steps: OnboardingStep[] = [];
  for (const step of mapEntries(ctx, stepsEntry.value, `the steps of ${onboardingWhere}`) ?? []) {
    const stepWhere = `step "${step.key}" of ${onboardingWhere}`;
    const listed = new Set<string>();
    const fields = readNameList(ctx, step.value, stepWhere).flatMap(({ name, at }) => {
      const field = model?.fields.find((f) => f.name === name);
      if (model && !field) {
        ctx.error(
          at,
          "unknown-field",
          `${modelName} has no field named "${name}".`,
          ...missingIn(
            modelName,
            "field",
            name,
            model.fields.map((f) => f.name),
          ),
        );
        return [];
      }
      if (field && (field.formula || (field.type.kind === "relation" && field.type.many))) {
        ctx.error(
          at,
          "invalid-field",
          `"${name}" is not entered in a form, so no step can ask for it.`,
        );
        return [];
      }
      if (listed.has(name)) {
        ctx.error(at, "duplicate-field", `"${name}" is listed twice in ${stepWhere}.`);
        return [];
      }
      listed.add(name);
      return [name];
    });
    steps.push({ name: step.key, fields });
  }
  const asked = new Set(steps.flatMap((s) => s.fields));
  const missing = (model?.fields ?? []).filter(
    (f) => f.required && f.default === undefined && !f.formula && !asked.has(f.name),
  );
  if (missing.length)
    ctx.error(
      stepsEntry.keyNode,
      "missing-field",
      `The steps never ask for ${missing.map((f) => f.name).join(", ")}, which ${modelName} requires.`,
    );
  return { model: modelName, steps };
}
