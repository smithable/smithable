import type { ThemeIR } from "@smithable/core";
import type { Frames, Start } from "./LookEditor";

/** The common widths; the frame's edge drags to any width between them. */
const SIZES = [
  ["Phone", 390],
  ["Tablet", 820],
  ["Laptop", 1280],
  ["Desktop", 1600],
] as const;

/** Above the stage: the page, the mode and the width shown, the phone beside, greyscale. */
export function StageBar({
  start,
  onStage,
  setPage,
  mode,
  shown,
  setMode,
  width,
  setWidth,
  scale,
  beside,
  gallery,
  setBeside,
  grey,
  setGrey,
}: {
  start: Start | undefined;
  onStage: Frames[number] | undefined;
  setPage: (page: string) => void;
  mode: "light" | "dark";
  shown: ThemeIR | undefined;
  setMode: (mode: "light" | "dark") => void;
  width: number;
  setWidth: (width: number) => void;
  scale: number;
  beside: boolean;
  gallery: boolean;
  setBeside: (beside: boolean) => void;
  grey: boolean;
  setGrey: (grey: boolean) => void;
}) {
  return (
    <div className="bar">
      <fieldset aria-label="Page" data-guide="page">
        {start?.frames.map((f) => (
          <button
            type="button"
            key={f.id ?? f.label}
            aria-pressed={f === onStage}
            onClick={() => setPage(f.id ?? f.label)}
          >
            {f.label}
          </button>
        ))}
      </fieldset>
      <fieldset aria-label="Mode" data-guide="mode">
        {(["light", "dark"] as const).map((m) => (
          <button
            type="button"
            key={m}
            aria-pressed={mode === m}
            disabled={shown?.modes !== "both" && shown?.modes !== m}
            onClick={() => setMode(m)}
          >
            {m === "light" ? "Light" : "Dark"}
          </button>
        ))}
      </fieldset>
      <fieldset aria-label="Width" data-guide="width">
        {SIZES.map(([label, w]) => (
          <button type="button" key={label} aria-pressed={width === w} onClick={() => setWidth(w)}>
            {label} {w}
          </button>
        ))}
      </fieldset>
      <span data-width>
        {width} px{scale < 1 && `, shown at ${Math.round(scale * 100)} %`}
      </span>
      <label>
        <input
          type="checkbox"
          checked={beside}
          disabled={gallery}
          onChange={(e) => setBeside(e.target.checked)}
        />{" "}
        Phone beside
      </label>
      <label>
        <input type="checkbox" checked={grey} onChange={(e) => setGrey(e.target.checked)} />{" "}
        Greyscale
      </label>
    </div>
  );
}
