// Builder's Look tab (docs/design/studio-v2.md §3): smithable.ux.yml as controls. Each shows the
// value in the file and applies its operation at once, undoable like any change; nothing to
// submit and no form state to lose.
import {
  defaultColumns,
  humanize,
  LANGUAGE_DATA,
  LANGUAGES,
  orderOf,
  pageModel,
  storesPictures,
  titleField,
} from "@smithable/core";
import { useId } from "react";
import type { Project } from "../api";
import type { Spec } from "../engine";
import { Select } from "../ui";
import type { Run } from "./ChangeForms";
import { StyleRules } from "./StyleRules";
import { UxLists } from "./UxLists";
import { UxReading } from "./UxReading";
import { UxRecords } from "./UxRecords";
import { PageShell } from "./UxShell";
import { useUxSource } from "./UxSource";

export { SectionChoice } from "./LookSections";

import { Columns, ListAndForm, PhoneCards } from "./LookLists";
import { Logo } from "./LookLogo";
import { LandingLook, SectionAppearance, SectionOrder } from "./LookSections";

/** Icons a page may have in the menu; "auto" picks one from its records. */
const ICON_CHOICES = [
  "auto",
  "users",
  "user",
  "file",
  "receipt",
  "cart",
  "package",
  "calendar",
  "layers",
  "book",
  "briefcase",
  "building",
  "chart",
  "clipboard",
  "home",
  "mail",
  "settings",
  "star",
  "tag",
  "truck",
  "list",
];

const TONE_CHOICES: [string, string][] = [
  ["neutral", "Gray (neutral)"],
  ["success", "Green (good)"],
  ["warning", "Amber (needs attention)"],
  ["danger", "Red (a problem)"],
];

export function ContentIdentity({ spec, run }: { spec: Spec; run: Run }) {
  return (
    <div className="p-3" data-path={JSON.stringify(["logo"])}>
      {" "}
      <Group title="App identity">
        <Logo spec={spec} run={run} />
      </Group>
    </div>
  );
}
export function AppLanguage({ spec, run }: { spec: Spec; run: Run }) {
  return (
    <div data-path={JSON.stringify(["language"])}>
      {" "}
      <Group title="Language">
        <Select
          aria-label="The app's language"
          value={spec.content?.language ?? LANGUAGES[0]}
          onChange={(e) => void run("setLanguage", { language: e.target.value })}
          options={LANGUAGES.map((l) => [l, LANGUAGE_DATA[l].ownName])}
        />
        <p className="text-xs text-quiet">
          What the app says by itself (buttons, messages, mails) follows it; your own texts stay as
          you wrote them. In another language than English, give each kind of record its name for
          several, or the app makes it by an English rule.
        </p>
      </Group>
    </div>
  );
}

/** Presentation for one page, sharing its context with Behavior and preview following. */
export function PageLayout({
  spec,
  run,
  themes,
  page,
  onPage,
  onBehavior,
  onContent,
}: {
  spec: Spec;
  run: Run;
  themes: Project["themes"];
  page: string;
  onPage: (page: string) => void;
  onBehavior: (page: string) => void;
  onContent: (page: string) => void;
}) {
  const { ir, ux } = spec;
  if (!ir || !ux)
    return (
      <p className="p-3 text-sm text-quiet">
        The app's description has a mistake; ask Smith to fix it.
      </p>
    );
  const activePage = ir.pages.find((p) => p.id === page) ?? ir.pages[0];
  const setSelectedPage = onPage;
  return (
    <div className="space-y-6 p-3">
      <div className="flex gap-3 text-sm">
        <button
          type="button"
          disabled={!activePage}
          onClick={() => activePage && onBehavior(activePage.id)}
        >
          Page behavior
        </button>
        <button
          type="button"
          disabled={!activePage}
          onClick={() => activePage && onContent(activePage.id)}
        >
          Page content
        </button>
      </div>
      {!activePage && <p className="text-sm text-muted">No pages yet. Add a page in Behavior.</p>}
      <Group title="Style rules">
        <StyleRules ir={ir} />
      </Group>
      <Group title="Pages">
        <label
          htmlFor="look-page-selector"
          className="flex items-center justify-between gap-3 text-sm"
        >
          Page to style
          <Select
            id="look-page-selector"
            aria-label="Page to style"
            value={activePage?.id ?? ""}
            options={ir.pages.map((p) => [p.id, humanize(p.id)])}
            onChange={(e) => setSelectedPage(e.target.value)}
          />
        </label>
        <PageShell ux={ux} page={activePage} run={run} />
        {ir.pages
          .filter((p) => p.id === activePage?.id)
          .map((page) => {
            const model = ir.models.find((m) => m.name === pageModel(page));
            const fields =
              model?.fields.filter((f) => !(f.type.kind === "relation" && f.type.many)) ?? [];
            const title = model && titleField(model);
            // What was ordered is a column of the orders' list, in short.
            const lines = model && orderOf(ir, model.name)?.lines;
            const look = ux.pages[page.id];
            return (
              <div key={page.id} className="space-y-2 border-b border-line pb-3 last:border-0">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-medium">{humanize(page.id)}</span>
                  <Select
                    aria-label={`Icon of ${humanize(page.id)}`}
                    value={ux.pages[page.id]?.icon ?? "auto"}
                    onChange={(e) => run("setIcon", { page: page.id, icon: e.target.value })}
                    options={ICON_CHOICES.map((i) => [
                      i,
                      i === "auto" ? "Automatic icon" : humanize(i),
                    ])}
                    className="w-44"
                  />
                </div>
                {page.pattern.kind === "crud" && model && (
                  <>
                    <Columns
                      page={page.id}
                      fields={[...fields.map((f) => f.name), ...(lines ? [lines] : [])]}
                      columns={look?.columns}
                      below={look?.below ?? {}}
                      run={run}
                    />
                    <PhoneCards
                      page={page.id}
                      fields={fields.filter((f) => f.name !== title).map((f) => f.name)}
                      defaults={[
                        ...new Set(
                          (look?.columns ?? defaultColumns(model, lines)).flatMap((name) => [
                            name,
                            look?.below?.[name] ?? name,
                          ]),
                        ),
                      ].filter((name) => name !== title)}
                      phone={look?.phone}
                      picture={fields.some(storesPictures)}
                      run={run}
                    />
                  </>
                )}
                {page.pattern.kind === "crud" && model && (
                  <ListAndForm
                    page={page.id}
                    fields={fields}
                    lists={model.fields
                      .filter((f) => f.type.kind === "relation" && f.type.many)
                      .map((f) => f.name)}
                    ux={ux.pages[page.id] ?? {}}
                    run={run}
                  />
                )}
                {(page.pattern.kind === "crud" || page.pattern.kind === "calendar") && (
                  <UxLists
                    key={page.id}
                    ir={ir}
                    page={page}
                    model={model}
                    ux={ux.pages[page.id] ?? {}}
                    run={run}
                  />
                )}
                <UxRecords
                  page={page}
                  model={model}
                  ux={ux.pages[page.id] ?? {}}
                  tones={ux.tones}
                  run={run}
                />
                <UxReading
                  ir={ir}
                  page={page}
                  model={model}
                  ux={ux.pages[page.id] ?? {}}
                  run={run}
                />
                {page.pattern.kind !== "landing" && page.pattern.kind !== "onboarding" && (
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span>Frame</span>
                    <Select
                      aria-label={`Frame of ${humanize(page.id)}`}
                      value={ux.pages[page.id]?.frame ?? "default"}
                      onChange={(e) => run("setFrame", { page: page.id, frame: e.target.value })}
                      options={FRAME_CHOICES}
                      className="w-44"
                    />
                  </div>
                )}
                {page.pattern.kind !== "landing" && page.sections.length > 1 && (
                  <>
                    <SectionOrder page={page.id} sections={page.sections} run={run} />
                    <SectionAppearance
                      page={page.id}
                      sections={page.sections}
                      ux={ux.pages[page.id] ?? {}}
                      run={run}
                    />
                  </>
                )}
                {page.pattern.kind === "landing" && (
                  <LandingTheme page={page.id} themes={themes} run={run} />
                )}
                {page.pattern.kind === "landing" && (
                  <LandingLook
                    page={page.id}
                    sections={page.pattern.sections}
                    ux={ux.pages[page.id] ?? {}}
                    run={run}
                  />
                )}
              </div>
            );
          })}
      </Group>
    </div>
  );
}

/** A landing page's own theme, or the app's (look.md §1): chosen here, inherited when none is. */
function LandingTheme({
  page,
  themes,
  run,
}: {
  page: string;
  themes: Project["themes"];
  run: Run;
}) {
  const source = useUxSource(["pages", page, "theme", "preset"], "app");
  const scope = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={`${scope}-theme`} className="flex items-center justify-between gap-3 text-sm">
        Theme of this page
        <Select
          id={`${scope}-theme`}
          aria-label={`Theme of ${humanize(page)}`}
          value={source.present ? String(source.value) : ""}
          options={[
            ["", "The app's theme"],
            ...themes.map((theme) => [theme.name, humanize(theme.name)] as [string, string]),
          ]}
          onChange={(e) =>
            void (e.target.value
              ? run("setTheme", { preset: e.target.value, page })
              : run("resetThemeOverride", { key: "preset", page }))
          }
          className="w-44"
        />
      </label>
      <p data-override-origin className="text-xs text-muted">
        {source.present
          ? "Theme selection: overridden here."
          : "Theme selection: inherited from the app."}
      </p>
      {source.present && (
        <button
          type="button"
          className="rounded border border-line px-3 py-1 text-sm"
          onClick={() => void run("resetThemeOverride", { key: "preset", page })}
        >
          Use the app's theme
        </button>
      )}
    </div>
  );
}

export function ChoiceTones({
  spec,
  run,
  model,
  field,
}: {
  spec: Spec;
  run: Run;
  model: string;
  field: string;
}) {
  const { ir, ux } = spec;
  if (!ir || !ux) return null;
  const selected = ir.models
    .find((item) => item.name === model)
    ?.fields.find((item) => item.name === field);
  const choices =
    selected?.type.kind === "choice" ? [{ model, field, values: selected.type.values }] : [];
  if (!choices.length) return null;
  return (
    <div className="basis-full">
      {" "}
      {choices.length > 0 && (
        <Group title="Colors of choices">
          {choices.map((c) => (
            <fieldset key={`${c.model}.${c.field}`} className="space-y-1">
              <legend className="text-sm font-medium">
                {humanize(c.field)} of {c.model}
              </legend>
              {c.values.map((value) => (
                <div key={value} className="flex items-center justify-between gap-3 text-sm">
                  <span>{humanize(value)}</span>
                  <Select
                    aria-label={`Color of ${humanize(value)}`}
                    value={ux.tones[`${c.model}.${c.field}`]?.[value] ?? "neutral"}
                    onChange={(e) =>
                      run("setTone", {
                        model: c.model,
                        field: c.field,
                        value,
                        tone: e.target.value,
                      })
                    }
                    options={TONE_CHOICES}
                    className="w-52"
                  />
                </div>
              ))}
            </fieldset>
          ))}
        </Group>
      )}
    </div>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="space-y-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-quiet">{title}</h3>
      {children}
    </section>
  );
}

/** A page's frame (page-sections.md §4): as its kind has it, or the one chosen. */
const FRAME_CHOICES: [string, string][] = [
  ["default", "As its kind"],
  ["site", "The site's, with a top menu"],
  ["app", "The workspace's, with the side menu"],
  ["none", "None: no menu"],
];
