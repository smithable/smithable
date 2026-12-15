// The Look tab's theme controls: a theme setting's choices, a theme color, and adding a theme.

import { humanize } from "@smithable/core";
import { useState } from "react";
import type { Run } from "./ChangeForms";
import { usePendingEdit } from "./pending-edit";
import { Segmented } from "./Segmented";
import { useUxSource } from "./UxSource";

/**
 * A theme color of the owner's (the brand color, or the background): picked, applied when the
 * picker closes; or back to the theme's own.
 */
export function ThemeSetting({
  which,
  label,
  options,
  run,
}: {
  which: "font" | "density" | "motion";
  label: string;
  options: [string, string][];
  run: Run;
}) {
  const source = useUxSource(
    ["theme", ...(which === "font" ? ["brand", which] : [which])],
    "theme",
  );
  return (
    <div className="space-y-1">
      <Segmented
        label={label}
        value={source.present ? String(source.value) : "__inherited"}
        options={[["__inherited", "Use the theme's own"], ...options]}
        onChange={(value) =>
          value === "__inherited"
            ? run("resetThemeOverride", { key: which })
            : run("setTheme", { [which]: value })
        }
      />
      <p data-override-origin className="text-xs text-muted">
        {source.present ? `App-wide override: ${humanize(String(source.value))}` : source.inherited}
      </p>
    </div>
  );
}

/** What stands beside a theme color's hex: a picked color that is not saved yet has no origin. */
export const colorOrigin = (
  source: { present: boolean; inherited: string },
  unapplied: boolean,
): string =>
  unapplied ? "Not applied yet" : source.present ? "App-wide override" : source.inherited;

export function ThemeColor({
  which,
  label,
  value,
  fallback,
  run,
}: {
  which: "primary" | "background";
  label: string;
  value?: string;
  fallback: string;
  run: Run;
}) {
  const [picked, setPicked] = useState<string>();
  const source = useUxSource(["theme", "brand", which], "theme");
  const unapplied = picked !== undefined && picked !== value;
  usePendingEdit(unapplied);
  const shown = picked ?? value ?? fallback;
  const apply = async () => {
    const submitted = picked;
    if (!submitted || submitted === value || (await run("setTheme", { [which]: submitted })))
      setPicked((current) => (current === submitted ? undefined : current));
  };
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <input
        type="color"
        aria-label={label}
        value={shown}
        onChange={(e) => setPicked(e.target.value)}
        onBlur={apply}
        className="size-9 cursor-pointer appearance-none rounded-full border border-line bg-transparent p-0 [&::-moz-color-swatch]:rounded-full [&::-moz-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-0"
      />
      <span className="text-xs text-muted">{label}</span>
      <span data-override-origin className="text-xs">
        <span className="font-mono">{shown.toUpperCase()}</span>{" "}
        <span className="text-muted">{colorOrigin(source, unapplied)}</span>
      </span>
      {unapplied && (
        <button type="button" className="text-xs font-medium text-accent" onClick={apply}>
          Use this color
        </button>
      )}
      {source.present && (
        <button
          type="button"
          className="text-xs text-muted hover:text-accent"
          aria-label={`Use the theme's own ${label.toLowerCase()}`}
          onClick={async () => {
            const submitted = picked;
            if (await run("resetThemeOverride", { key: which }))
              setPicked((current) => (current === submitted ? undefined : current));
          }}
        >
          Use the theme's own
        </button>
      )}
    </div>
  );
}

/**
 * "Add a theme" (look.md §3): a theme file dropped, chosen or pasted, added with addTheme and
 * used at once; a refusal (the file's problems, a taken name) comes back as the change's message.
 */
export function AddTheme({ run }: { run: Run }) {
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  usePendingEdit(Boolean(name || text));
  const read = async (file: File | undefined) => {
    if (!file) return;
    setText(await file.text());
    setName(file.name.replace(/\.ya?ml$/i, ""));
  };
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-xs font-medium text-muted">Add a theme</summary>
      <form
        className="mt-2 space-y-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const named = name.trim() || /^name:\s*(\S+)/m.exec(text)?.[1] || "";
          if (await run("addTheme", { name: named, text, use: true })) {
            setName("");
            setText("");
          }
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void read(e.dataTransfer.files[0]);
        }}
      >
        <input
          type="file"
          accept=".yml,.yaml"
          aria-label="Theme file"
          onChange={(e) => void read(e.target.files?.[0])}
          className="block w-full text-xs"
        />
        <textarea
          aria-label="Theme"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={6}
          placeholder={
            'smithableTheme: 0.1\nname: forest\nfont: Inter\nlight: { primary: "#2f6f4e", … }'
          }
          className="w-full rounded border border-line p-2 font-mono text-xs"
        />
        <div className="flex items-center gap-2">
          <input
            aria-label="Theme name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="forest"
            className="h-8 flex-1 rounded border border-line px-2 text-xs"
          />
          <button
            type="submit"
            disabled={!text.trim()}
            className="h-8 rounded-md bg-accent px-3 text-xs font-medium text-white disabled:opacity-50"
          >
            Add and use for the whole app
          </button>
        </div>
        <p className="text-xs text-quiet">
          A theme is a file of colors and a font (see the spec, Themes); it is checked before it is
          added, and saved as themes/&lt;name&gt;.yml.
        </p>
      </form>
    </details>
  );
}
