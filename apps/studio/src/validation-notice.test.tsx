import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { ValidationNotice } from "./validation-notice";

test("a diagnostic with no plain wording still says a reason known to Studio", () => {
  const markup = renderToStaticMarkup(
    <ValidationNotice
      code={false}
      onOpen={() => {}}
      diagnostics={[
        {
          severity: "error",
          code: "invalid-value",
          message:
            "A contact form's model cannot link to other records (Enquiry has job): visitors would have to choose among them.",
          file: "smithable.yml",
          line: 39,
          column: 18,
        },
      ]}
    />,
  );
  expect(markup).toContain("The contact form cannot use");
  expect(markup).not.toContain("needs attention");
});
