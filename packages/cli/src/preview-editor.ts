// The preview editor (ARCHITECTURE §10.3): a Vite plugin that `smithable studio` adds to the
// app's own Vite config for the preview only. It injects a small runtime into the page that,
// in select mode, outlines the part of the spec under the pointer, reports a click to Studio,
// and lets table columns be dragged (or moved with Alt and the arrows). A record's value is
// selected as its field, never changed in place as text. The app's own builds never include it.

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fontImportRuntime } from "@smithable/adapter-tanstack";
import { lookCommandRuntime } from "@smithable/core";
import { LOOK_FRAME_BODY } from "./look-frame-runtime.js";
import { lookGeneration } from "./look-generation.js";
import { type LookPreviewConfig, lookPreviewHandler } from "./look-preview.js";
import { RECORD_PROBE } from "./preview-discovery.js";
import { writeTreeFile } from "./tree-files.js";

export {
  framedLocally,
  type GuardedRequest,
  guardUpgrades,
  type Middleware,
  PREVIEW_TOKEN_DIGEST,
  PREVIEW_TOKEN_HEADER,
  picturesSandboxed,
  previewTokenOf,
  stripToken,
  tokenDigest,
  tokenGuard,
  type UpgradeServer,
} from "./preview-guard.js";
export { holdFullReloads, listPerRound, reloadServer, unseen } from "./preview-reload.js";
export { BADGES_HIDDEN, RUNTIME } from "./preview-runtime.js";

import {
  framedLocally,
  guardUpgrades,
  PREVIEW_TOKEN_DIGEST,
  picturesSandboxed,
  tokenGuard,
} from "./preview-guard.js";
import {
  browser,
  type DevServer,
  fileStamp,
  holdFullReloads,
  listPerRound,
  reloadServer,
  unseen,
} from "./preview-reload.js";
import { keepRoutesListed } from "./preview-routes.js";
import { BADGES_HIDDEN, RUNTIME } from "./preview-runtime.js";

const ID = "virtual:smithable-editor";
const LANDING_SECTION = '  "data-section": texts?.split(".").at(-1),';
const LANDING_TEXTS = "\nexport function translated<P>(props: P): P {";
const LANDING_VIEW = /return \w+View\(translated\(props\)\);/;

const BACKGROUND_HOOK = `
type PreviewBackground = { band: Band } | { field: string };
const subscribeBackground = (refresh: () => void) => {
  window.addEventListener("section-background", refresh);
  return () => window.removeEventListener("section-background", refresh);
};
const noBackground = () => undefined;

export function translated<P>(props: P): P {
  const { texts } = props as { texts?: string };
  const background = useSyncExternalStore(
    subscribeBackground,
    () => {
      const { sectionBackgrounds } = window as Window & {
        sectionBackgrounds?: ReadonlyMap<string, PreviewBackground>;
      };
      return texts ? sectionBackgrounds?.get(texts) : undefined;
    },
    noBackground,
  );
  return inLanguage(background ? { ...props, ...background } : props);
}
`;

/**
 * Add subscriptions to the stock sections in Studio's in-memory module only. Every section draws
 * its props through the shared module's `translated`, once and first, so that is where they go.
 */
function landingWithBackgrounds(code: string): string | undefined {
  // A changed kit can still use the ordinary refresh. Only acknowledge sections we can update.
  if (!code.includes(LANDING_SECTION) || !code.includes(LANDING_TEXTS) || !LANDING_VIEW.test(code))
    return undefined;
  const landing = code
    .replace(
      LANDING_SECTION,
      `${LANDING_SECTION}
  "data-sm-background": texts,`,
    )
    .replace(LANDING_TEXTS, "\nfunction inLanguage<P>(props: P): P {");
  return `import { useSyncExternalStore } from "react";
${landing}
${BACKGROUND_HOOK}`;
}

/** A changed section that no longer draws through `translated` does not say it shows a background. */
function sectionWithoutBackgrounds(code: string): string | undefined {
  if (LANDING_VIEW.test(code) || !code.includes("sectionHooks(")) return undefined;
  return `${code.replaceAll("sectionHooks(", "unmarkedHooks(")}
function unmarkedHooks(...given: Parameters<typeof sectionHooks>) {
  return { ...sectionHooks(...given), "data-sm-background": undefined };
}
`;
}

/**
 * A generated module without components, read by the pages for its words: `pages.ts`, `app.ts`,
 * `roles.ts`, `site.ts`, a model's module (`customer.ts`); not a server module (`.server.ts`),
 * a schema or the actions' files.
 */
export const WORDS_MODULE = /\/src\/generated\/[a-z0-9-]+\.ts$/;

/** The Vite plugin: serves the runtime and imports it from the app's router module. */
export function smithableEditor(
  options: { holdUpdates?: boolean; token?: boolean; look?: LookPreviewConfig } = {},
) {
  const boot = randomUUID();
  const look = options.look;
  const dir = process.cwd();
  // Per styles module: the look generation read before Vite loaded the file, and the one its
  // compiled CSS was stamped with. A save during the read leaves an older stamp, never a newer.
  // Loads of one module may overlap, and their transforms finish in any order: then none of them
  // is stamped current, so the frame reloads and the next load is read alone.
  const reading = new Map<string, string[]>();
  const stamped = new Map<string, string>();
  const isStyles = (id: string) =>
    id.split("?")[0]?.endsWith("/src/styles.css") === true && !id.includes("?url");
  // In Studio: each source file the server loaded, with its stamp taken before the read, kept
  // from the first load until the file is dropped (a later variant's load never hides an older
  // one). A write is taken in, and the file dropped, only when Vite has dropped its own copies
  // (`hotUpdate`): after the watcher's word it first waits for every plugin, the router's look at
  // the routes among them, and on a busy machine a page loaded meanwhile got the new HTML with
  // the old script, which drew the state before the change (T5297). One still here with another
  // stamp at settled is a write the watcher missed or Vite has not reached yet (T2369).
  // Paths with forward slashes, as Vite's module ids are.
  const compiled = new Map<string, string>();
  // The source files Vite is still taking in, each with the times of the watcher's reports of it.
  // Vite answers each report once and in order, so a late answer to one never passes for a newer.
  const taking = new Map<string, number[]>();
  // Reports up to here have had their full wait at settled, which waits for them no more.
  let given = 0;
  // When the watcher last spoke, or Vite last took a file in.
  let changed = 0;
  const slashes = (path: string) => path.replaceAll("\\", "/");
  const source = `${slashes(join(dir, "src"))}/`;
  return {
    name: "smithable-editor",
    apply: "serve",
    /**
     * In Studio the dev server's own hot updates for the app's generated files are held back
     * (`holdUpdates`): the generator writes the changed files one by one, and each route file
     * among them made the dev server reload the page at once, one to four reloads in the second
     * before the change was whole, the last with a stale client module meeting the new server
     * HTML. Studio reloads the preview itself, once, when the daemon says the app has taken the
     * change in, and only when the change touches the page shown. Code the app's maker writes
     * (`src/custom/`) keeps hot reload; so does everything in the theme lab. So do the app's
     * words modules (words-once.md §3): a text change rewrites `src/generated/pages.ts`, a
     * model's module or `app.ts`, modules without components, and their hot update reaches the
     * components that read them, which show the new text in place; Studio then reloads nothing.
     */
    hotUpdate(this: unknown, update: { file: string; type?: string }) {
      // Only the browser's updates are held: the server's module runner takes every change, or
      // the page Studio reloads is rendered from the module before it (an old logo, an old menu).
      const environment = (
        this as
          | { environment?: NonNullable<DevServer["environments"]>[string] & { name: string } }
          | undefined
      )?.environment;
      const file = slashes(update.file);
      const hold = options.holdUpdates && !/\/src\/custom\//.test(file) && !WORDS_MODULE.test(file);
      // Vite invalidates existing modules before a change's hotUpdate, but not before an add
      // or unlink. Undo can report either for a file that has already been compiled. Invalidate
      // each environment's copies even when Studio is suppressing the browser's hot update.
      const graph = environment?.moduleGraph;
      if (hold && graph && (update.type === "create" || update.type === "delete"))
        for (const module of graph.getModulesByFile(file) ?? []) graph.invalidateModule(module);
      if (environment && !browser(environment.name, environment)) {
        // The browser's turn is before the server's: every copy is dropped now.
        const left = taking.get(file)?.slice(1);
        // The server's modules follow just after this hook: the quiet time starts again.
        if (left) changed = Date.now();
        if (left?.length) taking.set(file, left);
        else {
          taking.delete(file);
          compiled.delete(file);
        }
        return undefined;
      }
      return hold ? [] : undefined;
    },
    /**
     * /__smithable/settled answers once the dev server has taken in the latest file changes:
     * its watcher saw them and has been quiet for 300 ms, and Vite has dropped its copies of
     * them (at most 3 s; then they are dropped here). Studio waits for it
     * before reloading the preview; reloading while changed files are still being picked up
     * can leave the request hanging. In Studio, when the route tree is not the file it was at
     * the last settled, the server then starts again from the files (`reloadServer`), so what
     * it renders never rests on the watcher having seen each write of it (T1792). The file's
     * own stat decides, not the watcher (a missed or late event is the fault) and not its
     * content (after A, B, A the content is A again while the server may have compiled B);
     * a change that leaves the tree alone (a label) pays nothing. A write of the tree that
     * lands after settled answered (the two route generators racing, past the 3 s cap) is
     * caught by the watcher: outside a settled, a changed stamp starts the server again too.
     */
    configureServer(server: DevServer) {
      const restyle = () => {
        for (const environment of Object.values(server.environments ?? {})) {
          const graph = environment.moduleGraph;
          for (const module of graph?.getModulesByFile(join(dir, "src/styles.css")) ?? [])
            graph?.invalidateModule(module);
        }
        stamped.clear();
      };
      // First, before Vite's own middlewares: nothing is served without the token.
      if (options.token) {
        const digest = process.env[PREVIEW_TOKEN_DIGEST] || undefined;
        server.middlewares.use(tokenGuard(digest));
        if (server.httpServer) guardUpgrades(server.httpServer, digest);
      }
      server.middlewares.use(framedLocally);
      if (look) {
        server.middlewares.use((_, res, next) => {
          res.setHeader(
            "Content-Security-Policy",
            "frame-ancestors 'self' " + look.parentOrigins.join(" "),
          );
          next();
        });
        // Asked for after a save (by the Lab, then by each frame), the generation first drops CSS
        // compiled for an earlier one, so the next frame renders this one, seen by the watcher yet
        // or not (T3026).
        server.middlewares.use((req, _res, next) => {
          if (
            req.url?.split("?")[0] === "/__smithable/look/generation" &&
            stamped.size &&
            [...stamped.values()].some((g) => g !== lookGeneration(dir, boot))
          )
            restyle();
          next();
        });
        server.middlewares.use(
          "/__smithable/look",
          lookPreviewHandler(look, dir, boot, process.env.SMITHABLE_LOOK_KEY ?? ""),
        );
      }
      // Last of the headers, so a picture's policy is the one sent.
      server.middlewares.use(picturesSandboxed);
      listPerRound(server);
      if (options.holdUpdates) holdFullReloads(server);
      const routesListed = keepRoutesListed(server, dir);
      let tree: string | undefined;
      let settling = 0;
      const routes = join(dir, "src/routeTree.gen.ts");
      const fresh = () => {
        const now = fileStamp(routes);
        if (now !== tree) {
          reloadServer(server);
          tree = now;
        }
      };
      for (const event of ["add", "change", "unlink"])
        server.watcher.on(event, (file) => {
          changed = Date.now();
          const path = slashes(resolve(dir, file));
          // One that Vite has not answered in a minute, it never will.
          if (options.holdUpdates && path.startsWith(source))
            taking.set(path, [
              ...(taking.get(path) ?? []).filter((at) => changed - at < 60_000),
              changed,
            ]);
          if (
            options.holdUpdates &&
            settling === 0 &&
            tree !== undefined &&
            resolve(dir, file) === routes
          )
            fresh();
          // A content/auth/source change may regenerate identical CSS bytes. Invalidate the
          // compiled generation marker anyway, so a new document cannot inherit an old label.
          if (look) restyle();
        });
      server.middlewares.use("/__smithable/settled", async (_req, res) => {
        const start = Date.now();
        const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
        const waiting = () => [...taking.values()].some((times) => (times.at(-1) ?? 0) > given);
        settling++;
        try {
          // The change may still be on its way to the watcher.
          while (changed < start - 1000 && Date.now() - start < 1000) await pause(25);
          while ((Date.now() - changed < 300 || waiting()) && Date.now() - start < 3000)
            await pause(25);
          await routesListed();
          if (options.holdUpdates) {
            fresh();
            given = Math.max(given, start);
            unseen(server, compiled);
          }
        } finally {
          settling--;
        }
        res.end("settled");
      });
    },
    resolveId: (id: string) => (id === ID ? `\0${ID}` : undefined),
    load: (id: string) => {
      if (look && isStyles(id))
        reading.set(id, [...(reading.get(id) ?? []), lookGeneration(dir, boot)]);
      const file = slashes(id.split("?")[0] ?? "");
      if (options.holdUpdates && file.startsWith(source) && !compiled.has(file))
        compiled.set(file, fileStamp(file));
      if (options.holdUpdates && !id.includes("?") && file.startsWith(`${source}kit/Landing`)) {
        const code = readFileSync(file, "utf8");
        return file === `${source}kit/LandingSection.tsx`
          ? landingWithBackgrounds(code)
          : sectionWithoutBackgrounds(code);
      }
      return id === `\0${ID}`
        ? RUNTIME +
            (look
              ? `\nglobalThis.__smithableStudioOrigins=${JSON.stringify(look.parentOrigins)};\n`
              : "") +
            (look
              ? `
if (typeof window !== "undefined") {
  let lookStarted = false;
  const startLook = () => {
    if (lookStarted || !new URLSearchParams(location.search).has("__sm_look")) return;
    lookStarted = true;
  const lookConfig=${JSON.stringify({ ...look, boot })};
  ${lookCommandRuntime()}
  const applyFonts=${fontImportRuntime("local")};
  const probeRecord=${RECORD_PROBE};
  ${LOOK_FRAME_BODY}
  };
  // A sign-in return can enter look mode through the router without loading this module again.
  for (const method of ["pushState", "replaceState"]) {
    const original = history[method];
    history[method] = function(...args) {
      const result = original.apply(this, args);
      startLook();
      return result;
    };
  }
  window.addEventListener("popstate", startLook);
  startLook();
}`
              : "")
        : undefined;
    },
    transform: (code: string, id: string) => {
      if (isStyles(id)) {
        const generation = look
          ? styleStamp(reading.get(id) ?? [], () => lookGeneration(dir, boot))
          : "";
        if (look) stamped.set(id, generation);
        return `${code}\n${BADGES_HIDDEN}\n${look ? `:root { --sm-look-generation: "${generation}"; }\n` : ""}`;
      }
      return id.endsWith("/src/router.tsx") ? `${code}\nimport "${ID}";\n` : undefined;
    },
  };
}

/** The stamp for one transform of the styles: its own reading, or none current while loads overlap. */
export function styleStamp(open: string[], now: () => string): string {
  const overlapped = open.length > 1;
  const read = open.shift();
  if (overlapped) open.fill("overlap");
  return overlapped ? "overlap" : (read ?? now());
}

/**
 * Writes the preview's config only when it is not there as it should be, and says whether it did:
 * a dev server that is running starts itself again when its settings file is touched.
 */
export function writePreviewConfig(path: string, text: string): boolean {
  if (existsSync(path) && readFileSync(path, "utf8") === text) return false;
  writeTreeFile(path, text);
  return true;
}

/** The wrapper config: the app's own Vite config plus the editor, for the preview only. */
export function previewConfig(
  publicUrl?: string,
  allow?: string[],
  options: { holdUpdates?: boolean; token?: boolean; look?: LookPreviewConfig } = {},
): string {
  const given = (["holdUpdates", "token"] as const).filter((key) => options[key]);
  const fields = given.map((key) => `${key}: true`);
  if (options.look) fields.push(`look: ${JSON.stringify(options.look)}`);
  const pluginOptions = fields.length ? `{ ${fields.join(", ")} }` : "";
  const plugin = new URL("./preview-editor.js", import.meta.url).pathname;
  const server: Record<string, unknown> = {};
  // Behind a proxy on its own public address, the dev server accepts that host and its
  // hot reload goes through the proxy.
  if (publicUrl) {
    const url = new URL(publicUrl);
    const https = url.protocol === "https:";
    server.allowedHosts = [url.hostname];
    server.hmr = {
      host: url.hostname,
      protocol: https ? "wss" : "ws",
      clientPort: Number(url.port || (https ? 443 : 80)),
    };
  }
  // Packages from outside the project (a prepared virtual store) may be served too.
  if (allow) server.fs = { allow };
  const extra = Object.keys(server).length ? `, server: ${JSON.stringify(server)}` : "";
  return `// Written by smithable studio for the preview; the app's own config is ../../vite.config.ts.
import { mergeConfig } from "vite";
import app from "../../vite.config.ts";
import { smithableEditor } from ${JSON.stringify(plugin)};

export default mergeConfig(app, { plugins: [smithableEditor(${pluginOptions})]${extra} });
`;
}
