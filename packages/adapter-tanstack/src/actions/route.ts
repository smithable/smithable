// A page with a form for an action's input.

import {
  type ActionIR,
  type FieldIR,
  humanize,
  kebab,
  type PageIR,
  pascal,
  type SpecIR,
  USER_MODEL,
} from "@smithable/core";
import { attr, guard, HEADER, join, literal, modelNamed, names, type Texts } from "../shared.js";
import { actionNames } from "./inputs.js";

/** A page with a form for an action's input. */
export function actionRoute(page: PageIR, action: ActionIR, ir: SpecIR, t: Texts): string {
  const a = actionNames(action);
  const component = `${pascal(action.name)}Page`;
  const relations = action.input.filter((f) => f.type.kind === "relation");
  const optionFns = new Map<string, string>();
  const optionsFn = (f: FieldIR) => {
    const model = (f.type as { model: string }).model;
    // The people, for who may run it (T3261): its own server function.
    if (model === USER_MODEL) return [a.userOptions, a.module];
    const target = names(modelNamed(ir, model), t);
    return [target.options, target.module];
  };
  for (const f of relations) {
    const [fn, module] = optionsFn(f) as [string, string];
    optionFns.set(fn, module);
  }
  const options = relations.map((f) => `${f.name}: await ${optionsFn(f)[0]}()`);
  const route = join(page.route, `actions/${kebab(action.name)}`);
  const output = action.output ?? [];
  const result = output
    .map((field) => {
      const label = humanize(field.name);
      const ui = {
        name: field.name,
        label,
        kind: field.type.kind === "scalar" ? field.type.name : field.type.kind,
        required: field.required,
        ...(field.type.kind === "choice"
          ? { choices: field.type.values.map((value) => ({ value, label: humanize(value) })) }
          : {}),
      };
      return `          <dt className="font-medium">{${JSON.stringify(label)}}</dt>
          <dd className="mb-3 whitespace-pre-wrap break-words">{formatValue(${literal(ui)}, result.${field.name}, app)}</dd>`;
    })
    .join("\n");
  const form = `      <ModelForm
        ui={${a.ui}}
        app={app}
        schema={${a.input}}
${options.length ? "        options={options}\n" : ""}        submitLabel=${attr(t.action(action))}
        onSubmit={async (values) => {
${
  output.length
    ? `          setResult(await ${a.call}({ data: values }));`
    : `          await ${a.call}({ data: values });
          await back();`
}
        }}
        onCancel={back}
      />`;
  return `${HEADER}import { createFileRoute, useNavigate } from "@tanstack/react-router";
${
  output.length
    ? `import { useState } from "react";
import { Button } from "#/components/ui/button";
import { formatValue } from "#/kit/format";
import { w } from "#/kit/words";
`
    : ""
}import { app } from "#/generated/app";
import { ${a.call}, ${a.access}, ${a.ui} } from "${a.module}";
import { ${a.input} } from "${a.module}.input";
${[...optionFns].map(([fn, module]) => `import { ${fn} } from "${module}";`).join("\n")}${optionFns.size ? "\n" : ""}import { guardPage } from "#/kit/page-guard";
import { PageHeader } from "#/kit/AppShell";
import { ModelForm } from "#/kit/ModelForm";

export const Route = createFileRoute(${JSON.stringify(route)})({
${guard(a.access)}${options.length ? `  loader: async () => ({ options: { ${options.join(", ")} } }),\n` : ""}  component: ${component},
});

function ${component}() {
${options.length ? "  const { options } = Route.useLoaderData();\n" : ""}  const navigate = useNavigate();
  const back = () => navigate({ to: ${JSON.stringify(page.route)} });
${
  output.length
    ? `  const [result, setResult] = useState<Awaited<ReturnType<typeof ${a.call}>>>();
`
    : ""
}  return (
    <>
      <PageHeader title=${attr(t.action(action))}${t.actionHelp(action) ? ` subtitle=${attr(t.actionHelp(action) as string)}` : ""} />
${
  output.length
    ? `      {result ? (
        <div>
          <dl aria-live="polite">
${result}
          </dl>
          <Button type="button" onClick={back}>{w.back}</Button>
        </div>
      ) : (
${form
  .split("\n")
  .map((line) => `  ${line}`)
  .join("\n")}
      )}`
    : form
}
    </>
  );
}
`;
}
