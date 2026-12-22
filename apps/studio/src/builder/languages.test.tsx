import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { readSpec } from "../engine";
import { Languages } from "./Languages";

test("an address and hours on one line can be translated on several (T4802)", () => {
  const spec = readSpec({
    spec: `smithable: 0.1
app:
  name: Painter
models:
  Job:
    fields:
      title: string!
pages:
  jobs:
    crud: Job
`,
    content: `smithableContent: 0.1
language: en
languages: [sv]
business:
  name: Fairweather Painters
  address: 1 Harbour Street
  hours: Weekdays 9 to 5
`,
  } as never);
  const html = renderToStaticMarkup(<Languages spec={spec} run={(async () => ({})) as never} />);
  const labels = (tag: string) =>
    [...html.matchAll(new RegExp(`<${tag}\\b[^>]*aria-label="([^"]*) in Swedish"`, "g"))].map(
      (m) => m[1],
    );
  expect(labels("textarea").sort()).toEqual(["1 Harbour Street", "Weekdays 9 to 5"]);
  expect(labels("input")).toContain("Fairweather Painters");
});
