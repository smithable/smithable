import {
  cutoutLayout,
  type DashboardItem,
  drawsCards,
  fieldReads,
  humanize,
  pageTokens,
  pictureBehind,
  recordsPicture,
  SECTION_LOOKS,
  SHAPE_LOOKS,
  sectionTakesPicture,
  stagePage,
  type ThemeIR,
} from "@smithable/core";
import {
  type CSSProperties,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { api, type Project } from "../api";
import type { Spec } from "../engine";
import { LookSession } from "../first-look";
import { backgroundPreview, type Selection } from "../preview";
import { onlyTextSince, sectionBackground } from "../preview-background";
import { Button, useMedia, WindowCloseButton } from "../ui";
import type { DraftClose } from "./draft-close";
import { heroLayoutOps } from "./hero-layout";
import { PhotoLibrary } from "./PhotoLibrary";
import { MOST_AT_ONCE } from "./photo-library";
import { type FilmChoice, SectionFilm } from "./SectionFilm";
import { SectionPicture } from "./SectionPicture";
import { SectionSketch } from "./SectionSketch";

/** A hero's layouts by what they look like (docs/spec/v0.1.md, sections); the two across the width say so. */
const HERO_LAYOUTS: Record<string, string> = {
  split: "Picture beside text",
  centered: "Text over picture",
  plain: "Text only",
  cover: "Full width, brand color",
  photo: "Full width photo",
  inset: "Picture as a card",
  stage: "Beside a list",
  tiles: "Picture with tiles",
  // The shapes behind a text-only hero's headline (a field look on a plain hero, T4144).
  "shapes-horizon": "Shapes: Horizon",
  "shapes-slopes": "Shapes: Slopes",
  "shapes-fan": "Shapes: Fan",
};
/** What stands beside a call to action's words. */
const CALL_LAYOUTS: Record<string, string> = {
  standard: "Nothing beside",
  picture: "Picture beside text",
  contact: "Contact beside text",
};
/** The looks a section's form offers, in this order: the ones that change its arrangement. */
const KEYS: Record<string, string> = {
  drawing: "Drawing",
  view: "Chart",
  layout: "Layout",
  columns: "Columns",
  image: "Picture side",
  height: "Height",
  band: "Background",
  edge: "Lower band edge",
  cards: "Cards",
  mark: "Heading",
};
const HEIGHTS: Record<string, string> = {
  default: "Layout's own",
  auto: "Content's",
  full: "Full window",
};
/** A chart's views by what they look like (docs/design/dashboard-and-section-charts.md). */
const VIEWS: Record<string, string> = {
  bar: "Bars",
  line: "Line",
  pie: "Pie",
  donut: "Donut",
  groupedBar: "Bars side by side",
  stackedBar: "Stacked bars",
};

/**
 * The views a chart section can be drawn as, as core reads them: a line over a date, a pie or a
 * donut over a choice and not of averages, and with a series only its two split views (stacked
 * not of averages). A series is chosen under What it does; here only how it is drawn.
 */
export function chartViews(chart: DashboardItem): string[] {
  const parts = chart.measure !== "average";
  if (chart.series) return parts ? ["groupedBar", "stackedBar"] : ["groupedBar"];
  if (!chart.choice) return ["bar", "line"];
  return parts ? ["bar", "pie", "donut"] : ["bar"];
}

/** A landing section picked in the preview ("section:<page>.<section>"), with the looks it takes. */
export function selectedSection(
  selection: Selection | undefined,
  spec: Spec,
  /** The project's own themes, for the shapes a theme's colours would not read on. */
  themes?: readonly ThemeIR[],
) {
  const picked = /^section:([^.]+)\.(.+)$/.exec(selection?.concept ?? "");
  if (!picked || !spec.ir) return;
  const [, page = "", name = ""] = picked;
  const sections = spec.ir.pages.find((item) => item.id === page)?.sections;
  const section =
    sections?.find((item) => item.name === name) ??
    (name === "@footer" ? sections?.find((item) => item.kind === "footer") : undefined);
  if (!section) return;
  const sectionName = section.name;
  const looks = SECTION_LOOKS[section.kind] ?? {};
  const look = (spec.ux?.pages[page]?.looks?.[sectionName] ?? {}) as Record<string, unknown>;
  const layout = String(look.layout ?? (Array.isArray(looks.layout) ? looks.layout[0] : ""));
  // A hero's tiles are its two or three shortcuts, and its stage a list everyone sees: a layout
  // the section cannot take is not offered (T1196), unless it is the one it has.
  const ir = spec.ir;
  const shortcuts = (section as { shortcuts?: string[] }).shortcuts?.length ?? 0;
  const content = spec.content?.pages[page]?.sections?.[sectionName];
  // A licensed cut-out stands beside the text alone (picture-providers.md §4): while the hero holds
  // one, no other layout is offered, and replacing or removing the picture brings them back.
  const cutout = section.kind === "hero" && content?.image?.library?.cutout === true;
  const applies = (key: string, value: string) =>
    cutout && key === "layout"
      ? value === "split"
      : section.kind !== "hero" ||
        key !== "layout" ||
        value === layout ||
        (value === "tiles"
          ? shortcuts >= 2 && shortcuts <= 3
          : value !== "stage" || Boolean(stagePage(ir)));
  const landings =
    section.kind === "footer" || section.kind === "callToAction"
      ? ir.pages.filter((item) => item.pattern.kind === "landing")
      : [];
  const siteHome =
    landings.find((item) => spec.auth?.public.pages.includes(item.id)) ?? landings[0];
  const contactName = siteHome?.sections.find((item) => item.kind === "contact")?.name;
  const contact =
    siteHome && contactName ? spec.content?.pages[siteHome.id]?.sections?.[contactName] : undefined;
  const drawn = look.drawing ? String(look.drawing) : undefined;
  const choices = Object.keys(KEYS).flatMap((key) => {
    // A drawing the section has, and the way back to its ordinary look. What the drawing decides is
    // not offered while it is drawn: nothing would change.
    if (drawn && !selection?.undrawn && ["layout", "columns", "cards"].includes(key)) return [];
    if (key === "drawing")
      return drawn ? [{ key, values: [drawn, "default"], current: drawn }] : [];
    if (key === "view") {
      const chart = section.chart;
      if (!chart) return [];
      return [{ key, values: chartViews(chart), current: chart.view ?? "bar" }];
    }
    const all = looks[key];
    if (!Array.isArray(all)) return [];
    if (key === "edge" && (!look.band || look.band === "none")) return [];
    if (key === "mark" && !spec.content?.logo)
      return look.mark === "logo" ? [{ key, values: ["title"], current: "logo" }] : [];
    const reachable = [contact?.address, contact?.phone, contact?.email, contact?.hours].some(
      Boolean,
    );
    if (section.kind === "footer" && !reachable)
      return layout === "contactBand" ? [{ key, values: ["standard"], current: layout }] : [];
    // A call to action is offered what it has to put beside its words, and the one it has.
    if (section.kind === "callToAction" && key === "layout") {
      const has = all.filter(
        (value) =>
          value === layout ||
          value === "standard" ||
          (value === "picture" ? Boolean(content?.image) : reachable),
      );
      return has.length > 1 ? [{ key, values: has.map(String), current: layout }] : [];
    }
    let values = all.filter((value) => applies(key, String(value)));
    // A text-only hero's shapes (a plain layout and a field), after it, those the page's theme
    // reads on in both modes, and the one it has.
    const shapeNow =
      section.kind === "hero" && layout === "plain" && look.field !== undefined
        ? String(look.field)
        : undefined;
    if (section.kind === "hero" && key === "layout" && !cutout) {
      const shapes = SHAPE_LOOKS.filter(
        (name) => name === shapeNow || (spec.ux && fieldReads(spec.ux, page, name, themes)),
      );
      const at = values.indexOf("plain") + 1;
      values = [...values.slice(0, at), ...shapes, ...values.slice(at)];
    }
    // A collage stacks its pictures under the text.
    if (section.kind === "mediaText" && key === "image" && layout === "collage") return [];
    // Cards only where the section draws them as it is laid out (a stage hero, records as cards).
    if (key === "cards" && !drawsCards(section, { ...look, layout })) return [];
    // A list's picture has a place once there is one.
    if (
      section.kind === "records" &&
      key === "image" &&
      !(content?.image && recordsPicture(section, look))
    )
      return [];
    // A hero's picture has a side only beside its text.
    if (section.kind === "hero" && key === "image" && !["split", "inset"].includes(layout))
      return [];
    // Unsaid, a height is the layout's own: a choice of its own ("default" removes the look).
    if (key === "height")
      return [
        {
          key,
          values: ["default", ...values.map(String)],
          current: String(look[key] ?? "default"),
        },
      ];
    const current =
      key === "layout" && shapeNow && SHAPE_LOOKS.includes(shapeNow)
        ? shapeNow
        : (look[key] ?? (key === "band" ? "none" : values[0]));
    return [{ key, values: values.map(String), current: String(current) }];
  });
  const collage = section.kind === "mediaText" && layout === "collage";
  const gallery = section.kind === "gallery";
  const entries = section.kind === "features" || gallery || collage ? (content?.items ?? []) : [];
  const itemPictures = entries.map((item, index) => ({
    index,
    label: collage
      ? `Extra picture ${index + 1}`
      : gallery
        ? `Picture ${index + 1}`
        : typeof item.title === "string"
          ? `${item.title} picture`
          : `Feature ${index + 1} picture`,
    image: typeof item.image === "object" && !Array.isArray(item.image) ? item.image : undefined,
    caption: gallery ? String(item.caption ?? "") : undefined,
  }));
  if (collage && entries.length < 3)
    itemPictures.push({
      index: entries.length,
      label: `Extra picture ${entries.length + 1}`,
      image: undefined,
      caption: undefined,
    });
  return {
    page,
    section: sectionName,
    kind: section.kind,
    label: selection?.label?.trim() || humanize(sectionName),
    choices,
    undrawn: (drawn && selection?.undrawn) || undefined,
    // A section with a picture of its own, and the one it has (none: the section shows its text).
    itemPictures,
    behind: pictureBehind(section.kind, look),
    picture:
      sectionTakesPicture(section.kind) &&
      (section.kind !== "records" || content?.image || recordsPicture(section, look))
        ? {
            image: content?.image,
            caption: section.kind === "mediaText" ? String(content?.caption ?? "") : undefined,
          }
        : undefined,
    // Where a cut-out may be chosen: a split hero's own picture, with no film over it.
    cutoutSurfaces:
      section.kind === "hero" && cutoutLayout(look.layout) && !content?.image?.film
        ? surfacesOf(spec.ux, page, themes)
        : undefined,
  };
}

/** The page's background in light and in dark, as the theme draws it. */
function surfacesOf(ux: Spec["ux"], page: string, themes: readonly ThemeIR[] | undefined) {
  if (!ux) return undefined;
  const found = (["light", "dark"] as const).flatMap(
    (mode) => pageTokens(ux, page, mode, themes)?.background ?? [],
  );
  return found.length ? found : undefined;
}

const named = (kind: string, key: string, value: string) =>
  (kind === "hero" && key === "layout" ? HERO_LAYOUTS[value] : undefined) ??
  (kind === "footer" && key === "layout"
    ? value === "contactBand"
      ? "Contact band"
      : "Standard footer"
    : undefined) ??
  (kind === "callToAction" && key === "layout" ? CALL_LAYOUTS[value] : undefined) ??
  (kind === "faq" && value === "rows" ? "Answers beside" : undefined) ??
  (key === "drawing" && value === "default" ? "Ordinary look" : undefined) ??
  (key === "height" ? HEIGHTS[value] : undefined) ??
  (key === "view" ? VIEWS[value] : undefined) ??
  humanize(value);

/** One place as it was when the library opened: which item and what it is called (not its picture,
 * which a failed try may reread differently). */
const placeKey = (place: { index: number; label: string }) => `${place.index}\u0000${place.label}`;

/** The form's width on the desk, as its class says (lg:w-[26rem]): its drawings, four to a row. */
export const SECTION_FORM_WIDTH = 416;

/**
 * A form beside a landing section picked in the preview: its arrangement's choices as small
 * drawings, like the theme cards (T1196). A choice is tried on at once in the preview, as one
 * setSectionLook per kind of choice (a second layout replaces the first); Apply, the X, Escape or
 * picking something else keeps them, and Cancel undoes them all, back to the section as it was
 * (fact decisions.studio-try-then-apply). Placed next to the selection by Studio when it fits
 * there; a sheet at the foot on a phone.
 */
export function SelectedSection({
  section,
  spec,
  project,
  refresh,
  refreshPreview,
  latest,
  sectionTurn,
  close,
  closeFromStudio,
  atPicture,
  ask,
  position,
  measured,
  reveal,
}: {
  section: NonNullable<ReturnType<typeof selectedSection>>;
  spec: Spec;
  /** The project as the form opened on it: Cancel undoes from its revision on. */
  project: Project;
  /** Reads the project again after a change, so the form and the preview show it. */
  refresh: () => Promise<Project | undefined>;
  refreshPreview: () => Promise<void>;
  latest: () => Project | undefined;
  sectionTurn: (work: () => Promise<void>) => Promise<void>;
  close: () => void;
  /** Escape outside the form uses the same close guard. */
  closeFromStudio: RefObject<DraftClose | undefined>;
  /** Opened by a click on the section's picture: the form starts at it (T1686). */
  atPicture?: boolean;
  ask: () => void;
  position?: CSSProperties;
  /** Its height as drawn, each time it changes, so the screen places it by that, not a guess. */
  measured?: (height: number) => void;
  reveal: (sheetTop: number) => void;
}) {
  const lookProject = project.lookProject ?? "";
  // A click on the picture: the form shows its picture and its first control has the focus.
  const pictureAt = useRef<HTMLDivElement>(null);
  const [session] = useState(
    () =>
      new LookSession(
        {
          values: {
            ...Object.fromEntries(section.choices.map((c) => [c.key, c.current])),
            picture: pictureValue(section.picture?.image, section.picture?.caption),
            // The film opens with its value too: a film tried on and then removed is undone, not
            // sent again as a removal of a film the section never had.
            film: filmValue(section.picture?.image?.film),
            ...Object.fromEntries(
              section.itemPictures.map(({ index, image, caption }) => [
                `picture:${index}`,
                pictureValue(image, caption),
              ]),
            ),
          },
          revision: project.revision ?? "",
        },
        (change, revision) => api.undoThemeChoice(change, revision, lookProject),
      ),
  );
  const [busy, setBusy] = useState(false);
  // The library open to fill several of the section's item pictures in one change, for the
  // section it was opened on: a selection moved elsewhere closes it (T1861).
  const where = `${section.page}/${section.section}`;
  const [severalFor, setSeveralFor] = useState<{ where: string; places: string[] }>();
  // Cleared, not only hidden, so coming back to the section does not reopen it.
  if (severalFor && severalFor.where !== where) setSeveralFor(undefined);
  const several = severalFor?.where === where;
  // The section as it is now, for a choice made while files were being brought in.
  const now = useRef(section);
  now.current = section;
  // The choice clicked shows as chosen at once, with a working sign, while it is applied (T1692).
  const [pending, setPending] = useState<{ key: string; value: string }>();
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState<string>();
  const running = useRef(false);
  const queued = useRef(0);
  const checkpoint = useRef(project);
  // Another section picked while an answer is awaited replaces this form (its key): what comes
  // after the answer then leaves the new selection alone.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // A failed read leaves the form as it was, usable; the preview catches up on the next change.
  const reread = async () => {
    const read = await refresh().catch(() => undefined);
    if (read) checkpoint.current = read;
  };
  const followText = () => {
    const read = latest();
    if (read && onlyTextSince(checkpoint.current, read)) {
      session.followText(checkpoint.current.revision, read.revision);
      checkpoint.current = read;
    }
  };
  const heading = useId();
  const panel = useRef<HTMLDivElement>(null);
  const narrow = useMedia("(max-width: 1023px)");
  // The click that picked the section left focus in the preview: the form takes it, so Escape closes.
  // The form takes the focus as it opens; opened by a click on the picture, its picture does (T1686).
  // biome-ignore lint/correctness/useExhaustiveDependencies: on opening only
  useEffect(() => {
    const control = atPicture
      ? pictureAt.current?.querySelector<HTMLElement>("input, button, select")
      : undefined;
    if (control) {
      pictureAt.current?.scrollIntoView({ block: "nearest" });
      control.focus({ preventScroll: true });
    } else panel.current?.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    const sheet = panel.current;
    if (!narrow || !sheet) return;
    const align = () => reveal(sheet.getBoundingClientRect().top);
    align();
    const observer = new ResizeObserver(align);
    observer.observe(sheet);
    return () => observer.disconnect();
  }, [narrow, reveal]);
  // On the desk: placed by its height as drawn (a hero's rows of drawings are taller than a
  // list's), and never taller than the screen leaves it, scrolling inside instead (T1179).
  useLayoutEffect(() => {
    const form = panel.current;
    if (narrow || !form || !measured) return;
    const tell = () => measured(Math.ceil(form.getBoundingClientRect().height));
    tell();
    const observer = new ResizeObserver(tell);
    observer.observe(form);
    return () => observer.disconnect();
  }, [narrow, measured]);
  const background = (key: string, value?: string) =>
    key === "band" || key === "layout"
      ? sectionBackground(spec, { page: section.page, section: section.section, key }, value)
      : undefined;
  const choose = (key: string, value: string) => {
    if (!mounted.current) return;
    const patch = background(key, value);
    if (running.current && !(queued.current && pending?.key === key && patch)) return;
    setPending({ key, value });
    const apply = (revision: string) => {
      // One operation for a shape and its plain layout, so Cancel and undo take both.
      const heroOps =
        section.kind === "hero" && key === "layout"
          ? heroLayoutOps(section.page, section.section, value, session.value(key) ?? "")
          : [];
      return key === "view"
        ? // A chart's view is what the section does (smithable.yml), tried on and undone alike.
          api.lookChange(
            "setChart",
            { page: section.page, chart: section.section, view: value },
            revision,
            lookProject,
          )
        : heroOps.length > 1
          ? api.lookChange(
              "batch",
              {
                operations: heroOps,
                label: `Show ${named(section.kind, key, value)} in ${section.label}`,
              },
              revision,
              lookProject,
            )
          : api.lookChange(
              "setSectionLook",
              heroOps[0]?.args ?? { page: section.page, section: section.section, key, value },
              revision,
              lookProject,
            );
    };
    if (!patch) return attempt(key, value, apply);
    const settle = backgroundPreview.tryOn(patch, background(key)?.background ?? {});
    queued.current++;
    running.current = true;
    setBusy(true);
    setError(undefined);
    return sectionTurn(async () => {
      let saved = false;
      try {
        followText();
        await session.set(key, value, apply);
        saved = true;
      } catch (reason) {
        if (mounted.current && queued.current === 1)
          setError((reason as Error)?.message || "The change could not be made. Try again.");
      } finally {
        settle(saved);
        await reread();
        if (--queued.current === 0) {
          running.current = false;
          if (mounted.current) {
            setBusy(false);
            setPending(undefined);
            setChanged(session.changed);
          }
          // A lost reply or a failed restoration can leave the disk ahead of the session.
          if (session.refused) void refreshPreview();
        }
      }
    });
  };
  // A picture replaced, removed or described is tried on like a layout: Cancel puts it back, and
  // an uploaded file leaves with the change that brought it. The click on the picture shown is the
  // confirmation a stored file's place asks for (media-storage.md §2): the media library keeps it.
  const choosePicture = (
    {
      cutout,
      ...given
    }: { src?: string; asset?: string; alt?: string; caption?: string; cutout?: true },
    file?: { path: string; data: string },
    item?: number,
  ) => {
    const place =
      item === undefined
        ? section.picture
        : section.itemPictures.find((picture) => picture.index === item);
    const args = withCaption(given, place?.caption);
    return attempt(
      item === undefined ? "picture" : `picture:${item}`,
      pictureValue(args.src || args.asset ? args : undefined, args.caption),
      (revision) =>
        api.lookChange(
          "setSectionPicture",
          {
            page: section.page,
            section: section.section,
            ...args,
            item,
            // A cut-out replaces only the picture the owner saw there: read as the change is made,
            // after an earlier try of this form is undone.
            ...(cutout ? { was: session.value("picture")?.split("\n")[0] ?? "" } : {}),
          },
          revision,
          lookProject,
          file,
          true,
        ),
    );
  };
  // Several item pictures at once: one change (a batch), so one Cancel or undo takes all back.
  // The library stays open, with its picks and words, until the change is made (T1861).
  const chooseSeveral = async (picked: { src?: string; asset?: string; alt: string }[]) => {
    const section = now.current;
    const slots = section.itemPictures.slice(0, picked.length);
    // A place gone or moved while the library was open: nothing is placed, not even the rest.
    if (
      section.page + "/" + section.section !== severalFor?.where ||
      slots.some((slot, at) => placeKey(slot) !== severalFor.places[at]) ||
      slots.length < picked.length
    )
      return "The section changed while you were choosing. Choose again.";
    const failed = await attempt(
      "pictures",
      JSON.stringify(picked),
      (revision) =>
        api.lookChange(
          "batch",
          {
            operations: picked.map((args, at) => ({
              op: "setSectionPicture",
              args: {
                page: section.page,
                section: section.section,
                ...args,
                item: slots[at].index,
              },
            })),
            label: `Place ${picked.length} pictures in ${section.label}`,
          },
          revision,
          lookProject,
          undefined,
          true,
        ),
      // Said in the library, which stays open; not again behind it.
      false,
    );
    if (!failed) setSeveralFor(undefined);
    return failed;
  };
  // A hero's film, tried on the same way: its file goes in with the change and leaves with its undo.
  const chooseFilm = (picked?: FilmChoice, file?: { path: string; data: string }) =>
    attempt("film", filmValue(picked), (revision) =>
      api.lookChange(
        "setSectionFilm",
        { page: section.page, section: section.section, ...picked },
        revision,
        lookProject,
        file,
      ),
    );
  const attempt = async (
    key: string,
    value: string,
    apply: (revision: string) => ReturnType<typeof api.lookChange>,
    show = true,
  ): Promise<string | undefined> => {
    // A file read after the form was closed is not sent: what was kept or undone stays so.
    if (!mounted.current) return "The form was closed before the change was made.";
    if (running.current) return "Another change is being made. Try again in a moment.";
    let failed: string | undefined;
    running.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await sectionTurn(async () => {
        followText();
        await session.set(key, value, apply);
        await reread();
      });
    } catch (reason) {
      // Never empty: an empty reason would read as done.
      failed = (reason as Error)?.message || "The change could not be made. Try again.";
      if (show) setError(failed);
      await reread();
    } finally {
      setChanged(session.changed);
      running.current = false;
      if (mounted.current) {
        setBusy(false);
        setPending(undefined);
      }
    }
    return failed;
  };
  const cancel = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await sectionTurn(async () => {
        followText();
        await session.finish(false);
        await reread();
      });
    } catch (reason) {
      // Some were undone before one could not be: the preview shows what is left.
      await reread();
      running.current = false;
      if (!mounted.current) return;
      setBusy(false);
      setChanged(session.changed);
      setError(
        `Cancel could not restore the section: ${(reason as Error).message} Review the changes in Changes.`,
      );
      return;
    }
    running.current = false;
    if (mounted.current) close();
  };
  const keep = useCallback(
    (after = close) => {
      if (running.current) return false;
      after();
      return true;
    },
    [close],
  );
  useLayoutEffect(() => {
    const guard = { request: keep, hasDraft: () => running.current || Boolean(error) };
    closeFromStudio.current = guard;
    return () => {
      if (closeFromStudio.current === guard) closeFromStudio.current = undefined;
    };
  }, [closeFromStudio, error, keep]);
  return (
    <div
      ref={panel}
      role="dialog"
      tabIndex={-1}
      aria-labelledby={heading}
      aria-busy={busy}
      data-studio-overlay="selection"
      className="fixed inset-x-1.5 bottom-1.5 z-[55] flex max-h-[60dvh] flex-col rounded-2xl border border-line bg-panel shadow-xl focus:outline-none lg:inset-x-auto lg:bottom-auto lg:max-h-[calc(100dvh-5.5rem)] lg:w-[26rem]"
      style={narrow ? undefined : position}
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          (event.target instanceof Element && event.target.closest("dialog[open]"))
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        keep();
      }}
    >
      <header className="flex items-center gap-1 px-3 pt-3">
        <h2 id={heading} className="min-w-0 flex-1 truncate text-sm font-semibold">
          {section.label}
        </h2>
        <button
          type="button"
          className="h-8 shrink-0 rounded px-2 text-sm text-muted hover:bg-subtle"
          onClick={ask}
        >
          Describe another change
        </button>
        <WindowCloseButton
          label="Keep and close selection"
          onClose={() => keep()}
          disabled={busy}
        />
      </header>
      <div className="min-h-0 flex-1 space-y-3 overflow-auto overscroll-contain px-3 py-2">
        {section.choices.length === 0 && !section.picture && (
          <p className="text-sm text-muted">
            This section has no arrangement to choose. Describe the change to Smith instead.
          </p>
        )}
        {section.choices.map(({ key, values, current }) => {
          const shown = pending?.key === key ? pending.value : current;
          return (
            <fieldset key={key} className="space-y-1">
              <legend className="text-xs text-muted">{KEYS[key]}</legend>
              {key === "drawing" && section.undrawn && (
                <p className="text-xs">Shown in its ordinary look now. {section.undrawn}</p>
              )}
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {values.map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={value === shown}
                    aria-busy={pending?.key === key && pending.value === value}
                    disabled={
                      busy && !(queued.current && pending?.key === key && background(key, value))
                    }
                    className="rounded-md border border-line p-1 text-left text-xs leading-tight hover:bg-subtle disabled:opacity-60 aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:font-medium aria-pressed:ring-2 aria-pressed:ring-accent/40"
                    onClick={() => value !== shown && void choose(key, value)}
                  >
                    <SectionSketch kind={section.kind} choice={key} value={value} />
                    <span className="mt-1 block">{named(section.kind, key, value)}</span>
                    {!queued.current && pending?.key === key && pending.value === value && (
                      <span role="status" className="mt-0.5 block text-quiet">
                        Changing…
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </fieldset>
          );
        })}
        {section.picture && (
          <div ref={pictureAt}>
            <SectionPicture
              key={pictureValue(section.picture.image, section.picture.caption)}
              page={section.page}
              section={section.section}
              image={section.picture.image}
              caption={section.picture.caption}
              label={section.behind ? "Background picture" : undefined}
              change={(args, file) => void choosePicture(args, file)}
              busy={busy}
              surfaces={section.cutoutSurfaces}
            />
          </div>
        )}
        {section.kind === "hero" &&
          section.picture?.image &&
          !section.picture.image.library?.cutout && (
            <SectionFilm
              key={filmValue(section.picture.image.film)}
              page={section.page}
              section={section.section}
              film={section.picture.image.film}
              change={(picked, file) => void chooseFilm(picked, file)}
              busy={busy}
            />
          )}
        {section.itemPictures.map(({ index, label, image, caption }) => (
          <SectionPicture
            key={`${index}:${pictureValue(image, caption)}`}
            page={section.page}
            section={`${section.section}-${index + 1}`}
            label={label}
            image={image}
            caption={caption}
            change={(args, file) => void choosePicture(args, file, index)}
            busy={busy}
          />
        ))}
        {section.itemPictures.length > 1 && (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() =>
              setSeveralFor({
                where,
                places: section.itemPictures.slice(0, MOST_AT_ONCE).map(placeKey),
              })
            }
          >
            Place several pictures
          </Button>
        )}
        {several && (
          <PhotoLibrary
            title={`Pictures for ${section.label}${section.itemPictures.length > MOST_AT_ONCE ? ` (the first ${MOST_AT_ONCE} places; one change places at most ${MOST_AT_ONCE})` : ""}`}
            slots={section.itemPictures.slice(0, MOST_AT_ONCE).map(({ label }) => label)}
            chooseSeveral={chooseSeveral}
            close={() => setSeveralFor(undefined)}
            busy={busy}
          />
        )}
      </div>
      {/* Outside what scrolls, so a refused choice or Cancel is always seen (T3988). */}
      {error && (
        <p
          role="alert"
          className="max-h-24 shrink-0 overflow-auto border-t border-line px-3 py-2 text-sm text-red-700"
        >
          {error}
        </p>
      )}
      {(section.choices.length > 0 || section.picture) && (
        <footer className="flex items-center justify-between gap-2 border-t border-line px-3 py-2">
          <p aria-live="polite" className="min-w-0 text-xs text-muted">
            {changed
              ? "Closing keeps changes. Cancel puts the section back as it was."
              : "Pick one to see it in the preview."}
          </p>
          <span className="flex shrink-0 gap-2">
            <Button variant="ghost" disabled={busy} onClick={() => void cancel()}>
              Cancel
            </Button>
            {changed && (
              <Button variant="primary" disabled={busy} onClick={() => keep()}>
                Apply
              </Button>
            )}
          </span>
        </footer>
      )}
    </div>
  );
}

/** A section picture as one value of the form's session: its file, what it shows and its caption. */
export const pictureValue = (
  image: { src?: string; asset?: string; alt?: string } | undefined,
  caption = "",
) => (image ? `${image.asset ?? image.src}\n${image.alt ?? ""}\n${caption}` : "");

/**
 * A picture's change with the caption it is to have, where its place takes one: the session undoes
 * the form's last try first, which brings back the caption from before it (T4795).
 */
export const withCaption = <T extends { src?: string; asset?: string; caption?: string }>(
  args: T,
  shown: string | undefined,
): T =>
  shown === undefined || !(args.src || args.asset)
    ? args
    : { ...args, caption: args.caption ?? shown };

/** A hero film as one value of the form's session: its file or stored video, or none. */
const filmValue = (film: { src?: string; asset?: string } | undefined) =>
  film?.asset ?? film?.src ?? "";

type Box = { left: number; right: number; top: number; bottom: number };
/**
 * Where a form of `width` by `height` goes next to a selection's box (both on the screen): to its
 * right, else its left, else below it, else above it, within the screen and under Studio's bar
 * (`top`); a box that leaves no room anywhere (a hero across the window) has it inside, at the foot of
 * what shows of it. Never connected to the box by a line (Johan, 2026-11-21).
 */
export function beside(
  box: Box,
  screen: { width: number; height: number; top: number },
  width: number,
  height: number,
) {
  const gap = 12;
  const fitsX = (left: number) => left >= gap && left + width <= screen.width - gap;
  const fitsY = (top: number) => top >= screen.top && top + height <= screen.height - gap;
  const clampX = (left: number) => Math.max(gap, Math.min(screen.width - gap - width, left));
  const clampY = (top: number) => Math.max(screen.top, Math.min(screen.height - gap - height, top));
  if (fitsX(box.right + gap)) return { left: box.right + gap, top: clampY(box.top) };
  if (fitsX(box.left - gap - width)) return { left: box.left - gap - width, top: clampY(box.top) };
  const centered = clampX((box.left + box.right - width) / 2);
  if (fitsY(box.bottom + gap)) return { left: centered, top: box.bottom + gap };
  if (fitsY(box.top - gap - height)) return { left: centered, top: box.top - gap - height };
  return {
    left: clampX(box.right - gap - width),
    top: clampY(Math.min(box.bottom, screen.height) - gap - height),
  };
}
