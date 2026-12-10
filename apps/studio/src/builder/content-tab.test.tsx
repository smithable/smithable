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
    // Each text in a control of its own (an input, a text area, a select's chosen option, a list's item): two
    // fields with the same words need two holding them, not one match for both (T2822). Only
    // controls count, not a label or an option not chosen (T2877).
    const held = [
      ...[...html.matchAll(/<input\b[^>]*?\svalue="([^"]*)"/g)].map((m) => m[1]),
      ...[...html.matchAll(/<textarea\b[^>]*>([^<]*)<\/textarea>/g)].map((m) => m[1]),
      ...[...html.matchAll(/<option\b([^>]*)>([^<]*)<\/option>/g)]
        .filter((m) => /\sselected(=""|\s|$)/.test(m[1] ?? ""))
        .map((m) => m[2]),
      // A list's item: its words with the button that removes it.
      ...[...html.matchAll(/>([^<]*)<button type="button" aria-label="Remove ([^"]*)"/g)]
        .filter((m) => m[1] === m[2])
        .map((m) => m[1]),
    ];
    const holding = (text: string) => held.filter((h) => h === escaped(text)).length;
    const missing = listed
      .filter(([, text]) => holding(text) < listed.filter(([, other]) => other === text).length)
      .map(([path]) => path);
    expect(missing).toEqual([]);
  });
}
