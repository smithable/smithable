import type { PageIR, UxIR } from "@smithable/core";
import type { Run } from "./ChangeForms";
import { UxChoice } from "./UxChoice";

export function AppShell({ ux, run }: { ux: UxIR; run: Run }) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-medium">App-wide shell</legend>
      <UxChoice id="navigation" data={ux} run={run} />
      <UxChoice id="chrome" data={ux} run={run} />
      <UxChoice id="menuActive" data={ux} run={run} />
    </fieldset>
  );
}

export function PageShell({ ux, page, run }: { ux: UxIR; page?: PageIR; run: Run }) {
  const hero =
    page?.pattern.kind === "landing"
      ? page.pattern.sections.find((s) => s.kind === "hero")
      : undefined;
  const heroLook = hero && ux.pages[page?.id ?? ""]?.looks?.[hero.name];
  const layout = heroLook?.layout;
  return (
    <>
      {page?.pattern.kind === "landing" && (
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium">Page shell</legend>
          <UxChoice id="width" data={ux.pages[page.id] ?? {}} page={page.id} run={run} />
          <UxChoice id="pageCards" data={ux.pages[page.id] ?? {}} page={page.id} run={run} />
          <UxChoice
            id="headerPosition"
            data={ux.pages[page.id] ?? {}}
            page={page.id}
            context={{ kind: "landing", header: ux.pages[page.id]?.header ?? {} }}
            run={run}
          />
          <UxChoice
            id="headerOver"
            data={ux.pages[page.id] ?? {}}
            page={page.id}
            context={{
              kind: "landing",
              headerOverHero:
                layout === "cover" ||
                layout === "photo" ||
                (!!heroLook?.field && heroLook.field !== "none"),
            }}
            run={run}
          />
          <UxChoice
            id="headerCompact"
            data={ux.pages[page.id] ?? {}}
            page={page.id}
            context={{ kind: "landing", header: ux.pages[page.id]?.header ?? {} }}
            run={run}
          />
          <UxChoice
            id="headerLook"
            data={ux.pages[page.id] ?? {}}
            page={page.id}
            context={{ kind: "landing", header: ux.pages[page.id]?.header ?? {} }}
            run={run}
          />
        </fieldset>
      )}
    </>
  );
}
