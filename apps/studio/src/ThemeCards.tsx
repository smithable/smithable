import { humanize } from "@smithable/core";
import type { Project } from "./api";
import { useCodeModeOn } from "./code-jump";
import { cx } from "./ui";

/**
 * The same theme cards in Look settings and the first-look picker: the app's own theme first
 * (T1195, T4530), then those that suit the app, then the rest in the gallery's order. Trying one
 * on moves no card.
 */
export function ThemeCards({
  themes,
  preset,
  inUse = preset,
  best,
  subject,
  onChoose,
  onCustomize,
}: {
  themes: Project["themes"];
  /** The card shown pressed: the app's theme, or one only tried on in the preview. */
  preset: string;
  /** The app's own theme, when another is only tried on. */
  inUse?: string;
  /** The themes that suit the app, the best first: shown before the rest, the app's own on top. */
  best?: string[];
  /** What they suit ("a bakery"). */
  subject?: string;
  onChoose: (preset: string) => void;
  onCustomize?: (preset: string) => void;
}) {
  const codeMode = useCodeModeOn();
  const rank = (name: string) => {
    if (name === inUse) return -1;
    const at = best?.indexOf(name) ?? -1;
    return at < 0 ? themes.length : at;
  };
  // A stable sort: themes of one rank keep the gallery's order.
  const ordered = [...themes].sort((a, b) => rank(a.name) - rank(b.name));
  const first = best?.length
    ? [inUse, ...best.filter((name) => name !== inUse)]
        .slice(0, 3)
        .flatMap((name) => ordered.filter((t) => t.name === name))
    : [];
  const list = (shown: Project["themes"], label: string, wide = false) => (
    <ul aria-label={label} className="grid grid-cols-2 gap-2">
      {shown.map((t, i) => {
        const current = t.name === preset;
        const said =
          t.name === inUse ? (wide ? "Chosen" : "In use") : current ? "Trying on" : undefined;
        return (
          <li key={t.name} className={cx(wide && i === 0 && "sm:col-span-2")}>
            <button
              type="button"
              aria-label={`Use ${humanize(t.name)} theme`}
              aria-pressed={current}
              onClick={() => !current && onChoose(t.name)}
              className={cx(
                "w-full overflow-hidden rounded-md border text-left",
                current
                  ? "border-accent ring-4 ring-accent/40"
                  : "border-line hover:border-line-strong",
              )}
            >
              <img
                src={`data:image/svg+xml;utf8,${encodeURIComponent(t.thumbnail)}`}
                alt=""
                width={320}
                height={100}
                className="block h-auto w-full"
              />
              <span className={cx("block px-2 py-1.5 text-xs", current && "bg-accent-soft")}>
                <span className="font-medium">{humanize(t.name)}</span>
                {/* The one in use (or only tried on) says so in words, not only by its outline. */}
                {said && <span className="ml-1.5 font-medium text-accent">· {said}</span>}
                <span className="block text-quiet">
                  {codeMode && t.source === "project" ? `themes/${t.name}.yml · ` : ""}
                  {t.font}
                </span>
              </span>
            </button>
            {onCustomize && (
              <button
                type="button"
                className="mt-1 rounded border border-line px-2 py-1 text-xs"
                aria-label={`Customize ${humanize(t.name)}`}
                onClick={() => onCustomize(t.name)}
              >
                Customize this
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
  if (!first.length) return list(ordered, "Themes");
  return (
    <>
      <h4 className="mb-2 text-sm font-medium">Best for {subject ?? "your app"}</h4>
      {list(first, "Best themes", true)}
      <h4 className="mb-2 mt-5 text-sm font-medium">More themes</h4>
      {list(
        ordered.filter((t) => !first.includes(t)),
        "More themes",
      )}
    </>
  );
}
