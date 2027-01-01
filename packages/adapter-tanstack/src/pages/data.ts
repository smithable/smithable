// A data page (`data: all` or a list of models): an administrator's view of the app's records.
// The overview lists each model with how many records the viewer may read; each model's list,
// new and record routes are the crud page's generators, drawn inside the data page (Within), so
// every read and write goes through the model's data functions and their access rules.

import {
  type AssistantCaller,
  assistantOffer,
  humanize,
  kebab,
  type PageIR,
  type PatternOf,
  pascal,
  plural,
  searchableFields,
  titleField,
} from "@smithable/core";
import { hasSignIn, roleLabels } from "../auth.js";
import { importModels, importNames } from "../import-module.js";
import { hasKeys } from "../keys.js";
import { nameColumns, nameFunction } from "../names.js";
import { mailsItself, outgoingOf } from "../outgoing.js";
import {
  activityRule,
  attr,
  code,
  composedName,
  dataRoute,
  type GenContext,
  Getter,
  guard,
  HEADER,
  indexPath,
  literal,
  modelNamed,
  names,
  SCHEMA_IMPORT,
  type Within,
} from "../shared.js";
import { hasTimerSteps } from "../timer-steps.js";
import { listRoute } from "./list.js";
import { detailRoute, newRoute } from "./record.js";

export function dataRoutes(
  page: PageIR & { pattern: PatternOf<"data"> },
  { ir, t, ux, auth, options }: GenContext,
): Record<string, string> {
  const within: Within = { base: page.route, models: page.pattern.models };
  const activity = hasSignIn(auth);
  const inspector = hasInspector({ ir, auth });
  const files: Record<string, string> = {
    "index.tsx": overviewRoute(page, within, { ir, t }, activity, inspector),
    ...(activity ? { "activity.tsx": activityRoute(page, { ir }) } : {}),
    ...(inspector ? { "ask.tsx": askRoute(page, { ir, auth, options }) } : {}),
  };
  for (const name of page.pattern.models) {
    const model = modelNamed(ir, name);
    const search = searchableFields(model);
    // The model's crud routes, guarded by the data page's rule (its id) and at its route.
    const inside: PageIR = {
      id: page.id,
      route: dataRoute(within, name),
      pattern: { kind: "crud", model: name },
      sections: [{ name: "crud", kind: "crud", own: true, model: name }],
      ...(search.length ? { search } : {}),
    };
    const folder = kebab(plural(name));
    files[`${folder}/index.tsx`] = listRoute(inside, model, t, ir, false, ux, within);
    files[`${folder}/new.tsx`] = newRoute(inside, model, t, ir, ux, auth);
    files[`${folder}/$id.tsx`] = detailRoute(inside, model, t, ir, ux, within);
  }
  return files;
}

/** The overview: each model, how many of its records the viewer may read, and a link. */
function overviewRoute(
  page: PageIR,
  within: Within,
  { ir, t }: Pick<GenContext, "ir" | "t">,
  activity: boolean,
  inspector: boolean,
): string {
  const component = `${pascal(page.id)}Page`;
  const models = within.models.map((name) => {
    const n = names(modelNamed(ir, name), t);
    return { key: kebab(plural(name)), n, to: dataRoute(within, name) };
  });
  return `${HEADER}import { createFileRoute, Link } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { pageAccess } from "#/generated/pages";
${models.map(({ n }) => `import { ${n.data} } from "${n.module}.server";\nimport { ${n.ui} } from "${n.module}";`).join("\n")}
import { guardPage } from "#/kit/page-guard";
import { PageHeader } from "#/kit/AppShell";
import { w } from "#/kit/words";
import { currentViewer } from "#/lib/viewer.server";

/**
 * How many records of each model the viewer may read (null where they may read none), and,
 * when a hosting service runs the app, its page for restoring data to an earlier time.
 */
const getCounts = createServerFn().handler(async () => {
  const viewer = await currentViewer();
  return {
    counts: {
${models.map(({ key, n }) => `      ${JSON.stringify(key)}: ${n.data}.count(viewer),`).join("\n")}
    },
    restore: process.env.HOST_PAGE_URL ? \`\${process.env.HOST_PAGE_URL}/data\` : undefined,${activity || inspector ? '\n    admin: viewer?.role === "admin",' : ""}
  };
});

const MODELS = ${literal(models.map(({ key, n, to }) => ({ key, label: code(`${n.ui}.pluralLabel`), to })))} as const;

export const Route = createFileRoute(${JSON.stringify(indexPath(page.route))})({
${guard(`pageAccess[${JSON.stringify(page.id)}]`)}${t.head(page)}  loader: () => getCounts(),
  component: ${component},
});

function ${component}() {
  const { counts, restore${activity || inspector ? ", admin" : ""} } = Route.useLoaderData();
  return (
    <>
      <PageHeader
        page=${attr(page.id)}
        ${t.pageHeader(page.id)}
        actions={
          <>
${
  activity
    ? `            {admin && <Link to=${attr(`${page.route}/activity`.replace("//", "/"))} className="text-sm font-medium text-primary-text">{w.activity}</Link>}
`
    : ""
}${
  inspector
    ? `            {admin && <Link to=${attr(`${page.route}/ask`.replace("//", "/"))} className="text-sm font-medium text-primary-text">{w.ask}</Link>}
`
    : ""
}            {restore && <a href={restore} className="text-sm font-medium text-primary-text">{w.restoreData}</a>}
          </>
        }
      />
      <ul className="divide-y divide-divider rounded-lg border border-border bg-card">
        {MODELS.filter((m) => counts[m.key] !== null).map((m) => (
          <li key={m.key}>
            <Link to={m.to} className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-muted">
              <span className="font-medium">{m.label}</span>
              <span className="text-muted-foreground tabular-nums">{counts[m.key]}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
`;
}

/**
 * Whether the data page has the administrator's inspector (docs/design/assistant.md §4): when the
 * app offers tools to assistants, it shows what each role's key would get.
 */
export function hasInspector({ ir, auth }: Pick<GenContext, "ir" | "auth">): boolean {
  return hasKeys(ir, auth) && Boolean(auth.api?.assistants);
}

/**
 * The inspector: a question asked as one of the app's roles (what that role's key would get) or
 * as a visitor, answered by the wording rules or the host's model through the app's own tools.
 * Administrators only; the question's text is not kept.
 */
function askRoute(
  page: PageIR,
  { ir, auth, options }: Pick<GenContext, "ir" | "auth" | "options">,
): string {
  const route = `${page.route}/ask`.replace("//", "/");
  const callers: AssistantCaller[] = [...auth.roles.map((r) => ({ role: r.name })), "visitor"];
  const key = (c: AssistantCaller) => (c === "visitor" ? "visitor" : c.role);
  const kinds = Object.fromEntries(
    callers.map((c) => [
      key(c),
      // Only what the rules read.
      assistantOffer(ir, auth, c, { scope: "api", content: options.content }).kinds.map((k) => ({
        model: k.model,
        label: k.label,
        pluralLabel: k.pluralLabel,
        fields: k.fields,
        filters: k.filters,
        numbers: k.numbers,
        by: k.by,
      })),
    ]),
  );
  const labels = roleLabels(auth);
  const roles = callers.map((c) => ({
    value: key(c),
    label: c === "visitor" ? new Getter("w.visitorNoKey") : (labels[c.role] ?? c.role),
  }));
  return `${HEADER}import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { callTool, offerFor } from "#/generated/mcp.server";
import { pageAccess } from "#/generated/pages";
import { AccessDenied, type Viewer } from "#/kit/access";
import { guardPage } from "#/kit/page-guard";
import { PageHeader } from "#/kit/AppShell";
import type { AskKind } from "#/kit/ask";
import { answer, hostModel } from "#/kit/assistant.server";
import { Inspector } from "#/kit/Inspector";
import { w } from "#/kit/words";
import { currentViewer } from "#/lib/viewer.server";

/** Each caller's kinds of record in the words people use, for the wording rules. */
const KINDS: Record<string, AskKind[]> = ${JSON.stringify(kinds)};

const ROLES = ${literal(roles)};

/** A question answered as the role chosen, as its key would be (administrators only). */
const askAs = createServerFn({ method: "POST" })
  .validator(z.object({ question: z.string().trim().min(1).max(500), role: z.string() }))
  .handler(async ({ data }) => {
    const me = await currentViewer();
    if (me?.role !== "admin") throw new AccessDenied(me !== null);
    if (!Object.hasOwn(KINDS, data.role)) throw new AccessDenied(true);
    // As a key of that role would be (a key's id): it owns nothing, so "mine" is nobody's.
    const viewer: Viewer | null =
      data.role === "visitor" ? null : { id: \`key:inspector:\${me.id}\`, name: me.name, email: "", role: data.role };
    return answer(data.question, {
      offer: offerFor(viewer),
      kinds: KINDS[data.role],
      call: (tool, args) => callTool(viewer, tool, args),
      model: hostModel(me.id),
    });
  });

/** The page is the administrator's alone, whoever else may open the data page. */
const adminOnly = createServerFn().handler(async () => {
  const me = await currentViewer();
  if (me?.role !== "admin") throw new AccessDenied(me !== null);
  return null;
});

export const Route = createFileRoute(${JSON.stringify(route)})({
${guard(`pageAccess[${JSON.stringify(page.id)}]`)}  loader: () => adminOnly(),
  component: AskPage,
});

function AskPage() {
  return (
    <>
      <PageHeader page=${attr(page.id)} title={w.askTheApp} />
      <p className="mb-4 max-w-prose text-sm text-muted-foreground">
        {w.askAsRoleLead}
      </p>
      <Inspector roles={ROLES} ask={(question, role) => askAs({ data: { question, role } })} />
    </>
  );
}
`;
}

/**
 * The audit log for administrators (docs/design/logging.md §3.3): who did what to which record
 * and when, newest first, filtered from the address; a record by its title now, a deleted one or
 * a removed user by their id, with Forget in the log on their lines.
 */
export function activityRoute(page: PageIR, { ir }: Pick<GenContext, "ir">): string {
  const route = `${page.route}/activity`.replace("//", "/");
  const steps = hasTimerSteps(ir);
  const mails = outgoingOf(ir).length > 0 || mailsItself(ir);
  // The targets outgoing calls go to: Activity filtered to one is its deliveries (integrations.md §4.1).
  const targets = [...new Set(outgoingOf(ir).flatMap((o) => (o.to === "mail" ? [] : [o.to])))];
  // The models a list page imports into (A 238): their imports can be undone from their line.
  const imports = importModels(ir);
  return `${HEADER}import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { and, desc, eq, gte, lt${targets.length ? ", sql" : ""} } from "drizzle-orm";
import { z } from "zod";
import { db } from "#/db";
import { auditLog } from "#/db/schema";
import { describeActivity, did, LABELS } from "#/generated/activity.server";
import { app } from "#/generated/app";
import { pageAccess } from "#/generated/pages";
import { AccessDenied${imports.length ? ", type Viewer" : ""} } from "#/kit/access";
import { guardPage } from "#/kit/page-guard";
import { ActivityLog } from "#/kit/ActivityLog";
import { PageHeader } from "#/kit/AppShell";
import { forgetInLog, markFailureSeen, pendingFailure } from "#/kit/audit.server";
import { count, optional, type Search, text } from "#/kit/params";
${steps ? 'import { continueTimer } from "#/generated/timers.server";\n' : ""}${mails ? `import { sendAgain${targets.length ? ", waitingCalls" : ""} } from "#/kit/outgoing.server";\n` : ""}${imports.map((m) => `import { ${importNames(m).canUndo}, ${importNames(m).undoRows} } from "${importNames(m).server}";\n`).join("")}import { getRequestHeaders } from "@tanstack/react-start/server";
import { writeAllowed } from "#/kit/limit";
import { w } from "#/kit/words";
import { currentViewer } from "#/lib/viewer.server";

/** The activity's filters, from the address. */
const filters = (s: Search) => optional({
  failures: s.failures === "yes" ? "yes" : undefined,
  who: text(s.who),
  model: text(s.model),
  record: count(s.record),
  action: text(s.action),
  from: text(s.from),
  to: text(s.to),${targets.length ? "\n  target: text(s.target)," : ""}
});

/** The newest lines that match, named for people (administrators only). */
const getActivity = createServerFn()
  .validator(filters)
  .handler(async ({ data }) => {
    const viewer = await currentViewer();
    if (viewer?.role !== "admin") throw new AccessDenied(viewer !== null);
    const day = 24 * 60 * 60 * 1000;
    const rows = db
      .select()
      .from(auditLog)
      .where(
        and(
          data.failures ? pendingFailure() : undefined,
          data.who ? eq(auditLog.who, data.who) : undefined,
          data.model ? eq(auditLog.model, data.model) : undefined,
          data.record ? eq(auditLog.recordId, data.record) : undefined,
          data.action ? eq(auditLog.action, data.action) : undefined,
          data.from ? gte(auditLog.at, new Date(data.from)) : undefined,
          data.to ? lt(auditLog.at, new Date(new Date(data.to).getTime() + day)) : undefined,${targets.length ? "\n          // A target's deliveries: the lines whose details name it.\n          data.target ? sql`json_extract(${auditLog.details}, '$.target') = ${data.target}` : undefined," : ""}
        ),
      )
      .orderBy(desc(auditLog.id))
      .limit(200)
      .all();
    const described = describeActivity(rows);
    const people = described.people;
    // Undo is offered here for models a list page imports into.${
      imports.length
        ? `
    const canUndo = new Map<string, (viewer: Viewer, importer: string | null) => boolean>([
${imports.map((m) => `      [${JSON.stringify(m.name)}, ${importNames(m).canUndo}],`).join("\n")}
    ]);
    const lines = described.lines.map(({ undo, ...line }) =>
      undo && canUndo.get(undo.model)?.(viewer, undo.who)
        ? { ...line, undo: { model: undo.model, id: undo.id } }
        : line,
    );`
        : "\n    const lines = described.lines.map(({ undo: _undo, ...line }) => line);"
    }
    const actions = db.selectDistinct({ name: auditLog.action }).from(auditLog).all().map(({ name }) => ({ name, label: did(name) })).sort((a, b) => a.label.localeCompare(b.label));
    // The models by label, for the filter (the labels live on the server with the lines).
    const models = Object.entries(LABELS).map(([name, label]) => ({ name, label }));
    return { lines, people, actions, models${targets.length ? ", waiting: data.target ? waitingCalls(data.target) : 0" : ""} };
  });

const markSeen = createServerFn({ method: "POST" })
  .validator(z.number().int().positive())
  .handler(async ({ data }) => {
    const viewer = await currentViewer();
    writeAllowed(viewer, getRequestHeaders());
    markFailureSeen(viewer, data);
  });

const forget = createServerFn({ method: "POST" })
  .validator(z.union([z.object({ model: z.string(), record: z.number().int() }), z.object({ user: z.string() })]))
  .handler(async ({ data }) => forgetInLog(await currentViewer(), data));
${
  mails
    ? `
const resend = createServerFn({ method: "POST" })
  .validator(z.union([z.object({ mail: z.number().int() }), z.object({ call: z.number().int() }), z.object({ sms: z.number().int() }), z.object({ push: z.number().int() })]))
  .handler(async ({ data }) => sendAgain(await currentViewer(), data));
`
    : ""
}
${
  steps
    ? `
const resumeStep = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.number().int().positive(), name: z.string(), started: z.string() }))
  .handler(async ({ data }) => {
    const viewer = await currentViewer();
    if (viewer?.role !== "admin") throw new AccessDenied(viewer !== null);
    writeAllowed(viewer, getRequestHeaders());
    continueTimer(data.id, data.name, data.started);
  });
`
    : ""
}
${
  imports.length
    ? `
/** Takes an import back from its line (A 238), within a day. */
const undoImport = createServerFn({ method: "POST" })
  .validator(z.object({ model: z.string(), id: z.number().int() }))
  .handler(async ({ data }) => {
    const viewer = await currentViewer();
    writeAllowed(viewer, getRequestHeaders());
    switch (data.model) {
${imports.map((m) => `      case ${JSON.stringify(m.name)}:\n        return ${importNames(m).undoRows}(viewer, data.id);`).join("\n")}
      default:
        throw new AccessDenied(viewer !== null);
    }
  });
`
    : ""
}export const Route = createFileRoute(${JSON.stringify(route)})({
${guard(activityRule(page))}  validateSearch: filters,
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => getActivity({ data: deps }),
  component: ActivityPage,
});

function ActivityPage() {
  const { lines, people, actions, models${targets.length ? ", waiting" : ""} } = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const router = useRouter();
  return (
    <>
      <PageHeader page=${attr(page.id)} title={w.activity} subtitle={w.activityLead} />
      <ActivityLog
        lines={lines}
        filters={search}
        people={people}
        models={models}
        actions={actions}${targets.length ? `\n        targets={${JSON.stringify(targets)}}\n        waiting={waiting}` : ""}
        app={app}
        onFilter={(next) => navigate({ to: ${JSON.stringify(route)}, search: next, replace: true, resetScroll: false })}
        onSeen={async (id) => {
          await markSeen({ data: id });
          await router.invalidate();
        }}
        onForget={async (target) => {
          await forget({ data: target });
          await router.invalidate();
        }}${
          steps
            ? `
        onResumeStep={async (step) => {
          await resumeStep({ data: step });
          await router.invalidate();
        }}`
            : ""
        }${
          imports.length
            ? `
        onUndoImport={async (line) => {
          const done = await undoImport({ data: line });
          await router.invalidate();
          return w.importUndone(done.undone, done.kept, done.blocked);
        }}`
            : ""
        }${
          mails
            ? `
        onResend={async (again) => {
          await resend({ data: again });
          await router.invalidate();
        }}`
            : ""
        }
      />
    </>
  );
}
`;
}

/**
 * The activity's lines as people read them (docs/design/admin.md): who by name, the record by its
 * title now or as it was deleted. The Activity page and a dashboard's latest changes (look-gap
 * §4) both describe their rows with it; each checks first that the viewer may read the activity.
 */
export function activityModule({ ir, t }: Pick<GenContext, "ir" | "t">, keys: boolean): string {
  const steps = hasTimerSteps(ir);
  const models = ir.models.map((model) => ({
    model,
    n: names(model, t),
    title: titleField(model),
  }));
  const mails = outgoingOf(ir).length > 0 || mailsItself(ir);
  // The actions the content file words; the others are their names in words.
  const labels = [...new Set(ir.actions.map((a) => a.name))].flatMap((name) => {
    const label = t.action({ name });
    if (label === humanize(name)) return [];
    return [
      `${JSON.stringify(name)}: ${t.translated ? `tx(${JSON.stringify(label)})` : JSON.stringify(label)}`,
    ];
  });
  // A model named by one column is read with a select; one named by parts, by its function.
  const plain = models.some(({ model }) => !composedName(model));
  return `${HEADER}${plain ? 'import { inArray } from "drizzle-orm";\n' : ""}import { db } from "#/db";
import { ${["auditLog", "user", ...(keys ? ["apiKey"] : [])].sort().join(", ")} } from "#/db/schema";
${plain ? `${SCHEMA_IMPORT}\n` : ""}${models.map(({ n }) => `import { ${n.ui} } from "${n.module}";\n`).join("")}${models
  .filter(({ model }) => composedName(model))
  .map(({ model, n }) => `import { ${nameFunction(model)} } from "${n.module}.name";\n`)
  .join(
    "",
  )}${steps ? 'import { canContinueTimer } from "#/generated/timers.server";\n' : ""}import { detailTexts, didText, fieldTexts, whoText } from "#/kit/format";
import { ${t.translated ? "tx, " : ""}w } from "#/kit/words";

/** Each model's label, for the filter and the lines. */
export const LABELS: Record<string, string> = ${literal(Object.fromEntries(models.map(({ model, n }) => [model.name, code(`${n.ui}.label`)])))};

/** Each model's fields, for the labels of those a line says were changed. */
const FIELDS: Record<string, { name: string; label: string }[]> = ${literal(Object.fromEntries(models.map(({ model, n }) => [model.name, code(`${n.ui}.fields`)])))};

/** What was done, as people read it: an action by its button's label, an event in the app's words. */
export const did = (action: string) => didText(action${labels.length ? `, { ${labels.join(", ")} }` : ""});

/** What took a record away: the line that says so offers to forget it, once it is gone for good. */
const GONE = ["deleted", "removed", "merged", "split undone"];

/** The rows of the activity log, described; the people, for the filter. */
export function describeActivity(rows: (typeof auditLog.$inferSelect)[]) {
  const people = db.select({ id: user.id, name: user.name }).from(user).orderBy(user.name).all();
  const named = new Map(people.map((p) => [p.id, p.name]));
  // A record by its title now; a deleted one keeps the title its delete line has, or its id.
${
  models.length
    ? `  const ids = (model: string) => [
    ...new Set(rows.filter((r) => r.model === model && r.recordId != null).map((r) => r.recordId as number)),
  ];
`
    : ""
}  const titles = new Map<string, Map<number, string>>([
${models
  .map(({ model, n, title }) =>
    // A name made of parts (record-names.md): read with what it needs, named by its function.
    composedName(model)
      ? `      [
      ${JSON.stringify(model.name)},
      new Map(
        db.query.${n.tableKey}
          .findMany({ where: (t, { inArray }) => inArray(t.id, ids(${JSON.stringify(model.name)})), ...${nameColumns(ir, model)} })
          .sync()
          .map((r) => [r.id, ${nameFunction(model)}(r)]),
      ),
    ],`
      : `      [
      ${JSON.stringify(model.name)},
      new Map(
        db
          .select({ id: ${n.table}.id, title: ${n.table}.${title} })
          .from(${n.table})
          .where(inArray(${n.table}.id, ids(${JSON.stringify(model.name)})))
          .all()
          .map((r) => [r.id, String(r.title ?? r.id)]),
      ),
    ],`,
  )
  .join("\n")}
  ]);
${
  keys
    ? `    // A key's lines name the key ("key:3" is the key made as "Uptime monitor").
  for (const k of db.select({ id: apiKey.id, name: apiKey.name }).from(apiKey).all())
    named.set(\`key:\${k.id}\`, w.keyNamed(k.name));
`
    : ""
}  const lines = rows.map((r) => {
    const label = r.model ? LABELS[r.model] : undefined;
    const now = r.model && r.recordId != null ? titles.get(r.model)?.get(r.recordId) : undefined;
    const gone = label && r.recordId != null && now === undefined;
    const removed = r.action === "user removed" ? String(r.details?.user ?? "") : "";${
      steps
        ? `
    const run = r.action === "timer stopped at a step" && Array.isArray(r.details?.ids)
      ? r.details.ids[0]
      : undefined;`
        : ""
    }
    return {
      id: r.id,
      at: r.at,
      who: whoText(r.who, named),
      action: did(r.action),
      record: now
        ? \`\${label} "\${now}"\`
        : gone
          ? r.title
            ? w.deletedNamed(label ?? "", r.title)
            : w.aDeletedOne(label ?? "", String(r.recordId))
          : undefined,
      fields: fieldTexts(r.fields, r.model ? FIELDS[r.model] : undefined),
      // As text: what touches security, by name and value.
      details: detailTexts(r.details, did, r.action),${
        steps
          ? `
      resumeStep:
        typeof run === "number" &&
        typeof r.details?.step === "string" &&
        typeof r.details.started === "string" &&
        canContinueTimer(run, r.details.step, r.details.started)
          ? { id: run, name: r.details.step, started: r.details.started }
          : undefined,`
          : ""
      }
      // An import less than a day old (A 238): its importer may take it back from here.
      undo: r.action === "imported" && r.model && Date.now() - r.at.getTime() < 24 * 60 * 60 * 1000 ? { model: r.model, id: r.id, who: r.who } : undefined,
      forget:
        gone && GONE.includes(r.action) && r.model
          ? { model: r.model, record: r.recordId as number }
          : removed && !named.has(removed)
            ? { user: removed }
            : undefined,${
              mails
                ? `
      // What was given up can be sent again; not a phone's code, which its person asks for anew.
      resend:
        r.action === "mail not sent" && typeof r.details?.mail === "number"
          ? { mail: r.details.mail }
          : r.action === "call not made" && typeof r.details?.call === "number"
            ? { call: r.details.call }
            : (r.action === "text not sent" || r.action === "text unknown") && typeof r.details?.sms === "number" && r.details.outgoing !== "phone code"
              ? { sms: r.details.sms }
              : r.action === "push not sent" && typeof r.details?.push === "number"
                ? { push: r.details.push }
                : undefined,`
                : ""
            }
    };
  });
  return { lines, people };
}
`;
}
