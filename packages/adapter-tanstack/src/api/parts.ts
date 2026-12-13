// What the auth file's api block offers: the models, actions and visitors' calls.

import {
  type AuthIR,
  apiOffers,
  type CustomActionIR,
  kebab,
  plural,
  type SpecIR,
  type StandardActionIR,
} from "@smithable/core";
import { modelNamed, names, type Texts } from "../shared.js";

/** The models and actions offered, with what generating them needs. */
export function apiParts(ir: SpecIR, auth: AuthIR, t: Texts) {
  const offered = apiOffers(auth, ir);
  return {
    models: offered.models.map((name) => {
      const model = modelNamed(ir, name);
      return { model, n: names(model, t), path: kebab(plural(name)) };
    }),
    actions: ir.actions.filter(
      (a): a is StandardActionIR => !a.custom && offered.actions.includes(a.name),
    ),
    /** The custom actions on rows offered (A 171): run on the ids a program gives. */
    rowsActions: ir.actions.filter(
      (a): a is CustomActionIR & { rows: { field: string; model: string } } =>
        Boolean(a.custom && a.rows && offered.rowsActions.includes(a.name)),
    ),
    /** What a call without a key may do (api-only.md §3.4): read and add, never more. */
    // A visitor's create would skip paying on a model paid to be created (payments.md §4.7).
    visitors: {
      ...offered.visitors,
      create: offered.visitors.create.filter((name) => !modelNamed(ir, name).heldByPayment),
    },
  };
}
