import {
  type ContentIR,
  type FieldIR,
  findOperation,
  humanize,
  kebab,
  listed,
  type ModelIR,
  parseFieldShorthand,
  plural,
  type SpecIR,
} from "@smithable/core";
import { wordsFor } from "./summary.js";

/**
 * A change in the words of the Builder's summary ("Customers: added a website (a web
 * address)"), for the change list and proposals, instead of the operation's own description
 * ("Add field website (url) to Customer"). Undefined where the operation's description is
 * already plain, or the change no longer fits the app (e.g. its model is gone). A proposal
 * (`proposed`) says what it will do, not what it did: "add", not "added".
 */
export function describeChange(
  op: string,
  args: Record<string, unknown>,
  ir: SpecIR,
  content?: ContentIR,
  proposed = false,
): string | undefined {
  const w = wordsFor(ir, content);
  const v = (done: string, will: string) => (proposed ? will : done);
  const str = (key: string) => (typeof args[key] === "string" ? (args[key] as string) : "");
  const model = ir.models.find((m) => m.name === str("model"));
  const fieldText = (m: ModelIR, name: string) => {
    const f = m.fields.find((x) => x.name === name);
    return f ? w.fieldLabel(m, f) : humanize(name).toLowerCase();
  };
  /** A field as the summary lists it, from the shorthand an operation gives. */
  const item = (m: ModelIR, name: string, type: string) => {
    const parsed = parseFieldShorthand(type);
    if (!parsed.ok) return undefined;
    const field: FieldIR = {
      name,
      type: parsed.value.type,
      required: parsed.value.required,
      unique: parsed.value.unique,
      ...(parsed.value.defaultText !== undefined ? { default: parsed.value.defaultText } : {}),
    } as FieldIR;
    return w.item(m, field);
  };
  switch (op) {
    case "addField": {
      const line = model && item(model, str("field"), str("type"));
      return line && `${w.pluralLabel(model)}: ${v("added", "add")} ${line}`;
    }
    case "changeField": {
      // The same values in another order changes only the default, the first: said so, or
      // the change reads as nothing.
      const field = model?.fields.find((f) => f.name === str("field"));
      const before = field?.type;
      const after = parseFieldShorthand(str("type"));
      if (
        model &&
        field &&
        before?.kind === "choice" &&
        after.ok &&
        after.value.type.kind === "choice" &&
        after.value.defaultText === undefined &&
        before.values.length === after.value.type.values.length &&
        before.values.every((v) => (after.value.type as { values: string[] }).values.includes(v)) &&
        before.values[0] !== after.value.type.values[0]
      ) {
        const label = (v: string) => w.choice(model, field, v);
        return `${w.pluralLabel(model)}: ${label(after.value.type.values[0] as string)} ${v("is now", "becomes")} the ${fieldText(model, str("field"))}'s default (${v("it was", "now")} ${label(before.values[0] as string)})`;
      }
      const line = model && item(model, str("field"), str("type"));
      return line && `${w.pluralLabel(model)}: ${v("now", "make it")} ${line}`;
    }
    case "removeField":
      return (
        model &&
        `${w.pluralLabel(model)}: ${v("removed", "remove")} the ${fieldText(model, str("field"))}`
      );
    case "renameField":
      return (
        model &&
        `${w.pluralLabel(model)}: the ${fieldText(model, str("from"))} ${v("is now called", "becomes")} ${humanize(str("to")).toLowerCase()}`
      );
    case "addModel": {
      const plural = model ? w.pluralLabel(model) : humanize(str("model"));
      return `${v("Added", "Add")} a new kind of record: ${plural.toLowerCase()}`;
    }
    case "addPage":
      return `${v("Added", "Add")} the ${humanize(str("page"))} page${model ? `, listing ${w.pluralLabel(model).toLowerCase()}` : ""}`;
    case "removePage":
      return `${v("Removed", "Remove")} the ${humanize(str("page"))} page`;
    case "setRoute":
      return `${v("Set", "Set")} the ${humanize(str("page"))} page's address to ${str("route") || "the one its name gives"}`;
    case "setPageInput":
      return `${v("Set", "Set")} what the ${humanize(str("page"))} page can be asked in its address`;
    case "addLandingPage":
      return `${v("Added", "Add")} the ${humanize(str("page"))} page, a landing page for visitors`;
    case "addSection":
      return `${v("Added", "Add")} a ${humanize(str("section")).toLowerCase()} section to the ${humanize(str("page"))} page`;
    case "removeSection":
      return `${v("Removed", "Remove")} the ${humanize(str("section")).toLowerCase()} section from the ${humanize(str("page"))} page`;
    case "grant": {
      // The operation's own words are plain ("sales may add orders"); the status shows them too.
      const operation = findOperation("grant");
      const said = operation?.describe(args as never, ir);
      // Not yet in effect: "Let sales add orders", not "sales may add orders".
      return said && proposed && said.includes(" may ")
        ? `Let ${said.replace(" may ", " ")}`
        : said;
    }
    case "setPublic": {
      // Each list is the whole of it, so it reads as what visitors may do once it is in effect.
      const said = (["pages", "read", "create"] as const).flatMap((key) => {
        if (!Array.isArray(args[key])) return [];
        const names = (args[key] as unknown[]).map(String);
        if (key === "pages")
          return names.length
            ? `open the ${listed(names.map((n) => humanize(n).toLowerCase()))} ${names.length > 1 ? "pages" : "page"}`
            : "open no page";
        const verb = key === "read" ? "read" : "add";
        const kinds = names.map((n) => {
          const m = ir.models.find((x) => x.name === n);
          return (m ? w.pluralLabel(m) : humanize(plural(n))).toLowerCase();
        });
        return kinds.length ? `${verb} ${listed(kinds)}` : `${verb} no records`;
      });
      return said.length ? `${v("Visitors may", "Let visitors")} ${said.join(", ")}` : undefined;
    }
    // The host's own (cli's proposal.ts and customize.ts): never proposed, only told.
    case "reloadPicture": {
      const [, name, n] = /^samples\/([a-z0-9-]+)-(\d+)\.webp$/.exec(str("file")) ?? [];
      const shown = name && ir.models.find((m) => kebab(m.name) === name);
      if (shown) return `${w.pluralLabel(shown)}: put another picture in place of picture ${n}`;
      if (str("file") === "logo.webp") return "Put another mark on every page";
      return name ? undefined : "Put another picture at the top of the landing page";
    }
    case "reloadSamples":
      return model && `${w.pluralLabel(model)}: wrote new sample records`;
    case "customizePage":
      return `Made the ${humanize(str("page"))} page's code your own`;
    case "nameRecords": {
      const one = str("one").trim();
      const several = str("several").trim() || plural(one);
      return `${humanize(str("model"))} records ${v("are now called", "become")} ${several.toLowerCase()} (one ${one.toLowerCase()})`;
    }
    case "setText": {
      // Which text, from its path: a page's title, a field's label, a kind of record's name.
      const path = Array.isArray(args.path) ? (args.path as string[]).map(String) : [];
      const [area, name, key, field, fieldKey] = path;
      const named = name ? ir.models.find((m) => m.name === name) : undefined;
      const records = named
        ? w.pluralLabel(named).toLowerCase()
        : humanize(name ?? "").toLowerCase();
      const where =
        area === "pages" && name && key
          ? `the ${humanize(name)} page's ${humanize(key).toLowerCase()}`
          : area === "models" && name && key === "fields" && field
            ? `the ${humanize(fieldKey ?? "label").toLowerCase()} of the ${records}' ${humanize(field).toLowerCase()}`
            : area === "models" && name && key
              ? `the ${records}' ${humanize(key).toLowerCase()}`
              : "a text";
      return str("text")
        ? `${v("Changed", "Change")} ${where} to “${str("text")}”`
        : `${v("Put back", "Put back")} ${where === "a text" ? "a text's" : `${where}'s`} default`;
    }
  }
  return undefined;
}
