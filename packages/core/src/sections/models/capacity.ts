// A model's capacity (../models.ts): how many records each referenced record may have, until when
// they may be added and deleted, read as written and checked once every model is parsed.

import { isScalar, type ParsedNode } from "yaml";
import { conditionProblem, readCondition } from "../../condition.js";
import {
  checkKeys,
  mapEntries,
  type ParseContext,
  readBoolean,
  readString,
} from "../../context.js";
import {
  type CapacityIR,
  conditionFits,
  type DeadlineIR,
  type ModelIR,
  USER_MODEL,
} from "../../ir.js";
import { capitalize } from "../../naming.js";
import { called, plainly } from "../../plain.js";
import { didYouMean } from "../../suggest.js";

/** The keys of a model's capacity as written; what they name is checked once every model is parsed. */
export function readCapacity(
  ctx: ParseContext,
  node: ParsedNode | null,
  model: string,
): CapacityIR | undefined {
  const where = `the capacity of "${model}"`;
  const entries = mapEntries(ctx, node, where);
  if (!entries) return undefined;
  const known = checkKeys(ctx, entries, where, {
    allowed: ["per", "max", "where", "closes", "cancelUntil", "closesChanges"],
  });
  const per = known.find((e) => e.key === "per");
  const max = known.find((e) => e.key === "max");
  if (!per || !max) {
    ctx.error(node, "missing-key", `${capitalize(where)} needs "per" (a reference) and "max".`);
    return undefined;
  }
  const perName = readString(ctx, per.value, `"per" in ${where}`);
  if (perName === undefined) return undefined;
  let maxValue: number | string | undefined;
  if (isScalar(max.value) && typeof max.value.value === "number") {
    if (!Number.isInteger(max.value.value) || max.value.value < 1) {
      ctx.error(
        max.value,
        "invalid-value",
        `"max" in ${where} must be a whole number of at least 1.`,
      );
      return undefined;
    }
    maxValue = max.value.value;
  } else {
    maxValue = readString(ctx, max.value, `"max" in ${where}`);
    if (maxValue === undefined) return undefined;
  }
  const result: CapacityIR = { per: perName, max: maxValue };
  const conditions = known.find((e) => e.key === "where");
  const condition = conditions
    ? readCondition(ctx, conditions.value, `"where" in ${where}`)
    : undefined;
  if (condition) result.where = condition;
  for (const key of ["closes", "cancelUntil"] as const) {
    const entry = known.find((e) => e.key === key);
    if (!entry) continue;
    const text = readString(ctx, entry.value, `"${key}" in ${where}`);
    if (text === undefined) return undefined;
    const deadline = readDeadline(text);
    if (!deadline) {
      ctx.error(
        entry.value,
        "invalid-value",
        `"${key}" in ${where} is a date-time of the ${perName} record ("${perName}.startsAt"), as it is or a period before it ("2 hours before ${perName}.startsAt": minutes, hours or days).`,
      );
      return undefined;
    }
    result[key] = deadline;
  }
  const closes = known.find((e) => e.key === "closesChanges");
  if (closes) {
    const on = readBoolean(ctx, closes.value, `"closesChanges" in ${where}`);
    if (on && !result.cancelUntil)
      ctx.error(
        closes.value,
        "missing-key",
        `"closesChanges" in ${where} needs "cancelUntil": it closes the owner's changes from that time on.`,
      );
    else if (on) result.closesChanges = true;
  }
  return result;
}

/** A deadline as written: "session.startsAt", or "2 hours before session.startsAt". */
export function readDeadline(text: string): DeadlineIR | undefined {
  const m =
    /^(?:(\d+) (minute|minutes|hour|hours|day|days) before )?([A-Za-z_]\w*\.[A-Za-z_]\w*)$/.exec(
      text.trim(),
    );
  if (!m) return undefined;
  const field = m[3] as string;
  if (!m[1]) return { field };
  const amount = Number(m[1]);
  if (amount < 1 || !Number.isSafeInteger(amount)) return undefined;
  const unit = `${(m[2] as string).replace(/s$/, "")}s` as "minutes" | "hours" | "days";
  return { field, before: { amount, unit } };
}

/** A deadline as the spec writes it. */
export function deadlineText(deadline: DeadlineIR): string {
  if (!deadline.before) return deadline.field;
  const { amount, unit } = deadline.before;
  return `${amount} ${amount === 1 ? unit.slice(0, -1) : unit} before ${deadline.field}`;
}

/** A model's capacity names its own fields and the referenced model's: checked once all are parsed. */
export function checkCapacity(ctx: ParseContext, models: ModelIR[], model: ModelIR): void {
  const capacity = model.capacity;
  if (!capacity) return;
  const at = ctx.at(`capacity:${model.name}`);
  const where = `the capacity of "${model.name}"`;
  const per = model.fields.find((f) => f.name === capacity.per);
  if (
    per?.type.kind !== "relation" ||
    per.type.many ||
    per.type.model === USER_MODEL ||
    !per.required
  ) {
    ctx.error(
      at,
      "invalid-capacity",
      `"per" in ${where} must be one of ${model.name}'s required references (a field like "session: Session!").`,
      didYouMean(
        capacity.per,
        model.fields
          .filter((f) => f.type.kind === "relation" && !f.type.many && f.required)
          .map((f) => f.name),
      ),
      plainly(
        `The limit counts ${called(model.name)} for each ${called(capacity.per)}, which has to be a required field that links to another record. Choose one that is.`,
      ),
    );
    delete model.capacity;
    return;
  }
  const target = models.find((m) => m.name === (per.type as { model: string }).model);
  if (typeof capacity.max === "string") {
    const [ref, field, ...rest] = capacity.max.split(".");
    const found =
      ref === capacity.per && rest.length === 0
        ? target?.fields.find((f) => f.name === field)
        : undefined;
    if (found?.type.kind !== "scalar" || found.type.name !== "int" || found.formula) {
      ctx.error(
        at,
        "invalid-capacity",
        `"max" in ${where} must be a whole number, or a whole-number field of the ${target?.name ?? "referenced"} record, like "${capacity.per}.capacity".`,
        target
          ? didYouMean(
              field ?? "",
              target.fields
                .filter((f) => f.type.kind === "scalar" && f.type.name === "int")
                .map((f) => `${capacity.per}.${f.name}`),
            )
          : undefined,
        plainly(
          `${called(capacity.max)} is no whole number the limit can be read from. Write a number, or choose a whole-number field of ${called(target?.name ?? capacity.per)}.`,
        ),
      );
      delete model.capacity;
      return;
    }
  }
  for (const [name, wanted] of Object.entries(capacity.where ?? {})) {
    if (!conditionFits(model, name, wanted)) {
      const { message, hint, plain } = conditionProblem(model, name, wanted, `"where" in ${where}`);
      ctx.error(at, "invalid-capacity", message, hint, plain ? plainly(plain) : undefined);
      delete model.capacity;
      return;
    }
  }
  for (const key of ["closes", "cancelUntil"] as const) {
    const deadline = capacity[key];
    if (!deadline) continue;
    const [ref, field, ...rest] = deadline.field.split(".");
    const found =
      ref === capacity.per && rest.length === 0
        ? target?.fields.find((f) => f.name === field)
        : undefined;
    if (found?.type.kind !== "scalar" || found.type.name !== "datetime" || found.formula) {
      ctx.error(
        at,
        "invalid-capacity",
        `"${key}" in ${where} must name a date-time of the ${target?.name ?? "referenced"} record, like "${capacity.per}.startsAt".`,
        target
          ? didYouMean(
              field ?? "",
              target.fields
                .filter((f) => f.type.kind === "scalar" && f.type.name === "datetime" && !f.formula)
                .map((f) => `${capacity.per}.${f.name}`),
            )
          : undefined,
        plainly(
          `${called(deadline.field)} is no date and time to count from. Choose a date-and-time field of ${called(target?.name ?? capacity.per)}.`,
        ),
      );
      delete model.capacity;
      return;
    }
  }
  if (!per.unique)
    ctx.warning(
      at,
      "capacity-no-unique",
      `${model.name} has a capacity per ${capacity.per}, but "${capacity.per}" is not unique: one person can take several places.`,
      `Write "${capacity.per}: ${(per.type as { model: string }).model}! unique" for one ${model.name.toLowerCase()} per person and ${target?.name.toLowerCase() ?? "record"} (unique per owner with private access).`,
    );
}
