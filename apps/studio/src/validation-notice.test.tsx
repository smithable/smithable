import { applyOperation, type Diagnostic, formatDiagnostic } from "@smithable/core";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import crmSpec from "../../../examples/crm/smithable.yml?raw";
import { plainRefusal } from "./refusal";
import { ValidationNotice } from "./validation-notice";

const FIXED = "A setting in this app needs attention before it can run.";
const NOTHING = "nothing was changed";
const notice = (diagnostics: Diagnostic[], refused?: boolean) =>
  renderToStaticMarkup(
    <ValidationNotice code={false} refused={refused} onOpen={() => {}} diagnostics={diagnostics} />,
  ).replaceAll("&quot;", '"');
const times = (text: string, part: string) => text.split(part).length - 1;

const error: Diagnostic = {
  severity: "error",
  code: "invalid-value",
  message: "The error.",
  file: "smithable.yml",
  line: 39,
  column: 18,
};

test("a diagnostic with no plain wording still says a reason known to Studio", () => {
  const markup = notice([
    {
      ...error,
      message:
        "A contact form's model cannot link to other records (Enquiry has job): visitors would have to choose among them.",
    },
  ]);
  expect(markup).toContain("The contact form cannot use");
  expect(markup).not.toContain("needs attention");
});

test("a refused removal says why, once, and that nothing was changed", () => {
  const result = applyOperation({ spec: crmSpec }, "removeField", {
    model: "Customer",
    field: "accountManager",
  });
  if (result.ok) throw new Error("removing accountManager was not refused");
  const errors = result.diagnostics.filter((d) => d.severity === "error");
  const markup = notice(errors, true);
  expect(times(markup, '"ownedBy" of "Customer" must name one of its fields')).toBe(1);
  expect(times(markup, NOTHING)).toBe(1);
  expect(markup).not.toContain(FIXED);
  // The same reason at another line is not said again.
  const twice = notice([...errors, ...errors.map((d) => ({ ...d, line: d.line + 1 }))], true);
  expect(times(twice, '"ownedBy" of "Customer" must name one of its fields')).toBe(1);
});

test("a spec broken on disk keeps the fixed sentence", () => {
  const markup = notice([error]);
  expect(markup).toContain(FIXED);
  expect(markup).not.toContain(NOTHING);
});

test("the hint of a warning or a note is never in the reason, an error's is", () => {
  const output = [
    "removeField would make smithable.yml invalid.",
    ...[
      { ...error, hint: "The error's hint." },
      { ...error, severity: "warning" as const, message: "A warning.", hint: "Its hint." },
      {
        ...error,
        severity: "note" as const,
        message: "A note.",
        hint: "The note's hint.",
        fix: { op: "setAdmins", args: { emails: "you@your-domain" } },
      },
    ].map(formatDiagnostic),
  ].join("\n");
  expect(plainRefusal(output)).toBe("The error.\nThe error's hint.");
});
