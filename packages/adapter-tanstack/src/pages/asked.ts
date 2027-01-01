// What a page or section of your own can be asked (`input: { day: date }` in smithable.yml): the
// one check of its address, which its route and its server function share, and the types its code
// writes against.
import { askedOf, type FieldIR, type SpecIR, textLimits } from "@smithable/core";
import { type importList, literal } from "../shared.js";

const KIT = "#/kit/page-input";

/** The app has a page or section that can be asked something. */
export const asksAnything = (ir: SpecIR) => ir.pages.some((p) => askedOf(p).length > 0);

/** The check of one value, by its kind, with the limits an action's input has. */
function check(field: FieldIR, imports: ReturnType<typeof importList>): string {
  const given = `s.${field.name}`;
  const kit = (name: string, rest = "") => {
    imports.add(KIT, name);
    return `${name}(${given}${rest})`;
  };
  if (field.type.kind === "choice") {
    imports.add("#/kit/params", "oneOf");
    return `oneOf(${given}, ${literal(field.type.values)} as const)`;
  }
  switch (field.type.kind === "scalar" ? field.type.name : undefined) {
    case "date":
      return kit("askedDay");
    case "int":
      return kit("askedWhole");
    case "decimal":
      return kit("askedNumber");
    case "bool":
      return kit("askedYesNo");
    default:
      return kit("askedText", `, ${textLimits(field).max}`);
  }
}

/** `asked`: the values of an address this page knows, each of its kind or left out. */
export function askedCode(fields: FieldIR[], imports: ReturnType<typeof importList>): string {
  if (!fields.length) return "";
  imports.add("#/kit/params", "optional", "type Search");
  return `
/** What the page is asked in its address; a value that is not of its kind counts as not given. */
const asked = (s: Search) => optional({
  ${fields.map((f) => `${f.name}: ${check(f, imports)}`).join(",\n  ")},
});
`;
}

/** A server function that is asked: what the browser sends is checked as the address is. */
export const ASKED_VALIDATOR = ".validator((data: unknown) => asked((data ?? {}) as Search))";

/** The route options of a page that is asked, as a searched list's. */
export const ASKED_PAGE_STAYS = `  // While another answer loads, the page stays (and a box keeps its focus and text); coming back
  // loads afresh instead of showing what was there before a change.
  pendingMs: Number.POSITIVE_INFINITY,
  gcTime: 0,
`;

/** The props a component is given: what its page is asked, and how it asks for something else. */
export const askedProps = (fields: FieldIR[], type: string, route: string) =>
  `input: { ${fields.map((f) => `${f.name}: search.${f.name}`).join(", ")} }, setInput: (next: ${type}) => navigate({ to: ${JSON.stringify(route)}, search: (prev) => ({ ...prev, ...asked({ ...prev, ...next }) }), replace: true, resetScroll: false })`;

const typeOf = (field: FieldIR): string =>
  field.type.kind === "choice"
    ? field.type.values.map((v) => JSON.stringify(v)).join(" | ")
    : field.type.kind === "scalar" && ["int", "decimal"].includes(field.type.name)
      ? "number"
      : field.type.kind === "scalar" && field.type.name === "bool"
        ? "boolean"
        : "string";

const entry = (name: string, fields: FieldIR[]) =>
  `  ${JSON.stringify(name)}: { ${fields.map((f) => `${f.name}?: ${typeOf(f)} | undefined`).join("; ")} };`;

/** The types of what pages and sections are asked, for their code (src/generated/custom.ts). */
export function askedTypes(ir: SpecIR): string {
  const pages = ir.pages.flatMap((p) => (p.input?.length ? [entry(p.id, p.input)] : []));
  const sections = ir.pages.flatMap((p) =>
    p.sections.flatMap((s) => (s.input?.length ? [entry(`${p.id}.${s.name}`, s.input)] : [])),
  );
  const told =
    "its `load(caller, input)` and its component are given; `setInput({ … })` changes the address";
  return `${
    pages.length
      ? `
/** What a page of your own is asked, by its name: ${told}. */
export interface PageInput {
${pages.join("\n")}
}
`
      : ""
  }${
    sections.length
      ? `
/** What a section of your own is asked, by its page and name: ${told}. */
export interface SectionInput {
${sections.join("\n")}
}
`
      : ""
  }`;
}
