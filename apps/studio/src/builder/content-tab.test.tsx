import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { parse } from "yaml";
import { SpecForm } from "./SpecForm";

// The Content tab lists every text the content file has, a landing page's section texts and
// their items too (T2472). Checked against every example's content file.
const files = import.meta.glob<string>("../../../../examples/*/smithable.content.yml", {
  query: "?raw",
  import: "default",
  eager: true,
});
const escaped = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
const texts = (value: unknown, path: string[] = []): [string, string][] =>
  typeof value === "string"
    ? [[path.join("."), value]]
    : value && typeof value === "object"
      ? Object.entries(value).flatMap(([k, v]) => texts(v, [...path, k]))
      : [];

test("every example's content file is checked", () => {
  expect(Object.keys(files).length).toBeGreaterThan(5);
});

for (const [at, content] of Object.entries(files)) {
  const name = at.split("/").at(-2);
  test(`the Content tab lists every text of ${name}'s content file`, () => {
    const html = renderToStaticMarkup(
      <SpecForm
        files={{ content } as never}
        run={(async () => ({})) as never}
        parts={["content"]}
        omit={["logo", "language", "languages"]}
        scope={name}
      />,
    );
    const {
      logo: _,
      language: __,
      languages: ___,
      ...shown
    } = parse(content) as Record<string, unknown>;
    const listed = texts(shown).filter(
      ([path]) => !/^smithableContent$|\.(src|asset|kind)$/.test(path),
    );
    // Each text in a control of its own (an input, a text area, a list's item): two fields with
    // the same words need two holding them, not one match for both (T2822).
    // A select holds only its chosen option's text, and that once, not in value and label (T2877).
    const controls = html
      .replace(/<option(?![^>]*selected)[^>]*>[^<]*<\/option>/g, "")
      .replace(/<option[^>]*>/g, "<option>");
    const holding = (text: string) =>
      controls.split(`value="${escaped(text)}"`).length -
      1 +
      controls.split(`>${escaped(text)}<`).length -
      1;
    const missing = listed
      .filter(([, text]) => holding(text) < listed.filter(([, other]) => other === text).length)
      .map(([path]) => path);
    expect(missing).toEqual([]);
  });
}
