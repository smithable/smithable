import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

/** A public landing page with a form, whose first app page only members open (T2093). */
function landing(hero: string, publicPages: string) {
  const spec = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Atelier }
models:
  Enquiry:
    fields: { name: string!, email: email! }
pages:
  enquiries: { crud: Enquiry }
  home:
    route: /
    landing:
      hero: ${hero}
      contact: { form: Enquiry }
      callToAction: {}
`,
  });
  if (!spec.ir) throw new Error(JSON.stringify(spec.diagnostics ?? spec));
  const ir = spec.ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\npublic: { create: [Enquiry], pages: [${publicPages}] }\n`,
    },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  return files.find((f) => f.path === "src/routes/index.tsx")?.content ?? "";
}

test("a public landing's hero leads visitors to its own form, not to a page only members open", () => {
  const page = landing("{}", "home");
  // The visitor's own contact details are theirs to have offered.
  expect(page).toMatch(/<ModelForm[\s\S]*?\n\s+ownDetails\n/);
  // The hero and the call to action both lead to the form.
  expect(page.match(/link=\{\{ to: "\/", hash: "contact", label: w\.contactUs \}\}/g)?.length).toBe(
    2,
  );
  expect(page).not.toContain('link={{ to: "/enquiries"');
});

test("the hero keeps its own page, and the members' page when visitors may open it", () => {
  expect(landing("{ button: enquiries }", "home")).toContain('link={{ to: "/enquiries"');
  expect(landing("{}", "home, enquiries")).not.toContain('hash: "contact"');
});
