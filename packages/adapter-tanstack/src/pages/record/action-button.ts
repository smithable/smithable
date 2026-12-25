import type { SpecIR, StandardActionIR } from "@smithable/core";
import { actionNames, askedFields, askOptions, makesRecords } from "../../actions.js";
import { attr, join, type Texts } from "../../shared.js";

/** A standard action's button on a record: it acts at once, or asks first in a dialog. */
export function actionButton(
  action: StandardActionIR,
  row: string,
  route: string,
  t: Texts,
  ir: SpecIR,
): string {
  const asks = askedFields(action).length > 0;
  // A copy opens the new record, to be looked over; a change shows this one as it is now.
  const after = action.copy
    ? `await navigate({ to: ${JSON.stringify(join(route, "$id"))}, params: { id: String(copy) } });`
    : "await router.invalidate();";
  const help = t.actionHelp(action);
  // One that makes a record is told what is sent twice (kit/once.ts).
  const makes = makesRecords(action);
  const question = t.actionConfirm(action);
  return `<ActionButton
                label=${attr(t.action(action))}${help ? `\n                help=${attr(help)}` : ""}
                concept="action:${action.name}"${
                  asks
                    ? `
                ask={{ ui: ${action.name}AskUi, schema: ${action.name}Asks, initial: ${row}, app${askOptions(action, ir, t) ? `, loadOptions: ${actionNames(action).askOptions}` : ""} }}`
                    : ""
                }${
                  action.confirm
                    ? `
                confirm={{ ${question ? `text: ${JSON.stringify(question)}, ` : ""}load: () => ${actionNames(action).questionFn}({ data: ${row}.id }) }}`
                    : ""
                }
                onRun={async (${makes ? `${asks ? "values" : "_"}, once` : asks ? "values" : ""}) => {
                  ${action.copy ? "const copy = " : ""}await ${action.name}({ data: ${asks ? `{ id: ${row}.id, values: values as never }` : `${row}.id`}${makes ? ", headers: once" : ""} });
                  ${after}
                }}
              />`;
}
