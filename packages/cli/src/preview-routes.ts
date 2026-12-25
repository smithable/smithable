// The browser's copy of the route tree (src/routeTree.gen.ts) is never read from disk: the router's
// dev plugin builds it from the list of route files it found last. A look at them fails when a file
// goes while it runs, and the file events that came meanwhile are dropped with it, so the list kept
// is the old one: it names files that are gone, and the page's script answers 500 until another
// route file changes (a hosted app that came in under a running preview, 2026-12-25, T5409).
// Once the route files have been still for a moment, the plugin is asked to look again.
import { join, resolve, sep } from "node:path";
import type { DevServer } from "./preview-reload.js";

/** The router's plugin that lists the route files, by its name in the dev server. */
const LISTS_ROUTES = "tanstack:router-generator";
const STILL = 300;

type Look = (id: string, change: { event: "create" }) => Promise<void> | void;
/** A plugin's hook, alone or with its order beside it. */
type Hook = Look | { handler: Look } | undefined;

/** Watches the route files; gives what looks again at once, for whoever waits for a change to settle. */
export function keepRoutesListed(server: DevServer, dir: string): () => Promise<void> {
  const routes = join(dir, "src", "routes");
  const tree = join(dir, "src", "routeTree.gen.ts");
  const hook = server.config?.plugins?.find((p) => p.name === LISTS_ROUTES)?.watchChange as Hook;
  const look = typeof hook === "function" ? hook : hook?.handler;
  let moved = false;
  let timer: NodeJS.Timeout | undefined;
  const again = async () => {
    clearTimeout(timer);
    if (!moved || !look) return;
    moved = false;
    // Twice: the first may join a look that is under way, and fail with it. The plugin logs a look
    // that failed; one that says so instead must not stop the preview, or who waits for it.
    for (let i = 0; i < 2; i++)
      try {
        await look.call({}, join(routes, "__root.tsx"), { event: "create" });
      } catch (error) {
        console.error(error);
      }
    const graph = server.environments?.client?.moduleGraph;
    for (const module of graph?.getModulesByFile(tree.split(sep).join("/")) ?? [])
      graph?.invalidateModule(module);
  };
  for (const event of ["add", "unlink"])
    server.watcher.on(event, (file: string) => {
      if (!resolve(dir, file).startsWith(`${routes}${sep}`)) return;
      moved = true;
      clearTimeout(timer);
      timer = setTimeout(() => void again(), STILL);
      timer.unref();
    });
  return again;
}
