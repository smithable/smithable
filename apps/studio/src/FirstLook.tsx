import { humanize } from "@smithable/core";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { styleKind } from "./AiBadge";
import { api, type LookChoices, type PictureStyles, type Project } from "./api";
import { KIND_WORDS } from "./badge-words";
import { SMITHS } from "./builder/chat-style";
import { SmithFace } from "./builder/SmithFace";
import type { Spec } from "./engine";
import { areaThemes, type LookChange, triedThemeCss } from "./first-look";
import { PictureKindCards } from "./PictureKindCards";
import { letGoTriedTheme, tryThemeInPreview } from "./preview";
import { ThemeCards } from "./ThemeCards";
import { Button, cx, Tabs, WindowCloseButton } from "./ui";

/** How long Keep waits for what suits the app before it goes on without. */
export const TOLD_MS = 5000;

/**
 * The first visit's picker: a theme card is only tried on in the preview, its CSS put into the
 * page, with no operation (T1164); picture cards use complete sets. Keep makes the changes, the
 * picture style and one setTheme; Cancel makes none. Look in the toolbar opens LookPanel instead.
 */
export function FirstLook({
  project,
  spec,
  preset: opening,
  aiBadge,
  seed,
  onRefresh,
  onKeep,
  onClose,
}: {
  project: Project;
  spec: Spec;
  preset: string;
  /** The order of the area's themes, from Studio's caller (lookSeed); without it, the usual first. */
  seed?: number;
  /** smithable.ux.yml's aiBadge: unsaid is by each picture's kind. */
  aiBadge: boolean | undefined;
  onRefresh: () => Promise<void>;
  onKeep: (
    revision: string,
    steps: ((revision: string) => Promise<LookChange>)[],
    pictures: boolean,
  ) => Promise<boolean>;
  onClose: (options: { error?: string; kept?: boolean }) => void;
}) {
  // The theme as the picker opened: what Keep compares the choice with.
  const [preset] = useState(opening);
  const [selected, setSelected] = useState(preset);
  const area = spec.ux?.theme.area;
  // What writes a theme's CSS is loaded beside the picker, without the rest of the adapter.
  const [adapter] = useState(() => import("@smithable/adapter-tanstack/themes"));
  const [pictures, setPictures] = useState<PictureStyles>();
  const [atPictures, setAtPictures] = useState(false);
  // The person's own answer, going without (no style) included; none until they give one.
  const [picked, setPicked] = useState<{ style: string | undefined }>();
  const [pictureError, setPictureError] = useState<string>();
  // What suits the app, when whoever runs Studio says so; without it every theme, and no question.
  const [choices, setChoices] = useState<LookChoices>({});
  // Both answers are in, or were waited for long enough: until then nobody knows whether the kind
  // of pictures is to be asked, and Keep would close the window over the question.
  const [told, setTold] = useState(false);
  useEffect(() => {
    let active = true;
    let waiting = true;
    let suits: LookChoices = {};
    setTold(false);
    // Once, with what was said in time; the question opens only when both answers were. What comes
    // later changes nothing under a hand, and a failed answer leaves none of an earlier app's.
    const settle = (both: boolean) => {
      if (!active || !waiting) return;
      waiting = false;
      clearTimeout(long);
      const { photographs: _, ...rest } = suits;
      setChoices(both ? suits : rest);
      setTold(true);
    };
    const long = setTimeout(() => settle(false), TOLD_MS);
    const id = project.lookProject ?? "";
    const styles = api.pictureStyles(id).then(
      (result) => {
        if (active) setPictures(result);
      },
      (reason: Error) => {
        if (active) setPictures({ styles: [], error: reason.message });
      },
    );
    const said = api.lookChoices(id).then(
      (result) => {
        suits = result;
      },
      () => undefined,
    );
    void Promise.all([styles, said]).then(() => settle(true));
    return () => {
      active = false;
      clearTimeout(long);
    };
  }, [project.lookProject]);
  const havePictures = Boolean(pictures?.offer && pictures.styles.length);
  // The kind of pictures is a step of its own only when photographs are missing; else it waits in
  // the looks window, which holds both and is opened from the line over the buttons.
  const asked = havePictures && choices.photographs === "missing";
  const [all, setAll] = useState(false);
  const pictureStep = atPictures && (asked || all);
  // The app can change while the window is open: an answer stays while its style is offered.
  const answer =
    picked && (!picked.style || pictures?.styles.some((s) => s.id === picked.style))
      ? picked
      : undefined;
  const unanswered = asked && !all && !answer;
  const offered = project.themes.map((t) => t.name);
  const best = choices.themes ?? areaThemes(spec.ux?.theme, offered, seed);
  const subject = choices.subject ?? (area && humanize(area).toLowerCase());
  const current = pictures?.styles.find((s) => s.id === pictures.current);
  const [closing, setClosing] = useState(false);
  const keeping = useRef(false);
  const [error, setError] = useState<string>();
  const heading = useRef<HTMLHeadingElement>(null);
  /** Another step: its heading is read, and the focus never stays on a button that went away. */
  const show = (pictures: boolean) => {
    flushSync(() => setAtPictures(pictures));
    heading.current?.focus();
  };
  useEffect(() => {
    const previous = document.activeElement;
    heading.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  // The card shows chosen at the click; the preview follows as soon as the CSS is written.
  const tried = useRef(0);
  const triedCss = useRef<string>(undefined);
  const open = useRef(true);
  const choose = async (theme: string) => {
    setSelected(theme);
    setError(undefined);
    const turn = ++tried.current;
    try {
      const loaded = await adapter;
      // A click whose CSS comes after Keep began or the picker closed is dropped.
      if (!open.current || turn !== tried.current) return;
      triedCss.current = triedThemeCss(loaded, spec, project, { preset: theme });
      tryThemeInPreview(triedCss.current);
    } catch (reason) {
      if (turn === tried.current) setError((reason as Error).message);
    }
  };
  // Whatever closes the picker without Keep (Cancel, Escape, leaving the app) takes the tried
  // theme off the preview.
  const kept = useRef(false);
  useEffect(
    () => () => {
      open.current = false;
      letGoTriedTheme(!kept.current);
    },
    [],
  );
  // A style already put in by a Keep whose theme step was then refused is not put in again.
  const picturesKept = useRef<string>(undefined);
  const finish = async (keep: boolean) => {
    if (keeping.current) return;
    if (!keep) {
      onClose({});
      return;
    }
    keeping.current = true;
    setClosing(true);
    const lookProject = project.lookProject ?? "";
    const style = answer?.style;
    const changingPictures = Boolean(
      style && style !== pictures?.current && style !== picturesKept.current && pictures?.offer,
    );
    const failing: { step: "pictures" | "theme" } = { step: "theme" };
    const steps: ((revision: string) => Promise<LookChange>)[] = [];
    if (changingPictures)
      steps.push(async (revision) => {
        failing.step = "pictures";
        const result = await api.choosePictureStyle(
          style as string,
          revision,
          lookProject,
          pictures?.offer ?? "",
          { quiet: true },
        );
        if (result.ok) {
          picturesKept.current = style;
          failing.step = "theme";
        }
        return result;
      });
    if (selected !== preset)
      steps.push((revision) => api.chooseTheme(selected, revision, lookProject));
    // The page on screen keeps the tried theme until the new one replaces it; a page that loads
    // meanwhile is the new one, with the real theme, and must not get the tried one again.
    tried.current++;
    letGoTriedTheme(false);
    try {
      kept.current = await onKeep(project.revision ?? "", steps, changingPictures);
    } catch (reason) {
      const message = (reason as Error).message;
      if (failing.step === "pictures") setPictureError(message);
      else setError(message);
      if (triedCss.current !== undefined) tryThemeInPreview(triedCss.current);
      keeping.current = false;
      setClosing(false);
      await onRefresh();
      return;
    }
    await onRefresh();
    onClose({ kept: true });
  };
  return (
    <section
      role="dialog"
      aria-label="Choose a look"
      aria-labelledby="first-look-title"
      aria-busy={closing}
      className={cx("first-look", asked && pictureStep && !all && "first-look-whole")}
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          (event.target instanceof Element && event.target.closest("dialog[open]"))
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        void finish(false);
      }}
    >
      <div className="shrink-0 border-b border-line p-4">
        <div className="flex items-center gap-2">
          <SmithFace mood="pointing" />
          <h2
            ref={heading}
            id="first-look-title"
            tabIndex={-1}
            className="text-lg font-semibold outline-none"
          >
            {all ? "Looks" : pictureStep ? "Choose the pictures" : "Choose a look"}
          </h2>
          <div className="ml-auto">
            <WindowCloseButton
              label="Close first look"
              disabled={closing}
              onClose={() => void finish(false)}
            />
          </div>
        </div>
        {all ? (
          <div className="mt-3">
            <Tabs
              tabs={[
                ["theme", "Theme"],
                ["pictures", "Pictures"],
              ]}
              value={pictureStep ? "pictures" : "theme"}
              onChange={(tab) => setAtPictures(tab === "pictures")}
            />
          </div>
        ) : (
          <p className={cx(SMITHS, "mt-2 max-w-full")}>
            {pictureStep
              ? `I have no real photographs that suit ${choices.subject ?? "your app"} yet. What may I use instead?${choices.made === "after" ? " I make the pictures in the background, and they are ready within a few minutes." : ""}`
              : choices.themes?.length
                ? `Hi, I’m Smith. I chose a look for ${choices.subject ?? "your app"}. Try the others in the preview.`
                : "Hi, I’m Smith. Let’s give your app a look."}
          </p>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {!pictureStep ? (
          <fieldset disabled={closing}>
            <ThemeCards
              themes={project.themes}
              preset={selected}
              inUse={preset}
              best={best}
              {...(subject ? { subject } : {})}
              onChoose={(theme) => {
                void choose(theme);
              }}
            />
          </fieldset>
        ) : (
          <fieldset disabled={closing}>
            {asked && !all && (
              <p className="mb-3 text-sm text-muted">The same subject, made in both ways:</p>
            )}
            {pictures && (
              <PictureKindCards
                pictures={pictures}
                aiBadge={aiBadge}
                {...(asked && !all ? { examples: choices.examples ?? [] } : {})}
                selected={answer ? answer.style : unanswered ? undefined : pictures.current}
                answered={Boolean(answer)}
                onSelect={(style) => {
                  setPicked({ style });
                  setPictureError(undefined);
                }}
              />
            )}
            {pictureError && (
              <p role="alert" className="mt-3 text-sm text-danger">
                {pictureError}
              </p>
            )}
          </fieldset>
        )}
        {pictures?.current && !pictures.styles.some((style) => style.id === pictures.current) && (
          <p className="mt-3 text-sm text-muted">
            Your current picture style is no longer offered. The app keeps its pictures.
          </p>
        )}
        {closing && (
          <p role="status" className="mt-3 flex items-center gap-2 text-sm text-muted">
            <SmithFace mood="working" />
            Keeping your look…
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 text-sm text-danger">
            {error}
          </p>
        )}
      </div>
      {told && havePictures && !asked && !all && (
        <p className="flex shrink-0 items-center gap-2 border-t border-line px-4 pt-3 text-sm">
          <span className="text-muted">Pictures:</span>
          {current ? KIND_WORDS[styleKind(current)] : "as they are"}
          <button
            type="button"
            className="ml-auto underline underline-offset-2"
            disabled={closing}
            onClick={() => {
              setAll(true);
              show(true);
            }}
          >
            Change
          </button>
        </p>
      )}
      <div
        className={cx(
          "flex shrink-0 flex-wrap items-center gap-3 px-4 pb-4",
          told && havePictures && !asked && !all ? "pt-3" : "border-t border-line pt-4",
        )}
      >
        <Button
          disabled={closing || !told || (pictureStep && unanswered)}
          onClick={() => {
            if (asked && !pictureStep && !all) show(true);
            else void finish(true);
          }}
        >
          {asked && !pictureStep && !all ? "Next: pictures" : "Keep this look"}
        </Button>
        {asked && pictureStep && !all ? (
          <Button variant="ghost" disabled={closing} onClick={() => show(false)}>
            Back
          </Button>
        ) : (
          <Button variant="ghost" disabled={closing} onClick={() => void finish(false)}>
            Cancel
          </Button>
        )}
        {asked && !all && (
          <span className="ml-auto text-xs text-muted">{pictureStep ? "2 of 2" : "1 of 2"}</span>
        )}
      </div>
    </section>
  );
}
