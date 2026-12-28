import type { Start } from "./LookEditor";

export function ThemeFile({
  STUDIO,
  name,
  start,
  openingLook,
  applyBusy,
  saving,
  switchBusy,
  text,
  setText,
  setPendingModes,
  setSaved,
}: {
  STUDIO: boolean;
  name: string;
  start: Start | undefined;
  openingLook: boolean;
  applyBusy: boolean;
  saving: boolean;
  switchBusy: boolean;
  text: string;
  setText: (edit: string | ((text: string) => string), yaml?: boolean) => void;
  setPendingModes: (modes: undefined) => void;
  setSaved: (saved: string | undefined) => void;
}) {
  return (
    <>
      {/* The theme as its file: the lab is for designers and developers and shows it; in
          Studio it is folded away, for the few who want it. */}
      {STUDIO ? (
        <details className="file">
          <summary>Show the look as a file</summary>
          <label className="file">
            themes/{name}.yml
            <textarea
              spellCheck={false}
              disabled={!start || openingLook || applyBusy || saving || switchBusy}
              value={text}
              onChange={(e) => {
                setText(e.target.value, true);
                setPendingModes(undefined);
                setSaved(undefined);
              }}
            />
          </label>
        </details>
      ) : (
        <label className="file">
          themes/{name}.yml
          <textarea
            spellCheck={false}
            disabled={!start || openingLook || applyBusy || saving || switchBusy}
            value={text}
            onChange={(e) => {
              setText(e.target.value, true);
              setPendingModes(undefined);
              setSaved(undefined);
            }}
          />
        </label>
      )}
    </>
  );
}
