// The companion files of smithable.yml (ARCHITECTURE §3), registered like the spec's sections
// (§5.1): each owns its file, its check, its operations, and how it follows a change made
// elsewhere (a field renamed, a page removed). applyOperation knows them only through this list.

import type { ProjectFiles } from "./apply.js";
import { validateAuth } from "./auth.js";
import { conditionText, foldedWith, followRenamed, lostValues } from "./condition.js";
import { validateContent } from "./content.js";
import { validateContext } from "./context-file.js";
import type { Diagnostic } from "./diagnostics.js";
import type { YamlEditor } from "./edit.js";
import { type Condition, isSound, type SpecIR, storesPictures } from "./ir.js";
import { KEPT_EMPTY, KEPT_PATH, namesAfter, renameKept, validateKept } from "./kept-rules.js";
import type { AnyOperation, Editors, Effect, Note, Refusal } from "./operation.js";
import { fieldEffect, namedAfter } from "./patterns/shared.js";
import { pageModel, patternInfo } from "./patterns.js";
import { PEOPLE_PATH, validatePeople } from "./people.js";
import { renameReferences } from "./rename.js";
import { authOperations } from "./sections/auth-operations.js";
import { contentOperations } from "./sections/content-operations.js";
import { contextOperations } from "./sections/context-operations.js";
import { keptOperations } from "./sections/kept-operations.js";
import { peopleOperations } from "./sections/people-operations.js";
import { uxOperations } from "./sections/ux-operations.js";
import { placeholdersOf, renamePlaceholders } from "./template.js";
import { sectionImages, validateUx } from "./ux.js";

export interface Companion {
  key: Exclude<
    keyof Editors,
    "spec" | "themes" | "drawings" | "translations" | "written" | "plugins"
  >;
  file: string;
  /** A new file's text; without it the file is never created (sign-in is chosen, not implied). */
  empty?: string;
  /** Problems with the file given the spec (and the project's other files); an error makes it invalid. */
  check(text: string, ir: SpecIR, files?: ProjectFiles): Diagnostic[];
  operations: AnyOperation[];
  /**
   * Keeps the file in step with what an operation did elsewhere, or refuses the change; a note
   * says what it changed, in the operation's confirmation.
   */
  follow?(editor: YamlEditor, effect: Effect, ir: SpecIR): Refusal | Note | undefined;
}

const fieldPath = (m: string, f: string) => ["models", m, "fields", f];

/** A choice field's values; none for another field. */
function choiceValues(ir: SpecIR, model: string, field: string): string[] {
  const type = ir.models.find((m) => m.name === model)?.fields.find((f) => f.name === field)?.type;
  return type?.kind === "choice" ? type.values : [];
}

/**
 * A map keyed by a choice field's values (their texts, their tones) after the field changed: a
 * renamed value's entry moves to its new name, and entries of values that are gone are removed.
 * A value that became one the field already had brings nothing along: that one keeps its own.
 * Several values mapped onto one new value: the first in the map moves, the rest go (T3262: each
 * name was checked against the keys as they were before, so each moved and the key was written
 * once per value, which no longer parses).
 */
function followValueKeys(
  editor: YamlEditor,
  path: string[],
  effect: Extract<Effect, { kind: "change-field" }>,
  ir: SpecIR,
): void {
  const had = choiceValues(ir, effect.model, effect.field);
  const keys = Object.keys(editor.get(path) as object);
  const taken = new Set(keys);
  for (const value of keys) {
    if (effect.choices.includes(value)) continue;
    const to = effect.renamed?.[value];
    if (to && !had.includes(to) && !taken.has(to)) {
      editor.renameKey([...path, value], to);
      taken.add(to);
    } else editor.removeAndPrune([...path, value], 0);
  }
}

/**
 * A field that is no longer a picture field (removed, or its type changed): a card cover naming it
 * goes, so the rule picks the next picture field, and with no picture field left the cards'
 * pictures no longer open and the list's picture marks go (open: picture and mark: picture
 * need one).
 */
function losePicture(editor: YamlEditor, ir: SpecIR, m: string, gone: string): void {
  const isPicture = (f: SpecIR["models"][number]["fields"][number]) =>
    !f.formula && storesPictures(f);
  const fields = ir.models.find((x) => x.name === m)?.fields ?? [];
  const was = fields.find((f) => f.name === gone);
  if (!was || !isPicture(was)) return;
  const left = fields.some((f) => f.name !== gone && isPicture(f));
  for (const page of ir.pages.filter((p) => pageModel(p) === m)) {
    const cover = ["pages", page.id, "table", "cover"];
    if (editor.has(cover) && editor.get(cover) === gone) editor.removeAndPrune(cover, 0);
    if (left) continue;
    for (const key of [["open"], ["mark"], ["phone", "mark"]]) {
      const at = ["pages", page.id, "table", ...key];
      if (editor.has(at) && editor.get(at) === "picture") editor.removeAndPrune(at, 0);
    }
  }
}

/** A field that is no longer a long text (removed, or its type changed): a card's text naming it goes. */
function loseCardText(editor: YamlEditor, ir: SpecIR, m: string, gone: string): void {
  for (const page of ir.pages.filter((p) => pageModel(p) === m)) {
    const text = ["pages", page.id, "table", "text"];
    if (editor.has(text) && editor.get(text) === gone) editor.removeAndPrune(text, 0);
  }
}

/** Whether a link is to this address, a part of it or what is under it. */
const under = (link: string, route: string) =>
  route === "/"
    ? // Every address starts with "/": the start page's own are itself and its records, by number.
      /^\/(?:\d+(?![^/?#]))?(?:$|[/?#])/.test(link) && !link.startsWith("//")
    : link.startsWith(route) && /^(?:$|[/?#])/.test(link.slice(route.length));

/** The items' links (a footer's) to a page that moved, or to a part or a record of it. */
function followLinks(editor: YamlEditor, ir: SpecIR, was: string, now: string): void {
  // The addresses its kind takes besides, which at "/" do not show whose they are (a data page's lists).
  const page = ir.pages.find((p) => p.route === was);
  const own = [was, ...(page ? patternInfo(page).routes(was) : [])];
  // Another page may have its address under the old one or the new one: a link to it is not this page's.
  const others = ir.pages.map((p) => p.route).filter((r) => r !== was && r !== "/");
  const theirs = (link: string, base: string) =>
    others.some((r) => (base === "/" || under(r, base)) && under(link, r));
  const pages = editor.has(["pages"]) ? editor.get(["pages"]) : undefined;
  for (const [id, sections] of Object.entries(pages ?? {}))
    for (const [section, texts] of Object.entries(sections ?? {})) {
      const items = (texts as { items?: unknown } | null)?.items;
      if (!Array.isArray(items)) continue;
      for (const [i, item] of items.entries()) {
        const link: unknown = item?.link;
        if (typeof link !== "string" || !own.some((r) => under(link, r))) continue;
        // Never "//" or "/\" after it: a browser reads those as another site's address.
        const rest = link.slice(was === "/" ? 1 : was.length).replace(/^[/\\]+/, "");
        const to = !rest || /^[?#]/.test(rest) ? now + rest : `${now === "/" ? "" : now}/${rest}`;
        if (theirs(link, was) || theirs(to, now)) continue;
        editor.set(["pages", id, section, "items", String(i), "link"], to);
      }
    }
}

/**
 * The placeholders of a message's texts (docs/design/outgoing-templates.md §3) and of an action's
 * question follow a renamed field and hold a removed one: the field's own name, a reference's
 * (`client.email`), and in a message `before.<name>`. `{title}` in a question is the record's name.
 */
function followPlaceholders(editor: YamlEditor, effect: Effect, ir: SpecIR): Refusal | undefined {
  const f = fieldEffect(effect);
  if (!f) return undefined;
  const texts = [
    ...ir.outgoing.flatMap((o) => {
      const { when } = o;
      if ("custom" in when) return [];
      return ["subject", "text"].map((key) => ({
        at: ["outgoing", o.name, key],
        on: when.model,
        what: `the ${key} of "${o.name}" under outgoing`,
        own: "before",
      }));
    }),
    ...ir.actions.flatMap((a) =>
      a.custom
        ? []
        : [
            {
              at: ["actions", a.name, "confirm"],
              on: a.on,
              what: `the question of the action "${a.name}"`,
              own: "title",
            },
          ],
    ),
  ];
  for (const { at, on, what, own } of texts) {
    const text = editor.has(at) ? editor.get(at) : undefined;
    if (typeof text !== "string") continue;
    const after = (path: string): string | undefined => {
      if (path === own) return path;
      if (own !== "before" || !path.startsWith("before.")) return namedAfter(ir, on, path, f);
      const was = namedAfter(ir, on, path.slice("before.".length), f);
      return was && `before.${was}`;
    };
    const lost = placeholdersOf(text).find((p) => after(p) === undefined);
    if (lost)
      return { refusal: `${what} in smithable.content.yml uses {${lost}}; change it first.` };
    const next = renamePlaceholders(text, after);
    if (next !== text) editor.set(at, next);
  }
  return undefined;
}

const content: Companion = {
  key: "content",
  file: "smithable.content.yml",
  empty: "smithableContent: 0.1\n",
  // With the auth file, the recipient's view of an outgoing text's placeholders is checked too.
  check: (text, ir, files) =>
    validateContent(
      { path: "smithable.content.yml", text },
      ir,
      undefined,
      files?.auth
        ? validateAuth({ path: "smithable.auth.yml", text: files.auth }, ir).auth
        : undefined,
    ).diagnostics,
  operations: contentOperations,
  follow(editor, effect, ir) {
    const refused = followPlaceholders(editor, effect, ir);
    if (refused) return refused;
    if (effect.kind === "move-page") {
      followLinks(editor, ir, effect.was, effect.now);
      return undefined;
    }
    // A tiles hero's tile is dressed by its page's name: renamed with it, gone with it.
    if (effect.kind === "rename-page" || effect.kind === "remove-page") {
      const page = effect.kind === "rename-page" ? effect.from : effect.page;
      for (const p of ir.pages)
        for (const s of p.pattern.kind === "landing" ? p.pattern.sections : [])
          if (s.kind === "hero") {
            const tile = ["pages", p.id, s.name, "tiles", page];
            if (!editor.has(tile)) continue;
            if (effect.kind === "rename-page") editor.renameKey(tile, effect.to);
            else editor.removeAndPrune(tile, 0);
          }
    }
    // How long the privacy page says a renamed model is kept: the line follows its name.
    if (effect.kind === "rename-model")
      for (const p of ir.pages) {
        const keeps = ["pages", p.id, "keeps"];
        if (p.pattern.kind !== "legal" || !editor.has([...keeps, effect.from])) continue;
        // A line already written for the new name is the owner's own, and stands.
        if (!editor.has([...keeps, effect.to]))
          editor.renameKey([...keeps, effect.from], effect.to);
      }
    // A renamed model's or page's texts move to its new name.
    if (effect.kind === "rename-model" || effect.kind === "rename-page") {
      const path = [effect.kind === "rename-model" ? "models" : "pages", effect.from];
      if (editor.has(path)) editor.renameKey(path, effect.to);
      return undefined;
    }
    // A renamed action's texts too.
    if (effect.kind === "rename-action") {
      if (editor.has(["actions", effect.from]))
        editor.renameKey(["actions", effect.from], effect.to);
      return undefined;
    }
    // The texts of a choice field's values: a renamed value's text goes to its new name, and
    // those of values that are gone go with them.
    if (effect.kind === "change-field") {
      const values = [...fieldPath(effect.model, effect.field), "values"];
      if (editor.has(values)) followValueKeys(editor, values, effect, ir);
      return undefined;
    }
    // A field's texts follow it; a kind's, a page's, a section's and a message's go with them, and
    // with the last of them the key they stood under: an empty one is no mapping.
    const path =
      effect.kind === "rename-field" || effect.kind === "remove-field"
        ? fieldPath(effect.model, effect.kind === "rename-field" ? effect.from : effect.field)
        : effect.kind === "remove-model"
          ? ["models", effect.model]
          : effect.kind === "remove-page"
            ? ["pages", effect.page]
            : effect.kind === "remove-section"
              ? ["pages", effect.page, effect.section]
              : effect.kind === "remove-outgoing"
                ? ["outgoing", effect.outgoing]
                : undefined;
    if (!path || !editor.has(path)) return undefined;
    if (effect.kind === "rename-field") editor.renameKey(path, effect.to);
    else editor.removeAndPrune(path, 0);
    return undefined;
  },
};

const ux: Companion = {
  key: "ux",
  file: "smithable.ux.yml",
  empty: "smithableUx: 0.1\n",
  check: (text, ir, files) => {
    const auth = files?.auth
      ? validateAuth({ path: "smithable.auth.yml", text: files.auth }, ir).auth
      : undefined;
    const content =
      files?.content && ir.pages.some((p) => p.sections.some((s) => s.kind === "callToAction"))
        ? validateContent(
            { path: "smithable.content.yml", text: files.content },
            ir,
            undefined,
            auth,
          ).content
        : undefined;
    return validateUx(
      { path: "smithable.ux.yml", text },
      ir,
      files?.themes,
      auth,
      sectionImages(content),
    ).diagnostics;
  },
  operations: uxOperations,
  follow(editor, effect, ir) {
    if (effect.kind === "rename-page") {
      if (editor.has(["pages", effect.from])) editor.renameKey(["pages", effect.from], effect.to);
      // A stage hero names the list page it shows (look-breadth §3).
      for (const page of ir.pages)
        for (const section of page.sections) {
          const at = [
            "pages",
            page.id === effect.from ? effect.to : page.id,
            "sections",
            section.name,
            "stage",
          ];
          if (editor.has(at) && editor.get(at) === effect.from) editor.set(at, effect.to);
        }
      return undefined;
    }
    if (effect.kind === "rename-model") {
      // Tones are keyed "Model.field"; a page's look is keyed by the page, which stays.
      const tones = editor.has(["tones"]) ? Object.keys(editor.get(["tones"]) as object) : [];
      for (const key of tones)
        if (key.startsWith(`${effect.from}.`))
          editor.renameKey(["tones", key], `${effect.to}.${key.slice(effect.from.length + 1)}`);
      // A hero's facts name models (look-gap §4).
      for (const page of ir.pages)
        for (const section of page.sections) {
          const at = ["pages", page.id, "sections", section.name, "facts"];
          const facts = editor.has(at) ? editor.get(at) : undefined;
          if (Array.isArray(facts) && facts.includes(effect.from))
            editor.set(
              at,
              facts.map((m) => (m === effect.from ? effect.to : m)),
            );
        }
      return undefined;
    }
    if (effect.kind === "remove-page") {
      if (editor.has(["pages", effect.page])) editor.removeAndPrune(["pages", effect.page], 0);
      return undefined;
    }
    if (effect.kind === "remove-section") {
      // A section's look goes with it.
      const look = ["pages", effect.page, "sections", effect.section];
      if (editor.has(look)) editor.removeAndPrune(look, 0);
      return undefined;
    }
    if (effect.kind === "change-field") {
      // A renamed choice value keeps its tone under its new name; tones of values that are gone
      // go with them.
      const tones = ["tones", `${effect.model}.${effect.field}`];
      if (editor.has(tones)) followValueKeys(editor, tones, effect, ir);
      if (!effect.picture) losePicture(editor, ir, effect.model, effect.field);
      if (!effect.longText) loseCardText(editor, ir, effect.model, effect.field);
      return undefined;
    }
    if (effect.kind !== "rename-field" && effect.kind !== "remove-field") return undefined;
    const m = effect.model;
    const from = effect.kind === "rename-field" ? effect.from : effect.field;
    const to = effect.kind === "rename-field" ? effect.to : undefined;
    if (!to) {
      losePicture(editor, ir, m, from);
      loseCardText(editor, ir, m, from);
    }
    // A week's `by` names its date field (A 215), a card's `line` its second line (T1945):
    // renamed with it, gone with it.
    for (const page of ir.pages)
      for (const section of page.sections)
        for (const key of ["by", "line"]) {
          const at = ["pages", page.id, "sections", section.name, key];
          if (section.kind !== "records" || section.model !== m || !editor.has(at)) continue;
          const named = editor.get(at);
          if (Array.isArray(named)) {
            // A card's few values, or its start and end: one left is shown alone.
            if (!named.includes(from)) continue;
            const left = named.flatMap((name) => (name === from ? (to ?? []) : name));
            editor.set(at, left.length === 1 ? left[0] : left);
            continue;
          }
          if (named !== from) continue;
          if (to) editor.set(at, to);
          else editor.removeAndPrune(at, 0);
        }
    // A records section's own order follows its field as a list's does.
    for (const page of ir.pages)
      for (const section of page.sections) {
        const at = ["pages", page.id, "sections", section.name, "sort"];
        if (section.kind !== "records" || section.model !== m || !editor.has(at)) continue;
        const sort = String(editor.get(at));
        if (sort.replace(/^-/, "") !== from) continue;
        if (to) editor.set(at, sort.startsWith("-") ? `-${to}` : to);
        else editor.removeAndPrune(at, 0);
      }
    // A thread finds its message as the model's first long text: the last one cannot go while a
    // page shows the model as a thread (docs/design/conversation.md).
    if (effect.kind === "remove-field") {
      const model = ir.models.find((x) => x.name === m);
      const long = (name: string) =>
        model?.fields.some(
          (f) =>
            f.name === name &&
            f.type.kind === "scalar" &&
            (f.type.name === "text" || f.type.name === "markdown"),
        );
      const others = model?.fields.filter((f) => f.name !== from && long(f.name)) ?? [];
      if (long(from) && !others.length)
        for (const page of ir.pages) {
          const shown = editor.has(["pages", page.id, "record", "lists"])
            ? (editor.get(["pages", page.id, "record", "lists"]) as Record<string, string>)
            : {};
          const owner = ir.models.find((x) => x.name === pageModel(page));
          const list = Object.entries(shown).find(
            ([name, look]) =>
              look === "thread" &&
              owner?.fields.some(
                (f) => f.name === name && f.type.kind === "relation" && f.type.model === m,
              ),
          );
          if (list)
            return {
              refusal: `${m}.${from} is the message of the thread on the ${page.id} page; show the list as a table first.`,
            };
        }
    }
    const tones = ["tones", `${m}.${from}`];
    if (editor.has(tones)) {
      if (to) editor.renameKey(tones, `${m}.${to}`);
      else editor.removeAndPrune(tones, 0);
    }
    // A calendar's colour and capacity (look-gap §4) follow their fields; a removed one takes its key.
    for (const page of ir.pages) {
      if (page.pattern.kind !== "calendar") continue;
      const calendarModel = page.pattern.model;
      const owner = ir.models.find((x) => x.name === calendarModel);
      if (!owner) continue;
      const at = ["pages", page.id, "calendar"];
      const color = editor.has([...at, "colorBy"]) ? editor.get([...at, "colorBy"]) : undefined;
      if (typeof color === "string") {
        const [first = "", second] = color.split(".");
        const ref = owner.fields.find((f) => f.name === first);
        const refModel = ref?.type.kind === "relation" ? ref.type.model : undefined;
        const own = owner.name === m && first === from;
        const far = second !== undefined && refModel === m && second === from;
        if ((own || far) && !to) editor.removeAndPrune([...at, "colorBy"], 0);
        else if (own || far)
          editor.set(
            [...at, "colorBy"],
            own ? [to, ...(second ? [second] : [])].join(".") : `${first}.${to}`,
          );
      }
      if (owner.name === m)
        for (const key of ["left", "of"]) {
          const path = [...at, "capacity", key];
          if (!editor.has(path) || editor.get(path) !== from) continue;
          if (to) editor.set(path, to);
          else {
            editor.removeAndPrune([...at, "capacity"], 0);
            break;
          }
        }
    }
    // Explicit summary slots follow renames; removing a selected field needs an explicit choice.
    for (const page of ir.pages.filter((page) => pageModel(page) === m))
      for (const part of ["status", "amount", "dates"]) {
        const path = ["pages", page.id, "record", "summary", part];
        const selected = editor.has(path) ? editor.get(path) : undefined;
        if (!Array.isArray(selected) || !selected.includes(from)) continue;
        if (!to)
          return {
            refusal: `${m}.${from} is selected for summary ${part} on ${page.id}; choose other fields, none or automatic first.`,
          };
        editor.set(
          path,
          selected.map((name) => (name === from ? to : name)),
        );
      }
    // The lines under a record's name (record-names.md §3): a part of the page's model, or one
    // reference away; a removed part is taken out, the key with the last one.
    for (const page of ir.pages) {
      const owner = pageModel(page);
      if (!owner) continue;
      const at = ["pages", page.id, "record"];
      const follow = (text: string) => namedAfter(ir, owner, text, { model: m, from, to });
      const subtitle = editor.has([...at, "subtitle"])
        ? editor.get([...at, "subtitle"])
        : undefined;
      if (typeof subtitle === "string" && follow(subtitle) !== subtitle) {
        const next = follow(subtitle);
        if (next) editor.set([...at, "subtitle"], next);
        else editor.removeAndPrune([...at, "subtitle"], 0);
      }
      const detail = editor.has([...at, "detail"]) ? editor.get([...at, "detail"]) : undefined;
      if (Array.isArray(detail)) {
        const next = (detail as string[]).flatMap((d) => {
          const f = follow(d);
          return f ? [f] : [];
        });
        if (next.length !== detail.length || next.some((d, i) => d !== detail[i])) {
          if (next.length) editor.set([...at, "detail"], next);
          else editor.removeAndPrune([...at, "detail"], 0);
        }
      }
    }
    // The filters shown first, the page's own or a reference's, as the spec's filters follow.
    for (const page of ir.pages) {
      const at = ["pages", page.id, "filters", "shown"];
      const shown = editor.has(at) ? editor.get(at) : undefined;
      if (!Array.isArray(shown)) continue;
      const next = (shown as string[]).flatMap(
        (name) => namedAfter(ir, pageModel(page), name, { model: m, from, to }) ?? [],
      );
      if (next.join() === shown.join()) continue;
      if (next.length) editor.set(at, next);
      else editor.removeAndPrune(at, 0);
    }
    /** A view that turned by the model's one sound, which goes: its screens turn by hand again. */
    const lastSound = (said: Record<string, unknown>) =>
      !to &&
      said.turn === "sound" &&
      !ir.models.find((x) => x.name === m)?.fields.some((f) => f.name !== from && isSound(f));
    // A reading view (docs/design/reading-view.md §3.1): its parts are a field of the page's model,
    // the rest fields of the parts' own. Without its list the view has nothing to read, and goes.
    for (const page of ir.pages) {
      const at = ["pages", page.id, "record", "read"];
      const read = editor.has(at) ? editor.get(at) : undefined;
      if (read === undefined || read === null) continue;
      const short = typeof read === "string";
      const said = (short ? { parts: read } : read) as Record<string, unknown>;
      const parts = ir.models
        .find((x) => x.name === pageModel(page))
        ?.fields.find((f) => f.name === said.parts);
      if (parts?.type.kind === "relation" && parts.type.model === m)
        for (const key of ["order", "text", "picture", "sound"]) {
          const named = said[key];
          if (typeof named !== "string") continue;
          const name = key === "order" ? named.replace(/^-/, "") : named;
          if (name !== from) continue;
          if (to) editor.set([...at, key], named.slice(0, named.length - name.length) + to);
          else editor.removeAndPrune([...at, key], 0);
        }
      if (parts?.type.kind === "relation" && parts.type.model === m && lastSound(said))
        editor.removeAndPrune([...at, "turn"], 0);
      if (pageModel(page) !== m || said.parts !== from) continue;
      if (to) editor.set(short ? at : [...at, "parts"], to);
      else editor.removeAndPrune(at, 0);
    }
    // A list's reading view names fields of the page's own model. One that goes leaves its key unsaid,
    // and `true` stands where nothing else was said.
    for (const page of ir.pages) {
      if (pageModel(page) !== m) continue;
      const at = ["pages", page.id, "table", "read"];
      const read = editor.has(at) ? editor.get(at) : undefined;
      if (typeof read !== "object" || read === null) continue;
      const said = read as Record<string, unknown>;
      const unsay = (key: string) => {
        if (Object.keys(editor.get(at) as object).length === 1) editor.set(at, true);
        else editor.removeAndPrune([...at, key], 0);
      };
      for (const key of ["text", "picture", "sound"]) {
        if (said[key] !== from) continue;
        if (to) editor.set([...at, key], to);
        else unsay(key);
      }
      if (lastSound(said)) unsay("turn");
    }
    for (const page of ir.pages.filter((p) => pageModel(p) === m)) {
      // A list shown as a thread follows its field, and goes with it.
      const listed = ["pages", page.id, "record", "lists", from];
      if (editor.has(listed)) {
        if (to) editor.renameKey(listed, to);
        else editor.removeAndPrune(listed, 0);
      }
      // A page that led with its thread leads with its form once no thread is left.
      const first = ["pages", page.id, "record", "first"];
      const lists = ["pages", page.id, "record", "lists"];
      if (
        editor.has(first) &&
        !Object.values(editor.has(lists) ? (editor.get(lists) as object) : {}).includes("thread")
      )
        editor.removeAndPrune(first, 0);
      // A second line under a column: the pair goes with either field, and follows a rename.
      const below = ["pages", page.id, "table", "below"];
      const pairs = editor.has(below) ? (editor.get(below) as Record<string, string>) : {};
      for (const [column, second] of Object.entries(pairs)) {
        if (column !== from && second !== from) continue;
        if (!to) editor.removeAndPrune([...below, column], 0);
        else if (column === from) editor.renameKey([...below, column], to);
        else editor.set([...below, column], to);
      }
      for (const path of [
        ["pages", page.id, "table", "columns"],
        ["pages", page.id, "table", "totals"],
        ["pages", page.id, "form", "fieldOrder"],
      ]) {
        const list = editor.has(path) ? (editor.get(path) as string[]) : undefined;
        if (!list?.includes(from)) continue;
        const next = to ? list.map((f) => (f === from ? to : f)) : list.filter((f) => f !== from);
        if (next.length) editor.set(path, next);
        else editor.removeAndPrune(path, 0);
      }
      // An empty phone field list still means the title alone.
      const phone = ["pages", page.id, "table", "phone", "fields"];
      const phoneFields = editor.get(phone) as string[] | undefined;
      if (phoneFields?.includes(from))
        editor.set(
          phone,
          to
            ? phoneFields.map((f) => (f === from ? to : f))
            : phoneFields.filter((f) => f !== from),
        );
      // How a filter on it is picked follows it too, and goes with it.
      const pick = ["pages", page.id, "filters", "pick", from];
      if (editor.has(pick)) {
        if (to) editor.renameKey(pick, to);
        else editor.removeAndPrune(pick, 0);
      }
      // The cards' cover follows a rename; removed, the rule picks the next picture field.
      const cover = ["pages", page.id, "table", "cover"];
      if (to && editor.has(cover) && editor.get(cover) === from) editor.set(cover, to);
      const cardText = ["pages", page.id, "table", "text"];
      if (to && editor.has(cardText) && editor.get(cardText) === from) editor.set(cardText, to);
      // The list's order, a field's control, and the form's sections follow the field too.
      const sort = ["pages", page.id, "table", "sort"];
      const sorted = editor.has(sort) ? (editor.get(sort) as string) : undefined;
      if (sorted !== undefined && sorted.replace(/^-/, "") === from) {
        if (to) editor.set(sort, sorted.startsWith("-") ? `-${to}` : to);
        else editor.removeAndPrune(sort, 0);
      }
      const control = ["pages", page.id, "form", "control", from];
      if (editor.has(control)) {
        if (to) editor.renameKey(control, to);
        else editor.removeAndPrune(control, 0);
      }
      const sections = ["pages", page.id, "form", "sections"];
      const groups = editor.has(sections)
        ? (editor.get(sections) as { name: string; fields: string[] }[])
        : undefined;
      groups?.forEach((g, i) => {
        if (!g.fields.includes(from)) return;
        const fields = to
          ? g.fields.map((f) => (f === from ? to : f))
          : g.fields.filter((f) => f !== from);
        editor.setItem(sections, i, { name: g.name, fields });
      });
    }
    return undefined;
  },
};

/**
 * Takes a removed page or action out of the roles that name it, and says which. A list left empty
 * stays, as []: it grants nothing, as the name that went no longer did.
 */
function dropGrant(editor: YamlEditor, key: "pages" | "actions", name: string): string[] {
  const { auth } = validateAuth({ path: "smithable.auth.yml", text: editor.text });
  const lost: string[] = [];
  const bare: string[] = [];
  for (const { name: role, grants } of auth?.roles ?? []) {
    const listed = grants === "all" ? undefined : grants[key];
    if (!Array.isArray(listed) || !listed.includes(name)) continue;
    const rest = listed.filter((x) => x !== name);
    editor.set(["roles", role, key], rest);
    lost.push(role);
    if (key === "pages" && !rest.length) bare.push(role);
  }
  const roles = (names: string[]) => `the role${names.length > 1 ? "s" : ""} ${names.join(", ")}`;
  return [
    ...(lost.length ? [`${roles(lost)} no longer ${lost.length > 1 ? "have" : "has"} it`] : []),
    ...(bare.length ? [`${roles(bare)} can open no page now`] : []),
  ];
}

const auth: Companion = {
  key: "auth",
  file: "smithable.auth.yml",
  check: (text, ir) => validateAuth({ path: "smithable.auth.yml", text }, ir).diagnostics,
  operations: authOperations,
  follow(editor, effect, ir) {
    // Grants, the public block and the api block name models and pages: rewritten where the
    // parser saw them.
    if (effect.kind === "rename-model" || effect.kind === "rename-page") {
      const { references } = validateAuth({ path: "smithable.auth.yml", text: editor.text });
      const kind = effect.kind === "rename-model" ? "model" : "page";
      editor.replaceAll(renameReferences(editor.text, references, kind, effect.from, effect.to));
      return undefined;
    }
    // Who may run an action is said here by its name, and a rename changes no access: it is
    // refused while a role or the api block names the action.
    if (effect.kind === "rename-action") {
      const { from, to } = effect;
      const names = (list: unknown) => Array.isArray(list) && list.includes(from);
      const { auth } = validateAuth({ path: "smithable.auth.yml", text: editor.text });
      const by = [
        ...(auth?.roles ?? [])
          .filter((r) => r.grants !== "all" && names(r.grants.actions))
          .map((r) => `the role "${r.name}"`),
        ...(names(auth?.api?.actions) ? [`"api"`] : []),
      ];
      if (!by.length) return undefined;
      return {
        refusal: `smithable.auth.yml names the action "${from}" under ${by.join(" and ")}, and a rename does not change who may run what. Take it out there first, rename it, then name "${to}" there.`,
      };
    }
    // A removed page is no longer one a role or a visitor may open.
    if (effect.kind === "remove-page") {
      const notes = dropGrant(editor, "pages", effect.page);
      const pages = ["public", "pages"];
      const listed = editor.has(pages) ? (editor.get(pages) as string[]) : [];
      if (listed.includes(effect.page)) {
        const rest = listed.filter((p) => p !== effect.page);
        if (rest.length) editor.set(pages, rest);
        else editor.removeAndPrune(pages, 0);
        notes.push("it is no longer public");
      }
      return notes.length ? { note: notes.join("; ") } : undefined;
    }
    // A removed action is no longer one a role may run, or programs are offered by name.
    if (effect.kind === "remove-action") {
      const notes = dropGrant(editor, "actions", effect.action);
      const actions = ["api", "actions"];
      const listed = editor.has(actions) ? editor.get(actions) : undefined;
      if (Array.isArray(listed) && listed.includes(effect.action)) {
        const rest = (listed as string[]).filter((a) => a !== effect.action);
        if (rest.length) editor.set(actions, rest);
        else editor.remove(actions);
        notes.push("programs are no longer offered it");
      }
      return notes.length ? { note: notes.join("; ") } : undefined;
    }
    // What visitors may read (`Post: { where: { status: published } }`) follows the field it
    // names, and refuses to lose it: reading would otherwise widen silently.
    if (
      effect.kind !== "rename-field" &&
      effect.kind !== "remove-field" &&
      effect.kind !== "change-field"
    )
      return undefined;
    const read = ["public", "read"];
    const items = editor.has(read) ? (editor.get(read) as unknown[]) : [];
    for (const [i, item] of items.entries()) {
      if (!item || typeof item !== "object") continue;
      const [model, options] = Object.entries(item as Record<string, unknown>)[0] ?? [];
      if (model !== effect.model || !options || typeof options !== "object") continue;
      const where = (options as { where?: Condition }).where ?? {};
      const field = effect.kind === "rename-field" ? effect.from : effect.field;
      if (!(field in where)) continue;
      if (effect.kind === "remove-field")
        return {
          refusal: `Visitors read ${model} only where ${field} fits; change "read" under "public" in smithable.auth.yml first.`,
        };
      if (effect.kind === "change-field") {
        // A renamed value is followed, but not onto one visitors do not read: its records would
        // open with it. One that is gone would widen what they read too.
        const folded = foldedWith(
          where[field] as Condition[string],
          effect.renamed,
          choiceValues(ir, model, field),
        );
        if (folded.length)
          return {
            refusal: `Visitors read ${model} only where ${conditionText({ [field]: where[field] as Condition[string] })}; this would let them read the records where ${field} is ${folded.join(" or ")} too. If they may, change "read" under "public" in smithable.auth.yml first.`,
          };
        const wanted = followRenamed(
          editor,
          [...read, String(i), model, "where", field],
          where[field] as Condition[string],
          effect.renamed,
        );
        const lost = lostValues(wanted, effect.choices);
        if (!lost.length) continue;
        return {
          refusal: `Visitors read ${model} only where ${field} is ${lost.join(" or ")}; change "read" under "public" in smithable.auth.yml first.`,
        };
      }
      const renamed = Object.fromEntries(
        Object.entries(where).map(([k, v]) => [k === field ? effect.to : k, v]),
      );
      editor.setItem(read, i, { [model]: { where: renamed } });
    }
    return undefined;
  },
};

const context: Companion = {
  key: "context",
  file: "smithable.context.yml",
  empty: "smithableContext: 0.1\n",
  check: (text) => validateContext({ path: "smithable.context.yml", text }),
  operations: contextOperations,
};

/**
 * The sample users (docs/design/sample-users.md §5): a list, kept with the samples, made when
 * the first person is added. Its roles are the auth file's as it is after the operation, so a
 * role a sample user has cannot go.
 */
const people: Companion = {
  key: "people",
  file: PEOPLE_PATH,
  empty: "",
  check: (text, _ir, files) =>
    validatePeople(
      { path: PEOPLE_PATH, text },
      files?.auth
        ? (validateAuth({ path: "smithable.auth.yml", text: files.auth }).auth ?? { roles: [] })
        : { roles: [] },
    ).diagnostics,
  operations: peopleOperations,
};

/**
 * The rules the owner keeps checked (docs/design/keep-checking.md). What a rule needs and the app
 * no longer has is a warning: a kept rule never stops a change.
 */
const kept: Companion = {
  key: "kept",
  file: KEPT_PATH,
  empty: KEPT_EMPTY,
  check: (text, ir, files) =>
    validateKept(
      { path: KEPT_PATH, text },
      {
        ir,
        auth: files?.auth
          ? validateAuth({ path: "smithable.auth.yml", text: files.auth }, ir).auth
          : undefined,
      },
    ).diagnostics,
  operations: keptOperations,
  follow(editor, effect, ir) {
    renameKept(editor, namesAfter([effect]), ir);
    return undefined;
  },
};

/** In the order their operations are listed, and checked: people after auth, whose roles it reads as the operation leaves them. */
export const COMPANIONS: readonly Companion[] = [ux, content, auth, context, people, kept];
