// The Look tab's page sections: their order, a landing page's look, and each section's appearance.

import { HERO_ACROSS, humanize, type PageUx, SECTION_LOOKS } from "@smithable/core";
import { useId } from "react";
import { Select } from "../ui";
import type { Run } from "./ChangeForms";
import { PendingInput } from "./pending-edit";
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
          if (key === "overlay" && heroLayout !== "cover" && heroLayout !== "photo" && !current)
            return null;
          if (key === "phoneFocal" && !HERO_ACROSS.includes(heroLayout ?? "") && !current)
            return null;
          if (key === "eyebrow" && !sections.some((s) => s.kind === "contact") && !current)
            return null;
          if (
            values === "unit" &&
            !["ledger", "dates"].includes(ux.looks?.[section.name]?.layout ?? "")
          )
            return null;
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
          // or a start and an end.
          if (values === "models" || values === "fields") {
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
                    values === "models" ? "Kinds of record to count" : "A field, or start and end"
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

          return values === "text" || values === "unit" ? (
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
                placeholder={values === "unit" ? "Unit or false to hide" : "A plan's name"}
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
