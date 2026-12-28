import { COMPANION_SCHEMAS, humanize, type JsonSchema } from "@smithable/core";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { parse } from "yaml";
import { SpecForm } from "./SpecForm";
import { alternativeFor, controlOf, kindLabel, labelOf } from "./spec-form";
import { schemaAt } from "./spec-schema";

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
    // Each text in a control of its own field (an input, a text area, a select's chosen option,
    // a list's item), named by the field's label (T3272): two fields with the same words need two holding
    // them (T2822), and only a control of that field counts, not a label, an option not chosen
    // or another field's control (T2877). React writes every attribute in double quotes, so an
    // attribute list without its quoted values has only names left.
    const names = (attributes: string) => attributes.replace(/"[^"]*"/g, '""');
    const label = (attributes: string) => /\saria-label="([^"]*)"/.exec(attributes)?.[1];
    const held = [
      ...[...html.matchAll(/<input\b([^>]*)>/g)].map((m) => [
        label(m[1] ?? ""),
        /\svalue="([^"]*)"/.exec(m[1] ?? "")?.[1],
      ]),
      ...[...html.matchAll(/<textarea\b([^>]*)>([^<]*)<\/textarea>/g)].map((m) => [
        label(m[1] ?? ""),
        m[2],
      ]),
      ...[...html.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/g)].flatMap((m) =>
        [...(m[2] ?? "").matchAll(/<option\b([^>]*)>([^<]*)<\/option>/g)]
          .filter((o) => /\sselected(=""|\s|$)/.test(names(o[1] ?? "")))
          .map((o) => [label(m[1] ?? ""), o[2]]),
      ),
      // A list's item: its words with the button that removes it; its key is its place.
      ...[...html.matchAll(/>([^<]*)<button type="button" aria-label="Remove ([^"]*)"/g)]
        .filter((m) => m[1] === m[2])
        .map((m) => ["#", m[1]]),
    ];
    // The name a reader hears: the label shown above the control, or an entry's name in words.
    const keyOf = (path: string) => {
      const steps = path.split(".").map((s) => (/^\d+$/.test(s) ? Number(s) : s));
      const last = steps.at(-1) ?? "";
      if (typeof last === "number") return "#";
      const root = COMPANION_SCHEMAS["smithable.content.yml"] as JsonSchema;
      let around = schemaAt(root, shown, steps.slice(0, -1));
      let control = around && controlOf(around);
      if (control?.kind === "alternatives") {
        const value = steps
          .slice(0, -1)
          .reduce<unknown>((v, s) => (v as Record<string | number, unknown>)?.[s], shown);
        around = alternativeFor(control.options, value);
        control = around && controlOf(around);
      }
      const schema = schemaAt(root, shown, steps);
      return escaped(
        control?.kind === "entries" || !schema
          ? humanize(last)
          : (kindLabel(steps, "smithable.content.yml") ?? labelOf(last, schema)),
      );
    };
    const holding = (path: string, text: string) =>
      held.filter(([key, h]) => key === keyOf(path) && h === escaped(text)).length;
    const missing = listed
      .filter(
        ([path, text]) =>
          holding(path, text) <
          listed.filter(([other, words]) => keyOf(other) === keyOf(path) && words === text).length,
      )
      .map(([path]) => path);
    expect(missing).toEqual([]);
  });
}

const form = (files: Record<string, string>, part: "spec" | "content") =>
  renderToStaticMarkup(
    <SpecForm files={files as never} run={(async () => ({})) as never} parts={[part]} />,
  );

test("the privacy page's own text has a label of its own", () => {
  const content = "smithableContent: 0.1\npages:\n  privacy:\n    custom: It counts the berths.\n";
  const html = form({ content }, "content");
  expect(html).toMatch(/<input aria-label="Your own text"[^>]*value="It counts the berths\."/);
  expect(html).not.toContain("A page of your own, in code");
});

test("the page kind keeps its label, on a page named privacy too", () => {
  const spec = "smithable: 0.1\napp: { name: Desk }\npages:\n  privacy: { custom: Notes }\n";
  const html = form({ spec }, "spec");
  expect(html).toContain("A page of your own, in code");
  expect(html).not.toContain("Your own text");
});
