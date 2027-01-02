import { kebab, partSections } from "@smithable/core";
import { actionRoute } from "../../actions.js";
import { hasSignIn } from "../../auth.js";
import { calculatorFiles } from "../../calculators.js";
import { asksAnything } from "../../pages/asked.js";
import { calendarSections } from "../../pages/calendar.js";
import { customPageStub, customSectionStub } from "../../pages/custom.js";
import { PAGE_GENERATORS, pageRoutes } from "../../pages/index.js";
import { signModules } from "../../pages/opening-sign.js";
import type { GenContext, SectionGenerator } from "../../shared.js";
import { custom, generated } from "../file.js";
import { hasSite } from "../site.js";

export const pages: SectionGenerator = {
  // A page pattern's kit files, only when a page uses the pattern.
  kit: [
    {
      files: [
        "src/kit/order-opening.ts",
        "src/kit/opening-staff.ts",
        "src/kit/opening-text.ts",
        "src/kit/OpeningSign.tsx",
        "src/kit/OpeningDialogs.tsx",
      ],
    },
    {
      // List controls are also used by the admin pages the adapter supplies.
      files: ["src/kit/SearchBox.tsx", "src/kit/ImportDialog.tsx", "src/kit/Overflow.tsx"],
    },
    {
      files: ["src/kit/InlineRows.tsx", "src/kit/RecordSummary.tsx"],
    },
    {
      files: ["src/kit/HeroPlace.tsx", "src/kit/WordShade.tsx"],
    },
    // A section drawn by a drawing of the project's own.
    {
      files: ["src/kit/DrawnRecords.tsx", "src/kit/drawing-fits.ts"],
    },
    // What a page or section of your own is asked in its address.
    {
      files: ["src/kit/page-input.ts"],
      used: ({ ir }: GenContext) => asksAnything(ir),
    },
    // And what only its component gives, never the address.
    {
      files: ["src/kit/given-input.ts"],
    },
    // A chart in a section of any page draws as a dashboard's does.
    {
      files: ["src/kit/Dashboard.tsx", "src/kit/aggregate.ts"],
      used: ({ ir }: GenContext) => ir.pages.some((p) => p.sections.some((s) => s.chart)),
    },
    // Lines, pies and donuts: only in an app that draws one.
    {
      files: ["src/kit/Chart.tsx"],
      used: ({ ir }: GenContext) =>
        ir.pages.some(
          (p) =>
            p.sections.some((s) => s.chart?.view) ||
            (p.pattern.kind === "dashboard" && p.pattern.items.some((i) => i.view)),
        ),
    },
    // A records section drawn as a calendar, as a calendar page is.
    {
      files: ["src/kit/Calendar.tsx"],
      used: ({ ir }: GenContext) => ir.pages.some((p) => calendarSections(p).length > 0),
    },
    ...Object.entries(PAGE_GENERATORS).flatMap(([kind, g]) =>
      g.kit
        ? [
            {
              files: g.kit,
              used: ({ ir, auth, ux }: GenContext) =>
                // The site's frame (LandingLayout) is the landing kit's: a public blog or
                // catalog uses it without a landing page.
                (kind === "landing" && hasSite(ir, auth, ux)) ||
                // Parts beside a kind's own page are the landing's sections.
                (kind === "landing" && ir.pages.some((p) => partSections(p).length > 0)) ||
                // The owner's notice on a record (ReviewNotice) is the review kit's too.
                (kind === "review" && hasSignIn(auth) && ir.models.some((m) => m.review)) ||
                ir.pages.some(
                  (p) =>
                    p.pattern.kind === kind ||
                    // A section of any page may be a calculator too.
                    (kind === "calculator" && p.sections.some((s) => s.calculator)),
                ),
            },
          ]
        : [],
    ),
  ],
  files: (ctx) => [
    ...Object.entries(signModules(ctx)).map(([path, content]) => generated(path, content)),
    ...ctx.ir.pages.flatMap((page) => {
      const dir = page.route === "/" ? "src/routes" : `src/routes${page.route}`;
      // A page's actions each get a route; the rest depends on its pattern.
      const actions = (page.actions ?? []).flatMap((name) => {
        const action = ctx.ir.actions.find((a) => a.name === name && a.custom);
        return action
          ? [
              generated(
                `${dir}/actions/${kebab(name)}.tsx`,
                actionRoute(page, action, ctx.ir, ctx.t),
              ),
            ]
          : [];
      });
      const routes = Object.entries(pageRoutes(page, ctx)).map(([file, content]) =>
        generated(`${dir}/${file}`, content),
      );
      // A calculator, a page or a section of one: its fields and formulas as modules.
      const calculators = [
        ...(page.pattern.kind === "calculator"
          ? [[page.id, page.pattern.calculator, undefined] as const]
          : []),
        ...page.sections.flatMap((s) =>
          s.calculator ? [[`${page.id}.${s.name}`, s.calculator, s.name] as const] : [],
        ),
      ];
      const modules = calculators.flatMap(([name, calculator, section]) =>
        Object.entries(
          calculatorFiles(name, calculator, page.id, ctx.ir, ctx.t, ctx.ux, section),
        ).map(([path, content]) => generated(path, content)),
      );
      // A page or section of your own: its component, created once (calculator.md §4). A
      // component two pages share is created once too, by the first of them (T2514).
      const own = [
        ...(page.pattern.kind === "custom" &&
        ctx.ir.pages.find(
          (p) =>
            p.pattern.kind === "custom" &&
            page.pattern.kind === "custom" &&
            p.pattern.component === page.pattern.component,
        ) === page
          ? [
              custom(
                `src/custom/pages/${page.pattern.component}.tsx`,
                customPageStub(page.pattern.component),
              ),
            ]
          : []),
        // A component two sections share is created once, by the first of them.
        ...page.sections.flatMap((s) =>
          s.component &&
          ctx.ir.pages.flatMap((p) => p.sections).find((x) => x.component === s.component) === s
            ? [custom(`src/custom/sections/${s.component}.tsx`, customSectionStub(s.component))]
            : [],
        ),
      ];
      for (const file of [...actions, ...routes]) ctx.pageOf?.set(file.path, page);
      return [...actions, ...routes, ...modules, ...own];
    }),
  ],
};
