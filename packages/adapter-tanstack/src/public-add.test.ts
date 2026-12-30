import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// A record page's Add button goes to the related model's form: it is shown only to whoever may
// also open that form's page, so a visitor allowed to create (public.create) is not sent to
// sign-in (T2587).
const spec = `smithable: 0.1
app: { name: Lessons }
models:
  Course:
    fields:
      title: string!
      requests: Request[]
  Request:
    fields:
      note: text!
      course: Course!
pages:
  courses: { crud: Course }
  requests: { crud: Request }
`;
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\npublic:\n  pages: [courses]\n  read: [Course]\n  create: [Request]\n",
  },
  ir,
).auth as AuthIR;

test("the Add button on a public record page asks that its form's page opens (T2587)", () => {
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  const page = files.find((f) => f.path === "src/routes/courses/$id.tsx")?.content ?? "";
  expect(page).toContain('canAdd?.requests && allows(pageAccess["requests"], viewer) && (');
  expect(page).toContain("const { viewer } = Route.useRouteContext();");
  expect(page).toMatch(/import \{[^}]*\ballows\b[^}]*\} from "#\/kit\/access"/);
});

test("a visitor's Add button goes to the public order page from this model into the related one (T2587)", () => {
  const orderSpec = `smithable: 0.1
app: { name: Lessons }
models:
  Course:
    fields:
      title: string!
      price: money!
      requests: Request[]
  Request:
    fields:
      number: { type: int!, sequence: true }
      name: string!
      course: Course
      lines: RequestLine[]
  RequestLine:
    fields:
      request: Request!
      course: Course!
      unitPrice: money!
pages:
  courses: { crud: Course }
  requests: { crud: Request }
  ask:
    route: /ask
    order: { from: Course, into: Request, ask: [name] }
`;
  const oir = validateSpec({ path: "smithable.yml", text: orderSpec });
  expect(oir.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const oauth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\npublic:\n  pages: [courses, ask]\n  read: [Course]\n  create: [Request]\n",
    },
    oir.ir as SpecIR,
  ).auth as AuthIR;
  const files = generateApp(oir.ir as SpecIR, {
    smithableVersion: "0.0.0",
    auth: oauth,
    content: emptyContent(),
  });
  const page = files.find((f) => f.path === "src/routes/courses/$id.tsx")?.content ?? "";
  expect(page).toContain('canAdd?.requests && (allows(pageAccess["requests"], viewer) ? (');
  // The link carries the record, and the order page takes it, a whole number only.
  expect(page).toContain('<Link to="/ask" search={{ from: row.id }}');
  const ask = files.find((f) => f.path === "src/routes/ask/index.tsx")?.content ?? "";
  expect(ask).toContain("validateSearch: (s: Search) => optional({ from: count(s.from) }),");
});
