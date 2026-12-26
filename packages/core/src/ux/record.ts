// A record page's looks in the ux file (../ux.ts): its lists, its name's lines and its summary, and
// its form's groups.

import { isSeq, type ParsedNode } from "yaml";
import type { AuthIR } from "../auth.js";
import { checkKeys, mapEntries, type ParseContext, readNameList, readString } from "../context.js";
import type { ModelIR, NamePartIR, SpecIR } from "../ir.js";
import { humanize } from "../naming.js";
import { missingIn, plainly } from "../plain.js";
import { readSummaryFields, type SummaryFields } from "../record-emphasis.js";
import { readNamePart } from "../sections/name-parts.js";
import { threadBindings } from "../thread.js";
import { inlineFields, RECORD_LISTS, type RecordList, recordPicture } from "./fields.js";
import { type ReadIR, readReading } from "./read.js";

/**
 * `record.lists` of a page (docs/design/conversation.md): each a list field of the page's model,
 * shown as a table or a thread. A thread reads its text from the listed model's first long text
 * field, so a model without one cannot be a thread; a required field the reply box cannot fill
 * (no default, not filled by the app, not the reference back) is warned about.
 */
export function readRecord(
  ctx: ParseContext,
  node: ParsedNode | null,
  ir: SpecIR,
  model: ModelIR | undefined,
  where: string,
  auth?: AuthIR,
): {
  lists: Record<string, RecordList>;
  summaryFields?: SummaryFields;
  subtitle?: NamePartIR;
  detail?: NamePartIR[];
  header?: "summary";
  first?: "thread";
  pictures?: "aside" | "top";
  read?: ReadIR;
} {
  const lists: Record<string, RecordList> = {};
  let summaryFields: SummaryFields | undefined;
  let header: "summary" | undefined;
  let first: { at: ParsedNode } | undefined;
  let pictures: "aside" | "top" | undefined;
  let read: ReadIR | undefined;
  let subtitle: NamePartIR | undefined;
  let detail: NamePartIR[] | undefined;
  // A line under the name: a part as namedBy takes them, checked against the page's model.
  const part = (text: string, at: ParsedNode): NamePartIR | undefined => {
    if (!model) {
      ctx.error(at, "invalid-key", `${where} shows no records to name.`);
      return undefined;
    }
    const read = readNamePart(text, model, ir.models);
    if ("problem" in read) {
      ctx.error(
        at,
        read.code ?? "invalid-value",
        `The record of ${where}: ${read.problem}`,
        read.hint,
        read.plain ? plainly(read.plain) : undefined,
      );
      return undefined;
    }
    return read.part;
  };
  for (const option of checkKeys(
    ctx,
    mapEntries(ctx, node, `the record of ${where}`) ?? [],
    `the record of ${where}`,
    {
      allowed: ["lists", "subtitle", "detail", "header", "first", "pictures", "summary", "read"],
    },
  )) {
    if (option.key === "summary") {
      const selected = readSummaryFields(ctx, option.value, model);
      if (Object.keys(selected).length) summaryFields = selected;
      continue;
    }
    if (option.key === "read") {
      read = readReading(ctx, option.value, ir, model, where, auth);
      continue;
    }
    if (option.key === "first") {
      const look = readString(ctx, option.value, `"first" of the record of ${where}`);
      if (look === "thread") first = { at: option.value as ParsedNode };
      else if (look !== undefined && look !== "form")
        ctx.error(option.value, "invalid-value", `"first" of a record is form or thread.`);
      continue;
    }
    if (option.key === "pictures") {
      const look = readString(ctx, option.value, `"pictures" of the record of ${where}`);
      if (look !== "aside" && look !== "top") {
        if (look !== undefined && look !== "none")
          ctx.error(option.value, "invalid-value", `"pictures" of a record is aside, top or none.`);
        continue;
      }
      if (model && !recordPicture(model))
        ctx.error(
          option.value,
          "invalid-value",
          `${model.name} has no picture or pictures field to show ${look === "aside" ? "beside its fields" : "across its top"}.`,
        );
      else pictures = look;
      continue;
    }
    if (option.key === "header") {
      const look = readString(ctx, option.value, `"header" of the record of ${where}`);
      if (look === "summary") header = look;
      else if (look !== undefined && look !== "none")
        ctx.error(option.value, "invalid-value", `"header" of a record is summary or none.`);
      continue;
    }
    if (option.key === "subtitle") {
      const text = readString(ctx, option.value, `"subtitle" of the record of ${where}`);
      if (text !== undefined) subtitle = part(text, option.value as ParsedNode);
      continue;
    }
    if (option.key === "detail") {
      detail = [];
      for (const { name, at } of readNameList(
        ctx,
        option.value,
        `"detail" of the record of ${where}`,
      )) {
        const p = part(name, at as ParsedNode);
        if (!p) continue;
        if (detail.some((d) => d.field === p.field && d.through === p.through))
          ctx.error(at, "duplicate-name", `The record of ${where} shows ${name} twice.`);
        else detail.push(p);
      }
      continue;
    }
    for (const pair of mapEntries(ctx, option.value, `"lists" of ${where}`) ?? []) {
      const field = model?.fields.find((f) => f.name === pair.key);
      const look = readString(ctx, pair.value, `"${pair.key}" in "lists"`);
      if (!field || field.type.kind !== "relation" || !field.type.many) {
        ctx.error(
          pair.keyNode,
          "unknown-field",
          `${model?.name ?? where} has no list named "${pair.key}".`,
          ...missingIn(
            model?.name ?? where,
            "list",
            pair.key,
            (model?.fields ?? [])
              .filter((f) => f.type.kind === "relation" && f.type.many)
              .map((f) => f.name),
          ),
        );
        continue;
      }
      if (!(RECORD_LISTS as readonly string[]).includes(look ?? "")) {
        if (look !== undefined)
          ctx.error(
            pair.value,
            "invalid-value",
            `"${pair.key}" in "lists" is table, thread or inline.`,
          );
        continue;
      }
      const target = ir.models.find((m) => m.name === (field.type as { model: string }).model);
      if (look === "inline" && target) {
        // A row asks for the fields inlineFields gives; a required one it leaves out, with no
        // default and not the reference back, has nowhere to be given.
        // A row is added on its parent: the related model refers back to it.
        const back = target.fields.find(
          (f) => f.type.kind === "relation" && !f.type.many && f.type.model === model?.name,
        );
        if (!back) {
          ctx.error(
            pair.value,
            "invalid-value",
            `${target.name} cannot be edited inline: it does not refer back to ${model?.name ?? "the record"}, so a new row would belong to nothing.`,
          );
          continue;
        }
        const asked = inlineFields(target, model?.name ?? "");
        const unasked = target.fields.find(
          (f) =>
            f.required &&
            f !== back &&
            !asked.includes(f) &&
            !f.formula &&
            !f.byApp &&
            f.default === undefined &&
            !f.defaultMe &&
            !f.defaultFormula,
        );
        if (unasked) {
          ctx.error(
            pair.value,
            "invalid-value",
            `${target.name} cannot be edited inline: its ${unasked.name} is required, and a row has no place to give it (a row asks for values and references, not files or pictures).`,
          );
          continue;
        }
        // Its own page in the menu too: the records are edited on their parent, and the page is
        // a second way in that reads as the first.
        const own = ir.pages.find(
          (p) =>
            p.pattern.kind === "crud" &&
            p.pattern.model === target.name &&
            ir.navigation.some((m) => m.pages.includes(p.id)),
        );
        if (own)
          ctx.warning(
            pair.value,
            "inline-in-menu",
            `${humanize(pair.key)} are edited on their ${humanize(model?.name ?? "record").toLowerCase()}; ${own.id} is a page of its own in the menu too.`,
            `Leave ${own.id} out of the navigation in smithable.yml; it stays reachable by its address.`,
          );
      }
      if (look === "thread" && target) {
        const bindings = threadBindings(target);
        const text = bindings.body;
        if (!text) {
          ctx.error(
            pair.value,
            "invalid-value",
            `${target.name} cannot be a thread: it has no long text field (text or markdown) to show as the message.`,
          );
          continue;
        }
        // Where the rule had to pick one of several fields, the model should say which
        // (docs/design/conversation.md §2, `thread`).
        if (bindings.ambiguous.length)
          ctx.warning(
            pair.value,
            "thread-ambiguous",
            `${target.name} has several fields that could be the thread's ${bindings.ambiguous.join(", ")}: the first is used (${bindings.ambiguous.map((p) => (p === "side" ? bindings.side?.field.name : bindings[p]?.name) ?? "?").join(", ")}).`,
            `Say which in smithable.yml: ${target.name}: { thread: { ${bindings.ambiguous.map((p) => (p === "side" ? `side: { field: ${bindings.side?.field.name}, ours: ${bindings.side?.ours} }` : `${p}: ${bindings[p]?.name}`)).join(", ")} } } (setThread).`,
          );
        // What the reply box cannot fill: it asks for the text and the attachments, fixes the
        // reference back, and leaves the rest to defaults and the app.
        for (const f of target.fields) {
          const filled =
            f === text ||
            !f.required ||
            f.formula ||
            f.default !== undefined ||
            f.defaultMe ||
            f.defaultFormula ||
            (f.type.kind === "relation" && f.type.model === model?.name && !f.type.many) ||
            (f.type.kind === "scalar" &&
              ["file", "files", "picture", "pictures", "sound"].includes(f.type.name));
          if (!filled)
            ctx.warning(
              pair.value,
              "thread-needs-form",
              `${target.name}.${f.name} is required and the reply box does not ask for it: give it a default, or \`by: app\`, or the thread shows Add ${humanize(target.name).toLowerCase()} instead.`,
            );
        }
      }
      lists[pair.key] = look as RecordList;
    }
  }
  const threaded = Object.values(lists).includes("thread");
  if (first && !threaded)
    ctx.error(
      first.at,
      "invalid-value",
      `The record of ${where} shows no list as a thread to put before the form.`,
      "Show one as a conversation first: lists: { <list>: thread }.",
    );
  return {
    lists,
    ...(summaryFields ? { summaryFields } : {}),
    ...(subtitle ? { subtitle } : {}),
    ...(detail ? { detail } : {}),
    ...(header ? { header } : {}),
    ...(first && threaded ? { first: "thread" as const } : {}),
    ...(pictures ? { pictures } : {}),
    ...(read ? { read } : {}),
  };
}

/** A form's groups: a list of { name, fields }, no field in two of them. */
export function readSections(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
  names: (node: ParsedNode | null, what: string, allowComputed: boolean) => string[],
): { name: string; fields: string[] }[] {
  if (!isSeq(node)) {
    ctx.error(node, "expected-list", `"sections" of ${where} is a list of { name, fields }.`);
    return [];
  }
  const sections: { name: string; fields: string[] }[] = [];
  const seen = new Set<string>();
  for (const item of node.items as ParsedNode[]) {
    const written = mapEntries(ctx, item, `a section of ${where}`);
    if (!written) continue;
    const entries = checkKeys(ctx, written, `a section of ${where}`, {
      allowed: ["name", "fields"],
    });
    // A name or fields left out is reported at the section.
    const name = readString(
      ctx,
      entries.find((e) => e.key === "name")?.value ?? item,
      `"name" of a section of ${where}`,
    );
    if (name === undefined) continue;
    if (!/^[a-z][A-Za-z0-9-]*$/.test(name) || sections.some((s) => s.name === name)) {
      ctx.error(
        item,
        "invalid-value",
        `A section's name is camelCase or kebab-case and used once: "${name}".`,
      );
      continue;
    }
    const fields = names(
      entries.find((e) => e.key === "fields")?.value ?? item,
      `the fields of section "${name}" of ${where}`,
      false,
    );
    for (const f of fields)
      if (seen.has(f)) ctx.error(item, "conflict", `"${f}" is in two sections of ${where}.`);
      else seen.add(f);
    sections.push({ name, fields });
  }
  return sections;
}
