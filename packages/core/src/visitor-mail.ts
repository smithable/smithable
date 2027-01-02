// Mail no visitor gets (docs/design/integrations.md §4.1b): a visitor's change never mails or texts the
// address or number on its record, as a form would otherwise send anyone's words anywhere. An entry about
// a new record that goes to one is right for what a signed-in person adds, and silent for a visitor:
// the draft, a plan and Studio's mail window ask here, so none of them promises it.
import { modelAccess } from "./access.js";
import type { AuthIR } from "./auth.js";
import { channelsOf, type ModelIR, type OutgoingIR, type SpecIR } from "./ir.js";

/**
 * Whether the entry goes to an address or a number written on the record itself. One on a related
 * record (`customer.email`) is nothing the visitor typed, and one the app fills in neither.
 */
function toWritten(o: OutgoingIR, model: ModelIR): boolean {
  const to = o.recipient;
  if (!channelsOf(o) || !to) return false;
  const direct =
    to.kind === "owner"
      ? model.ownerKind === "address"
      : to.kind === "field" && to.via !== "user" && to.path.length === 1;
  const name = to.kind === "field" ? to.path[0] : model.ownedBy;
  return direct && !model.fields.find((f) => f.name === name)?.byApp;
}

/**
 * The entries that tell a visitor nothing of a record they add, with the record's model. One held
 * for its payment is told of when that came, by the app and not the visitor: it goes.
 */
export function untoldVisitors(
  ir: SpecIR,
  auth: AuthIR | undefined,
): { entry: OutgoingIR; model: ModelIR }[] {
  return ir.outgoing.flatMap((entry) => {
    if (!("event" in entry.when) || entry.when.event !== "created") return [];
    const on = entry.when.model;
    const model = ir.models.find((m) => m.name === on);
    if (!model || model.heldByPayment || !toWritten(entry, model)) return [];
    // Without an auth file nobody signs in: whoever adds a record is a visitor.
    return !auth || modelAccess(model, auth).create.public ? [{ entry, model }] : [];
  });
}
