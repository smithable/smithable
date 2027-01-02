// The staff's model of openings and closings (docs/design/order-opening.md), read by its fields'
// kinds and never their names: what an order page's `opening` takes, and what comes close to it.
import type { FieldIR, ModelIR, PageIR, SpecIR } from "./ir.js";

/** The fields of the model `setOrder --opening` makes, as it writes them. */
export const OPENING_FIELDS = {
  state: { type: "open | closed", default: "none" },
  from: "datetime!",
  until: "datetime",
  note: "text",
};

/** The four parts of such a model, by field name. */
export interface OpeningParts {
  state: string;
  from: string;
  until: string;
  note: string;
}

const isKind = (f: FieldIR, ...kinds: string[]) =>
  f.type.kind === "scalar" && kinds.includes(f.type.name);

/**
 * The parts of a model that says when a shop is open or closed: a choice of open and closed, two
 * times and a text, and nothing else. `fits` is whether an order page can use it as it is;
 * `state` is whether only the choice stands in the way, which must be able to stay empty.
 */
export function openingModel(
  model: ModelIR,
): { parts: OpeningParts; fits: boolean; state: boolean } | undefined {
  const fields = model.fields.filter((f) => !f.formula && !f.byApp && !f.locked);
  if (model.fields.length !== 4 || fields.length !== 4) return undefined;
  const state = fields.find(
    (f) =>
      f.type.kind === "choice" &&
      f.type.values.length === 2 &&
      f.type.values.includes("open") &&
      f.type.values.includes("closed"),
  );
  const times = fields.filter((f) => isKind(f, "datetime", "date"));
  const note = fields.find((f) => isKind(f, "text", "string"));
  const from = times.find((f) => f.required) ?? times[0];
  const until = times.find((f) => f !== from);
  if (!state || !from || !until || !note) return undefined;
  const rest =
    times.every((f) => isKind(f, "datetime")) &&
    from.required &&
    !until.required &&
    isKind(note, "text") &&
    !note.required;
  const empty = !state.required && state.default === undefined;
  return {
    parts: { state: state.name, from: from.name, until: until.name, note: note.name },
    fits: rest && empty,
    state: rest && !empty,
  };
}

/**
 * The order pages that go by nothing, and the models that could say when the shop is closed but
 * that no order page goes by: orders for the days in them come in all the same.
 */
export function unconnectedOpenings(ir: SpecIR): { pages: PageIR[]; models: ModelIR[] } {
  const used = ir.pages.map((p) => p.pattern.kind === "order" && p.pattern.opening?.model);
  return {
    pages: ir.pages.filter((p) => p.pattern.kind === "order" && !p.pattern.opening),
    models: ir.models.filter((model) => {
      const read = openingModel(model);
      return (read?.fits || read?.state) && !used.includes(model.name);
    }),
  };
}
