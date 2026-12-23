import { statSync } from "node:fs";
import type { Middleware, UpgradeServer } from "./preview-guard.js";

/** The parts of Vite's module runner the plugin uses; `cachedRequest` is private to Vite. */
export interface Runner {
  evaluatedModules: { clear(): void };
  cachedRequest?(
    url: string,
    module: { importers: Set<string> },
    path?: string[],
    metadata?: unknown,
  ): Promise<unknown>;
}

/** The parts of Vite's dev server the plugin uses. */
export interface DevServer {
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
 * A server's module runner can be emptied (`reloadServer`, or Vite's own full reload) while a request
 * is loading modules. That load goes on with the path of imports it has come by, and Vite takes a
 * module on the path that is still loading for a circular import and hands it over half done. In the
 * new list it is another request's module: the app's entry then ran before `createStartHandler` was
 * there, and Vite keeps a module's failure, so every request failed until the next change (T2377).
 * So a load from before starts a path of its own in the new list. Vite's own fixes (its #22369 and
 * #23009) leave out a list that was emptied.
 */
export function freshPaths(server: Pick<DevServer, "environments">) {
  for (const [name, environment] of Object.entries(server.environments ?? {})) {
    const runner = browser(name, environment) ? undefined : environment.runner;
    const load = runner?.cachedRequest?.bind(runner);
    if (!runner || !load) continue;
    const modules = runner.evaluatedModules;
    const clear = modules.clear.bind(modules);
    let round = 0;
    modules.clear = () => {
      round++;
      clear();
    };
    runner.cachedRequest = (url, module, path = [], metadata) => {
      const start = `request ${round}`;
      const loading = load(url, module, path[0] === start ? path : [start], metadata);
      // Noted as if a module had imported this one; Vite finds a server's entries by having none.
      module.importers.delete(start);
      return loading;
    };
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
