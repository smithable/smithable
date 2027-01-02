import type { PictureKind } from "@smithable/core";
import { BadgeNote, badgeLine, kindChoices, styleKind } from "./AiBadge";
import type { LookChoices, PictureStyles } from "./api";
import { BADGE_WORDS, KIND_WORDS } from "./badge-words";
import { AiIcon } from "./EuMark";
import { cx } from "./ui";

const LINES: Record<PictureKind, string> = {
  photograph: "Taken by people. They never carry a badge.",
  "ai-realistic": "Your visitors see the AI badge on them.",
  "ai-drawn": "No badge on them, unless you switch it on.",
};

const card = (pressed: boolean) =>
  cx(
    "w-full overflow-hidden rounded-md border text-left disabled:opacity-60",
    pressed ? "border-accent ring-4 ring-accent/40" : "border-line hover:border-line-strong",
  );

/**
 * The kind of pictures (picture-kinds.md §1), in one of two forms. Asked, because real photographs
 * are missing: one example of each AI kind, and going without. Opened in the looks window: every
 * kind, with the app's own subjects in it, the one in use marked.
 */
export function PictureKindCards({
  pictures,
  aiBadge,
  examples,
  answered = false,
  selected,
  onSelect,
}: {
  pictures: PictureStyles;
  /** smithable.ux.yml's aiBadge: unsaid is by each picture's kind. */
  aiBadge: boolean | undefined;
  /** Given when the question is asked. */
  examples?: LookChoices["examples"];
  /** The question has an answer: until then nothing is marked, going without included. */
  answered?: boolean;
  selected: string | undefined;
  /** A style's id, or none: the pictures stay as they are. */
  onSelect: (style: string | undefined) => void;
}) {
  // The kind in use first, as the app's own theme is among the themes.
  const used = (c: { styles: PictureStyles["styles"] }) =>
    c.styles.some((s) => s.id === pictures.current);
  const kinds = kindChoices(pictures.styles)
    .filter((c) => !examples || c.kind !== "photograph")
    .sort((a, b) => Number(used(b)) - Number(used(a)));
  return (
    <ul aria-label={BADGE_WORDS.kindLabel} className="space-y-3">
      {kinds.map(({ kind, styles }) => {
        const chosen = styles.find((s) => s.id === selected);
        const shown = chosen ?? styles[0];
        const example = examples?.find((e) => e.kind === kind);
        const inUse = styles.some((s) => s.id === pictures.current);
        return (
          <li key={kind}>
            <button
              type="button"
              aria-pressed={Boolean(chosen)}
              disabled={!shown}
              className={cx(card(Boolean(chosen)), example && "max-sm:flex")}
              onClick={() => onSelect(shown?.id)}
            >
              {example ? (
                <span className="relative block max-sm:w-2/5 max-sm:shrink-0">
                  <img
                    src={example.src}
                    alt={example.alt}
                    className="block h-32 w-full object-cover max-sm:h-20"
                  />
                  {kind === "ai-realistic" && (
                    <AiIcon label="AI generated" className="absolute bottom-1.5 right-1.5 size-5" />
                  )}
                </span>
              ) : (
                shown && (
                  <span className="grid grid-cols-3 gap-1 p-2 pb-0">
                    {shown.previews.map((picture) => (
                      <span key={picture.src} className="relative block">
                        <img
                          src={picture.src}
                          alt={picture.alt}
                          className="h-20 w-full rounded object-cover"
                        />
                        {kind === "ai-realistic" && (
                          <AiIcon className="absolute bottom-1 right-1 size-4" />
                        )}
                      </span>
                    ))}
                  </span>
                )
              )}
              <span className={cx("block px-3 py-2 text-sm", chosen && "bg-accent-soft")}>
                <span className="font-medium">{KIND_WORDS[kind]}</span>
                {inUse && <span className="ml-1.5 text-xs font-medium text-accent">· In use</span>}
                <span className="mt-0.5 block text-xs text-muted">
                  {shown
                    ? (aiBadge !== undefined && badgeLine(aiBadge, kind)) || LINES[kind]
                    : `For this app: ${BADGE_WORDS.notYet}.`}
                  {shown && shown.kept > 0 && (
                    <span className="block">
                      {shown.kept} of your own{" "}
                      {shown.kept === 1 ? "picture stays" : "pictures stay"}.
                    </span>
                  )}
                </span>
              </span>
            </button>
            {chosen && styles.length > 1 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {styles.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    aria-pressed={s.id === selected}
                    className={cx(
                      "rounded-md border px-2 py-1 text-xs",
                      s.id === selected ? "border-accent bg-accent-soft" : "border-line",
                    )}
                    onClick={() => onSelect(s.id)}
                  >
                    {s.name}
                  </button>
                ))}
              </div>
            )}
            {chosen && styleKind(chosen) === "ai-realistic" && (
              <div className="mt-2">
                <BadgeNote />
              </div>
            )}
          </li>
        );
      })}
      {examples && (
        <li>
          <button
            type="button"
            aria-pressed={answered && selected === undefined}
            className={card(answered && selected === undefined)}
            onClick={() => onSelect(undefined)}
          >
            <span
              className={cx(
                "block px-3 py-2 text-sm",
                answered && selected === undefined && "bg-accent-soft",
              )}
            >
              <span className="font-medium">No pictures for now</span>
              <span className="mt-0.5 block text-xs text-muted">
                The page keeps its colours and words. Add your own photographs when you like.
              </span>
            </span>
          </button>
        </li>
      )}
    </ul>
  );
}
