import type { AuthIR, ModelIR, PageIR, SpecIR, UxIR } from "@smithable/core";
import { payToCreate } from "../../payments.js";
import {
  addressOwnedForm,
  dataKey,
  fieldOrder,
  guard,
  HEADER,
  hasChoices,
  join,
  names,
  optionsFor,
  parentRefs,
  type Texts,
} from "../../shared.js";
import { calendarStart } from "../calendar.js";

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
  const options =
    hasChoices(model) || model.window || (auth && addressOwnedForm(model, auth))
      ? optionsFor(model, t, ir, auth)
      : undefined;
  // A model on a calendar: the new form can start at the hour chosen there (?startsAt=…).
  const start = calendarStart(model, ir);
  const timed = start?.type.kind === "scalar" && start.type.name === "datetime";
  // Opened from a record's related list ("Add line" on an invoice): the reference to that record
  // is filled in and fixed (?invoice=12), and the form goes back to it.
  const parents = parentRefs(model, ir);
  const searched = [
    ...(start ? [`${start.name}: text(s.${start.name}, 40)`] : []),
    ...parents.map(({ field }) => `${field.name}: count(s.${field.name})`),
  ];
  const presets = [
    ...(start
      ? [
          `...(search.${start.name} ? { ${start.name}: ${timed ? `instantOf(search.${start.name}, app.timeZone)` : `search.${start.name}`} } : {})`,
        ]
      : []),
    ...parents.map(
      ({ field }) => `...(search.${field.name} ? { ${dataKey(field)}: search.${field.name} } : {})`,
    ),
  ];
  const preset = presets.length ? `\n        preset={{ ${presets.join(", ")} }}` : "";
  const fixed = parents.length
    ? `\n        fixed={[${parents.map(({ field }) => `...(search.${field.name} ? [${JSON.stringify(dataKey(field))}] : [])`).join(", ")}]}`
    : "";
  const back = parents.reduceRight(
    (otherwise, { field, route }) =>
      `search.${field.name} ? navigate({ to: ${JSON.stringify(join(route, "$id"))}, params: { id: String(search.${field.name}) } }) : ${otherwise}`,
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
      `const made = await ${n.create}({ data: ${sent} });
          if (made.pay) return window.location.assign(made.pay);`
    : `await ${n.create}({ data: ${sent} });`;
  return `${HEADER}import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { app } from "#/generated/app";
import { pageAccess } from "#/generated/pages";
import { ${n.create}, ${n.ui} } from "${n.module}";
import { ${n.schema} } from "${n.module}.schema";
${options ? `${options.imports.join("\n")}\n` : ""}import { guardPage } from "#/kit/page-guard";
import { PageHeader } from "#/kit/AppShell";
import { ModelForm } from "#/kit/ModelForm";
import { w } from "#/kit/words";
${timed ? 'import { instantOf } from "#/kit/zoned";\n' : ""}${searched.length ? `import { ${[...(parents.length ? ["count"] : []), "optional", "type Search", ...(start ? ["text"] : [])].join(", ")} } from "#/kit/params";\n` : ""}
export const Route = createFileRoute(${JSON.stringify(join(page.route, "new"))})({
${guard(`pageAccess[${JSON.stringify(page.id)}]`)}  head: () => pageHead(${JSON.stringify(page.id)}, w.newOne(${JSON.stringify(n.label.toLowerCase())})),
${searched.length ? `  validateSearch: (s: Search) => optional({ ${searched.join(", ")} }),\n` : ""}${options ? `  loader: async () => ({ options: ${options.expr} }),\n` : ""}  component: ${component},
});

function ${component}() {
${options ? "  const { options } = Route.useLoaderData();\n" : ""}${searched.length ? "  const search = Route.useSearch();\n" : ""}  const navigate = useNavigate();
  const back = () => ${back};
  return (
    <>
      <PageHeader title={w.newOne(${JSON.stringify(n.label.toLowerCase())})} />
      <ModelForm
        ui={${n.ui}}
        app={app}
        schema={${n.schema}}${order}${preset}${fixed}
${options ? "        options={options}\n" : ""}        submitLabel={w.createOne(${JSON.stringify(n.label.toLowerCase())})}
        onSubmit={async (values) => {
          ${create}
          await back();
        }}
        onCancel={back}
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
