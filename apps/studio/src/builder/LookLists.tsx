// The Look tab's lists and forms: a list's columns, how a list and its form are shown, and a form's look.

import {
  CONTROLS,
  controlUnfit,
  type FieldIR,
  humanize,
  type PageUx,
  UX_CAPABILITIES,
} from "@smithable/core";
import { useId, useState } from "react";
import { Select } from "../ui";
import type { Run } from "./ChangeForms";
import { usePendingEdit } from "./pending-edit";
import { Segmented } from "./Segmented";

/**
 * A list page's columns: shown ones in order, each with an optional second line under its
 * value (another field, e.g. the phone under the email), and the rest grayed below to add back.
 */
export function Columns({
  page,
  fields,
  columns,
  below,
  phone = false,
  defaults,
  run,
}: {
  page: string;
  fields: string[];
  columns?: string[];
  below?: Record<string, string>;
  phone?: boolean;
  defaults?: string[];
  run: Run;
}) {
  const set = (next: string[]) =>
    phone
      ? run("setPhoneCards", { page, fields: next })
      : run("setColumns", { page, columns: next });
  if (!columns)
    return (
      <p className="text-xs text-quiet">
        {phone ? "Phone fields chosen automatically." : "Columns chosen automatically."}{" "}
        <button
          type="button"
          className="font-medium text-accent"
          onClick={() => set(defaults ?? fields.slice(0, 5))}
        >
          {phone ? "Choose phone fields" : "Choose them"}
        </button>
      </p>
    );
  const hidden = fields.filter((f) => !columns.includes(f));
  const move = (i: number, by: number) => {
    const next = [...columns];
    const [item] = next.splice(i, 1);
    next.splice(i + by, 0, item as string);
    void set(next);
  };
  return (
    <ul
      aria-label={`${phone ? "Phone fields" : "Columns"} of ${humanize(page)}`}
      className="space-y-1 text-sm"
    >
      {columns.map((c, i) => (
        <li key={c} className="flex items-center gap-2">
          <span className="flex-1">{humanize(c)}</span>
          {below && (
            <Select
              aria-label={`Second line under ${humanize(c)}`}
              value={below[c] ?? "none"}
              onChange={(e) => run("setBelow", { page, column: c, field: e.target.value })}
              options={[
                ["none", "No second line"],
                ...fields.filter((f) => f !== c).map((f): [string, string] => [f, humanize(f)]),
              ]}
              className="h-7 w-36 text-xs"
            />
          )}
          <button
            type="button"
            aria-label={`Move ${humanize(c)} up`}
            disabled={i === 0}
            onClick={() => move(i, -1)}
            className="px-1 disabled:opacity-30"
          >
            ↑
          </button>
          <button
            type="button"
            aria-label={`Move ${humanize(c)} down`}
            disabled={i === columns.length - 1}
            onClick={() => move(i, 1)}
            className="px-1 disabled:opacity-30"
          >
            ↓
          </button>
          <button
            type="button"
            aria-label={`Hide ${humanize(c)}`}
            disabled={!phone && columns.length === 1}
            onClick={() => set(columns.filter((x) => x !== c))}
            className="px-1 text-xs text-quiet disabled:opacity-30"
          >
            Hide
          </button>
        </li>
      ))}
      {hidden.map((c) => (
        <li key={c} className="flex items-center gap-2 text-faint">
          <span className="flex-1">{humanize(c)}</span>
          <button
            type="button"
            aria-label={`Show ${humanize(c)}`}
            onClick={() => set([...columns, c])}
            className="px-1 text-xs text-accent"
          >
            Show
          </button>
        </li>
      ))}
      {phone && (
        <li>
          <button
            type="button"
            className="text-xs text-accent"
            onClick={() => run("setPhoneCards", { page, inheritFields: true })}
          >
            Choose phone fields automatically
          </button>
        </li>
      )}
    </ul>
  );
}

export function PhoneCards({
  page,
  fields,
  defaults,
  phone,
  picture,
  run,
}: {
  page: string;
  fields: string[];
  defaults: string[];
  phone?: PageUx["phone"];
  picture: boolean;
  run: Run;
}) {
  const markId = useId();
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Phone cards</legend>
      <label htmlFor={markId} className="flex items-center justify-between gap-3 text-sm">
        Record mark
        <Select
          id={markId}
          value={phone?.mark ?? "inherit"}
          onChange={(e) => run("setPhoneCards", { page, mark: e.target.value })}
          options={[
            ["inherit", "Same as wide list"],
            ["none", "No mark"],
            ["initials", "Initials"],
            ...(picture ? [["picture", "Picture"] as [string, string]] : []),
          ]}
        />
      </label>
      <Columns
        page={page}
        fields={fields}
        columns={phone?.fields?.filter((name) => fields.includes(name))}
        defaults={defaults}
        phone
        run={run}
      />
    </fieldset>
  );
}

/** A list page's view and order, and its form's columns, controls and sections (look.md §1.1–1.3). */
export function ListAndForm({
  page,
  fields,
  lists,
  ux,
  run,
}: {
  page: string;
  fields: FieldIR[];
  /** The record's lists of related records: each a table or a conversation on its page. */
  lists: string[];
  ux: PageUx;
  run: Run;
}) {
  const title = humanize(page);
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          label={`View of ${title}`}
          value={ux.view ?? "table"}
          options={[
            ["table", "Table"],
            ["cards", "Cards"],
          ]}
          onChange={(view) => run("setView", { page, view })}
        />
        <Select
          aria-label={`Order of ${title}`}
          value={ux.sort ?? "none"}
          onChange={(e) => run("setSort", { page, field: e.target.value })}
          options={[
            ["none", "Newest first"],
            ...fields.flatMap((f): [string, string][] => [
              [f.name, `By ${humanize(f.name)}`],
              [`-${f.name}`, `By ${humanize(f.name)}, largest or latest first`],
            ]),
          ]}
          className="h-8 w-52 text-xs"
        />
      </div>
      {lists.map((field) => (
        <div key={field} className="flex items-center gap-2">
          <span className="text-xs text-muted">{humanize(field)} on a record</span>
          <Segmented
            label={`${humanize(field)} on a record of ${title}`}
            value={ux.lists?.[field] ?? "table"}
            options={UX_CAPABILITIES.recordList.values.map((value) => [
              value,
              value === "thread" ? "Conversation" : humanize(value),
            ])}
            onChange={(look) => run("setRecordList", { page, field, look })}
          />
        </div>
      ))}
      <details>
        <summary className="cursor-pointer text-xs font-medium text-muted">Form of {title}</summary>
        <FormLook page={page} fields={fields} ux={ux} run={run} />
      </details>
    </div>
  );
}

function FormLook({
  page,
  fields,
  ux,
  run,
}: {
  page: string;
  fields: FieldIR[];
  ux: PageUx;
  run: Run;
}) {
  const [added, setAdded] = useState<string[]>([]);
  const [name, setName] = useState("");
  const groups = ux.sections ?? [];
  usePendingEdit(Boolean(name) || added.some((a) => !groups.some((g) => g.name === a)));
  const names = [
    ...groups.map((g) => g.name),
    ...added.filter((a) => !groups.some((g) => g.name === a)),
  ];
  // A field moves to another section (or none); sections left empty go.
  const move = (field: string, to: string) => {
    const next = names
      .map((n) => ({
        name: n,
        fields: [
          ...(groups.find((g) => g.name === n)?.fields ?? []),
          ...(n === to ? [field] : []),
        ].filter((f) => f !== field || n === to),
      }))
      .filter((g) => g.fields.length);
    void run("setFormSections", {
      page,
      sections: next.map((g) => `${g.name}:${g.fields.join(",")}`),
    });
  };
  return (
    <div className="mt-2 space-y-2">
      <Segmented
        label={`Columns of the ${humanize(page)} form`}
        value={String(ux.formColumns ?? 1)}
        options={[
          ["1", "One column"],
          ["2", "Two columns"],
        ]}
        onChange={(columns) => run("setFormColumns", { page, columns: Number(columns) })}
      />
      <ul aria-label={`Fields of the ${humanize(page)} form`} className="space-y-1">
        {fields.map((f) => {
          const fits = CONTROLS.filter((c) => !controlUnfit(f, c));
          const section = groups.find((g) => g.fields.includes(f.name))?.name ?? "";
          return (
            <li key={f.name} className="flex items-center gap-2">
              <span className="flex-1">{humanize(f.name)}</span>
              {fits.length > 1 && (
                <Select
                  aria-label={`How ${humanize(f.name)} is entered`}
                  value={ux.control?.[f.name] ?? "input"}
                  onChange={(e) =>
                    run("setControl", { page, field: f.name, control: e.target.value })
                  }
                  options={fits.map((c): [string, string] => [
                    c,
                    c === "input" ? "Usual control" : humanize(c),
                  ])}
                  className="h-7 w-32 text-xs"
                />
              )}
              {names.length > 0 && (
                <Select
                  aria-label={`Section of ${humanize(f.name)}`}
                  value={section}
                  onChange={(e) => move(f.name, e.target.value)}
                  options={[
                    ["", "No section"],
                    ...names.map((n): [string, string] => [n, humanize(n)]),
                  ]}
                  className="h-7 w-32 text-xs"
                />
              )}
            </li>
          );
        })}
      </ul>
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (/^[a-z][A-Za-z0-9-]*$/.test(name) && !names.includes(name))
            setAdded([...added, name]);
          setName("");
        }}
      >
        <input
          aria-label={`New section of the ${humanize(page)} form`}
          placeholder="newSection"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="h-7 flex-1 rounded border border-line px-2 text-xs"
        />
        <button type="submit" className="text-xs font-medium text-accent">
          Add a section
        </button>
        {groups.length > 0 && (
          <button
            type="button"
            className="text-xs text-muted hover:text-accent"
            onClick={() => run("setFormSections", { page })}
          >
            One form
          </button>
        )}
      </form>
    </div>
  );
}
