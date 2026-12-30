import { camel, type ModelIR, type PageIR, RESERVED_WORDS, type SpecIR } from "@smithable/core";
import { clearsOf, trashNames } from "../../data.js";
import { guard, HEADER, join, names, type Texts, trashedLists } from "../../shared.js";

/**
 * The Team page's Trash (docs/design/admin.md): every model's trash on one page, each under its
 * name, with Restore and Delete for good, so an administrator needs no list's own Trash page.
 */
export function allTrashRoute(team: PageIR, ir: SpecIR, t: Texts): string {
  const lists = trashedLists(ir).map(({ model, page }) => ({
    model,
    page,
    n: names(model, t),
    fns: trashNames(model),
    clears: clearsOf(ir, model).forGood,
    // A model named Case has its rows in "case_": no other name ends so, and a key may be any word.
    own: RESERVED_WORDS.has(camel(model.name)) ? `${camel(model.name)}_` : camel(model.name),
  }));
  return `${HEADER}import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { app } from "#/generated/app";
import { pageAccess } from "#/generated/pages";
${lists.map(({ n, fns, clears }) => `import { ${[...(clears ? [fns.cleared] : []), fns.erase, fns.restore, fns.list, n.ui].sort().join(", ")} } from "${n.module}";`).join("\n")}
import { guardPage } from "#/kit/page-guard";
import { PageHeader } from "#/kit/AppShell";
import { TrashTable } from "#/kit/Trash";
import { w } from "#/kit/words";

export const Route = createFileRoute(${JSON.stringify(join(team.route, "trash"))})({
${guard(`pageAccess[${JSON.stringify(team.id)}]`)}  loader: async () => {
    const [${lists.map(({ own }) => own).join(", ")}] = await Promise.all([${lists.map(({ fns }) => `${fns.list}()`).join(", ")}]);
    return { ${lists.map(({ model, own }) => `${camel(model.name)}: ${own}.rows`).join(", ")} };
  },
  component: TrashPage,
});

function TrashPage() {
  const rows = Route.useLoaderData();
  const navigate = useNavigate();
  const router = useRouter();
  const empty = Object.values(rows).every((list) => list.length === 0);
  return (
    <>
      <PageHeader title={w.trashView} subtitle={w.trashLead} />
      {empty && <p className="text-muted-foreground">{w.trashEmpty}</p>}
${lists
  .map(
    ({ model, page, n, fns, clears }) => `      {rows.${camel(model.name)}.length > 0 && (
        <section data-model=${JSON.stringify(model.name)} className="space-y-3 pb-8">
          <h2 className="text-lg">{${n.ui}.pluralLabel}</h2>
          <TrashTable
            ui={${n.ui}}
            app={app}
            rows={rows.${camel(model.name)}}
            restore={(ids) => ${fns.restore}({ data: ids })}
            erase={(ids) => ${fns.erase}({ data: ids })}${clears ? `\n            clears={(ids) => ${fns.cleared}({ data: ids })}` : ""}
            onDone={() => router.invalidate()}
            onOpen={(row) => navigate({ to: ${JSON.stringify(join(page.route, "$id"))}, params: { id: String(row.id) } })}
          />
        </section>
      )}`,
  )
  .join("\n")}
    </>
  );
}
`;
}

/**
 * A list's Trash page (docs/design/trash.md): what the viewer may delete that is in the trash,
 * with Restore, Delete for good and Empty trash.
 */
export function trashRoute(page: PageIR, model: ModelIR, ir: SpecIR, t: Texts): string {
  const n = names(model, t);
  const fns = trashNames(model);
  const clears = clearsOf(ir, model).forGood;
  return `${HEADER}import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { app } from "#/generated/app";
import { pageAccess } from "#/generated/pages";
import { ${[...(clears ? [fns.cleared] : []), fns.erase, fns.restore, fns.list, n.ui].sort().join(", ")} } from "${n.module}";
import { guardPage } from "#/kit/page-guard";
import { PageHeader } from "#/kit/AppShell";
import { TrashTable } from "#/kit/Trash";
import { w } from "#/kit/words";

export const Route = createFileRoute(${JSON.stringify(join(page.route, "trash"))})({
${guard(`pageAccess[${JSON.stringify(page.id)}]`)}  loader: () => ${fns.list}(),
  component: ${model.name}TrashPage,
});

function ${model.name}TrashPage() {
  const { rows } = Route.useLoaderData();
  const navigate = useNavigate();
  const router = useRouter();
  return (
    <>
      <PageHeader title={w.trashOf(${n.ui}.pluralLabel)} subtitle={w.trashLead} />
      <TrashTable
        ui={${n.ui}}
        app={app}
        rows={rows}
        restore={(ids) => ${fns.restore}({ data: ids })}
        erase={(ids) => ${fns.erase}({ data: ids })}${clears ? `\n        clears={(ids) => ${fns.cleared}({ data: ids })}` : ""}
        onDone={() => router.invalidate()}
        onOpen={(row) => navigate({ to: ${JSON.stringify(join(page.route, "$id"))}, params: { id: String(row.id) } })}
      />
    </>
  );
}
`;
}
