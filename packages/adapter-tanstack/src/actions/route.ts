// A page with a form for an action's input.

import {
  type ActionIR,
  type FieldIR,
  kebab,
  type PageIR,
  pascal,
  type SpecIR,
  USER_MODEL,
} from "@smithable/core";
import { attr, guard, HEADER, join, modelNamed, names, type Texts } from "../shared.js";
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
  return `${HEADER}import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { app } from "#/generated/app";
import { ${action.name}, ${a.access}, ${a.ui} } from "${a.module}";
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
  return (
    <>
      <PageHeader title=${attr(t.action(action))}${t.actionHelp(action) ? ` subtitle=${attr(t.actionHelp(action) as string)}` : ""} />
      <ModelForm
        ui={${a.ui}}
        app={app}
        schema={${a.input}}
${options.length ? "        options={options}\n" : ""}        submitLabel=${attr(t.action(action))}
        onSubmit={async (values) => {
          await ${action.name}({ data: values });
          await back();
        }}
        onCancel={back}
      />
    </>
  );
}
`;
}
