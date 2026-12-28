import { LOOK_KEYS } from "@smithable/core";
import type { Dispatch, SetStateAction } from "react";
import type { previewProjectLook } from "./project-look";
import { type DraftHistory, remember } from "./theme-draft";

/** The look's settings in the person's words (Studio's Look tab says the same). */
const LOOK_LABELS: Record<(typeof LOOK_KEYS)[number], string> = {
  preset: "Look",
  primary: "Main color",
  background: "Background",
  font: "Font",
  density: "Density",
  motion: "Motion",
};

/** What the page shows and where each setting comes from; an override can give way to the draft. */
export function EffectiveLook({
  projectPreview,
  name,
  pageTitle,
  targetPage,
  STUDIO,
  setHistory,
  setSaved,
  openingLook,
  applyBusy,
  openPageLook,
}: {
  projectPreview: NonNullable<ReturnType<typeof previewProjectLook>>;
  name: string;
  pageTitle: (id: string | null) => string | null;
  targetPage: string | null;
  STUDIO: boolean;
  setHistory: Dispatch<SetStateAction<DraftHistory>>;
  setSaved: (saved: string | undefined) => void;
  openingLook: boolean;
  applyBusy: boolean;
  openPageLook: () => Promise<void>;
}) {
  return (
    <fieldset aria-label="Effective look">
      <legend>What this page shows</legend>
      <p>
        Editing {name} for {pageTitle(targetPage) ?? "the whole app"}.
        {projectPreview.look.theme.name !== projectPreview.draftName
          ? ` This page uses the look ${projectPreview.look.theme.name}, so the draft does not show on it until it is applied.`
          : " The page shows this draft, with the settings made for the page kept."}
      </p>
      <dl>
        {LOOK_KEYS.map((key) => {
          const origin = projectPreview.look.provenance[key];
          const label = STUDIO ? LOOK_LABELS[key] : key;
          return (
            <div key={key}>
              <dt>{label}</dt>
              <dd>
                {origin.kind === "theme"
                  ? origin.name === projectPreview.draftName
                    ? "this draft"
                    : STUDIO
                      ? `the saved look ${origin.name}`
                      : `${origin.source} theme ${origin.name}`
                  : origin.kind === "page-ux"
                    ? STUDIO
                      ? "this page's own setting"
                      : `Page UX (${origin.page})`
                    : origin.kind === "app-ux"
                      ? STUDIO
                        ? "the app's own setting"
                        : "App UX"
                      : "the default"}
                {key !== "preset" &&
                  (origin.kind === "app-ux" || origin.kind === "page-ux") &&
                  (STUDIO
                    ? ", which stays over the draft until it is removed"
                    : " — this override masks the draft theme value")}
                {key !== "preset" && (origin.kind === "app-ux" || origin.kind === "page-ux") && (
                  <button
                    type="button"
                    onClick={() => {
                      const reset = {
                        key,
                        ...(origin.kind === "page-ux" ? { page: origin.page } : {}),
                      };
                      setHistory((h) =>
                        remember(h, {
                          ...h.present,
                          resets: [...(h.present.resets ?? []), reset],
                        }),
                      );
                      setSaved(undefined);
                    }}
                  >
                    {STUDIO
                      ? `Use the draft's ${label.toLowerCase()} here`
                      : `Reset ${key} override in draft`}
                  </button>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      {Object.values(projectPreview.look.ignored).map((reason) => (
        <p key={reason}>{reason}</p>
      ))}
      <button type="button" disabled={openingLook || applyBusy} onClick={() => void openPageLook()}>
        {openingLook ? "Opening saved look…" : "Discard draft and open this page’s saved look"}
      </button>
    </fieldset>
  );
}
