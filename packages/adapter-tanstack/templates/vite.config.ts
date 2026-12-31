import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { functionManifest } from "./src/kit/function-manifest.ts";
import { leaveOutUnusedSamples } from "./src/kit/unused-samples.ts";

// The validation library hands out its messages in every language on one object (`z.locales`), so
// a build would send them all to whoever opens a form, and the app uses the English ones. An app
// whose custom code names `locales` (`z.config(z.locales.sv())`) keeps them all.
const customLocales = globSync("src/custom/**/*.{ts,tsx,js,jsx}", {
  cwd: import.meta.dirname,
}).some((file) => /\blocales\b/.test(readFileSync(join(import.meta.dirname, file), "utf8")));
const englishValidation = {
  name: "english-validation",
  apply: "build" as const,
  enforce: "pre" as const,
  resolveId(source: string, importer?: string) {
    if (customLocales || source !== "../locales/index.js") return;
    if (/[\\/]zod[\\/]v4[\\/]\w+[\\/]\w+\.js$/.test(importer ?? "")) return "\0english-validation";
  },
  load(id: string) {
    if (id === "\0english-validation")
      return 'export { default as en } from "zod/v4/locales/en.js";';
  },
};

let functions: ReturnType<typeof functionManifest>;
let compared = false;

export default defineConfig({
  resolve: { tsconfigPaths: true },
  plugins: [
    tailwindcss(),
    // A route's loader is fetched with its page, like its component: what the loaders use (the
    // models' modules, their schemas) stays out of the first page every visitor downloads.
    tanstackStart({
      serverFns: { generateFunctionId: (info) => functions?.generateFunctionId(info) },
      router: {
        codeSplittingOptions: {
          defaultBehavior: [
            ["loader"],
            ["component"],
            ["pendingComponent", "errorComponent", "notFoundComponent"],
          ],
        },
      },
    }),
    {
      name: "compare-server-functions",
      apply: "build",
      enforce: "pre",
      config() {
        // Importing the list would restart the development server on every route change.
        // This copy stays with the app even when it is detached.
        const path = join(import.meta.dirname, "src/generated/app.answers.json");
        functions = functionManifest(JSON.parse(readFileSync(path, "utf8")).entries);
        compared = false;
      },
      transform(code, id) {
        if (!id.endsWith("tanstack-start-server-fn-resolver")) return;
        compared = true;
        const differences = functions.compare(code, import.meta.dirname);
        if (differences.length)
          this.warn(`Server function differences:\n${differences.join("\n")}`);
      },
      buildApp: {
        order: "post",
        async handler(builder) {
          if (!compared) builder.config.logger.warn("Missing server function manifest.");
        },
      },
    },
    viteReact(),
    // A built app carries no sample picture nothing in it uses (src/kit/unused-samples.ts).
    leaveOutUnusedSamples(),
    englishValidation,
  ],
  // A font is always a file of its own. Vite puts a small file into the stylesheet as data, and a
  // theme font's smallest part is that small; the app's Content Security Policy allows fonts from
  // the app only (src/kit/security.ts), so the browser would refuse it. The extension is read in
  // any case; an explicit `?inline` import in custom code still wins, as it does in Vite.
  build: { assetsInlineLimit: (file) => (/\.woff2?$/i.test(file) ? false : undefined) },
  // The dev server hands any file of the project to whoever can reach it (`?raw`). The app's
  // data is not for that: the database, the uploads, and the outbox with its sign-in codes.
  // Vite's own list comes first, since naming one replaces it.
  server: {
    fs: {
      deny: [
        ".env",
        ".env.*",
        "*.{crt,pem,key,p12,pfx,cer,der}",
        ".npmrc",
        ".yarnrc.yml",
        "**/.git/**",
        `${import.meta.dirname}/data/**`,
      ],
    },
  },
  // The libraries an app can use, bundled for the browser as the dev server starts. Otherwise the
  // first visit to a page can find one: Vite optimizes it and reloads, and a page loading at that
  // moment fails ("Failed to fetch dynamically imported module"), which a busy machine makes likely.
  // The same list in every app (react-markdown also where no field is Markdown yet), so what was
  // bundled for one app serves another.
  optimizeDeps: {
    include: [
      "react",
      "react-dom",
      "react-dom/client",
      "react/jsx-runtime",
      "react/jsx-dev-runtime",
      "@tanstack/react-router",
      "lucide-react",
      "clsx",
      "tailwind-merge",
      "class-variance-authority",
      "zod",
      "react-markdown",
    ],
  },
});
