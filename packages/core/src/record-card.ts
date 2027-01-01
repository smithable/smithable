// Which of a model's fields a records section's card shows, for the generator and the checks alike.
import type { Condition, FieldIR, ModelIR } from "./ir.js";
import { storesPictures } from "./ir.js";
import { cardLine, cardSpan, datesBy } from "./ux/fields.js";
import type { SectionLook } from "./ux.js";

/** The one value a condition leaves a choice field, when it leaves only one. */
export function onlyChoiceValue(where: Condition | undefined, field: string): string | undefined {
  const wanted = where?.[field];
  const [value, more] = Array.isArray(wanted) ? wanted : [wanted];
  return typeof value === "string" && more === undefined ? value : undefined;
}

/** The presentation fields a records section's cards take from its model. */
export function landingCardFields(
  model: ModelIR,
  where: Condition | undefined,
  look: SectionLook | undefined,
  titled: boolean,
) {
  const firstChoice = model.fields.find((field) => field.type.kind === "choice");
  // With a titled section and one possible choice, the badge would repeat the title.
  const choice =
    firstChoice && titled && onlyChoiceValue(where, firstChoice.name) ? undefined : firstChoice;
  const ledger = look?.layout === "ledger";
  const dates = look?.layout === "dates";
  const figure = ledger || dates ? look.figure : undefined;
  const named = cardLine(model, look?.line);
  const span = cardSpan(named);
  // An amount, or one of several values, on the line is not said again on the card.
  const said = (field: FieldIR) =>
    !span &&
    named?.includes(field) &&
    (named.length > 1 || (field.type.kind === "scalar" && field.type.name === "money"));
  const money =
    figure === false
      ? undefined
      : model.fields.find(
          (field) => field.type.kind === "scalar" && field.type.name === "money" && !said(field),
        );
  const count =
    // Among dates a bare number says nothing: it is shown with its unit, or not at all.
    !money && (ledger ? figure !== false : typeof figure === "string")
      ? model.fields.find(
          (field) =>
            field.type.kind === "scalar" &&
            (field.type.name === "int" || field.type.name === "decimal") &&
            !said(field),
        )
      : undefined;
  // Dates say when by themselves: a line of the same date (or its start and end) is not said twice.
  const when = dates ? datesBy(model, look) : undefined;
  const lineFields =
    when && span?.[0] === when.starts ? undefined : named?.filter((f) => f !== when?.starts);
  const text = model.fields.find(
    (field) => field.type.kind === "scalar" && field.type.name === "text",
  );
  const summary = text && !lineFields?.includes(text) ? text : undefined;
  return {
    choice: choice && said(choice) ? undefined : choice,
    money,
    count,
    lineFields,
    span,
    summary,
    picture: model.fields.find(storesPictures),
    figure,
  };
}
