import { expect, test } from "vitest";
import { parseAllDocuments } from "yaml";
import reference from "../../../docs/spec/v0.1.md?raw";
import { validateAuth } from "./auth.js";
import { validateContent } from "./content.js";
import { validateContext } from "./context-file.js";
import { parseDrawing } from "./drawing.js";
import { validateKept } from "./kept-rules.js";
import { validateSpec } from "./spec.js";
import { parseTheme } from "./theme.js";
import { validateUx } from "./ux.js";

// Every yaml example of the spec reference reads as it stands: a person or a model copies them.
// `section` is the file's own `##` heading and `part` the `###` one under it, so a deeper heading
// needs no name of the file or of themes.
const blocks: { line: number; section: string; part: string; text: string }[] = [];
let section = "";
let part = "";
for (const match of reference.matchAll(/^(#+ .*)$|^( *)```yaml[^\n]*\n([\s\S]*?)^ *```/gm)) {
  const [, title, indent = "", body = ""] = match;
  if (title) {
    if (title.startsWith("## ")) {
      section = title;
      part = "";
    } else if (title.startsWith("### ")) part = title;
  } else
    blocks.push({
      line: reference.slice(0, match.index).split("\n").length,
      section,
      part,
      text: body.replace(new RegExp(`^${indent}`, "gm"), ""),
    });
}

test("every yaml example is valid YAML", () => {
  expect(blocks.length).toBeGreaterThan(50);
  const broken = blocks.flatMap(({ line, text }) =>
    [parseAllDocuments(text)]
      .flat()
      .flatMap((document) => document.errors)
      .map((error) => `line ${line}: ${error.message.split("\n")[0]}`),
  );
  expect(broken).toEqual([]);
});

// The names the companion examples use. They are fragments of several apps, so this spec has all of
// them at once: what is left for a parser to refuse is the example itself.
const APP = `smithable: 0.1
app: { name: Examples, currency: EUR }
models:
  Customer:
    fields: { name: string!, email: email, phone: phone, photo: picture, notes: text, segment: smb | enterprise, creditLimit: { type: money, min: 0, max: 100000 }, orders: "Order[]" }
  Order: { fields: { number: string!, customer: Customer, client: Client, status: open | shipped | canceled } }
  Client: { fields: { name: string!, email: email } }
  Booking: { capacity: { per: session, max: session.seats }, fields: { number: string!, customer: string, wanted: date, session: Session! } }
  Session: { fields: { title: string!, seats: int!, bookings: "Booking[]" } }
  Service: { fields: { name: string!, price: money } }
  Film: { window: true, fields: { title: string! } }
  Post: { fields: { title: string!, status: draft | published } }
  Incident: { fields: { title: string!, status: investigating | identified | monitoring | resolved } }
  ContactMessage: { fields: { message: text! } }
  AuditEntry: { fields: { text: string! } }
actions:
  resolve: { on: Incident, set: { status: resolved } }
  markSent: { on: Order, set: { status: shipped }, confirm: true }
  markPaid: { on: Order, set: { status: shipped } }
  mergeCustomers: { merge: Customer }
outgoing:
  bookingMade: { when: Booking created, to: mail, recipient: owner }
pages:
  customers: { crud: Customer, filters: [segment, creditLimit] }
  orders: { crud: Order }
  team: { users: manage }
  schedule: { crud: Session }
  projects: { crud: Customer, contact: owner }
  overview: { dashboard: { outstanding: { count: Order } } }
  mortgage: { calculator: { fields: { amount: money } } }
  about: { sections: { story: { mediaText: } } }
  home:
    route: /
    landing:
      hero:
      classes: { records: Session }
      members: { records: Session }
      story: { text: }
      services: { records: Service }
      features:
      pricing:
      testimonials:
      faq:
      callToAction:
      contact:
      gallery:
      footer:
navigation: { main: [customers, orders], admin: [team] }
`;

// Top-level keys no part of smithable.yml has.
const COMPANION_KEY =
  /^(smithable[A-Z]\w+|signIn|public|defaultAccess|defaultRole|roles|admins|api|assistant|theme|tones|chrome|logo|initials|business|menus|language|adapter|database|conventions|rules|defaults)$/;

// What an auth file must say beside the part an example shows.
const SIGN_IN = "signIn: { providers: [email] }\ndefaultAccess: shared\n";

/** A companion example as a whole file: a fragment gets the version line and the page it sits in. */
function whole(header: string, text: string, needed = ""): string {
  const fragment = /^ {4}\S/.test(text) ? `pages:\n  home:\n${text}` : text;
  const hasHeader = new RegExp(`^(["']?)${header}\\1[ \\t]*:`, "m").test(fragment);
  return hasHeader ? fragment : `${header}: 0.1\n${needed}${fragment}`;
}

test("only the version line itself counts as one, not a comment that names it", () => {
  const fragment = "# Beside smithableAuth: 0.1 in the same file.\nroles: [admin]\n";
  const file = whole("smithableAuth", fragment, SIGN_IN);
  expect(file).toBe(`smithableAuth: 0.1\n${SIGN_IN}${fragment}`);
  expect(whole("smithableAuth", file, SIGN_IN)).toBe(file);
});

test.each([
  ["a quoted key", '"smithableAuth": 0.1'],
  ["a single-quoted key", "'smithableAuth': 0.1"],
  ["a space before the colon", "smithableAuth : 0.1"],
])("the version line with %s counts as one", (_, line) => {
  const file = `${line}\nroles: [admin]\n`;
  expect(whole("smithableAuth", file, SIGN_IN)).toBe(file);
});

test("the companion examples are read by their parsers", () => {
  const app = validateSpec({ path: "smithable.yml", text: APP });
  expect(app.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const ir = app.ir as NonNullable<typeof app.ir>;
  const read: Record<string, (text: string) => { severity: string; message: string }[]> = {
    content: (text) =>
      validateContent({ path: "smithable.content.yml", text: whole("smithableContent", text) }, ir)
        .diagnostics,
    auth: (text) =>
      validateAuth({ path: "smithable.auth.yml", text: whole("smithableAuth", text, SIGN_IN) }, ir)
        .diagnostics,
    ux: (text) =>
      validateUx({ path: "smithable.ux.yml", text: whole("smithableUx", text) }, ir).diagnostics,
    context: (text) => validateContext({ path: "smithable.context.yml", text }),
    kept: (text) => validateKept({ path: "smithable.kept.yml", text }).diagnostics,
    theme: (text) => parseTheme({ path: "themes/forest.yml", text }).diagnostics,
    drawing: (text) => parseDrawing({ path: "drawings/pinned-cards-v1.yml", text }).diagnostics,
  };
  const seen = new Set<string>();
  const refused: string[] = [];
  let theme = "";
  for (const { line, section, part, text } of blocks) {
    // A theme file is described under the ux file; its later examples are parts of the first one.
    const file =
      part === "### Themes"
        ? "theme"
        : part.startsWith("### Drawings")
          ? "drawing"
          : section === "## Access"
            ? "auth"
            : /smithable\.(content|auth|ux|context|kept)\.yml/.exec(section)?.[1];
    if (!file) {
      // What is not read as a companion file must be of smithable.yml: a companion's own key here
      // says the example needs its file named above.
      const own = [parseAllDocuments(text)]
        .flat()
        .flatMap((document) => Object.keys(document.toJS() ?? {}))
        .find((key) => COMPANION_KEY.test(key));
      if (own) refused.push(`line ${line}: "${own}" is a companion file's key, and is not read`);
      continue;
    }
    seen.add(file);
    if (file === "theme" && text.startsWith("# themes/")) theme = text;
    const example = file === "theme" && theme !== text ? `${theme}${text}` : text;
    const parse = read[file] as (typeof read)[string];
    for (const d of parse(example))
      if (d.severity === "error") refused.push(`line ${line}: ${d.message}`);
  }
  expect([...seen].sort()).toEqual(Object.keys(read).sort());
  expect(refused).toEqual([]);
});
