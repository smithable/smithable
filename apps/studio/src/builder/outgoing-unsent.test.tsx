import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { readSpec } from "../engine";
import { OutgoingTemplate } from "./OutgoingTemplate";

// Rendered without a browser: a wide window.
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }));

const shop = (open: string) =>
  readSpec({
    spec: `smithable: 0.1
app:
  name: Kringlan
models:
  Order:
    fields:
      name: string!
      email: email
pages:
  orders:
    crud: Order
outgoing:
  orderPlaced:
    when: Order created
    to: mail
    recipient: admin
  orderReceived:
    when: Order created
    to: mail
    recipient: email
`,
    auth: `smithableAuth: 0.1
signIn:
  providers: [email]
defaultAccess: shared
roles:
  admin: {}
${open}`,
  } as never);
const html = (spec: ReturnType<typeof shop>, entry: string) => {
  if (!spec.ir) throw new Error("spec");
  return renderToStaticMarkup(
    <OutgoingTemplate
      entry={entry}
      ir={spec.ir}
      auth={spec.auth}
      samples={{}}
      run={(async () => ({})) as never}
    />,
  );
};
const NEVER = "A visitor who sends an order does not get this mail";

test("the mail window says of a mail to the address a visitor types that visitors never get it (T7337)", () => {
  const open = shop("public:\n  create: [Order]\n");
  expect(html(open, "orderReceived")).toContain(NEVER);
  expect(html(open, "orderReceived")).toContain("only for an order that somebody signed in adds");
  // The administrators' own mail goes, and so does this one where nobody adds an order as a visitor.
  expect(html(open, "orderPlaced")).not.toContain("does not get this mail");
  expect(html(shop(""), "orderReceived")).not.toContain("does not get this mail");
});
