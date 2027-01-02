import {
  type Allowed,
  actionAccess,
  askedOf,
  asksWith,
  assistantOffer,
  isFiles,
  isPictures,
  isUpload,
  kebab,
  type ModelIR,
  modelAccess,
  pageAccess,
  readAccess,
  roleMay,
  sha256Hex,
} from "@smithable/core";
import { actionNames } from "../actions.js";
import { apiParts } from "../api/parts.js";
import {
  bookedName,
  cancelNames,
  reserveNames,
  savedToggle,
  timesName,
  trashNames,
} from "../data/server-names.js";
import { importNames } from "../import-module.js";
import { byComponent, inAddress } from "../pages/asked.js";
import { customPageSource } from "../pages/custom.js";
import { changesOwnName } from "../people-names.js";
import { type GenContext, type GeneratedFile, names } from "../shared.js";
import { generated } from "./file.js";
import { importedPath, localImports } from "./imports.js";

interface Answer {
  name: string;
  kind: "page" | "function" | "api" | "incoming" | "file" | "sign-in";
  source: string;
  path: string;
  methods: string[];
  access: Allowed;
  /** What the page can be asked in its address, by name (a page or section of your own). */
  input?: Record<string, string>;
  /** What only the component of a page or section of your own gives, when it reads again. */
  componentInput?: Record<string, string>;
  /** The route file's own name for it, as the framework's route tree has it. */
  route?: string;
  file?: string;
  handler?: string;
  development?: boolean;
}

interface Answers {
  entries: Answer[];
  hooks: string[];
}

const everyone: Allowed = { public: true, roles: [], owner: false };
const roles = (...names: string[]): Allowed => ({ public: false, roles: names, owner: false });
const admin = roles("admin");

function modelFunctions(model: ModelIR, { ir, auth, t }: GenContext) {
  const n = names(model, t);
  const a = modelAccess(model, auth);
  const read = readAccess(model, ir.models, auth);
  const reserve = reserveNames(model);
  const per = model.fields.find((f) => f.name === model.capacity?.per)?.type;
  const parent = per?.kind === "relation" && ir.models.find((m) => m.name === per.model);
  const change = {
    ...a.write,
    public: a.create.public,
    roles: [...new Set([...a.create.roles, ...a.write.roles])],
  };
  const result = new Map<string, Allowed>();
  const add = (access: Allowed, ...handlers: string[]) => {
    for (const handler of handlers) result.set(handler, access);
  };
  add(read, n.list, n.get, n.options);
  add(a.create, n.create, reserve.book);
  // importRows needs a viewer even when the ordinary form accepts a visitor's record.
  add(a.create.public ? roles(...auth.roles.map((r) => r.name)) : a.create, importNames(model).run);
  add(a.write, n.update);
  add(roles(...a.write.roles), n.ownerOptions, n.userOptions, n.windowOptions);
  add(change, timesName(model), bookedName(model));
  add(
    a.delete,
    n.remove,
    n.removeMany,
    n.cleared,
    ...Object.values(trashNames(model)),
    importNames(model).undo,
  );
  add(parent ? readAccess(parent, ir.models, auth) : read, reserve.places);
  add(
    roles(...auth.roles.map((r) => r.name)),
    savedToggle(model),
    ...Object.values(cancelNames(model)),
  );
  return result;
}

// Start registers every function in a module reached by the pages. A module only used
// in a server handler (for instance an API import) gives the browser no function.
function pageModules(files: GeneratedFile[], { ir, options }: GenContext): Set<string> {
  const sources = files.filter(
    (f) =>
      (f.zone === "kit" || f.zone === "generated") &&
      f.path.startsWith("src/") &&
      /\.tsx?$/.test(f.path) &&
      !f.path.endsWith(".server.ts"),
  );
  const modules = new Map(sources.map((f) => [f.path.replace(/\.tsx?$/, ""), f]));
  // Customize moves the generated view's imports into its own component. Follow the
  // adapter's original component, without treating project code as a declaration.
  for (const page of ir.pages) {
    if (!options.customPages?.includes(page.id)) continue;
    if (page.pattern.kind !== "crud" && page.pattern.kind !== "dashboard") continue;
    const path = `src/custom/pages/${page.id}`;
    modules.set(path, generated(`${path}.tsx`, customPageSource(ir, page.id, options)));
  }
  const queue = sources.filter((f) => f.path.startsWith("src/routes/") && f.path.endsWith(".tsx"));
  // A page or a section of one's own may start any custom action, shown on a page or not: which
  // ones is not in the spec, so all of them are, each with its own rule of who may run it.
  const own = ir.pages.some(
    (p) => p.pattern.kind === "custom" || p.sections.some((s) => s.component),
  );
  if (own || options.customPages?.length)
    for (const { name, custom } of ir.actions) {
      const module = custom && modules.get(`src/generated/actions/${kebab(name)}`);
      if (module) queue.push(module);
    }
  const seen = new Set<string>();
  for (const file of queue) {
    if (seen.has(file.path)) continue;
    seen.add(file.path);
    for (const name of localImports(file.content.replace(/^import type .*$/gm, ""))) {
      const target = modules.get(importedPath(file.path, name).replace(/\.[jt]sx?$/, ""));
      if (target && !seen.has(target.path)) queue.push(target);
    }
  }
  return seen;
}

/** Read the adapter's own declarations, before a project or a build can change their spelling. */
export function answerFiles(files: GeneratedFile[], ctx: GenContext): GeneratedFile[] {
  const { ir, auth, t } = ctx;
  const signed = roles(...auth.roles.map((r) => r.name));
  const payments = roles(...new Set(["admin", ...ir.payments.flatMap((p) => p.refund?.by ?? [])]));
  const ask = {
    ...roles(...signed.roles.filter((role) => asksWith(auth, { role }) !== "nothing")),
    public: asksWith(auth, "visitor") !== "nothing",
  };
  const api = apiParts(ir, auth, t);
  const entries: Answer[] = [];
  const hooks = files.some((f) => f.path === "src/generated/hooks.ts")
    ? ["afterCreate", "afterUpdate", "afterDelete", "daily"]
    : [];
  const add = (
    kind: Answer["kind"],
    name: string,
    source: string,
    path: string,
    methods: string[],
    access: Allowed,
    more?: Partial<Answer>,
  ) => {
    entries.push({ name: `${kind}:${name}`, kind, source, path, methods, access, ...more });
  };
  const reached = pageModules(files, ctx);
  const models = new Map(ir.models.map((m) => [kebab(m.name), m]));
  const actions = new Map(ir.actions.map((a) => [kebab(a.name), a]));

  for (const { path: file, content, zone } of files) {
    if (file.startsWith("public/"))
      add("file", file.slice(7), "kit", file.slice(6), ["GET", "HEAD"], everyone);
    if (
      !file.startsWith("src/") ||
      !/\.tsx?$/.test(file) ||
      (zone !== "generated" && zone !== "kit") ||
      file.startsWith("src/generated/plugins/")
    )
      continue;
    const route = file.startsWith("src/routes/");
    const address = route
      ? /^export const Route = createFileRoute\("([^"]+)"\)/m.exec(content)?.[1]
      : undefined;
    const path = address && (address.replace(/_\//g, "/").replace(/\/$/, "") || "/");
    if (!path && !content.includes(" = createServerFn(")) continue;
    const page = ctx.pageOf?.get(file);
    const action = actions.get(
      /^src\/(?:generated|routes(?:\/.*)?)\/actions\/([^/]+)\.tsx?$/.exec(file)?.[1] ?? "",
    );
    const model = models.get(/^src\/generated\/([^/.]+)(?:\.import)?\.ts$/.exec(file)?.[1] ?? "");
    const source = action
      ? `actions.${action.name}`
      : model
        ? `models.${model.name}`
        : page
          ? `pages.${page.id}`
          : "kit";
    const access = action
      ? actionAccess(action, auth, ir.models)
      : path === "/app-card" ||
          (page &&
            (path === `${page.route}/activity` ||
              (page.pattern.kind === "data" && path === `${page.route}/ask`)))
        ? admin
        : page
          ? pageAccess(page, auth)
          : path === "/payments"
            ? payments
            : path === "/api/live" || path === "/mcp"
              ? signed
              : everyone;

    if (path) {
      const before = entries.length;
      const methods = Array.from(
        (content.split("handlers: {")[1] ?? "").matchAll(
          /^[ \t]*(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS):\s/gm,
        ),
        (m) => m[1] as string,
      );
      if (path.startsWith("/files/")) {
        for (const m of ir.models)
          for (const field of m.fields.filter(isUpload)) {
            if (path.endsWith("/$n") && !(isFiles(field) || isPictures(field))) continue;
            const rule = modelAccess(m, auth);
            const at = path.replace("$model", kebab(m.name)).replace("$field", field.name);
            const upload = methods.includes("POST");
            add(
              "file",
              at,
              `models.${m.name}.fields.${field.name}`,
              at,
              methods,
              upload
                ? {
                    ...rule.create,
                    owner: rule.write.owner,
                    roles: [...new Set([...rule.create.roles, ...rule.write.roles])],
                  }
                : readAccess(m, ir.models, auth),
            );
          }
      } else if (path.startsWith("/api/v1/") && path !== "/api/v1/openapi.json") {
        const part = api.models.find((m) => path.split("/")[3]?.replace(/\.csv$/, "") === m.path);
        if (!part) {
          const people = signed.roles.filter((role) =>
            assistantOffer(ir, auth, { role }, { scope: "api" }).tools.some(
              (tool) => tool.name === "people",
            ),
          );
          add("api", path, "api", path, methods, roles(...people));
        } else if (path.endsWith("/$action")) {
          for (const a of [...api.actions, ...api.rowsActions]) {
            if (
              (a.custom ? a.rows.model : a.on) !== part.model.name ||
              path.includes("/$id/") !== (!a.custom && a.merge?.into !== "new")
            )
              continue;
            const key = `actions.${a.name}`;
            add("api", key, key, path.replace("$action", a.name), methods, {
              ...actionAccess(a, auth, ir.models),
              owner: false,
            });
          }
        } else {
          const m = part.model;
          const rules = modelAccess(m, auth);
          for (const method of methods) {
            const op =
              method === "GET"
                ? "read"
                : method === "DELETE" || path.endsWith("/restore")
                  ? "delete"
                  : method === "POST"
                    ? "create"
                    : "write";
            const rule = rules[op];
            const open = (op === "read" || op === "create") && api.visitors[op].includes(m.name);
            add("api", `${method} ${path}`, `models.${m.name}`, path, [method], {
              ...rule,
              public: open,
              owner: false,
            });
          }
        }
      } else if (path.startsWith("/incoming/")) {
        const name = path.slice("/incoming/".length);
        add(
          "incoming",
          name,
          ir.incoming.some((i) => i.name === name) ? `incoming.${name}` : "kit",
          path,
          methods,
          everyone,
        );
      } else {
        const dev = path.startsWith("/_dev/");
        const kind =
          path === "/sign-in" || path === "/api/auth/$"
            ? "sign-in"
            : !methods.length
              ? "page"
              : path.endsWith(".png") || path.endsWith("/file/$id")
                ? "file"
                : "api";
        const key = page
          ? page.id +
            (page.route === path ? "" : path.slice(page.route === "/" ? 0 : page.route.length))
          : path;
        const asked = page && page.route === path ? askedOf(page) : [];
        const kinds = (of: typeof asked) =>
          Object.fromEntries(
            of.map(({ name, type }) => [
              name,
              type.kind === "choice"
                ? type.values.join(" | ")
                : type.kind === "scalar"
                  ? type.name
                  : "",
            ]),
          );
        const own = byComponent(asked);
        const input = asked.length
          ? {
              ...(own.length < asked.length ? { input: kinds(inAddress(asked)) } : {}),
              ...(own.length ? { componentInput: kinds(own) } : {}),
            }
          : undefined;
        add(
          kind,
          key,
          source,
          path,
          path === "/mcp" ? ["POST"] : methods.length ? methods : ["GET", "HEAD"],
          access,
          dev ? { development: true } : input,
        );
        if (page && access.public)
          for (const language of ctx.options.content?.languages ?? [])
            add(
              kind,
              `${key}@${language}`,
              source,
              `/${language}${path === "/" ? "" : path}`,
              ["GET", "HEAD"],
              access,
              input,
            );
      }
      for (const entry of entries.slice(before)) entry.route = address as string;
    }

    if (!reached.has(file) || !content.includes(" = createServerFn(")) continue;
    const rules = model && modelFunctions(model, ctx);
    for (const match of content.matchAll(
      /^(?:export )?const (\w+) = createServerFn\((\{ method: "POST" \})?\)/gm,
    )) {
      const handler = match[1] as string;
      const module = file.slice(4).replace(/\.tsx?$/, "");
      const local = page
        ? file
            .slice(`src/routes${page.route === "/" ? "" : page.route}/`.length)
            .replace(/\.tsx?$/, "")
        : "";
      const key =
        action && handler === actionNames(action).call
          ? source
          : source === "kit"
            ? `${module}.${handler}`
            : `${source}.${local && local !== "index" ? `${local}.` : ""}${handler}`;
      const rule =
        rules?.get(handler) ??
        (handler === "askApp" || handler === "confirmApp"
          ? ask
          : handler === "appCard" ||
              handler === "makeApiKey" ||
              handler === "revokeApiKey" ||
              // An administrator's, also where another role has the users page.
              (handler === "rename" && page?.pattern.kind === "users") ||
              handler === "getHistory"
            ? admin
            : handler === "saveMyName"
              ? changesOwnName(auth)
                ? signed
                : admin
              : handler === "listPayments" || handler === "refundPayment"
                ? payments
                : !route && !action && file !== "src/generated/payments.ts"
                  ? signed
                  : access);
      const id = sha256Hex(`function:${key}`);
      add("function", key, source, `/_serverFn/${id}`, [match[2] ? "POST" : "GET"], rule, {
        file,
        handler,
        ...(handler === "devSignIn" && { development: true }),
      });
    }
  }
  for (const folder of ["assets", "images", "media", "uploads"])
    add("file", `${folder}/$`, "kit", `/${folder}/$`, ["GET", "HEAD"], everyone);
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const rows = entries.map((entry) => JSON.stringify(entry)).join(",\n    ");
  const json = `{\n  "entries": [\n    ${rows}\n  ],\n  "hooks": ${JSON.stringify(hooks)}\n}`;
  return [
    generated(".smithable/answers.json", `${json}\n`),
    generated("src/generated/app.answers.json", `${json}\n`),
  ];
}

export function explainAnswers(files: GeneratedFile[], auth: GenContext["auth"]): string {
  const json = files.find((f) => f.path === ".smithable/answers.json");
  if (!json) throw new Error("Missing generated answers");
  const { entries, hooks }: Answers = JSON.parse(json.content);
  const lines = ["What the app answers (record and request checks still apply)"];
  for (const role of [undefined, ...auth.roles.map((r) => r.name)]) {
    lines.push(role ? `Role ${role}` : "Visitors");
    for (const entry of entries) {
      if (!(role ? roleMay(entry.access, role) : entry.access.public)) continue;
      lines.push(
        "  " +
          entry.name +
          "  " +
          entry.methods.join(", ") +
          " " +
          entry.path +
          "  (" +
          entry.source +
          ")" +
          (entry.development ? " [development]" : ""),
      );
    }
  }
  if (hooks.length)
    lines.push(`Code that runs in src/custom/hooks.ts (hook points)  ${hooks.join(", ")}`);
  return lines.join("\n");
}
