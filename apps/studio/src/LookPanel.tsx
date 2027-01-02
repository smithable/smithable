import {
  hasSite,
  humanize,
  type PictureKind,
  SITE_HEADER_PARTS,
  themeNamed,
} from "@smithable/core";
import { type RefObject, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { parseDocument } from "yaml";
import {
  BadgeNote,
  BadgeSwitch,
  badgeValue,
  kindChoices,
  ShowBadgesHere,
  startingKind,
} from "./AiBadge";
import { api, type LookChoices, type PictureStyles, type Project } from "./api";
import { BADGE_WORDS, KIND_WORDS } from "./badge-words";
import { openMenuPage as openMenuPageOf } from "./builder/menu-page";
import {
  backSteps,
  covers,
  keepPictures,
  type LibrarySlot,
  type LicensedStyle,
  licensedStyles,
  pickedIds,
  slotsStyle,
  swapSteps,
} from "./builder/picture-suggestions";
import { SiteHeader } from "./builder/SiteHeader";
import type { Spec } from "./engine";
import {
  areaThemes,
  draftAfterApply,
  draftIsEmpty,
  draftSteps,
  draftWords,
  type LookDraft,
  LookSession,
  triedThemeCss,
} from "./first-look";
import { LicensedLook } from "./LicensedLook";
import {
  AppLook,
  appSettingValues,
  FontSelect,
  HeaderStyle,
  ImportTheme,
  MenuLook,
  PageMenuLook,
} from "./LookAppSettings";
import { type Custom, customNames, customPages, customWords, isCustom } from "./look-customs";
import { BrandColor, OWN, Row } from "./look-rows";
import {
  APP,
  currentPage,
  decide,
  type Intent,
  type LookTarget,
  reconcile,
  sameTarget,
  settleVisit,
  startVisit,
  VISIT_MS,
  type Visit,
  visitFailed,
} from "./look-target";
import {
  holdPreviewPage,
  isPreviewMessage,
  letGoTriedTheme,
  scrollPreviewToSection,
  tryThemeInPreview,
} from "./preview";
import { ThemeCards } from "./ThemeCards";
import { Button, cx, Select, WindowCloseButton } from "./ui";

/** The settings Look shows, each a key of smithable.ux.yml's theme (look.md §1). */
const SETTINGS = {
  font: ["brand", "font"],
  density: ["density"],
  primary: ["brand", "primary"],
} as const;
/** The light and dark modes a theme has, in words (look.md §3). */
const modesOf = (preset: string, own: Project["ownThemes"]) => {
  const modes = themeNamed(preset, own)?.modes;
  return modes === "both" ? "Light and Dark" : modes === "dark" ? "Dark" : "Light";
};
/** Where a theme lives in the ux file: the app's, or a landing page's own. */
const themeAt = (page?: string) => (page ? ["pages", page, "theme"] : ["theme"]);
type Setting = keyof typeof SETTINGS;

type LookRemoval = { page: string; section?: string; revision: string; trigger: HTMLButtonElement };

function ConfirmLookRemoval({
  label,
  onCancel,
  onRemove,
}: {
  label: string;
  onCancel: () => void;
  onRemove: () => void;
}) {
  const id = useId();
  const modal = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    modal.current?.showModal();
    cancel.current?.focus();
  }, []);
  return (
    <dialog
      ref={modal}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-detail`}
      className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-sm overflow-auto rounded-lg border border-line bg-panel p-4 text-fg shadow-xl backdrop:bg-black/40"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <h2 id={`${id}-title`} className="text-lg font-semibold">
        Remove the saved look for {label}?
      </h2>
      <p id={`${id}-detail`} className="mt-2 text-sm text-muted">
        This takes effect immediately. Other drafts stay pending. You can undo it from Changes.
      </p>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button
          type="button"
          ref={cancel}
          className="rounded-md px-3 py-2 text-sm hover:bg-subtle"
          onClick={onCancel}
        >
          Cancel
        </button>
        <Button onClick={onRemove}>Remove saved look</Button>
      </div>
    </dialog>
  );
}

/**
 * Look (T1145): the whole app's most used look settings beside the running preview. The theme, the
 * font, the density and the brand color are only tried on in the preview, as the first visit's
 * picker does (T1164, T4161), and Apply (at the foot, once something is tried on) makes them one
 * operation or one batch, one Undo step. The pictures, the AI badge and the site's top bar are
 * applied at once through the operation layer: they cannot be shown without being written. Close
 * (X, Escape) keeps what was applied and applies what is tried on too (T1195); Cancel drops what is
 * tried on and undoes this panel's own changes, and refuses when another writer changed the app
 * in between. Customize writes the font, density and color tried on as this panel's change, then
 * opens the theme lab on a draft of the tried theme (else the app's), handing this panel's changes
 * over so the lab's Cancel undoes all.
 */
export function LookPanel({
  project,
  spec,
  place,
  previewPath,
  onVisit,
  onRefresh,
  onCustomize,
  closeFromToolbar,
  away = false,
  spent = 0,
  onClose,
}: {
  project: Project;
  spec: Spec;
  place: "left" | "right" | "sheet";
  /** The page the preview is on now (T4296): what Current page means. */
  previewPath: string;
  /** Show this page in the preview (a clean visit from the list of customized pages). */
  onVisit: (path: string) => void;
  onRefresh: () => Promise<void>;
  /** Customize: the lab opens on this theme, this panel's changes still undoable, and Look waits. */
  onCustomize: (lab: {
    theme?: string;
    settings?: LookDraft;
    page?: string;
    session: LookSession;
  }) => void;
  closeFromToolbar: RefObject<(() => void) | undefined>;
  /** The lab is open on top: Look stays, hidden, with its draft. */
  away?: boolean;
  /** Counts the times the lab kept what Look had tried: that draft is spent. */
  spent?: number;
  onClose: (options: { error?: string; kept?: boolean }) => void;
}) {
  const lookProject = project.lookProject ?? "";
  const authored = (text: string | undefined, setting: Setting, page?: string) => {
    const value = parseDocument(text ?? "").getIn([...themeAt(page), ...SETTINGS[setting]]);
    return value === undefined || value === null ? OWN : String(value);
  };
  const [session] = useState(
    () =>
      new LookSession(
        {
          values: {
            preset: spec.ux?.theme.preset,
            font: authored(project.files.ux, "font"),
            density: authored(project.files.ux, "density"),
            primary: authored(project.files.ux, "primary"),
            ...appSettingValues(project.files.ux),
            aiBadge: badgeValue(spec.ux?.aiBadge),
            builtWith: spec.ux?.builtWith ? "on" : "off",
            ...Object.fromEntries(
              SITE_HEADER_PARTS.map((part) => [
                `header.${part}`,
                spec.ux?.header?.[part] === false ? "hide" : "show",
              ]),
            ),
          },
          revision: project.revision ?? "",
        },
        (change, revision, keepNewerLook) =>
          api.undoThemeChoice(change, revision, lookProject, keepNewerLook),
      ),
  );
  const [pictures, setPictures] = useState<PictureStyles>();
  useEffect(() => {
    let active = true;
    api.pictureStyles(lookProject).then(
      (result) => {
        if (!active) return;
        setPictures(result);
        if (result.current) session.know("pictures", result.current);
      },
      (reason: Error) => {
        if (active) setPictures({ styles: [], error: reason.message });
      },
    );
    return () => {
      active = false;
    };
  }, [lookProject, session]);
  // The themes that suit the app, as the first look had them: on a checkout by its area.
  const [choices, setChoices] = useState<LookChoices>({});
  useEffect(() => {
    let active = true;
    api.lookChoices(lookProject).then(
      (result) => active && setChoices(result),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [lookProject]);
  const area = spec.ux?.theme.area;
  const subject = choices.subject ?? (area && humanize(area).toLowerCase());
  const best =
    choices.themes ??
    areaThemes(
      spec.ux?.theme,
      project.themes.map((t) => t.name),
    );
  // The hosted service's licensed styles that can dress every slot; none locally.
  const [licensed, setLicensed] = useState<LicensedStyle[]>([]);
  const slots = pictures?.slots;
  // Read again only when the subjects change, not on every refresh of the answer.
  const subjects = [...new Set((slots ?? []).map((s) => s.subject.trim().toLowerCase()))]
    .sort()
    .join("\n");
  useEffect(() => {
    let active = true;
    const wanted = subjects ? subjects.split("\n").map((subject) => ({ subject })) : [];
    void licensedStyles(wanted as LibrarySlot[]).then((found) => active && setLicensed(found));
    return () => {
      active = false;
    };
  }, [subjects]);
  const [pending, setPending] = useState(0);
  const pendingNow = useRef(0);
  const countPending = (delta: number) => {
    pendingNow.current += delta;
    setPending(pendingNow.current);
  };
  // The lab kept what was tried on here (its Apply, or Save them): nothing is tried on any more.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the lab says so
  useEffect(() => {
    if (spent > 0) update({});
  }, [spent]);
  const [removal, setRemoval] = useState<LookRemoval>();
  const removing = useRef(false);
  const [closing, setClosing] = useState(false);
  // A brand color still waiting out its pause when Look closes is dropped, not applied.
  const closed = useRef(false);
  const [error, setError] = useState<string>();
  // A refusal of a switch, a visit, Customize or a preview navigation: said above the buttons, in
  // sight on a phone's sheet too (T4296).
  const [notice, setNotice] = useState<string>();
  // A visit to a page of the list: the target changes only once the preview shows the page.
  const [visiting, setVisiting] = useState<Visit>();
  // What this draft is for: the whole app, or the landing page the preview is on (T4296).
  const landings = {
    pages: (spec.ir?.pages ?? [])
      .filter((page) => page.pattern.kind === "landing")
      .map((page) => ({ id: page.id, route: page.route })),
  };
  const [target, setTarget] = useState<LookTarget>(APP);
  const pageId = target.kind === "page" ? target.id : undefined;
  const wholeApp = target.kind === "app";
  const appPreset = spec.ux?.theme.preset ?? "";
  const customs = customPages(project.files.ux ?? "");
  const pageCustoms = customs.find((page) => page.id === pageId)?.customs ?? [];
  const pageIsOwn = (key: string) =>
    pageId && isCustom(pageCustoms, key) ? "set for this page" : undefined;
  const preset = pageId
    ? String(
        parseDocument(project.files.ux ?? "").getIn([...themeAt(pageId), "preset"]) ?? appPreset,
      )
    : appPreset;
  const heading = useRef<HTMLHeadingElement>(null);
  const customizeActions = useRef<HTMLSpanElement>(null);
  const wasAway = useRef(away);
  useLayoutEffect(() => {
    if (wasAway.current && !away)
      (
        customizeActions.current?.querySelector<HTMLButtonElement>("button:not(:disabled)") ??
        heading.current
      )?.focus({ preventScroll: true });
    wasAway.current = away;
  }, [away]);
  // It hangs under Studio's header, whatever rows the header shows.
  const [top, setTop] = useState(0);
  useLayoutEffect(() => {
    const header = document.querySelector("[data-studio-header]");
    if (!header) return;
    const measure = () => setTop(header.getBoundingClientRect().bottom);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  // Closing Look returns focus to the control that opened it.
  useEffect(() => {
    const previous = document.activeElement;
    heading.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  const change = async (
    key: string,
    value: string,
    apply: (
      revision: string,
    ) => Promise<{ ok: boolean; output: string; change?: string; revision?: string }>,
    page?: string,
    // Said beside the control that asked, instead of below the panel (T4163).
    report?: (message: string | undefined) => void,
  ) => {
    if (closed.current || removing.current) return false;
    countPending(1);
    setError(undefined);
    report?.(undefined);
    try {
      await session.set(key, value, apply, page);
      return true;
    } catch (reason) {
      if (report) report((reason as Error).message);
      else setError((reason as Error).message);
      return false;
    } finally {
      try {
        await onRefresh();
      } catch (reason) {
        setError((message) => message ?? (reason as Error).message);
      } finally {
        countPending(-1);
      }
    }
  };
  // The app-wide settings written at once (base color, motion, menu): one change each, in Look's
  // session, so Cancel takes them back with the rest.
  const [backgroundRefused, setBackgroundRefused] = useState<{
    message: string;
    uncertain: boolean;
  }>();
  const [headerRefused, setHeaderRefused] = useState<{ message: string; uncertain: boolean }>();
  const write = (key: string, value: string, operation: string, args: Record<string, unknown>) =>
    change(
      key,
      value,
      (revision) => api.lookChange(operation, args, revision, lookProject),
      undefined,
      key === "field"
        ? (message) =>
            setBackgroundRefused(message ? { message, uncertain: session.refused } : undefined)
        : key === "headerLook"
          ? (message) =>
              setHeaderRefused(message ? { message, uncertain: session.refused } : undefined)
          : undefined,
    );
  const added = useRef(0);
  const add = async (args: Record<string, unknown>) => {
    const done = await write(`theme.${++added.current}`, String(args.name), "addTheme", args);
    if (done && args.use) session.know("preset", String(args.name));
    return done;
  };
  // The tried theme's CSS is written again whenever the app's other settings change, so the
  // preview shows the theme with the font, density and color as they are now.
  const [adapter] = useState(() => import("@smithable/adapter-tanstack/themes"));
  const [draft, setDraft] = useState<LookDraft>({});
  const draftNow = useRef<LookDraft>({});
  const tried = !draftIsEmpty(draft);
  const applying = useRef(false);
  const applies = useRef(0);
  const previewed = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!tried) return;
    let active = true;
    // The draft itself is always current (Apply reads it); only the preview's rebuild waits while
    // a color is dragged.
    const wait = draft.primary !== previewed.current ? 120 : 0;
    previewed.current = draft.primary;
    const timer = setTimeout(() => {
      if (active) preview();
    }, wait);
    const preview = () =>
      adapter.then(
        (loaded) => {
          // Not after Apply: the refresh inside it re-renders while `tried` is still set.
          if (!active || closed.current || applying.current || draftNow.current !== draft) return;
          try {
            tryThemeInPreview(triedThemeCss(loaded, spec, project, draft, pageId));
          } catch (reason) {
            setError((reason as Error).message);
          }
        },
        (reason: Error) => active && setError(reason.message),
      );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [adapter, tried, draft, spec, project, pageId]);
  // Closing the panel any way takes a look only tried on off the preview.
  useEffect(() => () => letGoTriedTheme(!draftIsEmpty(draftNow.current)), []);
  // A draft keeps only what differs from the app: choosing the app's own value again drops it.
  const update = (next: LookDraft) => {
    const clean = Object.fromEntries(
      Object.entries(next).filter(([, value]) => value !== undefined),
    ) as LookDraft;
    draftNow.current = clean;
    setDraft(clean);
    if (draftIsEmpty(clean)) {
      letGoTriedTheme(true);
      setNotice(undefined);
    } else setVisiting(undefined);
  };
  // One target at a time: what each intent may do while the draft holds unapplied changes is
  // look-target.ts's (T4296). A refusal says why and changes nothing.
  const allowed = (intent: Intent) => {
    const result = decide({ target, draft: draftNow.current }, intent, landings);
    if (!result.allow) {
      setNotice(result.reason);
      return undefined;
    }
    setNotice(undefined);
    return result;
  };
  // A visit changes the target only once the preview shows the page: until then (or when it never
  // does, a page that needs a sign-in) the draft stays aimed at the page it was. An edit, a switch
  // or Customize ends a visit; a Retry goes through the same guard as the first visit; and the
  // arrival is judged again against the draft as it is then.
  const visitPending = visiting !== undefined && visiting.failed === undefined;
  const switchTo = (to: LookTarget) => {
    const result = allowed({ type: "switch", to });
    if (!result) return;
    setVisiting(undefined);
    setTarget(result.state.target);
  };
  const settle = (from: Visit | undefined, path: string) => {
    const settled = settleVisit({ target, draft: draftNow.current }, from, path, landings);
    if (!settled) return false;
    setVisiting(undefined);
    if (settled.done) {
      setTarget(settled.target);
      if (settled.section && from) scrollPreviewToSection(settled.section, from.route);
    } else setNotice(settled.reason);
    return true;
  };
  const visit = (route: string, section?: string) => {
    const result = allowed({ type: "visit", route, ...(section ? { section } : {}) });
    if (!result || !result.go) return setVisiting(undefined);
    const next = startVisit(route, section, result.state.target);
    if (settle(next, previewPath)) return;
    setVisiting(next);
    onVisit(route);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: a visit is settled by where the preview is, or by time
  useEffect(() => {
    if (settle(visiting, previewPath) || !visitPending) return;
    const timer = setTimeout(() => setVisiting((now) => now && visitFailed(now)), VISIT_MS);
    return () => clearTimeout(timer);
  }, [previewPath, visiting]);
  const here = currentPage(previewPath, landings);
  // The page the preview shows when it is not a landing page: its menu is chosen here too, whole app
  // or not, without a look of its own for the page (T4299).
  const openMenuPage = openMenuPageOf(spec, previewPath);
  // The preview is kept on a page while a look for it is only tried on; it says when it stayed.
  useEffect(() => {
    holdPreviewPage(target.kind === "page" && tried ? target.route : null);
  }, [target, tried]);
  useEffect(() => () => holdPreviewPage(null), []);
  useEffect(() => {
    const heard = (event: MessageEvent) => {
      if (isPreviewMessage(event) && event.data.type === "navigation-held")
        setNotice("Apply or cancel the changes to this page before you leave it.");
    };
    window.addEventListener("message", heard);
    return () => window.removeEventListener("message", heard);
  }, []);
  // A clean Current page follows the preview to the page it is on now; a page that can no longer
  // have a look of its own sends Look back to the whole app and says so.
  // biome-ignore lint/correctness/useExhaustiveDependencies: follows the preview and the app's pages only
  useEffect(() => {
    if (target.kind !== "page" || tried || visiting) return;
    if (!sameTarget(target, here.ok ? here.target : APP)) setTarget(here.ok ? here.target : APP);
  }, [previewPath, tried, visiting]);
  const pagesKey = landings.pages.map((page) => `${page.id}=${page.route}`).join(" ");
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the app's landing pages change
  useEffect(() => {
    const next = reconcile({ target, draft: draftNow.current }, landings);
    if (next.state.target === target) return;
    update({});
    setTarget(next.state.target);
    if (next.note) setNotice(next.note);
  }, [pagesKey]);
  const choose = (theme: string) =>
    update({
      ...draftNow.current,
      preset: theme === preset ? undefined : theme,
    });
  const chooseSetting = (key: Setting, value: string) =>
    update({
      ...draftNow.current,
      [key]: value === authored(project.files.ux, key, pageId) ? undefined : value,
    });
  const conflictsWithDraft = (page: string, section?: string) =>
    section === undefined && page === pageId && !draftIsEmpty(draftNow.current);
  const askRemoval = (page: string, section: string | undefined, trigger: HTMLButtonElement) => {
    if (conflictsWithDraft(page, section)) {
      setNotice("Apply or cancel the changes to this page before removing its saved look.");
      return;
    }
    if (!project.revision) {
      setError("The saved look could not be checked. Reopen Look to retry.");
      return;
    }
    setNotice(undefined);
    setRemoval({ page, section, revision: project.revision, trigger });
  };
  const dismissRemoval = (request: LookRemoval) => {
    setRemoval(undefined);
    requestAnimationFrame(() =>
      (request.trigger.isConnected ? request.trigger : heading.current)?.focus(),
    );
  };
  const remove = async (request: LookRemoval) => {
    if (removing.current || applying.current || closed.current) return;
    setRemoval(undefined);
    if (conflictsWithDraft(request.page, request.section)) {
      setNotice("Apply or cancel the changes to this page before removing its saved look.");
      request.trigger.focus();
      return;
    }
    removing.current = true;
    countPending(1);
    setError(undefined);
    try {
      const { page, section, revision } = request;
      await session.remove(
        revision,
        (expected) =>
          api.lookChange(
            "removeLookOverride",
            { page, ...(section !== undefined ? { section } : {}) },
            expected,
            lookProject,
          ),
        section === undefined ? page : undefined,
      );
      setNotice("Saved look removed.");
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      try {
        await onRefresh();
      } catch (reason) {
        setError((message) => message ?? (reason as Error).message);
      } finally {
        removing.current = false;
        countPending(-1);
        heading.current?.focus();
      }
    }
  };
  // Keeps what is tried on: one operation, or one batch, so one Undo step. Each Apply has its own
  // key in the session, so a second one does not undo the first.
  const applyDraft = async (): Promise<boolean> => {
    if (applying.current || removing.current) return false;
    const taken = draftNow.current;
    const steps = draftSteps(taken, pageId);
    if (!steps.length) return true;
    applying.current = true;
    // This page keeps the tried look until it is written.
    letGoTriedTheme(false);
    try {
      const [only] = steps;
      const ok = await change(
        `apply-${++applies.current}`,
        JSON.stringify(taken),
        (revision) =>
          steps.length === 1 && only
            ? api.lookChange(only.op, only.args, revision, lookProject)
            : api.lookChange(
                "batch",
                { operations: steps, label: "Apply the look" },
                revision,
                lookProject,
                undefined,
                true,
              ),
        pageId,
      );
      if (ok) {
        // Only what was kept comes off: a color changed while the write ran is still tried on.
        update(draftAfterApply(draftNow.current, taken));
        // The preview may take the new stylesheet without a new page: the tried CSS comes off,
        // or it would hide every later change; what is still tried on is shown again by the effect.
        letGoTriedTheme(true);
        return true;
      }
    } finally {
      applying.current = false;
    }
    // Refused: it stays tried on, and Apply can be pressed again.
    try {
      const loaded = await adapter;
      if (!closed.current && !draftIsEmpty(draftNow.current))
        tryThemeInPreview(triedThemeCss(loaded, spec, project, draftNow.current, pageId));
    } catch (reason) {
      setError((reason as Error).message);
    }
    return false;
  };
  const close = async (keep: boolean, customize = false) => {
    if (closed.current || applying.current || removing.current || pendingNow.current) return;
    if (customize && !allowed({ type: "customize" })) return;
    setVisiting(undefined);
    // X and Escape apply what is only tried on; a refused one keeps the panel open, still tried.
    // Customize writes nothing: the theme and the settings tried on go to the lab as a draft.
    if (keep && !customize && !draftIsEmpty(draftNow.current) && !(await applyDraft())) return;
    if (customize) {
      // The lab's Cancel undoes this session. Closing the lab or going back returns here.
      const { preset: theme, ...settings } = draftNow.current;
      await onRefresh();
      onCustomize({
        ...(theme ? { theme } : {}),
        ...(draftIsEmpty(settings) ? {} : { settings }),
        ...(pageId ? { page: pageId } : {}),
        session,
      });
      return;
    }
    closed.current = true;
    setClosing(true);
    let refusal: string | undefined;
    try {
      await session.finish(keep, undefined, project.revision);
    } catch (reason) {
      refusal = `Cancel could not restore the opening look: ${(reason as Error).message} Review the changes in Changes.`;
    }
    await onRefresh();
    onClose({ ...(refusal ? { error: refusal } : {}), kept: keep && session.changed });
  };
  useLayoutEffect(() => {
    const request = () => {
      if (!away) void close(true);
    };
    closeFromToolbar.current = request;
    return () => {
      if (closeFromToolbar.current === request) closeFromToolbar.current = undefined;
    };
  });
  const id = useId();
  const ux = project.files.ux;
  // Pictures are the whole app's: a page's own look has none of them (T4296).
  const styles = wholeApp && pictures?.offer ? pictures.styles : [];
  // The kind of pictures comes before their style (picture-kinds.md §1): the kind shown is the
  // one chosen here, else the current style's.
  const [chosenKind, setKind] = useState<PictureKind>();
  // A licensed style in use is a photograph's, whatever library style is recorded (T1883).
  const kind =
    chosenKind ??
    (slots && slotsStyle(slots) ? "photograph" : startingKind(styles, pictures?.current));
  const ofKind = kindChoices(styles).find((c) => c.kind === kind)?.styles ?? [];
  const busy = closing || session.refused || visitPending || removing.current;
  const removeButton = (page: string, section?: string) => {
    const label =
      section === undefined ? humanize(page) : `${humanize(section)} on ${humanize(page)}`;
    return (
      <button
        type="button"
        aria-label={`Remove saved look for ${label}`}
        title={`Remove saved look for ${label}`}
        disabled={busy || pending > 0}
        className="inline-grid size-9 shrink-0 place-items-center rounded-md text-lg text-muted hover:bg-subtle hover:text-fg focus-visible:outline"
        onClick={(event) => askRemoval(page, section, event.currentTarget)}
      >
        <span aria-hidden="true">×</span>
      </button>
    );
  };
  const customizedRow = (page: string, customs: Custom[], route?: string, section?: string) => (
    <div className="flex items-start gap-1">
      <div className="min-w-0 flex-1 py-2">
        <button
          type="button"
          disabled={busy || route === undefined}
          className="text-left underline-offset-2 hover:underline"
          onClick={() => route !== undefined && visit(route, section)}
        >
          {humanize(section ?? page)}
        </button>{" "}
        <span className="text-muted" title={customWords(customs)}>
          {customNames(customs).join(", ")}
        </span>
      </div>
      {customs.length > 0 && route !== undefined && removeButton(page, section)}
    </div>
  );
  const refreshPictures = () =>
    api.pictureStyles(lookProject).then(
      (result) => setPictures({ ...result }),
      () => undefined,
    );
  return (
    <aside
      aria-labelledby={`${id}-title`}
      aria-busy={pending > 0 || closing}
      data-look-panel={place}
      className={cx("look-panel", `look-panel-${place}`)}
      style={{ ...(place === "sheet" ? {} : { top }), ...(away ? { display: "none" } : {}) }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        void close(true);
      }}
    >
      <div className="flex shrink-0 items-start justify-between gap-2 px-4 pt-4">
        <div>
          <h2
            ref={heading}
            id={`${id}-title`}
            tabIndex={-1}
            className="text-lg font-semibold outline-none"
          >
            Look
          </h2>
          <p className="text-sm text-muted">
            {target.kind === "app" ? "Whole app" : `This page · ${target.route}`}
          </p>
        </div>
        <WindowCloseButton
          label="Apply and close Look"
          disabled={closing || pending > 0}
          onClose={() => void close(true)}
        />
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-auto px-4 py-3">
        <div className="space-y-1">
          <fieldset
            aria-describedby={`${id}-target-note`}
            className="flex gap-1 rounded-md bg-subtle p-1"
          >
            <legend className="sr-only">What Look changes</legend>
            {(["app", "page"] as const).map((kind) => {
              const on = target.kind === kind;
              const off = kind === "page" && !here.ok;
              return (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={on}
                  aria-disabled={off || undefined}
                  disabled={busy}
                  data-look-target={kind}
                  title={off ? (here.ok ? undefined : here.reason) : undefined}
                  onClick={() => {
                    if (on) return;
                    if (kind === "app") switchTo(APP);
                    else if (here.ok) switchTo(here.target);
                    else setNotice(here.reason);
                  }}
                  className={cx(
                    "flex-1 rounded px-2 py-1 text-sm",
                    on ? "bg-card font-medium shadow-sm" : "text-muted",
                    off && "opacity-60",
                  )}
                >
                  {kind === "app" ? "Whole app" : "Current page"}
                </button>
              );
            })}
          </fieldset>
          {visiting?.failed && (
            <p role="alert" className="text-sm text-danger">
              {visiting.failed}{" "}
              <button
                type="button"
                className="underline"
                onClick={() => visit(visiting.route, visiting.section)}
              >
                Retry
              </button>{" "}
              <button type="button" className="underline" onClick={() => setVisiting(undefined)}>
                Dismiss
              </button>
            </p>
          )}
          <p id={`${id}-target-note`} className="text-sm text-muted">
            {target.kind === "page"
              ? "To change one section, turn on Select and click it."
              : here.ok
                ? "Applies to every page."
                : here.reason}
          </p>
        </div>
        {customs.length > 0 && (
          <nav aria-label="Pages and sections with a look of their own" className="space-y-1">
            <h3 className="text-sm font-semibold">Customized</h3>
            <ul className="space-y-1 text-sm">
              {customs.map((page) => {
                const route = spec.ir?.pages.find((p) => p.id === page.id)?.route;
                return (
                  <li key={page.id}>
                    {customizedRow(page.id, page.customs, route)}
                    {page.sections.length > 0 && (
                      <ul className="ms-4 space-y-0.5">
                        {page.sections.map((section) => (
                          <li key={section.name}>
                            {customizedRow(page.id, section.customs, route, section.name)}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </nav>
        )}
        {removal && (
          <ConfirmLookRemoval
            label={
              removal.section === undefined
                ? humanize(removal.page)
                : `${humanize(removal.section)} on ${humanize(removal.page)}`
            }
            onCancel={() => dismissRemoval(removal)}
            onRemove={() => void remove(removal)}
          />
        )}
        <fieldset disabled={busy} className="space-y-2">
          <legend className="mb-2 text-sm font-semibold">
            Theme <span className="font-normal text-muted">· {humanize(preset)}</span>
            {pageIsOwn("theme.preset") && (
              <span className="text-xs font-normal text-muted"> · {pageIsOwn("theme.preset")}</span>
            )}
          </legend>
          <ThemeList count={project.themes.length}>
            <ThemeCards
              themes={project.themes}
              preset={draft.preset ?? preset}
              inUse={preset}
              best={best}
              {...(subject ? { subject } : {})}
              onChoose={choose}
            />
          </ThemeList>
          {wholeApp && <ImportTheme add={add} />}
          <p className="text-xs text-muted">
            Available modes: {modesOf(preset, project.ownThemes)}.
          </p>
          {target.kind === "page" && pageIsOwn("theme.preset") && (
            <button
              type="button"
              disabled={tried}
              title={tried ? "Apply or cancel the changes to this page first" : undefined}
              className="rounded border border-line px-3 py-1 text-sm disabled:opacity-50"
              onClick={() =>
                void change(
                  `preset.${pageId}`,
                  OWN,
                  (revision) =>
                    api.lookChange(
                      "resetThemeOverride",
                      { key: "preset", page: pageId },
                      revision,
                      lookProject,
                    ),
                  pageId,
                )
              }
            >
              Use the app's theme
            </button>
          )}
          <p aria-live="polite" className="text-sm text-muted">
            {tried && `Only the preview shows ${draftWords(draft, humanize)}. Apply keeps it.`}
          </p>
        </fieldset>
        <fieldset disabled={busy} className="space-y-3">
          <legend className="sr-only">
            {wholeApp ? "Whole app settings" : "This page's settings"}
          </legend>
          {wholeApp && styles.length > 0 && (
            <Row label="Kind of pictures" htmlFor={`${id}-kind`}>
              <Select
                id={`${id}-kind`}
                value={kind}
                options={kindChoices(styles).map(
                  (c) =>
                    [
                      c.kind,
                      c.styles.length
                        ? KIND_WORDS[c.kind]
                        : `${KIND_WORDS[c.kind]} (${BADGE_WORDS.notYet})`,
                    ] as [string, string],
                )}
                onChange={(event) => setKind(event.target.value as PictureKind)}
              />
            </Row>
          )}
          {styles.length > 0 && kind === "ai-realistic" && <BadgeNote />}
          {kind === "photograph" && slots && (
            <LicensedLook
              styles={licensed}
              slots={slots}
              onChoose={(style) =>
                void change("licensed", style.id, async (revision) => {
                  // Checked against the slots as they are now, before anything is kept.
                  if (!covers(style, slots))
                    throw new Error("The pictures changed: choose the style again.");
                  // One Keep for every picture, then one batch: a section changed since refuses all.
                  const kept = await keepPictures(style.id, pickedIds(style, slots));
                  if ("why" in kept) throw new Error(kept.why);
                  return api.lookChange(
                    "batch",
                    {
                      operations: swapSteps(slots, style, kept.assets),
                      label: `Use ${style.name} pictures`,
                    },
                    revision,
                    lookProject,
                    undefined,
                    true,
                  );
                }).then(refreshPictures)
              }
              onBack={() =>
                void change("licensed", "", (revision) =>
                  api.lookChange(
                    "batch",
                    { operations: backSteps(slots), label: "Back to the app's own pictures" },
                    revision,
                    lookProject,
                    undefined,
                    true,
                  ),
                ).then(refreshPictures)
              }
            />
          )}
          {styles.length > 0 && !ofKind.length && !(kind === "photograph" && licensed.length) && (
            <p className="text-sm text-muted" data-kind-not-yet>
              {KIND_WORDS[kind]}: {BADGE_WORDS.notYet}.
            </p>
          )}
          {ofKind.length > 0 && (
            <Row label="Image type" htmlFor={`${id}-pictures`}>
              <Select
                id={`${id}-pictures`}
                value={pictures?.current ?? ""}
                options={[
                  ...(pictures?.current && ofKind.some((s) => s.id === pictures.current)
                    ? []
                    : [["", "Current pictures"] as [string, string]]),
                  ...ofKind.map((s) => [s.id, s.name] as [string, string]),
                ]}
                onChange={(event) => {
                  const style = event.target.value;
                  if (!style) return;
                  // A library style over licensed pictures: those go back to the files first (§5.1).
                  const back = backSteps(slots ?? []);
                  // A new object re-renders the select, so a refused style shows the kept one.
                  void (
                    back.length
                      ? change("licensed", "", (revision) =>
                          api.lookChange(
                            "batch",
                            { operations: back, label: "Back to the app's own pictures" },
                            revision,
                            lookProject,
                            undefined,
                            true,
                          ),
                        )
                      : Promise.resolve(true)
                  )
                    .then(
                      (ok) =>
                        ok &&
                        change("pictures", style, (revision) =>
                          api.choosePictureStyle(
                            style,
                            revision,
                            lookProject,
                            pictures?.offer ?? "",
                          ),
                        ),
                    )
                    .then(refreshPictures);
                }}
              />
            </Row>
          )}
          <Row label="Font" note={pageIsOwn("theme.brand.font")} htmlFor={`${id}-font`}>
            <FontSelect
              id={`${id}-font`}
              value={draft.font ?? authored(ux, "font", pageId)}
              onChange={(value) => chooseSetting("font", value)}
            />
          </Row>
          <Row label="Density" note={pageIsOwn("theme.density")} htmlFor={`${id}-density`}>
            <Select
              id={`${id}-density`}
              value={draft.density ?? authored(ux, "density", pageId)}
              options={[
                [OWN, "Theme's own"],
                ["comfortable", "Comfortable"],
                ["standard", "Standard"],
                ["compact", "Compact"],
              ]}
              onChange={(event) => chooseSetting("density", event.target.value)}
            />
          </Row>
          <BrandColor
            note={pageIsOwn("theme.brand.primary")}
            id={`${id}-primary`}
            value={draft.primary ?? authored(ux, "primary", pageId)}
            onChange={(color) => chooseSetting("primary", color)}
          />
          {wholeApp && (
            <AppLook text={project.files.ux} write={write} id={id} refusal={backgroundRefused} />
          )}
          {wholeApp && (
            <BadgeSwitch
              id={`${id}-ai-badge`}
              aiBadge={spec.ux?.aiBadge}
              realistic={pictures?.realistic === true}
              onChange={(value, acknowledged) =>
                void change("aiBadge", value, (revision) =>
                  api.lookChange(
                    "setAiBadge",
                    { value, ...(acknowledged ? { acknowledged: true } : {}) },
                    revision,
                    lookProject,
                  ),
                )
              }
            />
          )}
          {wholeApp && <ShowBadgesHere />}
        </fieldset>
        {wholeApp && spec.ir && hasSite(spec.ir, (page) => spec.ux?.pages[page]?.frame) && (
          <fieldset disabled={busy}>
            <legend className="mb-2 text-sm font-semibold">Public site's top bar</legend>
            <SiteHeader
              header={spec.ux?.header}
              signIn={spec.auth !== undefined && spec.auth.signIn !== "none"}
              onChange={(part, on) => {
                const shown = on ? "show" : "hide";
                void change(`header.${part}`, shown, (revision) =>
                  api.lookChange("setSiteHeader", { part, shown }, revision, lookProject),
                );
              }}
            />
            <HeaderStyle text={project.files.ux} write={write} id={id} refusal={headerRefused} />
          </fieldset>
        )}
        {wholeApp && spec.ir && hasSite(spec.ir, (page) => spec.ux?.pages[page]?.frame) && (
          <fieldset disabled={busy}>
            <legend className="mb-2 text-sm font-semibold">Public site's footer</legend>
            <label className="flex min-h-6 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={spec.ux?.builtWith === true}
                onChange={(event) => {
                  const value = event.target.checked ? "on" : "off";
                  void write("builtWith", value, "setBuiltWith", { value });
                }}
              />
              Show "Built with Smithable"
            </label>
          </fieldset>
        )}
        {wholeApp && (
          <fieldset disabled={busy}>
            <MenuLook
              text={project.files.ux}
              write={write}
              themePlacement={
                parseDocument(project.files.ux ?? "").getIn(["menu", "placement"]) === undefined
                  ? spec.ux?.menu?.placement
                  : undefined
              }
            />
          </fieldset>
        )}
        {pageId && (
          <fieldset disabled={busy}>
            <PageMenuLook
              text={project.files.ux}
              write={write}
              page={pageId}
              appPlacement={spec.ux?.menu?.placement ?? ""}
            />
          </fieldset>
        )}
        {wholeApp && openMenuPage && (
          <fieldset disabled={busy}>
            <PageMenuLook
              key={openMenuPage.id}
              text={project.files.ux}
              write={write}
              page={openMenuPage.id}
              appPlacement={spec.ux?.menu?.placement ?? ""}
              siteFrame={openMenuPage.siteFrame}
              label={`the open page (${humanize(openMenuPage.id)})`}
            />
          </fieldset>
        )}
        {pictures?.error && <p className="text-sm text-muted">{pictures.error}</p>}
        {pending > 0 && (
          <p role="status" className="text-sm text-muted">
            Updating your preview…
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
            {session.refused && " Close Look and open it again to read the app again."}
          </p>
        )}
      </div>
      {notice && (
        <p role="status" className="shrink-0 border-t border-line px-4 py-2 text-sm text-fg">
          {notice}
        </p>
      )}
      <p className="shrink-0 border-t border-line px-4 pt-3 text-xs text-muted">
        Closing keeps changes.
      </p>
      <div className="flex shrink-0 items-center justify-between gap-3 px-4 pb-4 pt-2">
        <Button variant="ghost" disabled={closing || pending > 0} onClick={() => void close(false)}>
          Cancel
        </Button>
        <span ref={customizeActions} className="flex items-center gap-2">
          <Button
            variant={tried ? "ghost" : "primary"}
            disabled={closing || pending > 0}
            onClick={() => void close(true, true)}
          >
            Customize
          </Button>
          {tried && (
            <Button disabled={busy || pending > 0} onClick={() => void applyDraft()}>
              Apply
            </Button>
          )}
        </span>
      </div>
    </aside>
  );
}

/**
 * The theme cards in a box that scrolls, taller than two rows, with a fade at its foot and a count
 * while more cards lie below (T1195: the first cards are the top themes, the rest a scroll away).
 */
function ThemeList({ count, children }: { count: number; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(true);
  const measure = () => {
    const el = box.current;
    if (el) setMore(el.scrollTop + el.clientHeight < el.scrollHeight - 4);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new count of themes changes what lies below
  useLayoutEffect(measure, [count]);
  return (
    <div className="relative">
      <div
        ref={box}
        onScroll={measure}
        className="max-h-[min(26rem,45dvh)] overflow-auto rounded-md pb-1"
      >
        {children}
      </div>
      {more && (
        <div
          data-more-themes
          className="pointer-events-none absolute inset-x-0 bottom-0 flex h-12 items-end justify-center bg-linear-to-t from-panel to-transparent pb-1 text-xs text-muted"
        >
          <span className="rounded-full bg-panel px-2 py-0.5 shadow-sm">
            {count} themes · scroll for more
          </span>
        </div>
      )}
    </div>
  );
}
