import {
  type AuthIR,
  type FieldIR,
  formForVisitors,
  type ModelIR,
  modelAccess,
  type PageIR,
  pageAccess,
  type SpecIR,
  type UxIR,
} from "@smithable/core";
import { payToCreate } from "../../payments.js";
import {
  addressOwnedForm,
  dataKey,
  doorTo,
  fieldOrder,
  guard,
  HEADER,
  hasChoices,
  join,
  literal,
  names,
  optionsFor,
  parentRefs,
  severalPages,
  type Texts,
} from "../../shared.js";
import { calendarStarts } from "../calendar.js";

/**
 * The New page's beforeLoad: the page's rule, then the right to add, the one the list shows its New
 * button by (T3768), so nobody fills in a form that is refused when sent. Only the page's rule where
 * everyone who may open the page may add.
 */
function newGuard(page: PageIR, model: ModelIR, auth?: AuthIR): string {
  const rule = `pageAccess[${JSON.stringify(page.id)}]`;
  if (!auth) return guard(rule);
  const { public: anyone, roles, owner } = modelAccess(model, auth).create;
  const opens = pageAccess(page, auth);
  if (anyone || (!opens.public && opens.roles.every((r) => roles.includes(r)))) return guard(rule);
  return `  // The page's rule, then who may add: the list shows its New button by the same one.
  beforeLoad: ({ context, location }) => {
    guardPage(${rule}, context.viewer, location.href);
    guardPage(${literal({ public: false, roles, owner })}, context.viewer, location.href);
  },
`;
}

export function newRoute(
  page: PageIR,
  model: ModelIR,
  t: Texts,
  ir: SpecIR,
  ux: UxIR,
  auth?: AuthIR,
): string {
  const n = names(model, t);
  const order = fieldOrder(page, model, ux, t);
  const component = `New${model.name}Page`;
  const parents = parentRefs(model, ir);
  const options =
    hasChoices(model) || model.window || (auth && addressOwnedForm(model, auth))
      ? optionsFor(model, t, ir, auth, (ref) =>
          parents.some(({ field }) => field === ref) ? `deps.${ref.name}` : undefined,
        )
      : undefined;
  // A model on a calendar: the new form can start at the hour chosen there (?startsAt=…).
  // Two calendars may place it by different dates: the form takes the one it is opened with.
  const starts = calendarStarts(model, ir).map(({ name, type }) => ({
    name,
    timed: type.kind === "scalar" && type.name === "datetime",
  }));
  const timed = starts.some((start) => start.timed);
  // Opened from a record's related list ("Add line" on an invoice): the reference to that record
  // is filled in and fixed (?invoice=12), and the form goes back to it.
  // Back to the parent on a page the viewer may open: of several, the one the form was opened from.
  const parentOf = (field: FieldIR) => (field.type as { model: string }).model;
  const doorOf = (field: FieldIR) => doorTo(parentOf(field), ir, auth, page);
  const onSeveral = (field: FieldIR) => severalPages(parentOf(field), ir, auth);
  const asked = parents.filter(({ field }) => doorOf(field) === "asked" || onSeveral(field));
  const from = parents.some(({ field }) => onSeveral(field));
  const searched = [
    ...starts.map(({ name }) => `${name}: text(s.${name}, 40)`),
    ...parents.map(({ field }) => `${field.name}: count(s.${field.name})`),
    ...(from ? ["_from: text(s._from)"] : []),
  ];
  const presets = [
    ...starts.map(
      ({ name, timed }) =>
        `...(search.${name} ? { ${name}: ${timed ? `instantOf(search.${name}, shownZone(app.timeZone))` : `search.${name}`} } : {})`,
    ),
    ...parents.map(
      ({ field }) => `...(search.${field.name} ? { ${dataKey(field)}: search.${field.name} } : {})`,
    ),
  ];
  const preset = presets.length ? `\n        preset={{ ${presets.join(", ")} }}` : "";
  const fixed = parents.length
    ? `\n        fixed={[${parents.map(({ field }) => `...(search.${field.name} ? [${JSON.stringify(dataKey(field))}] : [])`).join(", ")}]}`
    : "";
  const parentAt = (field: FieldIR) => `${field.name}Page`;
  const back = parents
    .filter((p) => asked.includes(p) || doorOf(p.field))
    .reduceRight(
      (otherwise, { field, route }) =>
        asked.some((p) => p.field === field)
          ? `search.${field.name} && ${parentAt(field)} ? navigate({ href: \`\${${parentAt(field)}}\${search.${field.name}}\` }) : ${otherwise}`
          : `search.${field.name} ? navigate({ to: ${JSON.stringify(join(route, "$id"))}, params: { id: String(search.${field.name}) } }) : ${otherwise}`,
      `navigate({ to: ${JSON.stringify(page.route)} })`,
    );
  // An article's address, when left empty, is made from its title (docs/design/articles.md).
  const articles = ir.pages.find(
    (p) => p.pattern.kind === "articles" && p.pattern.model === model.name && p.pattern.address,
  )?.pattern as { address: string; title: string } | undefined;
  const sent = articles
    ? `{ ...values, ${articles.address}: values.${articles.address} || addressFrom(values.${articles.title}) }`
    : "values";
  const create = payToCreate(ir, model)
    ? // Paid to be created (payments.md §4.1): on to the provider's page.
      `const made = await ${n.create}({ data: ${sent}, headers: once });
          if (made.pay) return window.location.assign(made.pay);`
    : `await ${n.create}({ data: ${sent}, headers: once });`;
  // A visitor may not read what they sent: thanked for here, not led to a list that is not theirs.
  const thanked = auth !== undefined && formForVisitors(page, auth);
  // Visitors fill it in about themselves; whoever signs in may be adding someone else.
  const visitors =
    auth !== undefined && pageAccess(page, auth).public && modelAccess(model, auth).create.public;
  return `${HEADER}import { createFileRoute, useNavigate } from "@tanstack/react-router";${thanked ? '\nimport { useState } from "react";' : ""}
import { app } from "#/generated/app";
import { ${asked.length ? "pageAccess, pageFor" : "pageAccess"} } from "#/generated/pages";
import { ${n.create}, ${n.ui} } from "${n.module}";
import { ${n.schema} } from "${n.module}.schema";
${options ? `${options.imports.join("\n")}\n` : ""}import { guardPage } from "#/kit/page-guard";
import { PageHeader } from "#/kit/AppShell";
import { ModelForm } from "#/kit/ModelForm";
import { w } from "#/kit/words";
${timed ? 'import { shownZone } from "#/kit/time-text";\nimport { instantOf } from "#/kit/zoned";\n' : ""}${searched.length ? `import { ${[...(parents.length ? ["count"] : []), "optional", "type Search", ...(starts.length || from ? ["text"] : [])].join(", ")} } from "#/kit/params";\n` : ""}
export const Route = createFileRoute(${JSON.stringify(join(page.route, "new"))})({
${newGuard(page, model, auth)}  head: () => pageHead(${JSON.stringify(page.id)}, w.newOne(${JSON.stringify(n.label.toLowerCase())})),
${searched.length ? `  validateSearch: (s: Search) => optional({ ${searched.join(", ")} }),\n` : ""}${options ? `${parents.length ? `  loaderDeps: ({ search }) => ({ ${parents.map(({ field }) => `${field.name}: search.${field.name}`).join(", ")} }),\n` : ""}  loader: async (${parents.length ? "{ deps }" : ""}) => ({ options: ${options.expr} }),\n` : ""}  component: ${component},
});

function ${component}() {
${options ? "  const { options } = Route.useLoaderData();\n" : ""}${searched.length ? "  const search = Route.useSearch();\n" : ""}  const navigate = useNavigate();
${asked.length ? "  const { viewer } = Route.useRouteContext();\n" : ""}${asked.map(({ field }) => `  const ${parentAt(field)} = pageFor(${JSON.stringify(parentOf(field))}, viewer${onSeveral(field) ? ", search._from" : ""});\n`).join("")}  const back = () => ${back};
${visitors && !asked.length ? "  const { viewer } = Route.useRouteContext();\n" : ""}${
  thanked
    ? `  const [sent, setSent] = useState(false);
  if (sent)
    return (
      <>
        <PageHeader title={w.newOne(${JSON.stringify(n.label.toLowerCase())})} />
        <p ref={(thanks) => thanks?.focus()} tabIndex={-1} role="status" className="text-lg outline-none">
          {w.thankYou}
        </p>
      </>
    );
`
    : ""
}  return (
    <>
      <PageHeader title={w.newOne(${JSON.stringify(n.label.toLowerCase())})} />
      <ModelForm
        ui={${n.ui}}
        app={app}
        schema={${n.schema}}${order}${preset}${fixed}
${options ? `        ${options.prop}\n` : ""}        submitLabel={w.createOne(${JSON.stringify(n.label.toLowerCase())})}${visitors ? "\n        ownDetails={!viewer}" : ""}
        onSubmit={async (values, once) => {
          ${create}
          ${
            thanked
              ? `if (viewer) await back();
          else setSent(true);`
              : "await back();"
          }
        }}
        onCancel={${thanked ? "viewer ? back : undefined" : "back"}}
      />
    </>
  );
}
${
  articles
    ? `
/** An address from a title: lowercase letters, digits and dashes ("Hello, World!" → hello-world). */
function addressFrom(title: unknown): string {
  return String(title ?? "")
    .normalize("NFD")
    .replace(/[\\u0300-\\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
}
`
    : ""
}`;
}
