// The footer's line "Built with Smithable" (docs/ARCHITECTURE.md §2.4, T4988).
import { type AuthIR, type SpecIR, validateAuth, validateSpec, validateUx } from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";
import { TEMPLATES } from "./templates.gen.js";

const starters = import.meta.glob("../../../examples/{crm,booking,restaurant}/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** Every file of a starter's app, with a line added to its ux file. */
function app(starter: string, line = "") {
  const text = (name: string) => starters[`../../../examples/${starter}/${name}`] ?? "";
  const ir = validateSpec({ path: "smithable.yml", text: text("smithable.yml") }).ir as SpecIR;
  const auth = validateAuth({ path: "smithable.auth.yml", text: text("smithable.auth.yml") }, ir)
    .auth as AuthIR;
  const { ux } = validateUx(
    {
      path: "smithable.ux.yml",
      text: `${text("smithable.ux.yml") || "smithableUx: 0.1\n"}\n${line}`,
    },
    ir,
  );
  if (!ux) throw new Error(`The ux file of ${starter} is not valid`);
  return new Map(
    generateApp(ir, { smithableVersion: "0.0.0", auth, ux }).map((f) => [f.path, f.content]),
  );
}

test.each(["crm", "booking", "restaurant"])(
  "%s: unsaid is no line, false is the same app byte for byte, and true adds one line to one file",
  (starter) => {
    const unsaid = app(starter);
    for (const [path, content] of unsaid)
      if (!path.startsWith("src/kit/")) expect(content, path).not.toContain("builtWith");
    expect(app(starter, "builtWith: false\n")).toEqual(unsaid);

    const said = app(starter, "builtWith: true\n");
    expect([...said.keys()]).toEqual([...unsaid.keys()]);
    const changed = [...said].filter(([path, content]) => unsaid.get(path) !== content);
    // The CRM has no public site, so no footer: nothing of it changes.
    if (!unsaid.has("src/generated/site.ts")) return expect(changed).toEqual([]);
    expect(changed.map(([path]) => path)).toEqual(["src/generated/site.ts"]);
    const lines = (changed[0]?.[1] ?? "").split("\n");
    const added = lines.filter((l) => l.includes("builtWith"));
    expect(added).toEqual(['  builtWith: { name: "Smithable", href: "https://smithable.ai" },']);
    expect(lines.filter((l) => !l.includes("builtWith")).join("\n")).toBe(
      unsaid.get("src/generated/site.ts"),
    );
  },
);

test("the kit draws it only when the site says so, in both footers, as a plain link", () => {
  const landing = TEMPLATES["src/kit/LandingLayout.tsx"] ?? "";
  expect(landing.match(/<BuiltWith by=\{site\?\.builtWith\} \/>/g)).toHaveLength(2);
  const link = landing.slice(landing.indexOf("function BuiltWith(")).split("\n}\n")[0] ?? "";
  expect(link).toContain("if (!by) return null;");
  expect(link).toContain("href={by.href}");
  expect(link).toContain('rel="noopener"');
  expect(link).toContain("{w.builtWith(by.name)}");
  expect(link).not.toMatch(/<img|<script|onClick|ping=/);
  expect(TEMPLATES["src/kit/words/en.ts"]).toContain(
    "builtWith: (name: string) => `Built with ${name}`",
  );
  expect(TEMPLATES["src/kit/words/sv.ts"]).toContain(
    "builtWith: (name: string) => `Byggd med ${name}`",
  );
});

test("the kit, the same in every app, names Smithable only where detaching takes it away", () => {
  for (const [path, text] of Object.entries(TEMPLATES))
    if (/^src\/kit\/(Landing\w*\.tsx|words\/(en|sv)\.ts)$/.test(path))
      expect(text.split("\n").slice(1).join("\n"), path).not.toMatch(/smithable/i);
});
