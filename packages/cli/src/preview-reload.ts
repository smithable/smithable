import { AsyncLocalStorage } from "node:async_hooks";
import { statSync } from "node:fs";
import type { Middleware, UpgradeServer } from "./preview-guard.js";

/** A module in a runner's list: loading while it has a promise and is not evaluated. */
interface Loaded {
  promise?: Promise<unknown>;
  evaluated?: boolean;
  meta?: { id?: string };
}

/** The parts of Vite's module runner the plugin uses. */
export interface Runner {
  evaluatedModules: { clear(): void; invalidateModule?(module: Loaded): void };
  import?(url: string): Promise<unknown>;
  /** One import: `stack` is the ids its importer was loaded through, by which Vite sees a circle. */
  cachedRequest?(url: string, module: Loaded, stack?: string[], about?: unknown): Promise<unknown>;
  /** One module's loading: its code runs in here. */
  directRequest?(url: string, module: Loaded, stack: string[]): Promise<unknown>;
  /** Where the modules it runs register for hot updates. */
  hmrClient?: object;
}

/** A module being loaded, within the one that asked for it. What it starts, a timer too, stays in it. */
interface Loading {
  id: string;
  within?: Loading;
  over?: boolean;
}

/** The ids still being loaded in a chain of calls, the outermost first. */
function stillLoading(from: Loading | undefined): string[] {
  const ids: string[] = [];
  for (let at = from; at; at = at.within) if (!at.over) ids.unshift(at.id);
  return ids;
}

/** The same object with maps of its own: what the original's hold now, or nothing. */
function ownMaps<T extends object>(original: T, filled: boolean): T {
  const own = Object.assign(Object.create(Object.getPrototypeOf(original)), original);
  for (const [key, value] of Object.entries(original))
    if (value instanceof Map) own[key] = new Map(filled ? value : []);
  return own;
}

/** The parts of Vite's dev server the plugin uses. */
export interface DevServer {
  config?: { plugins?: readonly { name: string; watchChange?: unknown }[] };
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
      runner?: Runner;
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
 * A server's module runner can be emptied (`reloadServer`, or Vite's own full reload) while requests
 * are loading modules. Vite lets those loads go on in the emptied list, among the modules of newer
 * requests, and then takes a module that is still loading for a circular import. Either a request
 * hung, or the app's entry ran before `createStartHandler` was there; Vite keeps a module's
 * failure, so every request failed until the next change (T2377). So the loads under way keep a
 * list of their own, as it was, and only later requests begin in the emptied one. What the modules
 * of an old load register for hot updates goes nowhere. Vite's own fixes (its #22369 and #23009)
 * leave this case out.
 *
 * Vite also tells the runner that a module it asks for again is stale, and the runner then wipes it,
 * even while others wait for it to load. Two loads can then wait for each other for ever, since the
 * runner no longer sees that they import one another (T4840). So a list set aside keeps its modules
 * as they are, and when a module that is loading turns out stale, the list in use is emptied: the
 * loads under way end with what they began with, and the next request has the file as it is.
 *
 * And a module keeps the names it was first loaded through. What it imports later, as TanStack
 * Start's handler does with the router at a request, Vite still took for a circle when one of those
 * names was loading again, and handed it out half loaded: a page answered a raw error 500 (T7326).
 * So the names are those of the modules being loaded in the same chain of calls: none for a
 * request of its own, which waits; and a true circle, which would wait for itself, is still seen.
 */
export function listPerRound(server: Pick<DevServer, "environments">) {
  for (const [name, environment] of Object.entries(server.environments ?? {})) {
    const runner = browser(name, environment) ? undefined : environment.runner;
    const load = runner?.import;
    if (!runner || !load) continue;
    const modules = runner.evaluatedModules;
    const clear = modules.clear;
    const { cachedRequest, directRequest } = runner;
    const loading = new AsyncLocalStorage<Loading>();
    const chains: Partial<Runner> =
      cachedRequest && directRequest
        ? {
            cachedRequest(url, module, _stack, about) {
              return cachedRequest.call(this, url, module, stillLoading(loading.getStore()), about);
            },
            async directRequest(url, module, stack) {
              const one: Loading = { id: module.meta?.id ?? url, within: loading.getStore() };
              try {
                return await loading.run(one, () => directRequest.call(this, url, module, stack));
              } finally {
                one.over = true;
              }
            },
          }
        : {};
    // The runner as one round's loads see it, with the modules it is fetching for them.
    const begin = (): Runner =>
      Object.assign(Object.create(runner), {
        concurrentModuleNodePromises: new Map(),
        ...chains,
      });
    let round = begin();
    runner.import = (url) => load.call(round, url);
    modules.clear = () => {
      round.evaluatedModules = Object.assign(ownMaps(modules, true), {
        invalidateModule: () => {},
      });
      if (runner.hmrClient) round.hmrClient = ownMaps(runner.hmrClient, false);
      round = begin();
      clear.call(modules);
    };
    const stale = modules.invalidateModule;
    if (stale)
      modules.invalidateModule = (module) => {
        if (module.promise && !module.evaluated) modules.clear();
        else stale.call(modules, module);
      };
  }
}

/**
 * Writes the dev server has not taken in: its watcher has not reported them (T2369), or Vite still
 * waits for a plugin before it drops its copies (T5297). They are the compiled files whose stamp moved.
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
export function fileStamp(path: string): string {
  try {
    const { ino, size, mtimeMs } = statSync(path);
    return `${ino}:${size}:${mtimeMs}`;
  } catch {
    return "none";
  }
}

/** Whether an environment serves the browser: Vite's own `consumer`, else the name "client". */
export function browser(
  name: string,
  environment: { config?: { consumer?: "client" | "server" } },
): boolean {
  return (environment.config?.consumer ?? (name === "client" ? "client" : "server")) === "client";
}
