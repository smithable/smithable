// What a page or section of your own can be asked (`input: { day: date }` in smithable.yml): the
// one check of its address, which its route and its server function share, and the types its code
// writes against.
import { type AskedIR, askedOf, type FieldIR, type SpecIR, textLimits } from "@smithable/core";
import { type importList, literal } from "../shared.js";

const KIT = "#/kit/page-input";

/** What an address gives, and what only a component gives when it reads again (`address: false`). */
export const inAddress = (fields: AskedIR[]) => fields.filter((f) => f.address !== false);
export const byComponent = (fields: AskedIR[]) => fields.filter((f) => f.address === false);

/** The app has a page or section that can be asked something. */
export const asksAnything = (ir: SpecIR) => ir.pages.some((p) => askedOf(p).length > 0);

/** The check of one value, by its kind, with the limits an action's input has. */
function check(field: AskedIR, imports: ReturnType<typeof importList>): string {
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
      if (field.address !== false) return kit("askedText", `, ${textLimits(field).max}`);
      // A component's text is taken as it is sent, neither trimmed nor made of a number.
      imports.add("#/kit/params", "text");
      return `text(${given}, ${textLimits(field).max})`;
  }
}

/**
 * `asked`: the values of an address this page knows, each of its kind or left out. `given`, beside
 * it where a component gives some itself (and a load reads them): those too, each of its kind as it
 * is sent or refused.
 */
export function askedCode(
  fields: AskedIR[],
  imports: ReturnType<typeof importList>,
  loads: boolean,
): string {
  const values = (of: AskedIR[]) => of.map((f) => `\n  ${f.name}: ${check(f, imports)},`).join("");
  const own = loads ? byComponent(fields) : [];
  const open = inAddress(fields);
  if (open.length || own.length) imports.add("#/kit/params", "optional", "type Search");
  const asked = open.length
    ? `
/** What the page is asked in its address; a value that is not of its kind counts as not given. */
const asked = (s: Search) => optional({${values(open)}
});
`
    : "";
  if (!own.length) return asked;
  imports.add("#/kit/given-input", "givenInput");
  return `${asked}
/**
 * What its load is given: the address's values, and what only the component gives when it reads
 * again, so that no link can choose it. One of another kind is refused, as is any other name.
 */
const given = (s: Search) => givenInput(s, ${open.length ? "asked(s)" : "{}"}, optional({${values(own)}
}));
`;
}

/** A server function that is asked: what the browser sends is checked as the address is. */
export const askedValidator = (fields: AskedIR[]) =>
  `.validator((data: unknown) => ${byComponent(fields).length ? "given" : "asked"}((data ?? {}) as Search))`;

/**
 * How a component reads again: `refresh()` for what the address asks now, with what it gives
 * itself. What `refresh` takes, and the argument of the page's server function.
 */
export const refreshes = (
  /** What the component itself is asked. */
  fields: AskedIR[],
  /** All the page's server function is asked. */
  all: AskedIR[],
  type: string,
) => {
  const own = byComponent(fields).map((f) => JSON.stringify(f.name));
  const values = [
    ...(inAddress(all).length ? ["...asked(search)"] : []),
    ...(own.length ? ["...own"] : []),
  ];
  return {
    takes: own.length ? `own?: Pick<${type}, ${own.join(" | ")}>` : "",
    data: !all.length
      ? ""
      : values.length === 1 && !own.length
        ? "{ data: asked(search) }"
        : `{ data: {${values.length ? ` ${values.join(", ")} ` : ""}} }`,
  };
};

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

const entry = (name: string, fields: AskedIR[]) => {
  const own = byComponent(fields).map((f) => `\`${f.name}\``);
  const said = own.length
    ? `  /** Never in the address, nor in the component's \`input\`: ${own.join(", ")}, by \`refresh({ … })\`. */\n`
    : "";
  return `${said}  ${JSON.stringify(name)}: { ${fields.map((f) => `${f.name}?: ${typeOf(f)} | undefined`).join("; ")} };`;
};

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
