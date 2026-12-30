// The models' relations and owners (../models.ts), checked once every model is parsed: a list
// needs one reference back, a reference's column no clash, an owner field the right kind.
import type { ParsedNode } from "yaml";
import type { ParseContext } from "../../context.js";
import { type ModelIR, ownerShape, USER_MODEL } from "../../ir.js";
import { didYouMean } from "../../suggest.js";
import { checkCapacity } from "./capacity.js";

/** Where each relation field was written ("Model.field"), for positioning cross-model errors. */
export type RelationNodes = Map<string, ParsedNode>;

/**
 * A list relation (`orders: Order[]`) needs exactly one reference back on the other model
 * (`customer: Customer!`), which holds the foreign key. A reference's column
 * (`customer` → `customerId`) must not clash with another field.
 */
function checkRelations(
  ctx: ParseContext,
  models: ModelIR[],
  relationNodes: RelationNodes,
  /** The models with a field that could not be read: it may be the reference that is missed. */
  unread: ReadonlySet<string>,
): void {
  for (const model of models) {
    for (const field of model.fields) {
      if (field.type.kind !== "relation") continue;
      const at = relationNodes.get(`${model.name}.${field.name}`);
      if (field.type.model === USER_MODEL) {
        if (field.type.many) {
          ctx.error(
            at,
            "invalid-field",
            `"${model.name}.${field.name}": a list of users is not available in spec version 0.1.`,
            `Refer to one user with "${field.name}: ${USER_MODEL}".`,
          );
        }
        continue;
      }
      const target = models.find((m) => m.name === (field.type as { model: string }).model);
      if (!target) continue; // reported as an unknown model
      if (!field.type.many) {
        if (model.fields.some((f) => f.name === `${field.name}Id`)) {
          ctx.error(
            at,
            "invalid-field",
            `"${field.name}" stores its reference as "${field.name}Id", which is also the name of another field of ${model.name}.`,
          );
        }
        continue;
      }
      const back = target.fields.filter(
        (f) => f.type.kind === "relation" && !f.type.many && f.type.model === model.name,
      );
      if (back.length === 0) {
        if (unread.has(target.name)) continue;
        const suggestion = model.name.charAt(0).toLowerCase() + model.name.slice(1);
        // Both sides listing each other (talks and attendees) need a record in between.
        const mutual = target.fields.some(
          (f) => f.type.kind === "relation" && f.type.many && f.type.model === model.name,
        );
        const link = `${model.name}${target.name}`;
        ctx.error(
          at,
          "missing-inverse",
          `${target.name} has no reference to ${model.name}, so "${model.name}.${field.name}" cannot list anything.`,
          mutual
            ? `${model.name} and ${target.name} list each other: add a model that links them, like ${link} with "${suggestion}: ${model.name}!" and "${target.name.charAt(0).toLowerCase()}${target.name.slice(1)}: ${target.name}!", and list ${link} records on both sides.`
            : `Add a field like "${suggestion}: ${model.name}!" to ${target.name}.`,
        );
      } else if (back.length > 1) {
        ctx.error(
          at,
          "ambiguous-inverse",
          `${target.name} refers to ${model.name} more than once (${back.map((f) => f.name).join(", ")}), so it is unclear which records "${model.name}.${field.name}" lists.`,
        );
      } else if (target === model) {
        // Two lists of a model's own records by its one reference: the same list twice.
        const first = model.fields.find(
          (f) => f.type.kind === "relation" && f.type.many && f.type.model === model.name,
        );
        if (first && first !== field)
          ctx.error(
            at,
            "invalid-field",
            `"${model.name}.${field.name}" lists the same records as "${first.name}": both list each ${model.name} whose ${back[0]?.name} is this one.`,
            "Keep one of them.",
          );
      }
    }
  }
}

/** A model's capacity and its owner, which may be one reference away. */
function checkOwners(ctx: ParseContext, models: ModelIR[]): void {
  for (const model of models) {
    checkCapacity(ctx, models, model);
    if (model.ownedBy === undefined) continue;
    const owner = model.fields.find((f) => f.name === model.ownedBy);
    const shape = owner && ownerShape(owner, models);
    if (shape && "kind" in shape) model.ownerKind = shape.kind;
    else
      ctx.error(
        ctx.at(`ownedBy:${model.name}`),
        "invalid-owner",
        shape
          ? `"ownedBy" of "${model.name}": ${shape.why}`
          : `"ownedBy" of "${model.name}" must name one of its fields: a ${USER_MODEL} field, an email field, or a reference to a record with an owner.`,
        didYouMean(
          model.ownedBy,
          model.fields.filter((f) => "kind" in ownerShape(f, models)).map((f) => f.name),
        ),
      );
  }
}

export { checkOwners, checkRelations };
