// The preview editor (ARCHITECTURE §10.3): a Vite plugin that `smithable studio` adds to the
// app's own Vite config for the preview only. It injects a small runtime into the page that,
// in select mode, outlines the part of the spec under the pointer, reports a click to Studio,
// and lets table columns be dragged (or moved with Alt and the arrows). A record's value is
// selected as its field, never changed in place as text. The app's own builds never include it.

import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fontImportRuntime } from "@smithable/adapter-tanstack";
import { lookCommandRuntime } from "@smithable/core";
import { LOOK_FRAME_BODY } from "./look-frame-runtime.js";
import { lookGeneration } from "./look-generation.js";
import { type LookPreviewConfig, lookPreviewHandler } from "./look-preview.js";
import { RECORD_PROBE } from "./preview-discovery.js";
import { writeTreeFile } from "./tree-files.js";

export { BADGES_HIDDEN, RUNTIME } from "./preview-runtime.js";

import { BADGES_HIDDEN, RUNTIME } from "./preview-runtime.js";

const ID = "virtual:smithable-editor";

/** The Vite plugin: serves the runtime and imports it from the app's router module. */
/** The parts of Vite's dev server the plugin uses. */
interface DevServer {
  watcher: { on(event: string, listener: (file: string) => void): void };
  /** Node's HTTP server under the dev server; none in middleware mode. */
  httpServer?: UpgradeServer | null;
  /** Vite's environments (client, ssr), each with the channel to its hot-reload clients. */
  environments?: Record<
    string,
    {
      hot: { send: (...args: unknown[]) => void };
      /** Whom the environment serves: the browser ("client") or the server. */
      config?: { consumer?: "client" | "server" };
      /** The module runner in this process (a runnable environment, as TanStack Start's ssr). */
      runner?: { evaluatedModules: { clear(): void } };
      moduleGraph?: {
        getModulesByFile(file: string): Set<unknown> | undefined;
        invalidateModule(module: unknown): void;
        invalidateAll(): void;
      };
    }
  >;
  middlewares: {
    use(
      path: string,
      handler: (req: unknown, res: { end(body: string): void }) => void | Promise<void>,
    ): void;
    use(handler: Middleware): void;
  };
}

/** A connect middleware, as Vite's dev server takes them: every request, before Vite's own. */
/** What the guard reads and strips of a request: its headers, parsed and raw. */
export interface GuardedRequest {
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  rawHeaders?: string[];
  /** Node's per-name lists of the same headers (headersDistinct), kept apart from `headers`. */
  headersDistinct?: Record<string, string[] | undefined>;
}

export type Middleware = (
  req: GuardedRequest,
  res: {
    statusCode: number;
    setHeader(name: string, value: string): void;
    end(body: string): void;
  },
  next: () => void,
) => void;

/**
 * A preview on this machine may be framed only by a page on this machine (Studio, the theme
 * lab), never by a site the person happens to visit; a hosted preview has its own guard.
 */
export const framedLocally: Middleware = (req, res, next) => {
  const host = req.headers.host;
  if (typeof host === "string" && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host))
    // CSP's sources have no form for an IPv6 literal ([::1]): a browser drops such a source and
    // logs an error each load, so only the names it takes are listed.
    res.setHeader(
      "Content-Security-Policy",
      "frame-ancestors 'self' http://localhost:* http://127.0.0.1:* https://localhost:* https://127.0.0.1:*",
    );
  next();
};

/**
 * A picture opened on its own runs nothing (as the app's own server, server.mjs): an SVG with a
 * script in it is only a picture, and none is read as anything but its type.
 */
export const picturesSandboxed: Middleware = (req, res, next) => {
  const path = (req.url ?? "").split("?")[0] ?? "";
  if (/^\/(images|media|uploads)\//.test(path) || path.endsWith(".svg")) {
    res.setHeader(
      "Content-Security-Policy",
      "sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'",
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
  }
  next();
};

/**
 * The preview's own credential behind a proxy (T1001): derived from Studio's token, so the
 * service's proxy can make it too, and useless on Studio, which takes only its own token. The
 * preview runs the app's code, which can read whatever reaches its process, requests included:
 * Studio's token never does, by setting or by header.
 */
export const previewTokenOf = (studioToken: string) =>
  createHmac("sha256", studioToken).update("smithable-preview").digest("hex");

/** The header the preview's credential comes in: never Studio's own (x-smithable-studio-token). */
export const PREVIEW_TOKEN_HEADER = "x-smithable-preview-token";

/** The setting the preview's process gets: the credential's SHA-256 as hex, never the credential. */
export const PREVIEW_TOKEN_DIGEST = "SMITHABLE_PREVIEW_TOKEN_SHA256";

/** The credential's SHA-256, as the preview compares it. */
export const tokenDigest = (token: string) => createHash("sha256").update(token).digest("hex");

/**
 * Whether a request carries the preview's credential. The preview knows only its digest (the
 * daemon gives it `SMITHABLE_PREVIEW_TOKEN_SHA256`); both sides are compared as digests, so the
 * compare takes the same time whatever is given.
 */
function carriesToken(
  headers: Record<string, string | string[] | undefined>,
  digestHex: string | undefined,
): boolean {
  if (!digestHex) return false;
  const given = headers[PREVIEW_TOKEN_HEADER];
  if (typeof given !== "string") return false;
  const wanted = Buffer.from(digestHex, "hex");
  const got = Buffer.from(tokenDigest(given), "hex");
  return wanted.length === got.length && timingSafeEqual(wanted, got);
}

/**
 * Behind a proxy (`smithable studio --host` with SMITHABLE_STUDIO_TOKEN) the preview's dev server
 * listens on the host's interface like Studio does, so it takes its credential on every request:
 * the proxy adds it, and nothing else on the network reaches the app's pages or its data. Without
 * the digest to compare with, nothing is served at all (closed, never open by mistake).
 */
const TOKEN_HEADERS = [PREVIEW_TOKEN_HEADER, "x-smithable-studio-token"];

/**
 * The credential out of the request once it is checked, parsed and raw, so the app's pages do not
 * see it (Studio's own token too, should an older proxy still send it).
 */
export function stripToken(req: GuardedRequest): void {
  for (const name of TOKEN_HEADERS) {
    delete req.headers[name];
    // Node keeps a second, per-name view of the headers; it is read lazily and then kept.
    if (req.headersDistinct) delete req.headersDistinct[name];
  }
  if (!req.rawHeaders) return;
  for (let i = req.rawHeaders.length - 2; i >= 0; i -= 2)
    if (TOKEN_HEADERS.includes(req.rawHeaders[i]?.toLowerCase() ?? "")) req.rawHeaders.splice(i, 2);
}

export function tokenGuard(digestHex: string | undefined): Middleware {
  return (req, res, next) => {
    if (carriesToken(req.headers, digestHex)) {
      stripToken(req);
      return next();
    }
    res.statusCode = digestHex ? 401 : 503;
    res.setHeader("content-type", "text/plain");
    res.end(digestHex ? "The preview needs Studio's token." : "The preview has no token to check.");
  };
}

/** What the guard needs of the dev server's HTTP server: its upgrade listeners, to wrap. */
export interface UpgradeServer {
  listeners(event: string): ((...args: unknown[]) => void)[];
  removeAllListeners(event: string): void;
  on(event: string, listener: (...args: unknown[]) => void): void;
  once(event: string, listener: () => void): void;
}

/**
 * WebSocket upgrades (hot reload, and what a client may ask the dev server over it) do not pass
 * the middlewares: once the server listens, its upgrade listeners are wrapped so an upgrade
 * without the token is refused before any of them sees it. The proxy sends the token on
 * upgrades as on requests. What this cannot cover: a listener a plugin adds to the HTTP server
 * itself after it listens, or on its request event ahead of the middlewares, sees the request
 * first; the generated apps and Vite add none, and the preview's process never holds the token
 * itself, only its digest.
 */
export function guardUpgrades(server: UpgradeServer, digestHex: string | undefined): void {
  server.once("listening", () => {
    const inner = server.listeners("upgrade");
    server.removeAllListeners("upgrade");
    server.on("upgrade", (...args: unknown[]) => {
      const [req, socket] = args as [
        GuardedRequest,
        { write(text: string): void; destroy(): void },
      ];
      if (carriesToken(req.headers, digestHex)) {
        stripToken(req);
        for (const listener of inner) listener(...args);
        return;
      }
      socket.write(
        `HTTP/1.1 ${digestHex ? "401 Unauthorized" : "503 Service Unavailable"}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
      );
      socket.destroy();
    });
  });
}

/**
 * A generated module without components, read by the pages for its words: `pages.ts`, `app.ts`,
 * `roles.ts`, `site.ts`, a model's module (`customer.ts`); not a server module (`.server.ts`),
 * a schema or the actions' files.
 */
export const WORDS_MODULE = /\/src\/generated\/[a-z0-9-]+\.ts$/;

export function smithableEditor(
  options: { holdUpdates?: boolean; token?: boolean; look?: LookPreviewConfig } = {},
) {
  const boot = randomUUID();
  const look = options.look;
  const dir = process.cwd();
  // In Studio: each source file the server loaded, with its stamp taken before the read, kept
  // from the first load until the file is dropped (a later variant's load never hides an older
  // one). A write the watcher reports drops the file (Vite takes it in); one still here with
  // another stamp at settled is a write the watcher missed or has not reached yet (T2369).
  // Paths with forward slashes, as Vite's module ids are.
  const compiled = new Map<string, string>();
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
    hotUpdate(this: unknown, update: { file: string }) {
      // Only the browser's updates are held: the server's module runner takes every change, or
      // the page Studio reloads is rendered from the module before it (an old logo, an old menu).
      const environment = (
        this as { environment?: Parameters<typeof browser>[1] & { name: string } } | undefined
      )?.environment;
      if (environment && !browser(environment.name, environment)) return undefined;
      return options.holdUpdates &&
        !/\/src\/custom\//.test(update.file) &&
        !WORDS_MODULE.test(update.file)
        ? []
        : undefined;
    },
    /**
     * /__smithable/settled answers once the dev server has taken in the latest file changes:
     * its watcher saw them and has been quiet for 300 ms (at most 3 s). Studio waits for it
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
        server.middlewares.use(
          "/__smithable/look",
          lookPreviewHandler(look, dir, boot, process.env.SMITHABLE_LOOK_KEY ?? ""),
        );
      }
      // Last of the headers, so a picture's policy is the one sent.
      server.middlewares.use(picturesSandboxed);
      if (options.holdUpdates) holdFullReloads(server);
      let changed = 0;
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
          compiled.delete(slashes(resolve(dir, file)));
          if (
            options.holdUpdates &&
            settling === 0 &&
            tree !== undefined &&
            resolve(dir, file) === routes
          )
            fresh();
          // A content/auth/source change may regenerate identical CSS bytes. Invalidate the
          // compiled generation marker anyway, so a new document cannot inherit an old label.
          if (look)
            for (const environment of Object.values(server.environments ?? {})) {
              const graph = environment.moduleGraph;
              for (const module of graph?.getModulesByFile(join(dir, "src/styles.css")) ?? [])
                graph?.invalidateModule(module);
            }
        });
      server.middlewares.use("/__smithable/settled", async (_req, res) => {
        const start = Date.now();
        const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
        settling++;
        try {
          // The change may still be on its way to the watcher.
          while (changed < start - 1000 && Date.now() - start < 1000) await pause(25);
          while (Date.now() - changed < 300 && Date.now() - start < 3000) await pause(25);
          if (options.holdUpdates) {
            fresh();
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
      const file = slashes(id.split("?")[0] ?? "");
      if (options.holdUpdates && file.startsWith(source) && !compiled.has(file))
        compiled.set(file, fileStamp(file));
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
      if (id.split("?")[0]?.endsWith("/src/styles.css") && !id.includes("?url"))
        return `${code}\n${BADGES_HIDDEN}\n${look ? `:root { --sm-look-generation: "${lookGeneration(dir, boot)}"; }\n` : ""}`;
      return id.endsWith("/src/router.tsx") ? `${code}\nimport "${ID}";\n` : undefined;
    },
  };
}

/**
 * Full reloads the dev server's plugins send on their own (TanStack Start reloads every client
 * when it has generated the route tree again, on any change under src/routes) are dropped, as
 * the hot updates are (`hotUpdate` above): Studio makes the one reload. A reload for the app's
 * maker's own code (`triggeredBy` under src/custom) passes. Held in the browser only: on the
 * server, a full reload is how Vite's module runner drops the modules it has run.
 */
export function holdFullReloads(server: Pick<DevServer, "environments">) {
  for (const [name, environment] of Object.entries(server.environments ?? {})) {
    if (!browser(name, environment)) continue;
    const send = environment.hot.send.bind(environment.hot);
    environment.hot.send = (...args: unknown[]) => {
      const payload = args[0] as { type?: string; triggeredBy?: string } | undefined;
      if (
        payload?.type === "full-reload" &&
        !(payload.triggeredBy && /\/src\/custom\//.test(payload.triggeredBy))
      )
        return;
      send(...args);
    };
  }
}

/**
 * Once a change has settled, the server side (every environment but the browser's) forgets
 * every module it has compiled and run, and loads them again from the files, as Vite does
 * itself when tsconfig.json changes. Without it, a burst of changes (undos one after another,
 * under load) could leave a module compiled from a file the moment before its last write: the
 * route tree without a page that is there, and that page answered 404 until the next change
 * (T1792). A runner in this process forgets its modules here and now, before settled answers;
 * a full reload through the hot channel waits in the runner's queue behind updates, with no
 * word back when it is done, so it is only for a runner outside the process. The browser's
 * reload stays Studio's, after this.
 */
export function reloadServer(server: Pick<DevServer, "environments">) {
  for (const [name, environment] of Object.entries(server.environments ?? {})) {
    if (browser(name, environment)) continue;
    environment.moduleGraph?.invalidateAll();
    if (environment.runner) environment.runner.evaluatedModules.clear();
    else environment.hot.send({ type: "full-reload", path: "*" });
  }
}

/**
 * Writes the dev server's watcher has not reported (T2369): a compiled file whose stamp moved.
 * Its modules are dropped in the browser's environments, and the server side starts again from
 * the files, so the reload that follows renders what is on disk.
 */
export function unseen(server: Pick<DevServer, "environments">, compiled: Map<string, string>) {
  const moved = [...compiled].filter(([file, stamp]) => fileStamp(file) !== stamp);
  if (!moved.length) return;
  for (const [file] of moved) {
    compiled.delete(file);
    for (const [name, environment] of Object.entries(server.environments ?? {}))
      if (browser(name, environment))
        for (const module of environment.moduleGraph?.getModulesByFile(file) ?? [])
          environment.moduleGraph?.invalidateModule(module);
  }
  reloadServer(server);
}

/** A file's identity and last write (inode, size, modified time), or "none". */
function fileStamp(path: string): string {
  try {
    const { ino, size, mtimeMs } = statSync(path);
    return `${ino}:${size}:${mtimeMs}`;
  } catch {
    return "none";
  }
}

/** Whether an environment serves the browser: Vite's own `consumer`, else the name "client". */
function browser(
  name: string,
  environment: { config?: { consumer?: "client" | "server" } },
): boolean {
  return (environment.config?.consumer ?? (name === "client" ? "client" : "server")) === "client";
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
