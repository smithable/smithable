import { publicSitePages, type UxIR } from "@smithable/core";
import { hasSignIn, viewerModule } from "../../auth.js";
import { drawingFiles, usedDrawings } from "../../drawings.js";
import {
  appIcons,
  appModule,
  favicon,
  manifest,
  packageJson,
  smithableLock,
} from "../../generate/app-files.js";
import { readme } from "../../generate/readme.js";
import { CUSTOM_STYLES } from "../../generate/starters.js";
import { ICON_SIZES, iconRoute } from "../../icons.js";
import { hasKeys } from "../../keys.js";
import {
  EDGE_FILE,
  FOOT_FILE,
  footFades,
  LOOK_FILES,
  looksCss,
  usedLookPlugins,
  usesBandEdges,
} from "../../looks.js";
import {
  liveModels,
  liveRoute,
  outgoingModule,
  payEntries,
  pushEntries,
  smsEntries,
  viewEntries,
} from "../../outgoing.js";
import { askedTypes } from "../../pages/asked.js";
import { CUSTOM_PROPS } from "../../pages/custom.js";
import { activityModule } from "../../pages/data.js";
import { viewRoute } from "../../pages/document.js";
import { siteModule } from "../../pages/landing.js";
import { indexRoute, pagesModule, robotsRoute, rootRoute, sitemapRoute } from "../../pages/root.js";
import {
  payLinkRoute,
  paymentRoutes,
  paymentsFunctions,
  paymentsServerModule,
  paymentTextModule,
} from "../../payments.js";
import { pushModule, SERVICE_WORKER, smsModule } from "../../push.js";
import type { GenerateOptions, SectionGenerator } from "../../shared.js";
import { smokeTests } from "../../smoke.js";
import { themeCss, themeOf } from "../../themes.js";
import { callerModule, togetherModule } from "../../use.js";
import { custom, generated } from "../file.js";
import { hasSite } from "../site.js";

export const app: SectionGenerator = {
  // The app as a whole: its package, theme, lock, README, root route, pages and smoke tests.
  // Each look plugin's stylesheet, only in apps whose looks use it (looks.ts).
  kit: [
    {
      files: ["src/kit/origin.ts"],
    },
    ...Object.entries(LOOK_FILES).map(([name, file]) => ({
      files: [file],
      used: ({ ux, options }: { ux: UxIR; options: GenerateOptions }) =>
        usedLookPlugins(ux, options.themes).includes(name),
    })),
    { files: [EDGE_FILE], used: ({ ux }) => usesBandEdges(ux) },
    // The footer's fade, with a field that moves (looks.ts).
    {
      files: [FOOT_FILE],
      used: ({ ux, options }: { ux: UxIR; options: GenerateOptions }) =>
        footFades(ux, options.themes),
    },
  ],
  files: ({ ir, t, auth, ux, options }) => [
    generated("package.json", packageJson(ir, options.packages)),
    generated("src/theme.css", themeCss(ux, options.themes)),
    generated(
      "src/looks.css",
      looksCss(ux, options.themes, usedDrawings(ir, ux, options.drawings)),
    ),
    ...Object.entries(drawingFiles(ir, ux, options.drawings)).map(([path, text]) =>
      generated(path, text),
    ),
    // The app's own styles, on the kit's data-* hooks (see the README); created once.
    custom("src/custom/styles.css", CUSTOM_STYLES),
    generated("smithable.lock", smithableLock(ir, options)),
    generated("README.md", readme(ir, false, auth, Object.keys(options.packages ?? {}))),
    generated("public/favicon.svg", favicon(ir, options)),
    // Added to a home screen, the app opens as one of its own.
    generated("public/manifest.webmanifest", manifest(ir, options)),
    // ".png.ts": no model's module is named so (a model Icons has icons.ts).
    generated("src/generated/icons.png.ts", appIcons(ir, options)),
    ...Object.keys(ICON_SIZES).map((path) =>
      generated(`src/routes${path.replace(".png", "[.]png")}.ts`, iconRoute(path)),
    ),
    // Browser push (notifications.md §4): the worker and the server functions.
    ...(pushEntries(ir, auth).length
      ? [
          generated("public/sw.js", SERVICE_WORKER),
          generated("src/generated/push.ts", pushModule(ir, auth)),
        ]
      : []),
    // Texts (notifications.md §5): the server functions of the person's number and choices.
    ...(smsEntries(ir, auth).length
      ? [generated("src/generated/sms.ts", smsModule(ir, auth))]
      : []),
    // Payments (payments.md §4): the app's part of the flow, its pages, the provider's address.
    ...(ir.payments.length
      ? [
          generated(
            "src/generated/payments.server.ts",
            paymentsServerModule(ir, options.paymentProvider ?? "fake", t),
          ),
          generated("src/generated/payments.text.server.ts", paymentTextModule(ir, t, ux)),
          generated(
            "src/generated/payments.ts",
            paymentsFunctions(ir, t, auth, payEntries(ir, options.content).length > 0),
          ),
          ...paymentRoutes(options.paymentProvider ?? "fake", ir, hasSignIn(auth)).map((r) =>
            generated(r.path, r.content),
          ),
        ]
      : []),
    generated("src/generated/app.ts", appModule(ir)),
    // Always: a page or section of your own keeps its file after it leaves the spec.
    generated("src/generated/custom.ts", `${CUSTOM_PROPS}${askedTypes(ir)}`),
    generated("src/generated/pages.ts", pagesModule(ir, t, auth)),
    // The public site's menu and contact details, for its landing pages and public blogs.
    ...(hasSite(ir, auth, ux)
      ? [generated("src/generated/site.ts", siteModule(ir, t, auth, ux))]
      : []),
    generated("src/lib/viewer.server.ts", viewerModule(auth)),
    generated("src/generated/use/caller.server.ts", callerModule()),
    // A custom incoming call's stub names it, also before there is a model to change.
    ...(ir.models.length || ir.incoming.some((i) => i.custom)
      ? [generated("src/generated/use/together.server.ts", togetherModule(ir, t))]
      : []),
    // The activity's lines as people read them, for the Activity page and a dashboard's latest
    // changes: the log is kept wherever people sign in.
    ...(hasSignIn(auth)
      ? [
          generated(
            "src/generated/activity.server.ts",
            activityModule({ ir, t }, hasKeys(ir, auth)),
          ),
        ]
      : []),
    ...(ir.outgoing.length
      ? [
          generated(
            "src/generated/outgoing.server.ts",
            outgoingModule(ir, t, ux, options.content, auth),
          ),
        ]
      : []),
    ...(liveModels(ir, auth).length
      ? [generated("src/routes/api/live.ts", liveRoute(ir, t, liveModels(ir, auth)))]
      : []),
    generated(
      "src/routes/__root.tsx",
      rootRoute(
        ir,
        t,
        auth,
        ux,
        options.analytics,
        options.content?.consent,
        options.content?.assistant,
        themeOf(ux, options.themes).modes,
        [
          ...(viewEntries(ir, options.content).length ? ["/d"] : []),
          ...(payEntries(ir, options.content).length ? ["/p"] : []),
        ],
      ),
    ),
    ...(viewEntries(ir, options.content).length
      ? [
          generated(
            "src/routes/d.$token.tsx",
            viewRoute(ir, t, auth, [
              ...new Set(viewEntries(ir, options.content).map((o) => o.when.model)),
            ]),
          ),
        ]
      : []),
    // A pay link's page (payments.md §4.1), for whoever holds the link.
    ...(payEntries(ir, options.content).length
      ? [generated("src/routes/p.$token.tsx", payLinkRoute())]
      : []),
    generated("src/routes/robots[.]txt.ts", robotsRoute(ir, auth, t, options.content?.languages)),
    ...(publicSitePages(ir, auth).length
      ? [generated("src/routes/sitemap[.]xml.ts", sitemapRoute(ir, auth, t))]
      : []),
    generated("tests/smoke.spec.ts", smokeTests(ir, t, auth, ux)),
    ...(ir.pages.some((p) => p.route === "/")
      ? []
      : [generated("src/routes/index.tsx", indexRoute(ir, ux, auth))]),
  ],
};
