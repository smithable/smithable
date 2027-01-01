// Smithable app kit: the running app answers at what is on its own list, which is made from the
// spec (src/generated/app.answers.json), and at nothing else. The framework decides which route an
// address means, in every spelling; here a route answers only the methods it is listed with, and
// a server function only when it is listed.
import { appendFileSync, readFileSync, statSync } from "node:fs";
import type { AnyRoute } from "@tanstack/react-router";

interface Entry {
  kind: string;
  path: string;
  methods: string[];
  route?: string;
  file?: string;
  handler?: string;
}

interface Listed {
  routes: Map<string, Set<string>>;
  /** By the address of a build, and by file and name as the development server has them. */
  functions: Set<string>;
}

const FILE = "src/generated/app.answers.json";
const FUNCTIONS = "/_serverFn/";
/** The trial: what would be refused is written here, and let through where that can be done. */
const COUNT = process.env.LISTED_COUNT;
const letThrough = (answer: Response) => (COUNT ? undefined : answer);

export function listOf(entries: readonly Entry[]): Listed {
  const routes = new Map<string, Set<string>>();
  const functions = new Set<string>();
  for (const { kind, path, methods, route, file, handler } of entries) {
    if (route !== undefined) routes.set(route, new Set([...(routes.get(route) ?? []), ...methods]));
    if (kind === "function") functions.add(path.slice(FUNCTIONS.length)).add(`${file}#${handler}`);
  }
  return { routes, functions };
}

// A build has the list in it. The development server reads the file when it has changed, and goes
// on with the last one that was whole while the next is being written.
const built = import.meta.env.DEV
  ? undefined
  : listOf((await import("#/generated/app.answers.json")).default.entries);
let read: { at: number; list: Listed } | undefined;

function list(): Listed | undefined {
  if (built) return built;
  try {
    const at = statSync(FILE).mtimeMs;
    if (read?.at !== at)
      read = { at, list: listOf(JSON.parse(readFileSync(FILE, "utf8")).entries) };
  } catch {
    // Half written, or not there yet.
  }
  return read?.list;
}

const INSTEAD =
  "A page of your own is a page in smithable.yml with custom: Name, what it shows comes from its load, what changes something is an action, and a call from another service is an incoming entry.";

function refuse(what: string): Response {
  console.warn(`Not on the list of what the app answers: ${what}`);
  if (COUNT) appendFileSync(COUNT, `${what}\n`);
  return new Response(
    import.meta.env.DEV ? `The app's spec does not name ${what}. ${INSTEAD}` : "Not found",
    {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    },
  );
}

/** The answer to a call of a server function that is not listed; nothing for one that is. */
export function refusedCall(pathname: string): Response | undefined {
  const listed = list();
  if (!listed)
    return new Response("The app is being written. Load the page again in a moment.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Retry-After": "2" },
    });
  if (!pathname.startsWith(FUNCTIONS)) return undefined;
  const id = pathname.slice(FUNCTIONS.length).split("/")[0] as string;
  if (listed.functions.has(id)) return undefined;
  if (!import.meta.env.DEV) return letThrough(refuse(`a server function ${id}`));
  let name = id;
  try {
    const made = JSON.parse(Buffer.from(id, "base64url").toString("utf8"));
    const file = String(made.file).replace(/^\//, "").split("?")[0];
    name = `${file}#${String(made.export).replace(/_createServerFn_handler$/, "")}`;
  } catch {
    // Not a name the development server gives.
  }
  return listed.functions.has(name) ? undefined : letThrough(refuse(`the server function ${name}`));
}

type Handler = (ctx: { request: Request; next: () => unknown }) => unknown;
type Handlers = Record<string, unknown>;
/** What a route was before, since the development server uses one tree for many requests. */
const before = new WeakMap<AnyRoute, { children: AnyRoute[]; handlers: Handlers }>();

/** The server's route tree with each route held to the list. */
export function listedTree<T extends AnyRoute>(tree: T): T {
  const listed = list();
  if (listed) hold(tree, "", listed);
  return tree;
}

function hold(route: AnyRoute, id: string, listed: Listed): void {
  let was = before.get(route);
  if (!was) {
    const { handlers = {} } = route.options.server ?? {};
    was = {
      children: Object.values(route.children ?? {}) as AnyRoute[],
      handlers:
        typeof handlers === "function"
          ? handlers({ createHandlers: (made: Handlers) => made })
          : handlers,
    };
    before.set(route, was);
  }
  const name = (child: AnyRoute) => {
    const own: { id?: string; path?: string } = child.options;
    return id + (own.id ?? own.path ?? "");
  };
  const kept = was.children.filter(
    // A page that is not listed is as an address that is nothing: the app's own page says so.
    (child) => import.meta.env.DEV || !child.options.component || listed.routes.has(name(child)),
  );
  if (was.children.length) route.children = kept;
  for (const child of kept) hold(child, name(child), listed);
  if (!id) return;
  const methods = listed.routes.get(id);
  const page = Boolean(route.options.component) && methods;
  const other: Handler = ({ request, next }) =>
    page && (request.method === "GET" || request.method === "HEAD")
      ? next()
      : (letThrough(refuse(methods ? `${request.method} at ${id}` : `the route ${id}`)) ??
        (route.options.component ? next() : new Response("Not found", { status: 404 })));
  route.options.server = {
    ...route.options.server,
    handlers: {
      ...Object.fromEntries(
        Object.entries(was.handlers).filter(([method]) => methods?.has(method)),
      ),
      // The framework's last resort: every method the route has no handler for.
      ANY: other,
    },
  };
}
