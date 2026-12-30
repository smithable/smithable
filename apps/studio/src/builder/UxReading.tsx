// The Look tab's reading view (docs/design/reading-view.md §3): a list's records, or a record's
// parts, read one screen at a time. Only what the app's model has something to show for.

import {
  humanize,
  type ListReadIR,
  type ModelIR,
  type PageIR,
  type PageUx,
  READ_SECONDS,
  type ReadIR,
  readableParts,
  type SpecIR,
  screenFields,
} from "@smithable/core";
import { Select } from "../ui";
import type { Run } from "./ChangeForms";
import { NumberBox } from "./NumberBox";
import { Segmented } from "./Segmented";

type Shown = "text" | "picture" | "sound";
/** No field's name begins with an underscore. */
export const AUTO = "_auto";
export const NONE = "_none";
/** The record's view off: a field may be called "off". */
const OFF = "_off";

const showable = (model: ModelIR) => {
  const { text, picture } = screenFields(model);
  return text.may.length > 0 || picture.may.length > 0;
};

/** The lists and pictures of a record that can be its parts. */
export const partsChoices = (ir: SpecIR, model: ModelIR) =>
  readableParts(model).flatMap((f): { parts: string; target?: ModelIR }[] => {
    const type = f.type;
    if (type.kind !== "relation") return [{ parts: f.name }];
    const target = ir.models.find((m) => m.name === type.model);
    return target && showable(target) ? [{ parts: f.name, target }] : [];
  });

/**
 * What turning the view on has to name, so that it is not refused: a text, picture or sound that two
 * fields could be meant for, or a text when nothing would be shown unsaid. The first one, which
 * the row then shows and lets the owner change.
 */
export function startArgs(model: ModelIR): { text?: string; picture?: string; sound?: string } {
  const { text, picture, sound } = screenFields(model);
  const first = !text.unsaid.length && !picture.unsaid.length ? text.may[0] : text.unsaid[1];
  return {
    ...(first ? { text: (text.unsaid[0] ?? first).name } : {}),
    ...(picture.unsaid.length > 1 ? { picture: picture.unsaid[0]?.name } : {}),
    ...(sound.unsaid.length > 1 ? { sound: sound.unsaid[0]?.name } : {}),
  };
}

/** What a screen's text, picture or sound can be set to, and what it is now. */
export function shownChoice(model: ModelIR, read: ListReadIR, key: Shown) {
  const { may, unsaid } = screenFields(model)[key];
  const value = read.said.includes(key) ? (read[key] ?? NONE) : AUTO;
  // A screen shows a text or a picture, so one of them stays; a sound can always be left out.
  const other = key === "sound" || read[key === "text" ? "picture" : "text"];
  const [only, second] = unsaid;
  const options: [string, string][] = [];
  if (value === AUTO || (!second && (only || other)))
    options.push([AUTO, `Automatic (${only ? humanize(only.name) : "none"})`]);
  options.push(...may.map((f): [string, string] => [f.name, humanize(f.name)]));
  // With nothing taken unsaid, Automatic already is none.
  if (value === NONE || (other && unsaid.length)) options.push([NONE, `No ${key}`]);
  return { value, options };
}

export const shownArgs = (key: Shown, value: string) =>
  value === NONE ? { [`no${humanize(key)}`]: true } : { [key]: value === AUTO ? "" : value };

export function UxReading({
  ir,
  page,
  model,
  ux,
  run,
}: {
  ir: SpecIR;
  page: PageIR;
  model?: ModelIR;
  ux: PageUx;
  run: Run;
}) {
  if (page.pattern.kind !== "crud" || !model) return null;
  const { listRead, recordRead } = ux;
  const choices = partsChoices(ir, model);
  const list = showable(model) || listRead;
  const record = choices.length > 0 || recordRead;
  if (!list && !record) return null;
  const title = humanize(page.id);
  const setList = (args: object) => run("setListRead", { page: page.id, ...args });
  const setRecord = (args: object) => run("setRecordRead", { page: page.id, ...args });
  return (
    <fieldset className="space-y-2 text-sm">
      <legend className="mb-2 text-sm font-medium">Reading view</legend>
      {list && (
        <>
          <div className="flex items-center justify-between gap-3">
            <span>The list</span>
            <Select
              aria-label={`Reading view of the ${title} list`}
              value={listRead ? "on" : "off"}
              options={[
                ["off", "No reading view"],
                ["on", "One record at a time"],
              ]}
              onChange={(e) => setList(e.target.value === "on" ? startArgs(model) : { off: true })}
              className="w-52"
            />
          </div>
          {listRead && (
            <Screen
              label={`Reading view settings of the ${title} list`}
              model={model}
              read={listRead}
              set={setList}
            />
          )}
        </>
      )}
      {record && (
        <>
          <div className="flex items-center justify-between gap-3">
            <span>A record</span>
            <Select
              aria-label={`Reading view of a record of ${title}`}
              value={recordRead?.parts ?? OFF}
              options={[
                [OFF, "No reading view"],
                ...choices.map(({ parts }): [string, string] => [
                  parts,
                  `Its ${humanize(parts).toLowerCase()}, one at a time`,
                ]),
              ]}
              onChange={(e) => {
                const chosen = choices.find((c) => c.parts === e.target.value);
                void setRecord(
                  chosen
                    ? { parts: chosen.parts, ...(chosen.target ? startArgs(chosen.target) : {}) }
                    : { off: true },
                );
              }}
              className="w-52"
            />
          </div>
          {recordRead && (
            <Screen
              label={`Reading view settings of a record of ${title}`}
              model={ir.models.find((m) => m.name === recordRead.model)}
              read={recordRead}
              set={setRecord}
            />
          )}
        </>
      )}
    </fieldset>
  );
}

/** What one screen shows and how the screens turn: the settings both keys share. */
function Screen({
  label,
  model,
  read,
  set,
}: {
  label: string;
  /** The model a screen shows; none when the parts are a record's own pictures. */
  model: ModelIR | undefined;
  read: ListReadIR | ReadIR;
  set: (args: object) => Promise<boolean>;
}) {
  const orders = model && "parts" in read ? screenFields(model).order : [];
  return (
    <fieldset className="space-y-2 border-l border-line pl-3">
      <legend className="sr-only">{label}</legend>
      {model &&
        (["text", "picture", "sound"] as const).map((key) => {
          if (!screenFields(model)[key].may.length) return null;
          const { value, options } = shownChoice(model, read, key);
          return (
            <div key={key} className="flex items-center justify-between gap-3">
              <span>{humanize(key)}</span>
              <Select
                aria-label={`${humanize(key)} of a screen`}
                value={value}
                options={options}
                onChange={(e) => set(shownArgs(key, e.target.value))}
                className="w-44"
              />
            </div>
          );
        })}
      {orders.length > 0 && "parts" in read && (
        <div className="flex items-center justify-between gap-3">
          <span>Order</span>
          <Select
            aria-label="Order of the parts"
            value={read.order ? `${read.order.descending ? "-" : ""}${read.order.field}` : ""}
            options={[
              ["", "As they were added"],
              ...orders.flatMap((f): [string, string][] => [
                [f.name, `By ${humanize(f.name)}`],
                [`-${f.name}`, `By ${humanize(f.name)}, largest or latest first`],
              ]),
            ]}
            onChange={(e) => set({ order: e.target.value })}
            className="w-44"
          />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted">Turning</span>
        <Segmented
          label="Turning"
          value={read.turn}
          options={[
            ["hand", "By hand"],
            ["timed", "Also by itself"],
            ...(read.sound ? ([["sound", "After its sound"]] as [string, string][]) : []),
          ]}
          onChange={(turn) => set({ turn: turn === "hand" ? "" : turn })}
        />
      </div>
      {read.turn === "timed" && (
        <div className="flex items-center justify-between gap-3">
          <span>Seconds a screen stays ({READ_SECONDS.unsaid} unless set)</span>
          <div className="w-24">
            <NumberBox
              label="Seconds a screen stays"
              value={read.said.includes("seconds") ? read.seconds : undefined}
              min={READ_SECONDS.min}
              max={READ_SECONDS.max}
              integer
              onCommit={(seconds) => set({ seconds: seconds ?? "" })}
            />
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted">Opens</span>
        <Segmented
          label="Opening"
          value={read.opens}
          options={[
            ["button", "From a Read button"],
            ["page", "At once for readers"],
          ]}
          onChange={(opens) => set({ opens: opens === "button" ? "" : opens })}
        />
      </div>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={read.fade}
          onChange={(e) => set({ fade: e.target.checked ? true : "" })}
        />
        Offer to fade to black
      </label>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={read.awake}
          onChange={(e) => set({ awake: e.target.checked ? "" : false })}
        />
        Keep the screen on
      </label>
    </fieldset>
  );
}
