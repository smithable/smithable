// Each page pattern's routes, registered like the patterns themselves (PAGE_PATTERNS in core):
// the files a page of that pattern gets, and the kit files only such pages need.
import { type PageIR, type PatternKind, type PatternOf, partSections } from "@smithable/core";
import { calculatorRoute } from "../calculators.js";
import { viewEntries } from "../outgoing.js";
import { reviewFileRoute, reviewRoute } from "../review.js";
import { type GenContext, trashedLists } from "../shared.js";
import { bandedPage } from "../themes.js";
import { articlesRoutes } from "./articles.js";
import { calendarRoute } from "./calendar.js";
import { customRoute } from "./custom.js";
import { dashboardRoute } from "./dashboard.js";
import { activityRoute, dataRoutes } from "./data.js";
import { DOCUMENT_FILE, documentRoute } from "./document.js";
import { landingRoute } from "./landing.js";
import { legalRoute } from "./legal.js";
import { listRoute } from "./list.js";
import { withSigns } from "./opening-sign.js";
import { orderRoute } from "./order.js";
import { allTrashRoute, detailRoute, newRoute, recordPageRoute, trashRoute } from "./record.js";
import { usersRoute } from "./users.js";

type PageOf<K extends PatternKind> = PageIR & { pattern: PatternOf<K> };

/** A landing page's layout and sections: Landing.tsx, and the files it passes on. */
const LANDING_KIT = [
  "src/kit/Landing.tsx",
  "src/kit/LandingCallToAction.tsx",
  "src/kit/LandingContact.tsx",
  "src/kit/LandingFaq.tsx",
  "src/kit/LandingFeatures.tsx",
  "src/kit/LandingGallery.tsx",
  "src/kit/LandingHero.tsx",
  "src/kit/LandingLayout.tsx",
  "src/kit/LandingMediaText.tsx",
  "src/kit/LandingPricing.tsx",
  "src/kit/LandingRecordCards.tsx",
  "src/kit/LandingSection.tsx",
  "src/kit/LandingTestimonials.tsx",
  "src/kit/LandingText.tsx",
];

export const PAGE_GENERATORS: {
  [K in PatternKind]: {
    /** Kit files only apps with a page of this pattern need. */
    kit?: string[];
    /** Its route files, by name in the page's route folder. */
    routes(page: PageOf<K>, ctx: GenContext): Record<string, string>;
  };
} = {
  order: {
    kit: ["src/kit/OrderPage.tsx", "src/kit/hours.ts", "src/kit/opening-refresh.ts"],
    routes: (page, ctx) => ({ "index.tsx": orderRoute(page, ctx) }),
  },
  crud: {
    routes(page, { ir, t, ux, auth, options }): Record<string, string> {
      const model = ir.models.find((m) => m.name === page.pattern.model);
      if (!model) return {};
      const custom = options.customPages?.includes(page.id) ?? false;
      return {
        "index.tsx": listRoute(page, model, t, ir, custom, ux, undefined, auth),
        "new.tsx": newRoute(page, model, t, ir, ux, auth),
        "$id.tsx": detailRoute(page, model, t, ir, ux, undefined, auth),
        ...(model.trash ? { "trash.tsx": trashRoute(page, model, ir, t) } : {}),
        ...(page.document
          ? {
              [DOCUMENT_FILE]: documentRoute(
                page,
                model,
                ir,
                t,
                auth,
                viewEntries(ir, options.content).some((o) => o.when.model === model.name),
              ) as string,
            }
          : {}),
      };
    },
  },
  landing: {
    kit: LANDING_KIT,
    routes: (page, { ir, t, auth, ux, options }) => ({
      "index.tsx": landingRoute(
        page,
        page.pattern.sections,
        ir,
        t,
        auth,
        ux,
        true,
        bandedPage(ux, page.id, options.themes),
        options.sectionLoads,
        options.drawings,
      ),
    }),
  },
  // A page of parts and no kind: laid out as a landing page's sections are, in the page's frame
  // (docs/design/page-sections.md §4), which the root gives it.
  sections: {
    kit: LANDING_KIT,
    routes: (page, { ir, t, auth, ux, options }) => ({
      "index.tsx": landingRoute(
        page,
        page.sections,
        ir,
        t,
        auth,
        ux,
        false,
        bandedPage(ux, page.id, options.themes),
        options.sectionLoads,
        options.drawings,
      ),
    }),
  },
  dashboard: {
    kit: ["src/kit/Dashboard.tsx", "src/kit/aggregate.ts"],
    routes: (page, { ir, t, ux, auth, options }) => {
      const custom = options.customPages?.includes(page.id) ?? false;
      return {
        "index.tsx": dashboardRoute(page, page.pattern.items, ir, t, ux, custom, auth),
      };
    },
  },
  settings: {
    routes: (page, { ir, t, auth }) => ({
      "index.tsx": recordPageRoute(page, page.pattern, ir, t, auth),
    }),
  },
  onboarding: {
    kit: ["src/kit/Onboarding.tsx"],
    routes: (page, { ir, t, auth }) => ({
      "index.tsx": recordPageRoute(page, page.pattern, ir, t, auth),
    }),
  },
  calculator: {
    kit: ["src/kit/Calculator.tsx"],
    routes: (page, { t, ux }) => ({ "index.tsx": calculatorRoute(page, t, ux) }),
  },
  calendar: {
    kit: ["src/kit/Calendar.tsx"],
    routes: (page, ctx) => ({ "index.tsx": calendarRoute(page, ctx) }),
  },
  articles: {
    kit: ["src/kit/Articles.tsx"],
    routes: articlesRoutes,
  },
  custom: {
    routes: (page, { t, options }) => ({
      "index.tsx": customRoute(
        page,
        t,
        options.pageLoads?.includes(page.pattern.component) ?? false,
      ),
    }),
  },
  legal: {
    kit: ["src/kit/LegalPage.tsx"],
    routes: (page, ctx) => ({ "index.tsx": legalRoute(page, ctx) }),
  },
  review: {
    // What waits for review, and the waiting file a reviewer opens (docs/design/file-review.md).
    kit: ["src/kit/Review.tsx", "src/kit/review-mail.server.ts"],
    routes: (page, { t }) => ({
      "index.tsx": reviewRoute(page, t),
      "file.$id.ts": reviewFileRoute(page),
    }),
  },
  data: {
    // An overview and each model's crud routes inside the page; no kit of its own.
    routes: (page, ctx) => dataRoutes(page, ctx),
  },
  users: {
    kit: ["src/kit/Users.tsx"],
    // Beside the team, the administrator's other pages: every trash and the activity
    // (docs/design/admin.md).
    routes: (page, { ir, t, auth }) => ({
      "index.tsx": usersRoute(page, ir, t, auth),
      ...(trashedLists(ir).length ? { "trash.tsx": allTrashRoute(page, ir, t) } : {}),
      "activity.tsx": activityRoute(page, { ir }),
    }),
  },
};

/**
 * A page's route files (the lookup TypeScript cannot type). A kind's page with parts beside its
 * own (docs/design/page-sections.md §2) gets them from a module beside its route (a "-" file,
 * which is no route), around its own component.
 */
export const pageRoutes = (page: PageIR, ctx: GenContext): Record<string, string> =>
  withSigns(page, routesWithParts(page, ctx), ctx.ir);

function routesWithParts(page: PageIR, ctx: GenContext): Record<string, string> {
  const generator = PAGE_GENERATORS[page.pattern.kind] as (typeof PAGE_GENERATORS)["crud"];
  const files = generator.routes(page as PageOf<"crud">, ctx);
  const index = files["index.tsx"];
  const kind = page.pattern.kind;
  if (kind === "landing" || kind === "sections" || !index || !partSections(page).length)
    return files;
  const name = `-${page.id}-parts`;
  const module = landingRoute(
    page,
    page.sections,
    ctx.ir,
    ctx.t,
    ctx.auth,
    ctx.ux,
    "parts",
    false,
    ctx.options.sectionLoads,
    ctx.options.drawings,
  );
  return { ...files, [`${name}.tsx`]: module, "index.tsx": withParts(page, index, name, module) };
}

/** A kind's route with its parts around its own component, what they show loaded before the page. */
function withParts(page: PageIR, route: string, name: string, module: string): string {
  const loads = module.includes("export async function loadParts");
  const searches = module.includes("export const partsSearch");
  /** What the parts load depends on the address; they may have keys there that load nothing. */
  const asks = module.includes("export async function loadParts(deps");
  /** The route with one piece replaced: a route of another shape is a fault, never left as it was. */
  const swap = (text: string, found: RegExp, to: (...match: string[]) => string) => {
    if (!found.test(text)) throw new Error(`The route of page "${page.id}" takes no parts.`);
    return text.replace(found, (...match) => to(...(match as string[])));
  };
  // A filtered list takes every key of the address it does not know as a filter: not the parts'.
  const filtered = searches && /\.\.\.values \} = Route\.useSearch\(\);/.test(route);
  const imported = [
    "After as PartsAfter",
    "Before as PartsBefore",
    ...(loads ? ["loadParts"] : []),
    ...(searches ? ["partsSearch"] : []),
    ...(filtered ? ["pageSearch"] : []),
  ];
  let out = swap(
    route,
    /\nexport const Route/,
    () => `import { ${imported.join(", ")} } from "./${name}";\n\nexport const Route`,
  );
  // The component is one line or several, up to the route's next property or its end.
  const component = /\n {2}component: ([\s\S]*?),\n(?=\}\);| {2}\w)/;
  out = swap(out, component, (_, own = "") => {
    // A component written in place is shown as it is written, without its brackets.
    const written = own.startsWith("() => ") ? own.slice("() => ".length) : `<${own} />`;
    const shown = written.startsWith("(") ? written.slice(1, -1).trim() : written;
    return `\n  component: () => (\n    <>\n      <PartsBefore />\n      ${shown}\n      <PartsAfter />\n    </>\n  ),\n`;
  });
  if (searches) {
    // The kind's own keys, on one line or several, keep their check; the parts' come first.
    out = /\n {2}validateSearch:/.test(out)
      ? swap(out, /\n {2}validateSearch: \(s: Search\) => optional\(\{(\n| )/, (found, gap = "") =>
          gap === "\n" ? `${found}    ...partsSearch(s),\n` : `${found}...partsSearch(s), `,
        )
      : swap(out, /\n {2}component: /, (found) => `\n  validateSearch: partsSearch,${found}`);
  }
  // A list's search and a dashboard's period set the address anew: the parts' keys stay in it.
  if (searches)
    out = out.replace(
      /search: \{ (q: text \|\| undefined|period: next\.period) \}/,
      "search: (prev) => ({ ...partsSearch(prev), $1 })",
    );
  // Asked by a section, the page stays while another answer loads, as a searched list does.
  if (module.includes("const asked = ") && !/\n {2}pendingMs:/.test(out))
    out = swap(
      out,
      /\n {2}component: /,
      (found) => `\n  pendingMs: Number.POSITIVE_INFINITY,${found}`,
    );
  if (filtered) {
    out = swap(out, /Route\.useSearch\(\);/, () => "pageSearch(Route.useSearch());");
    out = swap(
      out,
      /(\n {2}loaderDeps: \(\{ search(?:: \{ _read, \.\.\.search \})? \}\) => )search,/,
      (_, deps = "") => `${deps}pageSearch(search),`,
    );
  }
  if (loads)
    out = swap(
      out,
      /\n {2}beforeLoad: \(\{ context, location \}\) => (guardPage\(.*\)),\n/,
      (_, guard = "") =>
        `\n  beforeLoad: async ({ context, location${asks ? ", search" : ""} }) => {\n    ${guard};\n    return { parts: await loadParts(${asks ? "search" : ""}) };\n  },\n`,
    );
  return out;
}
