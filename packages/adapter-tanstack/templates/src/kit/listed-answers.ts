// Smithable app kit: the build holds only the pages, addresses and server functions on the app's
// own list (src/generated/app.answers.json), which is made from the spec. Anything else stops it.
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { Plugin } from "vite";

interface Entry {
  kind: string;
  path: string;
  route?: string;
  file?: string;
  handler?: string;
}

interface Differences {
  /** In the build and not on the list: the build stops. */
  unlisted: string[];
  /** On the list and not in the build: nothing answers there, so it is only said. */
  unbuilt: string[];
}

/** Start's virtual resolver, read before bundling changes its imports and local names. */
export function compareFunctions(
  entries: readonly Entry[],
  source: string,
  root: string,
): Differences {
  const manifest = /const manifest = \{\n([\s\S]*?)\n\}/.exec(source)?.[1];
  if (manifest === undefined) throw new Error("Cannot read the server function manifest.");
  const missing = new Map<string, string>();
  for (const { kind, path, file, handler } of entries)
    if (kind === "function") missing.set(path.slice("/_serverFn/".length), `${file}: ${handler}`);
  const unlisted: string[] = [];
  const row =
    /'([^']+)': \{\s*functionName: '(\w+)',\s*importer: \(\) => import\(("(?:[^"\\]|\\.)*")\)\s*\}/g;
  const rest = manifest.replace(row, (entry, id: string, handler: string, module: string) => {
    let file: string;
    try {
      file = (JSON.parse(module) as string).split("?")[0] as string;
    } catch {
      return entry;
    }
    const at = relative(root, file).replaceAll("\\", "/");
    const name = `${at}: ${handler.replace(/_createServerFn_handler$/, "")}`;
    if (missing.get(id) === name) missing.delete(id);
    else unlisted.push(name);
    return "";
  });
  if (/[^,\s]/.test(rest)) throw new Error("Cannot read a server function entry.");
  return { unlisted, unbuilt: [...missing.values()] };
}

/** The framework writes the full name of every route file into its tree (src/routeTree.gen.ts). */
export function compareRoutes(entries: readonly Entry[], source: string): Differences {
  const tree = /^export interface FileRoutesById \{\n([\s\S]*?)^\}/m.exec(source)?.[1];
  if (tree === undefined) throw new Error("Cannot read the route tree.");
  const listed = new Set(entries.flatMap((entry) => entry.route ?? []));
  const missing = new Set(listed);
  const unlisted: string[] = [];
  const row = /^ {2}(?:'([^'\n]+)'|__root__): typeof \w+;?$/gm;
  const rest = tree.replace(row, (_, route?: string) => {
    if (route !== undefined && !listed.has(route)) unlisted.push(`route ${route}`);
    if (route !== undefined) missing.delete(route);
    return "";
  });
  if (rest.trim()) throw new Error("Cannot read an entry of the route tree.");
  return { unlisted, unbuilt: [...missing].map((route) => `route ${route}`) };
}

export function listedAnswers(root: string): Plugin {
  let entries: Entry[] = [];
  const compared = new Set<string>();
  return {
    name: "listed-answers",
    apply: "build",
    enforce: "pre",
    config() {
      // Importing the list would restart the development server on every route change.
      const path = join(root, "src/generated/app.answers.json");
      entries = JSON.parse(readFileSync(path, "utf8")).entries;
      compared.clear();
    },
    transform(code, id) {
      const routes = id.endsWith("/src/routeTree.gen.ts");
      if (!routes && !id.endsWith("tanstack-start-server-fn-resolver")) return;
      compared.add(routes ? "routes" : "functions");
      const { unlisted, unbuilt } = routes
        ? // The file itself: its types, which name the routes, are gone from `code` by now.
          compareRoutes(entries, readFileSync(id, "utf8"))
        : compareFunctions(entries, code, root);
      if (unbuilt.length) this.info(`Listed, and not in this build:\n${unbuilt.join("\n")}`);
      if (unlisted.length)
        this.error(
          `The app's spec does not name these, so the app is not built with them:\n${unlisted.join("\n")}\n` +
            "A page of your own is a page in smithable.yml with custom: Name. What it shows comes " +
            "from its load, what changes something is an action, and a call from another service " +
            "is an incoming entry. For an address the spec cannot name, smithable detach makes " +
            "this an ordinary project, without Smithable's updates.",
        );
    },
    buildApp: {
      order: "post",
      async handler() {
        if (compared.size < 2)
          throw new Error("The build was not compared with the list of what the app answers.");
      },
    },
  };
}
