// The look wizard's licensed photograph styles (picture-providers.md §5.1; T1877): under Real
// photographs, each style that has a picture for every slot, with its provider's credit. Choosing
// one keeps its pictures in one Keep and places them in one batch, so one undo takes all back; the
// way back puts the app's own placed files again.
import { type LibrarySlot, type LicensedStyle, slotsStyle } from "./builder/picture-suggestions";

const BATCH_STEPS = 50;

export function LicensedLook({
  styles,
  slots,
  onChoose,
  onBack,
}: {
  styles: LicensedStyle[];
  slots: LibrarySlot[];
  onChoose: (style: LicensedStyle) => void;
  onBack: () => void;
}) {
  const current = slotsStyle(slots);
  // The way back is one change too: as many steps as licensed slots with a file of their own.
  const backCount = slots.filter((s) => s.style && s.file).length;
  const canGoBack = backCount > 0 && backCount <= BATCH_STEPS;
  if (!styles.length && !canGoBack) return null;
  // One change takes at most this many steps (the host's BATCH_STEPS): a larger app is told so
  // before it chooses, never refused after (T1883).
  const tooMany = slots.length > BATCH_STEPS;
  return (
    <div className="space-y-2" data-licensed-styles>
      {tooMany && styles.length > 0 && (
        <p className="text-xs text-muted" data-licensed-too-many>
          This app has {slots.length} picture places; a style is placed in one change of at most{" "}
          {BATCH_STEPS}. Choose pictures section by section instead.
        </p>
      )}
      {styles.map((style) => (
        <div key={style.id} className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm">{style.name}</p>
            <p className="text-xs text-muted" data-licensed-credit>
              {style.credit.url ? (
                <a href={style.credit.url} target="_blank" rel="noreferrer" className="underline">
                  {style.credit.text}
                </a>
              ) : (
                style.credit.text
              )}
              {style.credit.perPicture &&
                ` · ${[...style.picks].map(([subject, p]) => `${subject} by ${p.author}`).join(", ")}`}
            </p>
          </div>
          {current === style.id ? (
            <span className="text-xs text-muted">In use</span>
          ) : tooMany ? null : (
            <button
              type="button"
              className="rounded border px-2 py-1 text-sm"
              onClick={() => onChoose(style)}
            >
              Use {style.name}
            </button>
          )}
        </div>
      ))}
      {canGoBack && (
        <button type="button" className="text-sm underline" onClick={onBack}>
          Back to the app's own pictures
        </button>
      )}
    </div>
  );
}
