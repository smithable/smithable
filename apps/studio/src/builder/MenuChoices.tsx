// The menu's placement and background (T4299): two selects with what they inherit, a note on what
// the choice does where it is, and "How it works", a dialog that explains them in plain words. The
// same pieces serve Look (whole app, written at once) and the selected navigation (staged, Apply).
import { MENU_PLACEMENTS, MENU_TONES } from "@smithable/core";
import { useEffect, useId, useRef, useState } from "react";
import { DialogHeader, Select } from "../ui";

/** The words of each placement and background; Automatic is a choice, the inherited one is not. */
export const PLACEMENT_LABELS: Record<string, string> = {
  auto: "Automatic",
  top: "Top",
  side: "Side",
  none: "None",
};
export const TONE_LABELS: Record<string, string> = {
  match: "As header",
  plain: "Plain",
  soft: "Soft",
  contrast: "Contrast",
};

/** The choice as the file says it: "" is inherited (the page's from the app, the app's from the theme). */
export interface MenuValue {
  placement: string;
  tone: string;
}

/** What the choice does here, in one sentence each, so the cause of a hidden or kept menu is said. */
export function menuNote(args: {
  placement: string;
  inheritedPlacement: string;
  headerMenuHidden: boolean;
  siteFrame: boolean;
}): string {
  const effective = args.placement || args.inheritedPlacement;
  const barOff =
    " The public top bar's own page-menu switch is off too, so the links stay hidden there until it is switched on in the top bar's settings.";
  if (effective === "none")
    return args.headerMenuHidden
      ? "Menu links are hidden here, and the public top bar's page menu is switched off too: either hides them, so both must allow them to show again. The bar keeps the name and the account."
      : "Menu links are hidden here; the bar or side panel keeps the name and the account. People can still open pages by address.";
  const base =
    effective === "side"
      ? args.siteFrame
        ? "Public pages keep their top bar: Side applies to the workspace pages."
        : "The menu sits in a side panel on a wide screen."
      : effective === "top"
        ? "The menu sits in a bar across the top."
        : "Each page uses the menu its kind has: a top bar on public pages, the app's menu on workspace pages.";
  return args.headerMenuHidden ? base + barOff : base;
}

export function MenuChoices({
  idPrefix,
  scope,
  value,
  inheritedFrom,
  inheritedPlacement,
  siteFrame = false,
  headerMenuHidden = false,
  showTone = true,
  disabled,
  onChange,
}: {
  idPrefix: string;
  /** "the whole app" or "this page", for the labels read aloud. */
  scope: string;
  value: MenuValue;
  /** Where an unsaid choice comes from: "the theme" or "the whole app". */
  inheritedFrom: string;
  /** What an unsaid placement is for this scope, to say the effect (auto, or the app's). */
  inheritedPlacement: string;
  /** The page is in the public site's frame: Side is not offered. */
  siteFrame?: boolean;
  headerMenuHidden?: boolean;
  showTone?: boolean;
  disabled?: boolean;
  onChange: (key: "placement" | "tone", value: string) => void;
}) {
  const [info, setInfo] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const placementId = `${idPrefix}-placement`;
  const toneId = `${idPrefix}-tone`;
  const noteId = useId();
  return (
    <div className="space-y-2 text-sm" data-menu-choices>
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={placementId}>Menu placement</label>
        <span className="flex items-center gap-2">
          <button
            ref={opener}
            type="button"
            className="grid size-8 shrink-0 place-items-center rounded-full border border-line text-xs font-semibold italic"
            aria-label="How the menu choices work"
            aria-haspopup="dialog"
            title="How it works"
            onClick={() => setInfo(true)}
          >
            <span aria-hidden="true">i</span>
          </button>
          <Select
            id={placementId}
            aria-label={`Menu placement for ${scope}`}
            aria-describedby={noteId}
            value={value.placement}
            disabled={disabled}
            options={[
              ["", `Inherited from ${inheritedFrom}`],
              ...MENU_PLACEMENTS.filter((word) => !(siteFrame && word === "side")).map(
                (word): [string, string] => [word, PLACEMENT_LABELS[word] ?? word],
              ),
            ]}
            onChange={(event) => onChange("placement", event.target.value)}
          />
        </span>
      </div>
      <p id={noteId} className="text-xs text-muted" data-menu-note>
        {menuNote({
          placement: value.placement,
          inheritedPlacement,
          headerMenuHidden,
          siteFrame,
        })}
      </p>
      {siteFrame && (
        <p className="text-xs text-muted">
          Side is for the workspace; this page's frame is public.
        </p>
      )}
      {showTone && (
        <div className="flex items-center justify-between gap-3">
          <label htmlFor={toneId}>Menu background</label>
          <Select
            id={toneId}
            aria-label={`Menu background for ${scope}`}
            value={value.tone}
            disabled={disabled}
            options={[
              ["", `Inherited from ${inheritedFrom}`],
              ...MENU_TONES.map((word): [string, string] => [word, TONE_LABELS[word] ?? word]),
            ]}
            onChange={(event) => onChange("tone", event.target.value)}
          />
        </div>
      )}
      {info && (
        <MenuInfo
          onClose={() => {
            setInfo(false);
            // The dialog hands focus back; this makes sure when the browser does not.
            queueMicrotask(() => opener.current?.focus());
          }}
        />
      )}
    </div>
  );
}

/** The plain words, in a native dialog: Escape and × close it and focus goes back to ⓘ. */
export function MenuInfo({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const shown = dialog.current;
    if (shown && !shown.open) shown.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label="How the menu choices work"
      className="m-auto w-[min(34rem,92vw)] rounded-lg bg-panel p-0 text-sm text-fg shadow-xl backdrop:bg-black/30"
      onClose={onClose}
      // Escape closes this dialog only (the native cancel); the panel around it stays open.
      onKeyDown={(event) => {
        if (event.key === "Escape") event.stopPropagation();
      }}
    >
      <DialogHeader
        title="How the menu choices work"
        closeLabel="Close how the menu choices work"
        onClose={() => dialog.current?.close()}
      />
      <div className="space-y-3 p-5">
        <p>
          <b>Automatic</b> lets each page use the menu its kind has: a top bar on public pages, and
          the app's menu (a side menu unless the app or theme says top) on workspace pages. Choosing
          Automatic is a choice of its own, and it wins over a placement the whole app or the theme
          gives. <b>Inherited</b> means the whole app or the theme decides.
        </p>
        <p>
          <b>Top</b>, <b>Side</b> and <b>None</b> change only where the menu's links sit. None hides
          the links; the bar or side panel keeps the name and the account. Side is for workspace
          pages: public pages keep their top bar.
        </p>
        <p>
          <b>Menu background</b> is <b>As header</b> (the menu's own colours), <b>Plain</b>,{" "}
          <b>Soft</b> or <b>Contrast</b>. It colours the workspace menu; the public top bar follows
          its Header style.
        </p>
        <p>
          Hiding the menu or Sign in never changes who may open a page. A restaurant can hide Sign
          in from guests on its public site while staff still sign in at the site's address followed
          by <code>/sign-in</code>; that route stays, and Look keeps a Copy /sign-in button for it.
        </p>
      </div>
      <div className="flex justify-end px-5 pb-5">
        <button
          type="button"
          className="min-h-8 rounded border border-line px-3"
          onClick={() => dialog.current?.close()}
        >
          Close
        </button>
      </div>
    </dialog>
  );
}
