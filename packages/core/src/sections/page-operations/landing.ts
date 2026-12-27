// The landing pattern's operations (../page-operations.ts): a landing page added, its sections'
// records, pictures and lists, its shortcuts and its hero's buttons, with the operations on a
// page's sections.

import { conditionArgs, conditionText } from "../../condition.js";
import type { SectionKind, SpecIR } from "../../ir.js";
import { type AnyOperation, type Operation, OperationError, refTo } from "../../operation.js";
import { isOwnSection, LANDING_SECTIONS, partSections } from "../../patterns.js";
import { called, noSection, noSuch, plainMissing, taken } from "../../plain.js";
import { NAME_PATTERN, nameRule } from "../names.js";
import {
  addChartSection,
  addSection,
  changeSectionKind,
  moveSection,
  removeSection,
} from "./sections.js";
import { sectionsPath } from "./shared.js";

const noHero = (page: string, ir: SpecIR) =>
  new OperationError(`The ${page} page has no hero.`, {
    plain: ir.pages.some((p) => p.id === page)
      ? `${called(page)} has no hero section. Add one first.`
      : plainMissing(
          "page",
          page,
          ir.pages.map((p) => p.id),
        ),
  });

const addLandingPage: Operation<{ page: string; route?: string; public?: boolean }> = {
  name: "addLandingPage",
  summary:
    "Add a landing page for visitors, starting with a hero and a footer (add more with addSection). It opens without sign-in unless public is false.",
  sets: [
    "smithable.yml:pages.*",
    "smithable.yml:pages.*.route",
    "smithable.yml:pages.*.landing",
    "smithable.yml:pages.*.landing.*.hero",
    "smithable.yml:pages.*.landing.*.footer",
  ],
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: { type: "string", description: "Page name, e.g. home." },
      route: { type: "string", description: "Defaults to / when free, else / plus the page name." },
      public: { type: "boolean", description: "Open without sign-in (the default)." },
    },
  },
  positional: ["page", "route"],
  describe: ({ page }) => `Add landing page ${page}`,
  destructive: () => false,
  apply({ spec, auth }, { page, route, public: open = true }, ir) {
    if (!NAME_PATTERN.test(page)) throw new OperationError(nameRule("page", page));
    if (ir.pages.some((p) => p.id === page)) throw taken("page", page);
    const path = route ?? (ir.pages.some((p) => p.route === "/") ? `/${page}` : "/");
    spec.add(["pages"], page, { route: path, landing: { hero: {}, footer: {} } });
    // A landing page is for visitors: listed as public, so it opens without an account.
    if (open && auth) {
      const pages = auth.get(["public", "pages"]);
      if (Array.isArray(pages)) auth.set(["public", "pages"], [...(pages as string[]), page]);
      else auth.add(["public"], "pages", [page]);
    }
    return [];
  },
};

const setSectionWhere: Operation<{
  page: string;
  section: string;
  where?: Record<string, string | boolean | string[]>;
}> = {
  name: "setSectionWhere",
  sets: ["smithable.yml:pages.*.landing.*.where", "smithable.yml:pages.*.sections.*.where"],
  summary:
    "Show only some of a records section's records: those with these values (none shows every record).",
  schema: {
    type: "object",
    required: ["page", "section"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      section: refTo({ ref: "section", page: "page", label: "Section" }),
      where: {
        type: "object",
        description:
          'Field values a record must have, e.g. { "status": "investigating | identified" } or { "featured": "true" }; none shows every record.',
      },
    },
  },
  positional: ["page", "section", "...where"],
  describe: ({ page, section, where }) =>
    Object.keys(where ?? {}).length
      ? `Show in the ${section} section of ${page} only records where ${conditionText(conditionArgs(where ?? {}))}`
      : `Show every record in the ${section} section of ${page}`,
  destructive: () => false,
  apply({ spec }, { page, section, where }, ir) {
    const existing = ir.pages.find((p) => p.id === page);
    const found = existing ? partSections(existing).find((s) => s.name === section) : undefined;
    if (!existing || !found) throw noSection(page, section, ir);
    if (!found.model)
      throw new OperationError(`The ${section} section shows no records, so it has no "where".`);
    const at = [...sectionsPath(existing), section];
    const path = [...at, "where"];
    const conditions = conditionArgs(where ?? {});
    spec.put(path, Object.keys(conditions).length ? conditions : undefined);
    return [];
  },
};

/**
 * A gallery or media-and-text section whose pictures present the owner's own work (finished jobs,
 * a project), or no longer: the publish review lists such pictures when an image model made them
 * (docs/design/picture-kinds.md §6). Said in the spec, never guessed from a section's name.
 */
const setSectionPictures: Operation<{ page: string; section: string; pictures?: "work" }> = {
  name: "setSectionPictures",
  sets: ["smithable.yml:pages.*.landing.*.pictures", "smithable.yml:pages.*.sections.*.pictures"],
  summary:
    "Say that a gallery's or media-and-text section's pictures present the owner's own work (pictures work), so the publish review asks about generated ones; none takes it off.",
  schema: {
    type: "object",
    required: ["page", "section"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      section: refTo({ ref: "section", page: "page", label: "Section" }),
      pictures: {
        enum: ["work"],
        description: "work: the pictures present the owner's own work; none takes it off.",
      },
    },
  },
  positional: ["page", "section", "pictures"],
  describe: ({ page, section, pictures }) =>
    pictures
      ? `Mark the pictures of the ${section} section of ${page} as the owner's own work`
      : `Stop marking the pictures of the ${section} section of ${page} as the owner's own work`,
  destructive: () => false,
  apply({ spec }, { page, section, pictures }, ir) {
    const existing = ir.pages.find((p) => p.id === page);
    const found = existing ? partSections(existing).find((s) => s.name === section) : undefined;
    if (!existing || !found) throw noSection(page, section, ir);
    if (found.kind !== "gallery" && found.kind !== "mediaText")
      throw new OperationError(
        `Only a gallery or mediaText section's pictures can be the owner's work; ${section} is a ${found.kind} section.`,
      );
    const at = [...sectionsPath(existing), section];
    const path = [...at, "pictures"];
    if (!pictures) {
      if (!spec.has(path))
        throw new OperationError(`The ${section} section's pictures are not marked as work.`);
      spec.remove(path);
    } else if (spec.has(path)) spec.set(path, pictures);
    else if (spec.get(at) == null) spec.set(at, { pictures });
    else spec.add(at, "pictures", pictures);
    return [];
  },
};

const setShortcuts: Operation<{ page: string; pages?: string[] }> = {
  name: "setShortcuts",
  summary:
    "Give a landing page's hero up to four shortcuts to other pages, shown as round icons (no pages removes them).",
  sets: ["smithable.yml:pages.*.landing.*.shortcuts", "smithable.yml:pages.*.sections.*.shortcuts"],
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Landing page" }, { description: "e.g. home." }),
      pages: refTo(
        { ref: "page", label: "Shortcuts to" },
        { description: "Up to four pages; their titles and icons are the shortcuts'." },
        true,
      ),
    },
  },
  positional: ["page", "...pages"],
  describe: ({ page, pages }) =>
    pages?.length
      ? `Give the ${page} hero shortcuts to ${pages.join(", ")}`
      : `Remove the shortcuts from the ${page} hero`,
  destructive: () => false,
  apply({ spec }, { page, pages = [] }, ir) {
    const existing = ir.pages.find((p) => p.id === page);
    const hero = existing?.sections.find((s) => s.kind === "hero");
    if (!existing || !hero) throw noHero(page, ir);
    if (pages.length > 4) throw new OperationError("A hero has at most four shortcuts.");
    const at = [...sectionsPath(existing), hero.name];
    const path = [...at, "shortcuts"];
    if (pages.length === 0) {
      if (spec.has(path)) spec.remove(path);
    } else if (spec.has(path)) spec.set(path, pages);
    else if (spec.get(at) == null) spec.set(at, { shortcuts: pages });
    else spec.add(at, "shortcuts", pages);
    return [];
  },
};

/**
 * A hero's buttons: the first (the page it opens; without one, the first section's button or the
 * app's first page, as "Get started", unless explicitly hidden) and a second (none unless
 * given). "none" takes one away; a button not named stays as it is.
 */
const setHeroButtons: Operation<{
  page: string;
  button?: string;
  secondButton?: string;
  buttonSection?: string;
  secondButtonSection?: string;
  section?: string;
}> = {
  name: "setHeroButtons",
  summary:
    "Choose where a landing page's hero buttons lead: its button and a second one beside it, an outline button (\"none\" takes one away). Each opens a page, or a section of a page (buttonSection), such as the contact form further down this one. A call to action's or a picture-with-text's own button: name that section. Their words are setText … button / secondButton.",
  sets: [
    "smithable.yml:pages.*.landing.*.button",
    "smithable.yml:pages.*.landing.*.secondButton",
    "smithable.yml:pages.*.sections.*.button",
    "smithable.yml:pages.*.sections.*.secondButton",
    ...["landing", "sections"].flatMap((under) =>
      ["button", "secondButton"].flatMap((key) =>
        ["page", "section"].map((part) => `smithable.yml:pages.*.${under}.*.${key}.${part}`),
      ),
    ),
  ],
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Landing page" }, { description: "e.g. home." }),
      button: {
        type: "string",
        description: "The page the first button opens, or none to hide it.",
      },
      secondButton: {
        type: "string",
        description:
          "The page the second button opens, or none (no second button, the default). Its words default to the page's title.",
      },
      buttonSection: {
        type: "string",
        description:
          "The section the first button leads to, e.g. contact: of the page in button, or of this page when button is not given.",
      },
      secondButtonSection: {
        type: "string",
        description: "The same for the second button, with the page in secondButton or this one.",
      },
      section: {
        type: "string",
        description:
          "The section whose button it is, when not the hero's: a call to action or a picture with text.",
      },
    },
  },
  positional: ["page", "button", "secondButton"],
  describe: ({ page, button, secondButton, buttonSection, secondButtonSection, section }) => {
    const whose = section ? `the ${page} page's ${section}` : `the ${page} hero`;
    return (
      [
        buttonSection
          ? `${whose}'s button leads to the ${buttonSection} section of ${button ?? page}`
          : button &&
            (button === "none"
              ? `${whose} has no first button`
              : `${whose}'s button opens ${button}`),
        secondButtonSection
          ? `${whose}'s second button leads to the ${secondButtonSection} section of ${secondButton ?? page}`
          : secondButton &&
            (secondButton === "none"
              ? `${whose} has no second button`
              : `${whose}'s second button opens ${secondButton}`),
      ]
        .filter(Boolean)
        .join("; ")
        .replace(/^t/, "T") || `Leave ${whose}'s buttons as they are`
    );
  },
  destructive: () => false,
  apply({ spec }, { page, section: named, ...wanted }, ir) {
    const existing = ir.pages.find((p) => p.id === page);
    const hero = existing?.sections.find((s) => (named ? s.name === named : s.kind === "hero"));
    if (!existing || !hero) throw named ? noSection(page, named, ir) : noHero(page, ir);
    const may: Partial<(typeof LANDING_SECTIONS)[SectionKind]> =
      LANDING_SECTIONS[hero.kind as SectionKind] ?? {};
    if (!may.button) throw new OperationError(`The ${named} section has no button.`);
    if (!may.secondButton && (wanted.secondButton || wanted.secondButtonSection))
      throw new OperationError("Only a hero section has a second button.");
    if (!Object.values(wanted).some(Boolean))
      throw new OperationError(
        "Name a page or a section for the button or the second one, or none.",
      );
    const at = [...sectionsPath(existing), hero.name];
    for (const key of ["button", "secondButton"] as const) {
      const target = wanted[key];
      const section = wanted[`${key}Section`];
      if (!target && !section) continue;
      const path = [...at, key];
      if (target === "none" && section)
        throw new OperationError(`"none" takes the button away: name no section with it.`);
      // Without a page of its own its button still opens one, the app's first.
      if (target === "none" && hero.kind === "callToAction")
        throw new OperationError(
          "A call to action always has its button: remove the section instead (removeSection).",
        );
      // Only a hero says it has no first button; elsewhere none is a button not given.
      if (target === "none" && (key === "secondButton" || hero.kind !== "hero")) {
        if (spec.has(path)) spec.removeAndPrune(path, at.length);
        continue;
      }
      const to = ir.pages.find((p) => p.id === (target ?? page));
      if (target !== "none" && !to) throw noSuch("page", target ?? page, ir);
      // With a section, a button of its own page says the section alone.
      let value: false | string | Record<string, string> = false;
      if (section) value = to && to.id !== page ? { page: to.id, section } : { section };
      else if (target !== "none") value = target as string;
      if (spec.has(path)) spec.set(path, value);
      else if (spec.get(at) == null) spec.set(at, { [key]: value });
      else spec.add(at, key, value);
    }
    return [];
  },
};

const setSectionList: Operation<{
  page: string;
  section: string;
  search?: boolean;
  filters?: string[];
  limit?: number;
}> = {
  name: "setSectionList",
  summary:
    "Change a records section's door to its model's list: a search box (search), chips of its fields (filters, as a crud page's; none removes them) and how many records it shows (limit; 0 removes it).",
  sets: [
    "smithable.yml:pages.*.landing.*.search",
    "smithable.yml:pages.*.landing.*.filters",
    "smithable.yml:pages.*.landing.*.filters.*",
    "smithable.yml:pages.*.landing.*.limit",
    "smithable.yml:pages.*.sections.*.search",
    "smithable.yml:pages.*.sections.*.filters",
    "smithable.yml:pages.*.sections.*.filters.*",
    "smithable.yml:pages.*.sections.*.limit",
  ],
  schema: {
    type: "object",
    required: ["page", "section"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      section: refTo({ ref: "section", page: "page", label: "Section" }),
      search: { type: "boolean", description: "true shows a search box; false removes it." },
      filters: {
        type: "array",
        items: { type: "string" },
        description:
          'Fields of the section\'s model whose chips it shows; [] or ["none"] removes them.',
      },
      limit: {
        type: "integer",
        minimum: 0,
        description: "How many records it shows; 0 removes the limit.",
      },
    },
  },
  positional: ["page", "section"],
  describe: ({ page, section }) => `Change the ${section} section's list on ${page}`,
  destructive: () => false,
  apply({ spec }, { page, section, search, filters, limit }, ir) {
    const existing = ir.pages.find((p) => p.id === page);
    const found = existing?.sections.find((s) => s.name === section);
    if (!existing || !found) throw noSection(page, section, ir);
    if (found.kind !== "records" || isOwnSection(found))
      throw new OperationError(`The ${section} section shows no model's records of its own.`);
    if (search === undefined && filters === undefined && limit === undefined)
      throw new OperationError("Say what to change: --search, --filters or --limit.");
    const at = [...sectionsPath(existing), section];
    if (search !== undefined) spec.put([...at, "search"], search || undefined);
    if (filters !== undefined) {
      const kept = filters.filter((f) => f !== "none");
      spec.put([...at, "filters"], kept.length ? kept : undefined);
    }
    if (limit !== undefined) spec.put([...at, "limit"], limit || undefined);
    return [];
  },
};

export const landingOperations: AnyOperation[] = [
  addLandingPage,
  addSection,
  addChartSection,
  removeSection,
  moveSection,
  setSectionWhere,
  setSectionPictures,
  setShortcuts,
  setHeroButtons,
  setSectionList,
  changeSectionKind,
];
