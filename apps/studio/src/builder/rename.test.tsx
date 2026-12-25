import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { CodeModeContext } from "../code-jump";
import { SpecForm } from "./SpecForm";

const spec = `smithable: 0.1
app: { name: Shop }
models:
  Order: { fields: { name: string! } }
actions:
  shipOrder: { custom: true, input: { order: Order! } }
queries:
  lateOrders: { custom: true, returns: "Order[]" }
timers:
  remind: { model: Order }
`;
const form = (codeMode: boolean) =>
  renderToStaticMarkup(
    <CodeModeContext.Provider value={codeMode}>
      <SpecForm files={{ spec } as never} run={(async () => true) as never} />
    </CodeModeContext.Provider>,
  );

test("an action and a query are renamed where they are edited, in Code mode", () => {
  const shown = form(true);
  for (const name of ["shipOrder", "lateOrders", "Order"])
    expect(shown).toContain(`aria-label="New name for ${name}"`);
  // No operation renames a timer.
  expect(shown).not.toContain('aria-label="New name for remind"');
  expect(form(false)).not.toContain("New name for");
});
