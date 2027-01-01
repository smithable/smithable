// Part of the TanStack adapter's generator (generate.ts), split out by concern (C7).
import {
  type AnalyticsSetting,
  type AuthIR,
  type ContentIR,
  type FieldIR,
  formForVisitors,
  hasAppearance,
  type Icon,
  type PageIR,
  pageAccess,
  pageIcon,
  pageModel,
  publicSitePages,
  roleMay,
  type SpecIR,
  type UxIR,
} from "@smithable/core";
import { analyticsConstants } from "../analytics.js";
import { hasSignIn } from "../auth.js";
import { menuRulesProp, placementOf } from "../menu-rules.js";
import { liveModels, pushEntries, smsEntries } from "../outgoing.js";
import { changesOwnName } from "../people-names.js";
import {
  activityRule,
  adminPage,
  appStart,
  dropUnused,
  type GeneratedFile,
  HEADER,
  indexPath,
  join,
  literal,
  modelNamed,
  names,
  recordPages,
  type Texts,
  trashedLists,
} from "../shared.js";
import { publicArticles } from "./articles.js";
import { keeping } from "./list.js";

// ── Routes ───────────────────────────────────────────────────────────────────

/** Who may open each page. */
export function pagesModule(ir: SpecIR, t: Texts, auth: AuthIR): string {
  const entries = Object.fromEntries(ir.pages.map((p) => [p.id, pageAccess(p, auth)]));
  // The front page's description for search engines, unsaid, is the app's own.
  const words = Object.fromEntries(
    ir.pages.map((p) => {
      const own = t.page(p.id);
      const fallback =
        p.route === "/" && !own.description && ir.app.description
          ? { description: ir.app.description }
          : {};
      return [p.id, { ...own, ...fallback }];
    }),
  );
  // The page at / has the app's name alone as its tab's title.
  const home = ir.pages.filter((p) => p.route === "/").map((p) => p.id);
  const read = (text: string) => (t.translated ? `tx(${text})` : text);
  return `${HEADER}import type { Rule } from "#/kit/access";
import { app } from "#/generated/app";

/** Who may open each page. */
export const pageAccess = ${literal(entries)} satisfies Record<string, Rule>;

interface PageUi {
  title: string;
  subtitle?: string;
  description?: string;
}

/** Each page's words: the menus, its header and its tab read them here. */
export const pageUi = ${literal(words)} satisfies Record<string, PageUi>;

/** A route's head: the tab's title ("<page> · <app>", the page at / the app's name alone), and the description search engines show. */
export function pageHead(page: keyof typeof pageUi, lead?: string) {
  const ui: PageUi = pageUi[page];
  const own = ${home.length ? `${home.map((id) => `page === ${JSON.stringify(id)}`).join(" || ")} ? app.name : ` : ""}\`\${${read("ui.title")}} · \${app.name}\`;
  // A record or a new form within the page: its own name first, so tabs can be told apart.
  const title = lead ? \`\${lead} · \${own}\` : own;
  const described = ui.description ? [{ name: "description", content: ${read("ui.description")} }] : [];
  return { meta: [{ title }, ...described] };
}
`;
}

/**
 * Where a page's links depend on who is looking (doorTo), src/generated/pages.ts answers them:
 * added once the other files are written, for the models they ask of.
 */
export function askingPages(files: GeneratedFile[], ir: SpecIR): void {
  const asked = files
    .filter((f) => f.zone === "generated")
    .flatMap((f) => [...f.content.matchAll(/\bpageFor\("(\w+)", /g)].map((m) => m[1] as string));
  const pages = files.find((f) => f.path === "src/generated/pages.ts");
  if (!pages || !asked.length) return;
  const models = ir.models.map((m) => m.name).filter((name) => asked.includes(name));
  const entries = models.map(
    (name) =>
      `  ${name}: ${JSON.stringify(recordPages(name, ir).map((p) => [p.id, join(p.route, "")]))},`,
  );
  pages.content = `${withAllows(pages.content)}
/** The pages these models' records open on, in the order they are tried: not everyone opens the same one. */
const RECORD_PAGES: Record<${models.map((m) => JSON.stringify(m)).join(" | ")}, [page: keyof typeof pageAccess, at: string][]> = {
${entries.join("\n")}
};

/**
 * Where a model's records open for the viewer, as the start of their address ("/orders/"): on the
 * page they come from (\`from\`), or else on the first one they may open. None: no link.
 */
export function pageFor(model: keyof typeof RECORD_PAGES, viewer: Viewer | null, from?: string): string | undefined {
  const open = RECORD_PAGES[model].filter(([page]) => allows(pageAccess[page], viewer));
  return (open.find(([page]) => page === from) ?? open[0])?.[1];
}
`;
}

/** The roles that may not open a page. */
const shutTo = (page: PageIR, auth: AuthIR) =>
  auth.roles.map((r) => r.name).filter((role) => !roleMay(pageAccess(page, auth), role));

/** The pages sign-in leads to by itself (the onboarding, the page at "/"), where a role may not open them. */
export const startsShutToSome = (ir: SpecIR, auth: AuthIR): PageIR[] =>
  hasSignIn(auth)
    ? ir.pages.filter(
        (p) => (p.route === "/" || p.pattern.kind === "onboarding") && shutTo(p, auth).length > 0,
      )
    : [];

/**
 * Where sign-in can lead, in the order it is tried: the menu's pages, then those outside it. Never
 * the onboarding, which itself hands on to one of these.
 */
export const startPages = (ir: SpecIR, ux: UxIR, auth: AuthIR): PageIR[] => [
  ...new Set(
    [...workspacePages(ir, ux, auth), appStart(ir), ir.pages.find((p) => p.route === "/")].filter(
      (p): p is PageIR =>
        p !== undefined && p.pattern.kind !== "onboarding" && !p.route.includes("$"),
    ),
  ),
];

/** Whether someone who may open `page` may not open `next`, the page it hands them on to. */
export const handsOnToShut = (page: PageIR, next: PageIR | undefined, auth: AuthIR): boolean =>
  next !== undefined &&
  hasSignIn(auth) &&
  shutTo(next, auth).some((role) => roleMay(pageAccess(page, auth), role));

/** A route's guard as `guard` writes it, and as the first line of a block. */
const GUARD_ALONE = /^ {2}beforeLoad: \(\{ context, location \}\) => (guardPage\(.*\)),$/m;
const GUARD_FIRST = /^( {2}beforeLoad: (?:async )?\(\{ .* \}\) => \{\n)( {4}guardPage\(.*\);)$/m;

/** A route as it was before `leadingPages`: what a page of one's own is made from. */
export const withoutLead = (route: string): string =>
  route
    .replace(
      /^( {2}beforeLoad: \(\{ context, location \}\) => )\{\n {4}leadOn\(.*\);\n {4}(guardPage\(.*\));\n {2}\},$/m,
      "$1$2,",
    )
    .replace("import { leadOn, ", "import { ");

/**
 * Sign-in never ends on a refusal while another page is theirs: a page it leads to sends someone
 * signed in who may not open it on to their first page. generated/pages.ts gets the two functions
 * for this where a page uses them.
 */
export function leadingPages(files: GeneratedFile[], ir: SpecIR, ux: UxIR, auth: AuthIR): void {
  const shut = startsShutToSome(ir, auth);
  for (const page of shut) {
    const id = JSON.stringify(page.id);
    const route = `createFileRoute(${JSON.stringify(indexPath(page.route))})`;
    const file = files.find((f) => f.content.includes(route));
    // The guard alone, or first in a block when the page loads parts beside its own.
    const guarded = file?.content.match(GUARD_ALONE) ?? file?.content.match(GUARD_FIRST);
    if (!file || !guarded?.[0].includes(`pageAccess[${id}]`))
      throw new Error(`The page ${page.id} has no guard to lead on from.`);
    file.content = file.content
      .replace(GUARD_ALONE, "  beforeLoad: ({ context, location }) => {\n    $1;\n  },")
      .replace(GUARD_FIRST, `$1    leadOn(${id}, context.viewer);\n$2`)
      .replace(
        /^import \{ ([^}]*\bpageAccess\b[^}]*) \} from "#\/generated\/pages";$/m,
        'import { leadOn, $1 } from "#/generated/pages";',
      );
  }
  const leads = shut.length > 0;
  const pages = files.find((f) => f.path === "src/generated/pages.ts");
  const asked = files.some((f) => f.zone === "generated" && f.content.includes(" startOf("));
  if (!pages || (!leads && !asked)) return;
  pages.content = `${withAllows(pages.content)}
/** Where sign-in can lead, in the order it is tried: the menu's pages, then those outside it. */
const START_PAGES = [
${startPages(ir, ux, auth)
  .map((p) => `  [${JSON.stringify(p.id)}, ${JSON.stringify(p.route)}],`)
  .join("\n")}
] as const;

/** The first page of the app that is theirs; none when they may open none. */
export function startOf(viewer: Viewer | null) {
  return START_PAGES.find(([page]) => allows(pageAccess[page], viewer))?.[1];
}
${
  leads
    ? `
/**
 * For a page sign-in leads to: someone signed in who may not open it goes on to their first page.
 * A visitor, and someone with no page at all, is left to the page's own guard.
 */
export function leadOn(page: keyof typeof pageAccess, viewer: Viewer | null): void {
  if (!viewer || allows(pageAccess[page], viewer)) return;
  const to = startOf(viewer);
  if (to) throw redirect({ to });
}
`
    : ""
}`;
  if (leads)
    pages.content = pages.content.replace(
      "import { allows, type Rule",
      'import { redirect } from "@tanstack/react-router";\nimport { allows, type Rule',
    );
}

/** generated/pages.ts with the check itself, for the functions that ask it. */
const withAllows = (content: string) =>
  content.replace(
    'import type { Rule } from "#/kit/access";',
    'import { allows, type Rule, type Viewer } from "#/kit/access";',
  );

/** The lucide-react component for each navigation icon. */
// "shield" is the icon core gives the review and team pages without it being among the icons
// a ux file may choose: it needs its Lucide name too, or a page that shows it gets none.
export const LUCIDE: Record<Icon | "shield", string> = {
  users: "Users",
  user: "User",
  file: "FileText",
  receipt: "Receipt",
  cart: "ShoppingCart",
  package: "Package",
  calendar: "Calendar",
  layers: "Layers",
  book: "BookOpen",
  briefcase: "Briefcase",
  building: "Building2",
  chart: "ChartColumn",
  clipboard: "ClipboardList",
  home: "House",
  mail: "Mail",
  settings: "Settings",
  star: "Star",
  tag: "Tag",
  truck: "Truck",
  list: "List",
  shield: "Shield",
};

export function rootRoute(
  ir: SpecIR,
  t: Texts,
  auth: AuthIR,
  ux: UxIR,
  analytics?: AnalyticsSetting,
  consent?: ContentIR["consent"],
  assistant?: ContentIR["assistant"],
  /** A theme with one mode by design shows it whatever the device says (look-breadth.md §3). */
  modes: "both" | "light" | "dark" = "both",
  /** Routes of the kit's own with no frame (a sent document's link, /d). */
  bare: string[] = [],
): string {
  // Where the menu sits on a wide screen (ux navigation); the sidebar is the kit's default.
  const layout =
    ux.navigation && ux.navigation !== "sidebar"
      ? ` navigation=${JSON.stringify(ux.navigation)}`
      : "";
  // The menu's placement and background, the app's and each workspace page's (menu in the ux file).
  const menuRules = menuRulesProp(ir, ux, auth);
  // How the menu marks the open page (ux menuActive); unsaid, the menu's own.
  const active = ux.menuActive ? ` active=${JSON.stringify(ux.menuActive)}` : "";
  // The appearance resolved before the first paint: the visitor's, or the theme's one mode.
  const appearance = hasAppearance(modes)
    ? "APPEARANCE_SCRIPT"
    : JSON.stringify(
        `document.documentElement.dataset.appearance="${modes}";document.documentElement.style.colorScheme="${modes}"`,
      );
  // The consent bar's link to the privacy page, when the app has one (docs/design/analytics.md).
  const privacy = (
    ir.pages.find((p) => p.pattern.kind === "legal") ?? ir.pages.find((p) => p.id === "privacy")
  )?.route;
  const consentProps = `${consent ? ` texts={${JSON.stringify(consent)}}` : ""}${privacy ? ` privacy=${JSON.stringify(privacy)}` : ""}`;
  const pageRoute = new Map(ir.pages.map((p) => [p.id, p.route]));
  const iconOf = (id: string) => {
    const page = ir.pages.find((p) => p.id === id);
    return LUCIDE[page ? pageIcon(ux, page) : "list"];
  };
  // The users page leaves its menu for the last one, Admin, with every trash and the activity
  // (docs/design/admin.md). A menu the author named admin is that one: its other pages stand in it.
  const team = adminPage(ir);
  const trash = team && trashedLists(ir).length > 0;
  const icons = [
    ...new Set([
      ...ir.navigation.flatMap((m) => m.pages.map(iconOf)),
      ...(team ? ["History", ...(trash ? ["Trash2"] : [])] : []),
    ]),
  ].sort();
  const item = (
    to: string,
    label: string,
    icon: string,
    id: string,
    editable = true,
    access = `pageAccess[${JSON.stringify(id)}]`,
  ) =>
    `      {\n        to: ${JSON.stringify(to)},\n        label: ${label},\n        icon: ${icon},\n        access: ${access},${editable ? `\n        page: ${JSON.stringify(id)},` : ""}\n      },`;
  const pageItem = (id: string) =>
    item(pageRoute.get(id) ?? "/", t.pageTitleOf(id), iconOf(id), id);
  const own = team && ir.navigation.find((menu) => menu.name === "admin");
  const ownLabel = own && t.ownMenuLabel(own.name);
  const admin = team
    ? `  {\n    name: "admin",\n    label: ${ownLabel === undefined ? "w.admin" : JSON.stringify(ownLabel)},\n    items: [\n${[
        pageItem(team.id),
        ...(own?.pages ?? []).filter((id) => id !== team.id).map(pageItem),
        ...(trash
          ? [item(join(team.route, "trash"), "w.trashView", "Trash2", team.id, false)]
          : []),
        item(
          join(team.route, "activity"),
          "w.activity",
          "History",
          team.id,
          false,
          activityRule(team),
        ),
      ].join("\n")}\n    ],\n  },`
    : undefined;
  const menus = ir.navigation.flatMap((menu) => {
    const pages = menu.pages.filter((id) => id !== team?.id);
    if (pages.length === 0 || menu === own) return [];
    const items = pages.map(pageItem);
    const menuLabel = t.menuLabel(menu.name);
    const label = menuLabel === undefined ? "" : ` label: ${JSON.stringify(menuLabel)},`;
    return [
      `  {\n    name: ${JSON.stringify(menu.name)},${label}\n    items: [\n${items.join("\n")}\n    ],\n  },`,
    ];
  });
  if (admin) menus.push(admin);
  const signIn = hasSignIn(auth);
  // Live notices (notifications.md §3): the bar for a signed-in person, and the open page's model.
  const live = liveModels(ir, auth).length > 0;
  // Browser push (notifications.md §4): the Notifications part in the person's settings.
  const pushing = pushEntries(ir, auth).length > 0;
  // The manifest is asked for with the page's cookies: a browser leaves them out otherwise, and a
  // demo would count each page load as a new visitor (server.mjs).
  // A home screen's icon: a raster logo as it is, else the tile's PNG (an SVG is not taken there).
  const touchIcon =
    t.logoSrc && !/\.svg(\?|$)/.test(t.logoSrc) ? t.logoSrc : "/apple-touch-icon.png";
  // Texts (notifications.md §5): the person's number and their texts, in their settings too.
  const texting = smsEntries(ir, auth).length > 0;
  // A person's choice to see what is not on show (show-window.md §5): offered to those who keep
  // records of a windowed model, never a visitor or someone who only reads them.
  const windowed = hasSignIn(auth) ? ir.models.filter((m) => m.window) : [];
  const keeps = windowed.map((m) => `(${keeping(m, auth)})`).join(" || ");
  const parts = [
    ...(windowed.length
      ? [
          `{(${keeps}) && <><SeesAllChoice api={SEES_ALL} /><LookAtChoice zone={app.timeZone} /></>}`,
        ]
      : []),
    ...(live ? ["<NoticeSound />"] : []),
    ...(pushing ? ["<PushChoices api={PUSH} />"] : []),
    ...(texting ? ["<SmsChoices api={SMS} />"] : []),
  ];
  // Looking at another time (show-window.md §6): the bar over every page while a tab does.
  const looking = windowed.length ? `{(${keeps}) && <LookBar zone={app.timeZone} />}` : "";
  const settings = parts.length
    ? ` settings={${parts.length > 1 || parts[0]?.startsWith("{") ? `<>${parts.join("")}</>` : parts[0]}}`
    : "";
  const pageModels = Object.fromEntries(
    ir.pages.flatMap((p) => {
      const model = pageModel(p);
      return model ? [[p.id, model]] : [];
    }),
  );
  // "Ask" in the app (docs/design/assistant.md §6): the button and its answers, for the people
  // the auth file's assistant block names.
  const asking = Boolean(auth.assistant);
  // A change Ask proposed is made once the person confirms it (may: change).
  const confirming = auth.assistant?.may === "change";
  // Landing and onboarding pages have their own frame instead of the app's navigation.
  const start = ir.pages.find((p) => p.route === "/");
  const home = start ? ` home={{ to: "/", access: pageAccess[${JSON.stringify(start.id)}] }}` : "";
  const landings = ir.pages
    .filter((p) => p.pattern.kind === "landing" || p.pattern.kind === "onboarding")
    .map((p) => p.route);
  // Public articles have the site's frame too, their list and every article under it.
  const sites = ir.pages.filter((p) => publicArticles(p, { auth })).map((p) => p.route);
  // Other public pages (a schedule) and sign-in have the site's frame for visitors, the app's for those
  // signed in; only in an app with sign-in and a site (its landing page or blog).
  // A public catalog at "/" (marketplace.md §2.5) is a site of its own, with or without a
  // landing page.
  const catalog = ir.pages.some(
    (p) => p.route === "/" && p.pattern.kind === "crud" && auth.public.pages.includes(p.id),
  );
  // A page that says its frame in the ux file (docs/design/page-sections.md §4) has it for
  // everyone: site, the public frame with its menu; none, no frame at all; app, the shell. The
  // kinds with a frame of their own (landing, onboarding, a public blog) keep it.
  const sitePages = framedRoutes(ir, ux, auth, "site");
  const barePages = [...framedRoutes(ir, ux, auth, "none"), ...bare];
  // The workspace: the pages in the shell, in the navigation's order; the site frame links to the
  // first the viewer may open.
  const workspace = sitePages.length ? workspaceEntries(ir, ux, auth) : [];
  const visitorPages =
    signIn &&
    (ir.pages.some((p) => p.pattern.kind === "landing") ||
      sites.length ||
      catalog ||
      sitePages.length)
      ? ir.pages
          .filter(
            (p) =>
              auth.public.pages.includes(p.id) &&
              !ux.pages[p.id]?.frame &&
              !["landing", "onboarding", "articles"].includes(p.pattern.kind),
          )
          .map((p) => p.route)
          // Signing in is a visitor's page too: the frame stays the site's until signed in.
          .concat("/sign-in")
      : [];
  // A path under a visitor page; under a catalog at "/", only its records and new form.
  const under = `pathname.startsWith(\`\${r}/\`)`;
  const framedBySite = [
    ...(landings.length ? ["landingRoutes.includes(pathname)"] : []),
    ...(sites.length
      ? [`siteRoutes.some((r) => pathname === r || pathname.startsWith(\`\${r}/\`))`]
      : []),
  ].join(" || ");
  // A page in the site's frame whose placement (its own, else the app's) is none draws no menu
  // links: found by its route, so a page that says auto or top keeps them under the app's none.
  const noMenu = ir.pages
    .filter(
      (p) =>
        (sitePages.includes(p.route) || visitorPages.includes(p.route)) &&
        placementOf(ux, p.id) === "none",
    )
    .map((p) => p.route);
  const siteProp = noMenu.length
    ? `site={menuNoneRoutes.some((r) => pathname === r || ${catalog ? `(r === "/" ? /^\\/(new|\\d+)$/.test(pathname) : ${under})` : under}) ? { ...site, hidden: [...(site.hidden ?? []), "menu"] } : site}`
    : "site={site}";
  // The site frame's way in. With sign-in: a guest signs in, also where they may open a page of
  // the workspace; one signed in goes to the first page of it they may open.
  const enter = signIn ? `viewer ? undefined : { to: "/sign-in", label: w.signIn }` : "undefined";
  const toWorkspace = `((page) => (page ? { to: page.to, label: w.workspace } : undefined))(workspacePages.find((p) => allows(p.access, viewer)))`;
  const siteLink = !workspace.length
    ? enter
    : signIn
      ? `viewer ? ${toWorkspace} : { to: "/sign-in", label: w.signIn }`
      : toWorkspace;
  // Prefer the menu's Activity page. Apps with only a data page have Activity there too.
  const activity =
    signIn &&
    [team, ...ir.pages].find(
      (p) =>
        p &&
        (p.pattern.kind === "users" || p.pattern.kind === "data") &&
        roleMay(pageAccess(p, auth), "admin"),
    );
  const notice = activity
    ? ` failures={{ count: failures, href: ${JSON.stringify(`${join(activity.route, "activity")}?failures=yes`)} }}`
    : "";
  // The review pages (docs/design/file-review.md): the menu shows how many files wait on each.
  const reviews = hasSignIn(auth)
    ? ir.pages.flatMap((p) =>
        p.pattern.kind === "review" ? [{ route: p.route, models: p.pattern.models }] : [],
      )
    : [];
  const reviewCounts = `{ ${reviews.map((r) => `${JSON.stringify(r.route)}: waitingCount(viewer, ${JSON.stringify(r.models)})`).join(", ")} }`;
  // Each page's route, longest first: the page a path is on names it for custom styles.
  const pageRoutes = [...ir.pages]
    .sort((a, b) => b.route.length - a.route.length || (a.route < b.route ? -1 : 1))
    .map((p) => [p.route, p.id]);
  const formatted = (field: FieldIR) => field.numberFormat !== undefined;
  const regionalNumbers =
    ir.models.some((model) => model.fields.some(formatted)) ||
    ir.pages.some(({ pattern }) =>
      pattern.kind === "calculator"
        ? pattern.calculator.fields.some(formatted)
        : pattern.kind === "landing" &&
          pattern.sections.some((section) => section.calculator?.fields.some(formatted)),
    );
  // Whoever may change their own name does it from the menu; else it is only shown there.
  const renames = changesOwnName(auth) ? "rename" : 'viewer?.role === "admin" ? rename : undefined';
  const account = ` onSignOut={signOut} onRename={${renames}} onTime={saveTime}`;
  const headers = `pageHeaders(ssr?.nonce${analytics ? ", analyticsAllow" : ""})`;
  const text = `${HEADER}import { createRootRoute, HeadContent, Scripts, ScriptOnce${signIn ? ", useRouter" : ""} } from "@tanstack/react-router";
import { ${regionalNumbers ? "createIsomorphicFn, " : ""}createServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
${icons.length ? `import { ${icons.join(", ")} } from "lucide-react";\n` : ""}import { app } from "#/generated/app";
${ir.pages.length ? 'import { pageAccess } from "#/generated/pages";\n' : ""}import { currentViewer } from "#/lib/viewer.server";
${hasAppearance(modes) ? 'import { APPEARANCE_SCRIPT } from "#/kit/appearance";\n' : ""}import { AppShell, ErrorNotice, type MenuUi } from "#/kit/AppShell";${asking ? `\nimport { Ask, forgetAsked } from "#/kit/Ask";\nimport { turnsOf } from "#/kit/ask";\nimport { ask, asks${confirming ? ", confirm" : ""} } from "#/generated/ask.server";\nimport { aiFacts } from "#/kit/assistant.server";` : ""}${confirming || regionalNumbers ? '\nimport { getRequestHeaders } from "@tanstack/react-start/server";' : ""}${regionalNumbers ? '\nimport { NUMBER_LOCALE_HEADER, numberLocale, numberLocaleFrom, requestNumberLocale } from "#/kit/number-display";' : ""}${visitorPages.length || sitePages.length ? '\nimport { LandingLayout } from "#/kit/Landing";\nimport { site } from "#/generated/site";' : ""}\nimport { ${workspace.length ? "allows, " : ""}routeError } from "#/kit/access";
import { Consent } from "#/kit/Consent";
import { useDrawnPath } from "#/kit/drawn-path";\nimport { SkipLink } from "#/kit/SkipLink";${live ? '\nimport { Live, NoticeSound } from "#/kit/Live";' : ""}${pushing ? '\nimport { forgetThisBrowser, PushChoices } from "#/kit/PushChoices";\nimport { forgetPushBrowser, pushNotifications, setPushNotification } from "#/generated/push";' : ""}${windowed.length ? '\nimport { LookAtChoice, LookBar, SeesAllChoice } from "#/kit/ShowWindow";\nimport { mySeesAll, saveMySeesAll } from "#/generated/sees-all";' : ""}${texting ? '\nimport { SmsChoices } from "#/kit/SmsChoices";\nimport { confirmSmsCode, removeSmsPhone, sendSmsCode, setSmsNotification, smsNotifications } from "#/generated/sms";' : ""}
${signIn ? 'import { clockFrom, type Person, rememberPerson } from "#/kit/time-text";\nimport { saveMyTime } from "#/generated/my-time";\nimport { nameUser } from "#/generated/names.server";\n' : 'import { clockFrom } from "#/kit/time-text";\n'}${analytics ? 'import { type Analytics, startAnalytics } from "#/kit/consent";\n' : ""}${asking || signIn ? 'import { field } from "#/kit/params";\n' : ""}import { pageHeaders } from "#/kit/security";${activity ? '\nimport { failureCount } from "#/kit/audit.server";' : ""}${reviews.length ? '\nimport { waitingCount } from "#/generated/review.server";' : ""}
import { w } from "#/kit/words";${t.translated ? '\nimport { language } from "#/kit/words";\nimport { Alternates, LanguageSwitch } from "#/kit/Languages";' : ""}
${signIn ? 'import { authClient } from "#/lib/auth-client";\n' : ""}import appCss from "#/styles.css?url";

clockFrom(() => "${ir.app.clock ?? "24h"}");${
    regionalNumbers
      ? `

const localeForPage = createIsomorphicFn()
  .server(() => {
    try {
      return requestNumberLocale(getRequestHeaders());
    } catch {
      // There is no request when a job formats a number.
      return undefined;
    }
  })
  .client(() => document.documentElement.dataset.numberLocale);
numberLocaleFrom(localeForPage);`
      : ""
  }

const menus: MenuUi[] = [
${menus.join("\n")}
];
${landings.length || sites.length ? "\n" : ""}${landings.length ? `const landingRoutes = ${literal(landings)};\n` : ""}${sites.length ? `/** Public articles: their list and each article have the site's frame. */\nconst siteRoutes = ${literal(sites)};\n` : ""}${visitorPages.length ? `/** Public pages that visitors see in the site's frame (signed in, the app's). */\nconst visitorRoutes = ${literal(visitorPages)};\n` : ""}${noMenu.length ? `/** Pages in the site's frame that draw no menu links (menu placement none in the ux file). */\nconst menuNoneRoutes = ${literal(noMenu)};\n` : ""}${sitePages.length ? `/** Pages in the site's frame for everyone (their frame in the look file). */\nconst sitePageRoutes = ${literal(sitePages)};\n` : ""}${barePages.length ? `/** Pages with no frame: no menu, no header. */\nconst bareRoutes = ${literal(barePages)};\n` : ""}${workspace.length ? `/** The workspace's pages, in the menu's order: the site frame links to the first the viewer may open. */\nconst workspacePages = [\n  ${workspace.join(",\n  ")},\n] as const;\n` : ""}
${analytics ? `${analyticsConstants(analytics)}\n` : ""}${live ? `/** The kind of record each page shows: its lists load again when a notice is about one. */\nconst pageModels: Record<string, string> = ${literal(pageModels)};\n\n` : ""}${texting ? `/** The Texts part's server functions. */\nconst SMS = { list: () => smsNotifications(), sendCode: (data: { phone: string }) => sendSmsCode({ data }), confirm: (data: { code: string }) => confirmSmsCode({ data }), remove: () => removeSmsPhone(), set: (data: { entry: string; on: boolean }) => setSmsNotification({ data }) };\n\n` : ""}${windowed.length ? `/** The choice to see what is not on show: its server functions. */\nconst SEES_ALL = { get: () => mySeesAll(), set: (on: boolean) => saveMySeesAll({ data: on }) };\n\n` : ""}${pushing ? `/** The Notifications part's server functions. */\nconst PUSH = { list: () => pushNotifications(), set: (data: Parameters<typeof setPushNotification>[0]["data"]) => setPushNotification({ data }), forget: (data: { endpoint: string }) => forgetPushBrowser({ data }) };\n\n` : ""}/** Each page's route and name, longest route first. */
const pageRoutes: [string, string][] = ${literal(pageRoutes)};

/** The page a path is on, e.g. "customers" for /customers/12 (see data-page, src/custom/styles.css). */
function pageOf(path: string): string | undefined {
  return pageRoutes.find(([route]) => path === route || path.startsWith(route === "/" ? "/" : \`\${route}/\`))?.[1];
}


// Who is signed in, and, when a hosting service runs a copy of the app's data from an earlier
// time to look at (DATA_AS_OF), that time.
${
  asking || reviews.length || activity
    ? `const getViewer = createServerFn().handler(async () => {
  const viewer = await currentViewer();
  return {
    viewer,
    asOf: process.env.DATA_AS_OF,
    demo: process.env.DEMO_SIGN_IN === "1",${
      asking
        ? `
    asks: asks(viewer),
    // Where the assistant's model runs, for its notice (legal-1.0 U6).
    ai: aiFacts(),`
        : ""
    }${reviews.length ? `\n    counts: ${reviewCounts},` : ""}${activity ? "\n    failures: failureCount(viewer)," : ""}
  };
});`
    : `const getViewer = createServerFn().handler(async () => ({
  viewer: await currentViewer(),
  asOf: process.env.DATA_AS_OF,
  demo: process.env.DEMO_SIGN_IN === "1",
}));`
}${
  asking
    ? `

/** A question to "Ask", answered as the person signed in (or a visitor), with what they may read. */
const askApp = createServerFn({ method: "POST" })
  .validator((data: unknown) => ({
    question: field(data, "question", 500),
    turns: turnsOf((data as { turns?: unknown } | null)?.turns),
    dictated: (data as { dictated?: unknown } | null)?.dictated === true,
  }))
  .handler(async ({ data }) => ask(await currentViewer(), data.question, data.turns, data.dictated));${
    confirming
      ? `

/** A change Ask proposed, made as the person once they confirm it (by the proposal's id alone). */
const confirmApp = createServerFn({ method: "POST" })
  .validator((data: unknown) => ({ id: field(data, "id", 100) }))
  .handler(async ({ data }) => {
    await confirm(await currentViewer(), data.id, getRequestHeaders());
    return null;
  });`
      : ""
  }`
    : ""
}

${
  signIn
    ? `/** The signed-in person's own name, from the menu (src/generated/names.server.ts holds the rule). */
const saveMyName = createServerFn({ method: "POST" })
  .validator((data: unknown) => ({ name: field(data, "name", 100) }))
  .handler(async ({ data }) => {
    const viewer = await currentViewer();
    nameUser(viewer, viewer?.id ?? "", data.name);
  });

`
    : ""
}export const Route = createRootRoute({
  // Every page knows who is signed in; pages check their access with it.
  beforeLoad: () => getViewer(),
  headers: ({ ssr }) => ${regionalNumbers ? `({ ...${headers}, Vary: NUMBER_LOCALE_HEADER })` : headers},
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: app.name },${
        ir.app.description
          ? `
      { name: "description", content: ${JSON.stringify(ir.app.description)} },`
          : ""
      }
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "manifest", href: "/manifest.webmanifest", crossOrigin: "use-credentials" },
      { rel: "apple-touch-icon", href: ${JSON.stringify(touchIcon)} },
      ${literal(t.icon)},
    ],
  }),
  shellComponent: RootDocument,
  // A refusal (a page the role may not open, reached by its address) is said as one, not as a crash.
  errorComponent: ({ error }) => <ErrorNotice {...routeError(error)} />,
  notFoundComponent: () => (
    <ErrorNotice kind="not-found" title={w.notFound} message={w.notFoundNote} />
  ),
});

function RootDocument({ children }: { children: React.ReactNode }) {
  const { viewer, asOf, demo${asking ? ", asks, ai" : ""}${reviews.length ? ", counts" : ""}${activity ? ", failures" : ""} } = Route.useRouteContext();
  // The page drawn, not the address asked for: while the next page loads the one before is still
  // drawn, and its frame goes with it (T2586).
  const pathname = useDrawnPath();
  // Set once React has taken over the page in the browser, for tests that must not type or
  // click before the page's handlers are attached (body[data-hydrated]).
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
${analytics ? "  useEffect(() => startAnalytics(analytics), []);\n" : ""}${
  signIn
    ? `  const router = useRouter();
  const signOut = async () => {${pushing ? "\n    // This browser's pushes end with the session (notifications.md §4).\n    await forgetThisBrowser(PUSH);" : ""}
    await authClient.signOut();
    rememberPerson();${asking ? "\n    // Ask's conversation is the person's: gone with them, also where visitors have no Ask.\n    forgetAsked();" : ""}
    await router.invalidate();
  };
  const rename = async (name: string) => {
    await saveMyName({ data: { name } });
    await router.invalidate();
  };
  // A person's own zone and clock: every page shows them, so the whole page loads again.
  const saveTime = async (time: Person) => {
    await saveMyTime({ data: time });
    rememberPerson(time);
    location.reload();
  };
`
    : ""
}  return (
    // data-appearance is set by the head's script before React takes over (src/kit/appearance.ts).
    <html lang=${t.translated ? "{language()}" : JSON.stringify(t.language)}${regionalNumbers ? " data-number-locale={numberLocale()}" : ""} suppressHydrationWarning>
      <head>
        <ScriptOnce children={${appearance}} />
        <HeadContent />${t.translated ? "\n        <Alternates path={pathname} />" : ""}
      </head>
      <body data-page={pageOf(pathname)} data-hydrated={hydrated ? "true" : undefined}>
        {/* The app's live region (kit/announce.ts): on every page, and empty until something is told. */}
        <div id="announcer" role="status" className="sr-only" />
        {asOf && (
          <p role="status" className="bg-warning px-4 py-2 text-center text-sm text-warning-foreground">
            {w.copyOfData(asOf.slice(0, 16).replace("T", " "))}
          </p>
        )}
        {demo && (
          <p role="status" className="bg-warning px-4 py-2 text-center text-sm text-warning-foreground">
            {w.demoNote}
          </p>
        )}
        ${barePages.length ? `{!bareRoutes.some((r) => pathname === r || ${under}) && <SkipLink />}` : "<SkipLink />"}${live ? '\n        {viewer && <Live key={viewer.id} model={pageModels[pageOf(pathname) ?? ""]} />}' : ""}
        ${
          landings.length ||
          sites.length ||
          visitorPages.length ||
          sitePages.length ||
          barePages.length
            ? `{${
                landings.length || sites.length
                  ? `${framedBySite} ? (
          children
        ) : `
                  : ""
              }${
                barePages.length
                  ? `bareRoutes.some((r) => pathname === r || ${under}) ? (
          children
        ) : `
                  : ""
              }${
                sitePages.length
                  ? `sitePageRoutes.some((r) => pathname === r || ${under}) ? (
          <LandingLayout appName={app.name}${t.logo} link={${siteLink}} ${siteProp} viewer={viewer}${signIn ? " onSignOut={viewer ? signOut : undefined}" : ""}>
            <div className="mx-auto max-w-6xl px-5 py-10">{children}</div>
          </LandingLayout>
        ) : `
                  : ""
              }${
                visitorPages.length
                  ? `!viewer && visitorRoutes.some((r) => pathname === r || ${catalog ? `(r === "/" ? /^\\/(new|\\d+)$/.test(pathname) : ${under})` : under}) ? (
          <LandingLayout appName={app.name}${t.logo} link={{ to: "/sign-in", label: w.signIn }} ${siteProp}>
            <div className="mx-auto max-w-6xl px-5 py-10">{children}</div>
          </LandingLayout>
        ) : `
                  : ""
              }(
          <AppShell appName={app.name}${t.logo}${home}${layout}${active}${menuRules} menus={menus} viewer={viewer}${signIn ? account : ""}${settings}${notice}${reviews.length ? " counts={counts}" : ""}>
            ${looking}{children}
          </AppShell>
        )}`
            : `<AppShell appName={app.name}${t.logo}${home}${layout}${active}${menuRules} menus={menus} viewer={viewer}${signIn ? account : ""}${settings}${notice}${reviews.length ? " counts={counts}" : ""}>
          ${looking}{children}
        </AppShell>`
        }
${asking ? `        {asks && <Ask who={viewer?.id ?? "visitor"} ai={ai}${privacy ? ` privacy=${JSON.stringify(privacy)}` : ""} ask={(question, turns, dictated) => askApp({ data: { question, turns, dictated } })}${ux.assistant.dictation ? " dictation" : ""}${confirming ? " confirm={(id) => confirmApp({ data: { id } })}" : ""}${assistant && Object.keys(assistant).length ? ` texts={${JSON.stringify(assistant)}}` : ""} />}\n` : ""}${t.translated ? "        <LanguageSwitch path={pathname} />\n" : ""}        <Consent${consentProps} />
        <Scripts />
      </body>
    </html>
  );
}
`;
  // An app whose menu has no page, with none at "/", asks about no page.
  return dropUnused(text, ["pageAccess"]);
}

/**
 * The routes of the pages the ux file gives this frame; the kinds with a frame of their own
 * (landing, onboarding, a public blog) keep it.
 */
function framedRoutes(ir: SpecIR, ux: UxIR, auth: AuthIR, frame: "site" | "app" | "none") {
  return ir.pages
    .filter(
      (p) =>
        p.pattern.kind !== "landing" &&
        p.pattern.kind !== "onboarding" &&
        !publicArticles(p, { auth }) &&
        ux.pages[p.id]?.frame === frame,
    )
    .map((p) => p.route);
}

/**
 * The workspace's pages, in the navigation's order: the pages in the app's shell (not in the
 * site's frame or none, not a landing page or a public blog).
 */
function workspacePages(ir: SpecIR, ux: UxIR, auth: AuthIR): PageIR[] {
  return ir.navigation
    .flatMap((m) => m.pages)
    .map((id) => ir.pages.find((p) => p.id === id))
    .filter(
      (p): p is PageIR =>
        !!p &&
        p.pattern.kind !== "landing" &&
        p.pattern.kind !== "onboarding" &&
        !publicArticles(p, { auth }) &&
        !["site", "none"].includes(ux.pages[p.id]?.frame ?? "") &&
        !p.route.includes("$"),
    );
}

/**
 * The workspace's pages as code. The site frame and a landing page link to the first one the
 * viewer may open (page-sections.md §4).
 */
export function workspaceEntries(ir: SpecIR, ux: UxIR, auth: AuthIR): string[] {
  return workspacePages(ir, ux, auth).map(
    (p) => `{ to: ${JSON.stringify(p.route)}, access: pageAccess[${JSON.stringify(p.id)}] }`,
  );
}

/**
 * Whether the app has a page in the site's frame and a page of the workspace that a guest may
 * open: there the header asks a guest to sign in, where it once offered Workspace (T3902).
 */
export function siteFrameMeetsGuest(ir: SpecIR, ux: UxIR, auth: AuthIR): boolean {
  return (
    hasSignIn(auth) &&
    framedRoutes(ir, ux, auth, "site").length > 0 &&
    workspacePages(ir, ux, auth).some((p) => pageAccess(p, auth).public)
  );
}

/**
 * "/" when no page is there: on to the app's first page, or for one signed in to the first page
 * of the workspace they may open; one who may open none is told so on a page of its own, not
 * refused on a page that is not theirs.
 */
export function indexRoute(ir: SpecIR, ux: UxIR, auth: AuthIR): string {
  const first = ir.navigation[0]?.pages[0] ?? ir.pages[0]?.id;
  const target = ir.pages.find((p) => p.id === first);
  if (!target) {
    return `${HEADER}import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "#/kit/AppShell";

export const Route = createFileRoute("/")({ component: HomePage });

function HomePage() {
  return <PageHeader title="Welcome" />;
}
`;
  }
  const workspace = hasSignIn(auth) ? workspaceEntries(ir, ux, auth) : [];
  if (!workspace.length)
    return `${HEADER}import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  beforeLoad: () => {
    throw redirect({ to: ${JSON.stringify(target.route)} });
  },
});
`;
  return `${HEADER}import { createFileRoute, redirect } from "@tanstack/react-router";
import { app } from "#/generated/app";
import { pageAccess } from "#/generated/pages";
import { allows } from "#/kit/access";
import { PageHeader } from "#/kit/AppShell";
import { w } from "#/kit/words";

/** The workspace's pages in the menu's order, each with who may open it. */
const PAGES = [${workspace.join(", ")}] as const;

export const Route = createFileRoute("/")({
  beforeLoad: ({ context }) => {
    const page = PAGES.find((p) => allows(p.access, context.viewer));
    // A visitor goes on to the first page, which asks them to sign in; so does one who may open
    // it though it is outside the workspace (a page in the site's frame).
    if (page || !context.viewer || allows(pageAccess[${JSON.stringify(target.id)}], context.viewer))
      throw redirect({ to: page?.to ?? ${JSON.stringify(target.route)} });
  },
  component: HomePage,
});

/** Signed in, with no page of the app to open: said here, not refused elsewhere. */
function HomePage() {
  return (
    <>
      <PageHeader title={app.name} />
      <p className="text-muted-foreground">{w.noPageForYou}</p>
    </>
  );
}
`;
}

/** The public blogs whose articles visitors may read. */
const publicBlogs = (ir: SpecIR, auth: AuthIR) =>
  ir.pages.flatMap(({ id, route, pattern }) =>
    pattern.kind === "articles" &&
    auth.public.pages.includes(id) &&
    auth.public.read.includes(pattern.model)
      ? [{ route, model: pattern.model, address: pattern.address }]
      : [],
  );

/** The addresses the app has itself, where no article of a blog at "/" is: known, and written in, once every route is made (generate.ts). */
export const TAKEN = `/** The addresses the app has itself, where no article is. */
const TAKEN: string[] = [];`;

/**
 * A public blog's articles as a visitor may read them, each at its address under the page, for the
 * sitemap and robots.txt alike. A blog at "/" leaves out an address the app has itself (TAKEN), and
 * writes "*", which robots.txt reads as "anything", by its code.
 */
function articleEntries(
  ir: SpecIR,
  t: Texts,
  { route, model, address: field }: ReturnType<typeof publicBlogs>[number],
): string {
  const n = names(modelNamed(ir, model), t);
  const address = field ? `String(row.${field} || row.id)` : "String(row.id)";
  const root = route === "/";
  return `(await ${n.data}.list(null)).map((row) => ({ loc: \`${root ? "" : route}/\${encodeURIComponent(${address})${root ? '.replace(/\\*/g, "%2A")' : ""}}\`, lastmod: row.updatedAt }))${root ? ".filter((e) => !TAKEN.includes(e.loc.toLowerCase()))" : ""}`;
}

/**
 * /robots.txt from `public`: search engines may read the public pages (and the records under
 * them), in every language, nothing else; with nothing public, no page at all.
 */
export function robotsRoute(ir: SpecIR, auth: AuthIR, t: Texts, languages: string[] = []): string {
  // "/" is the start of every address: that page alone, and with a link's own marks ("/?from=mail").
  // Another language's pages stand under its code, as in the sitemap: "/sv", "/sv/items".
  const pages = publicSitePages(ir, auth);
  const unders = ["", ...languages.map((code) => `/${code}`)];
  const allowed = unders.flatMap((under) =>
    pages
      .flatMap((p) =>
        p.route === "/"
          ? [
              `${under || "/"}$`,
              `${under || "/"}?`,
              ...(formForVisitors(p, auth) ? [`${under}/new$`] : []),
            ]
          : [under + p.route],
      )
      .map((path) => `Allow: ${path}`),
  );
  // What public pages are made of: scripts and styles (rendered before indexing), pictures, and
  // record pictures (/files checks who may read each one).
  const parts = allowed.length
    ? ["Allow: /assets/", "Allow: /images/", "Allow: /media/", "Allow: /files/"]
    : [];
  // Google's servers read an Android app's proof of its site there (smithable android).
  const proof = "Allow: /.well-known/assetlinks.json";
  // The articles of a blog at "/" stand among the private pages: each is opened by its own address.
  const blog = publicBlogs(ir, auth).find((p) => p.route === "/");
  const closed = "Disallow: /\n";
  const text = `${["User-agent: *", ...allowed, ...parts, proof].join("\n")}\n${blog ? "" : closed}`;
  // With public pages, the sitemap's address too, at the site's own origin.
  const sitemap = allowed.length
    ? `\`\${ROBOTS}${blog ? `\${await articles()}${closed}` : ""}Sitemap: \${originOf(request)}/sitemap.xml\n\``
    : "ROBOTS";
  const n = blog && names(modelNamed(ir, blog.model), t);
  const articles =
    blog && n
      ? `
${TAKEN}

/** Search engines read a robots.txt to 500 KiB: past this the oldest articles stay closed, so that its last lines are always read. */
const MOST = 400_000;

/** Each article at "/", in every language, by its own address alone: the private pages are at "/" too. */
async function articles() {
  let lines = "";
  for (const { loc } of ${articleEntries(ir, t, blog)}) {
    const more = ${JSON.stringify(unders)}.map((under) => \`Allow: \${under}\${loc}$\\nAllow: \${under}\${loc}?\\n\`).join("");
    if (lines.length + more.length > MOST) break;
    lines += more;
  }
  return lines;
}
`
      : "";
  return `${HEADER}import { createFileRoute } from "@tanstack/react-router";${allowed.length ? '\nimport { originOf } from "#/kit/origin";' : ""}${n ? `\nimport { ${n.data} } from "${n.module}.server";` : ""}

const ROBOTS = ${JSON.stringify(text)};
${articles}
export const Route = createFileRoute("/robots.txt")({
  server: {
    handlers: {
      GET: ${blog ? "async " : ""}(${allowed.length ? "{ request }" : ""}) => new Response(${sitemap}, { headers: { "Content-Type": "text/plain; charset=utf-8" } }),
    },
  },
});
`;
}

/**
 * /sitemap.xml: the public pages, and every article of a public blog by its address (read as a
 * visitor, so only what visitors may read). Only made when something is public.
 */
export function sitemapRoute(ir: SpecIR, auth: AuthIR, t: Texts): string {
  const pages = publicSitePages(ir, auth);
  const blogs = publicBlogs(ir, auth);
  const imports = [
    ...new Set(
      blogs.map((blog) => {
        const n = names(modelNamed(ir, blog.model), t);
        return `import { ${n.data} } from "${n.module}.server";`;
      }),
    ),
  ];
  const articles = blogs.map((p) => `    ...${articleEntries(ir, t, p)},`).join("\n");
  return `${HEADER}import { createFileRoute } from "@tanstack/react-router";
import { originOf } from "#/kit/origin";${t.translated ? '\nimport { OFFERED } from "#/generated/languages";' : ""}
${imports.join("\n")}${imports.length ? "\n" : ""}
const PAGES = ${JSON.stringify(pages.map((p) => (formForVisitors(p, auth) ? join(p.route, "new") : p.route)))};
${blogs.some((p) => p.route === "/") ? `${TAKEN}\n` : ""}
const escape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const origin = originOf(request);
        const entries: { loc: string; lastmod?: string | Date | null }[] = [
          ...PAGES.map((route) => ({ loc: route })),
${articles}
        ]${t.translated ? `.flatMap((e) => [e, ...OFFERED.others.map((code) => ({ ...e, loc: \`/\${code}\${e.loc === "/" ? "" : e.loc}\` }))])` : ""};
        const body = \`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
\${entries
  .map(
    (e) =>
      \`  <url><loc>\${escape(origin + e.loc)}</loc>\${e.lastmod ? \`<lastmod>\${new Date(e.lastmod).toISOString().slice(0, 10)}</lastmod>\` : ""}</url>\`,
  )
  .join("\\n")}
</urlset>
\`;
        return new Response(body, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
      },
    },
  },
});
`;
}
