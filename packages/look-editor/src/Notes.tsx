import { type Diagnostic, hardToRead, type ThemeIR, themeFit } from "@smithable/core";

/** The theme's pairs that may not read, one plain sentence each: a warning, never a refusal. */
const hardToReadIn = (theme: ThemeIR): string[] => [
  ...new Set((["light", "dark"] as const).flatMap((mode) => hardToRead(theme[mode], mode))),
];

/** Under the stage: the choice waiting, what was refused, what may not read, and the fit lines. */
export function Notes({
  pendingModes,
  modes,
  setPendingModes,
  projectDraft,
  errors,
  theme,
  wrongSide,
  shown,
}: {
  pendingModes: ThemeIR["modes"] | undefined;
  modes: (value: ThemeIR["modes"], generate?: boolean) => void;
  setPendingModes: (modes: ThemeIR["modes"] | undefined) => void;
  projectDraft: { error?: string };
  errors: Diagnostic[];
  theme: ThemeIR | undefined;
  wrongSide: "light" | "dark" | undefined;
  shown: ThemeIR | undefined;
}) {
  return (
    <section className="notes" data-guide="notes">
      {pendingModes && (
        <p role="status">
          No authored palette is available for that mode.
          <button type="button" onClick={() => modes(pendingModes, true)}>
            Generate the missing palette
          </button>
          <button type="button" onClick={() => setPendingModes(undefined)}>
            Cancel
          </button>
        </p>
      )}
      {projectDraft.error && (
        <p role="alert" className="avoid">
          Preview unavailable: {projectDraft.error} The draft is kept.
        </p>
      )}
      {errors.length > 0 && (
        // Only a file that cannot make a theme (a colour that is no colour): never a choice of colours.
        <p className="avoid">
          Not applied yet: the pages show the last theme that worked. What to fix:
        </p>
      )}
      {theme &&
        hardToReadIn(theme).map((line) => (
          <p key={line} className="avoid" data-warning="">
            {line}
          </p>
        ))}
      {wrongSide && (
        <p className="avoid">
          {wrongSide === "light"
            ? "Light mode usually has a light background; with a dark one, some text may be hard to read."
            : "Dark mode usually has a dark background; with a light one, some text may be hard to read."}
        </p>
      )}
      {errors.map((d) => (
        <p key={`${d.line}-${d.message}`} className="avoid">
          {d.message}
        </p>
      ))}
      {shown &&
        themeFit(shown).map((fit) => (
          <p key={fit.rule} className={fit.verdict} data-fit={fit.rule}>
            {fit.text}
          </p>
        ))}
    </section>
  );
}
