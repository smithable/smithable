// The Look tab's page sections: their order, a landing page's look, and each section's appearance.

import { HERO_ACROSS, humanize, type PageUx, SECTION_LOOKS } from "@smithable/core";
import { useId, useRef, useState } from "react";
import { Select } from "../ui";
import type { Run } from "./ChangeForms";
import { PendingInput, usePendingEdit } from "./pending-edit";
import { useUxSource } from "./UxSource";

/** A page's sections in the order written: each moves past its neighbour (page-sections.md §2). */
export function SectionOrder({
  page,
  sections,
  run,
}: {
  page: string;
  sections: { name: string }[];
  run: Run;
}) {
  const title = humanize(page);
  return (
    <ul aria-label={`Sections of ${title}`} className="space-y-1 text-sm">
      {sections.map((section, i) => {
        const name = humanize(section.name);
        const move = (other: string | undefined, where: "before" | "after") => {
          if (other) void run("moveSection", { page, section: section.name, [where]: other });
        };
        return (
          <li key={section.name} className="flex items-center gap-2">
            <span className="flex-1">{name}</span>
            <button
              type="button"
              aria-label={`Move ${name} up`}
              disabled={i === 0}
              onClick={() => move(sections[i - 1]?.name, "before")}
              className="px-1 disabled:opacity-30"
            >
              ↑
            </button>
            <button
              type="button"
              aria-label={`Move ${name} down`}
              disabled={i === sections.length - 1}
              onClick={() => move(sections[i + 1]?.name, "after")}
              className="px-1 disabled:opacity-30"
            >
              ↓
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** A landing page's own theme and each section's look (look.md §1.4–1.5). */
export function LandingLook({
  page,
  sections,
  ux,
  run,
}: {
  page: string;
  sections: { name: string; kind: string }[];
  ux: PageUx;
  run: Run;
}) {
  return (
    <div className="space-y-2 text-sm">
      <SectionOrder page={page} sections={sections} run={run} />
      <SectionAppearance page={page} sections={sections} ux={ux} run={run} />
    </div>
  );
}

export function SectionAppearance({
  page,
  sections,
  ux,
  run,
}: {
  page: string;
  sections: { name: string; kind: string }[];
  ux: PageUx;
  run: Run;
}) {
  const scope = useId();
  return (
    <div className="space-y-2 text-sm">
      {sections.map((section) =>
        Object.entries(SECTION_LOOKS[section.kind] ?? {}).map(([key, values]) => {
          if (section.kind === "footer" || key === "mark") return null;
          const basicMediaLayout = section.kind === "mediaText" && key === "layout";
          const label = `${humanize(key)} of ${humanize(section.name)}`;
          const inputId = `${scope}-${section.name}-${key}`;
          const current = ux.looks?.[section.name]?.[key as "layout"];
          if (basicMediaLayout && current === "collage") return null;
          const heroLayoutOf = (name: string) => ux.looks?.[name]?.layout;
          const set = (value: string) =>
            run("setSectionLook", { page, section: section.name, key, value });
          // Choices the check would refuse are not offered: a wash without a picture under the
          // text, a line from a contact section the page does not have.
          const heroLayout = ux.looks?.[section.name]?.layout;
          // A week and dates go by their date.
          if (values === "sort" && ["week", "dates"].includes(heroLayout ?? "") && !current)
            return null;
          if (key === "overlay" && heroLayout !== "cover" && heroLayout !== "photo" && !current)
            return null;
          if (key === "phoneFocal" && !HERO_ACROSS.includes(heroLayout ?? "") && !current)
            return null;
          if (key === "eyebrow" && !sections.some((s) => s.kind === "contact") && !current)
            return null;
          // A drawing is chosen by its name elsewhere; here it is said, with the way back.
          if (values === "drawing")
            return !current ? null : (
              <div key={`${section.name}.${key}`} className="flex items-center gap-2">
                <span className="flex-1">
                  {label}: {humanize(String(current))}
                </span>
                <button
                  type="button"
                  onClick={() => void set("default")}
                  className="h-8 rounded border border-line px-2 text-xs"
                >
                  Use the ordinary look
                </button>
              </div>
            );
          if (values === "unit")
            return !["ledger", "dates"].includes(ux.looks?.[section.name]?.layout ?? "") ? null : (
              <FigureChoice
                key={`${section.name}.${key}`}
                section={humanize(section.name)}
                dates={ux.looks?.[section.name]?.layout === "dates"}
                figure={ux.looks?.[section.name]?.figure}
                set={set}
              />
            );
          // A stage hero's list page, by its name (unsaid, the first list in the navigation).
          if (values === "page")
            return heroLayoutOf(section.name) !== "stage" && !current ? null : (
              <label
                key={`${section.name}.${key}`}
                htmlFor={inputId}
                className="flex items-center gap-2"
              >
                <span className="flex-1">{label}</span>
                <PendingInput
                  id={inputId}
                  key={String(current ?? "")}
                  aria-label={label}
                  defaultValue={String(current ?? "")}
                  placeholder="The first list"
                  onBlur={(e) => {
                    const value = e.target.value.trim() || "default";
                    if (value !== String(current ?? "default")) void set(value);
                  }}
                  className="h-8 w-44 rounded border border-line px-2 text-xs"
                />
              </label>
            );
          // A hero's facts: models by name, counted under its text. A records card's line: a field,
          // two or three, or a start and an end.
          if (values === "models" || values === "fields" || values === "sort") {
            const named = [current ?? []].flat().join(" ");
            return (
              <label
                key={`${section.name}.${key}`}
                htmlFor={inputId}
                className="flex items-center gap-2"
              >
                <span className="flex-1">{label}</span>
                <PendingInput
                  id={inputId}
                  key={named}
                  aria-label={label}
                  defaultValue={named}
                  placeholder={
                    values === "models"
                      ? "Kinds of record to count"
                      : values === "sort"
                        ? "A field; -field: largest first"
                        : "1 to 3 fields, or start and end"
                  }
                  onBlur={(e) => {
                    const value = e.target.value.trim() || "default";
                    if (value !== (named || "default")) void set(value);
                  }}
                  className="h-8 w-44 rounded border border-line px-2 text-xs"
                />
              </label>
            );
          }
          // Keys whose first value is not the section's own (a hero's overlay and eyebrow): a
          // Default of their own, which takes the key away.

          return values === "text" ? (
            <label
              key={`${section.name}.${key}`}
              htmlFor={inputId}
              className="flex items-center gap-2"
            >
              <span className="flex-1">{label}</span>
              <PendingInput
                id={inputId}
                aria-label={label}
                defaultValue={String(current ?? "")}
                placeholder="A plan's name"
                onBlur={(e) => {
                  const value = e.target.value.trim() || "default";
                  if (value !== String(current ?? "default")) void set(value);
                }}
                className="h-8 w-44 rounded border border-line px-2 text-xs"
              />
            </label>
          ) : (
            <SectionChoice
              key={`${section.name}.${key}`}
              page={page}
              section={section.name}
              name={key}
              values={(basicMediaLayout
                ? values.filter((value) => value !== "collage")
                : values
              ).filter((value): value is string | number => typeof value !== "boolean")}
              current={current}
              label={label}
              set={set}
            />
          );
        }),
      )}
    </div>
  );
}

export type Figure = "number" | "unit" | "none";

/** What a ledger row's `figure` in smithable.ux.yml says: no key, a unit's text, or false. */
export const figureChoice = (figure: string | false | undefined): Figure =>
  figure === undefined ? "number" : figure === false ? "none" : "unit";

/** setSectionLook's value for a choice; a unit left empty takes the key away. */
export const figureValue = (choice: Figure, unit = ""): string =>
  choice === "none" ? "false" : (choice === "unit" && unit.trim()) || "default";

/** A ledger's `figure` as the file holds it: a unit's text (any text), false, or no key. */
type Stored = string | false | undefined;

/**
 * What the control knows beyond the file: what a save on its way will leave there; for "with a
 * unit" picked before one is typed, what the file was to say when it was picked; and a unit
 * whose save was refused, which stays in the box.
 */
export type FigureState = { sent?: { figure: Stored }; asked?: { over: Stored }; draft?: string };
type Step = { state: FigureState; send?: string };

const coming = ({ sent }: FigureState, figure: Stored) => (sent ? sent.figure : figure);

/** What setSectionLook writes for a value sent to it: three of its words are not units. */
const written = (value: string): Stored =>
  value === "false" ? false : value === "default" || value === "inherit" ? undefined : value;

/**
 * The state beside the file as it now is. An empty "with a unit" ends once the file says
 * something else, an undo's doing, unless a save of the control's own is on its way there.
 */
export function figureSeen(state: FigureState, figure: Stored): FigureState {
  if (state.sent || !state.asked || state.asked.over === figure) return state;
  return { draft: state.draft };
}

export function figureView(state: FigureState, figure: Stored) {
  if (!state.sent && state.draft !== undefined)
    return { choice: "unit" as const, unit: state.draft };
  const will = coming(state, figure);
  return {
    choice: state.asked && state.asked.over === will ? ("unit" as const) : figureChoice(will),
    unit: typeof will === "string" ? will : "",
  };
}

/** A unit not in the file yet: on its way there, or refused. */
export const figureUnsaved = ({ sent, draft }: FigureState) =>
  draft !== undefined || typeof sent?.figure === "string";

/** The choice picked in the list. A unit has nothing to write until one is typed. */
export function figurePick(state: FigureState, figure: Stored, next: Figure): Step {
  const will = coming(state, figure);
  if (next === "unit")
    return {
      state: { sent: state.sent, asked: typeof will === "string" ? undefined : { over: will } },
    };
  const left = next === "none" ? false : undefined;
  if (left === will) return { state: { sent: state.sent } };
  return { state: { sent: { figure: left } }, send: figureValue(next) };
}

/** The last save sent is answered: saved and read again, or refused. */
export function figureAnswered({ asked }: FigureState, value: string, ok: boolean): FigureState {
  return !ok && typeof written(value) === "string" ? { draft: value } : { asked };
}

/** The unit box left. Empty, it takes a unit away and touches nothing else. */
export function figureTyped(state: FigureState, figure: Stored, text: string): Step {
  const will = coming(state, figure);
  const unit = text.trim();
  // As it was: the unit the file will hold, or an empty box where it will hold none.
  if (unit === (typeof will === "string" ? will.trim() : ""))
    return figurePick({ sent: state.sent }, figure, "unit");
  const value = figureValue("unit", unit);
  return { state: { sent: { figure: written(value) } }, send: value };
}

/** A ledger row's or a dated card's figure: the number, the number with a unit (then typed), or none. */
export function FigureChoice({
  section,
  dates = false,
  figure,
  set,
}: {
  section: string;
  /** Dates show a number only with its unit: without one, money alone. */
  dates?: boolean;
  figure: string | false | undefined;
  set: (value: string) => unknown;
}) {
  const controlId = useId();
  const unitId = useId();
  const [state, setState] = useState<FigureState>({});
  const sends = useRef(0);
  const seen = figureSeen(state, figure);
  if (seen !== state) setState(seen);
  const { choice, unit } = figureView(seen, figure);
  // The box takes a unit on its way, or a refused one, as its saved text; neither is saved yet.
  usePendingEdit(figureUnsaved(state));
  const label = `Figure of ${section}`;
  const apply = ({ state: next, send: value }: Step) => {
    setState(next);
    if (value === undefined) return;
    const mine = ++sends.current;
    const answered = (ok: boolean) => {
      if (mine === sends.current) setState((now) => figureAnswered(now, value, ok));
    };
    void Promise.resolve(set(value)).then(
      (ok) => answered(ok !== false),
      () => answered(false),
    );
  };
  return (
    <div className="space-y-1">
      <label htmlFor={controlId} className="flex items-center justify-between gap-2">
        <span>{label}</span>
        <Select
          id={controlId}
          aria-label={label}
          value={choice}
          options={[
            ["number", dates ? "Show money only" : "Show the number"],
            ["unit", "Show it with a unit"],
            ["none", "Leave it out"],
          ]}
          onChange={(event) => apply(figurePick(state, figure, event.target.value as Figure))}
          className="w-44"
        />
      </label>
      {choice === "unit" && (
        <label htmlFor={unitId} className="flex items-center justify-between gap-2">
          <span>Unit of {section}</span>
          <PendingInput
            id={unitId}
            aria-label={`Unit of ${section}`}
            defaultValue={unit}
            placeholder="min"
            onBlur={(e) => apply(figureTyped(state, figure, e.target.value))}
            className="h-8 w-44 rounded border border-line px-2 text-xs"
          />
        </label>
      )}
    </div>
  );
}

export function SectionChoice({
  page,
  section,
  name,
  values,
  current,
  value,
  label,
  set,
}: {
  page: string;
  section: string;
  name: string;
  values: readonly (string | number)[];
  current: unknown;
  value?: string;
  label: string;
  set: (value: string) => unknown;
}) {
  const controlId = useId();
  const fallback = name === "overlay" || name === "eyebrow" ? "none" : String(values[0]);
  const authored = useUxSource(["pages", page, "sections", section, name], fallback);
  const selected = authored.available
    ? authored.present
      ? String(authored.value)
      : "inherit"
    : String(current ?? "inherit");
  return (
    <div className="space-y-1">
      <label htmlFor={controlId} className="flex items-center justify-between gap-2">
        <span>{label}</span>
        <Select
          id={controlId}
          aria-label={label}
          value={value ?? selected}
          options={[
            ["inherit", authored.inherited],
            ...values.map((value): [string, string] => [String(value), humanize(String(value))]),
          ]}
          onChange={(event) => void set(event.target.value)}
          className="w-44"
        />
      </label>
      {authored.reason && <p className="text-xs text-quiet">{authored.reason}</p>}
    </div>
  );
}
