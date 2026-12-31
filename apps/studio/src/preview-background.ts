import {
  BANDS,
  type Band,
  pictureBehind,
  recordsPicture,
  SECTION_LOOKS,
  SHAPE_LOOKS,
} from "@smithable/core";
import type { Project, TraceEntry } from "./api";
import type { Spec } from "./engine";

type Background = { band?: Band; field?: string };
type Target = { page: string; section: string; key: "band" | "layout" };
export type SectionBackground = { place: string; background: Background };

/** A background which the existing section renderer can change without replacing its elements. */
export function sectionBackground(
  spec: Spec,
  { page, section, key }: Target,
  choice?: string,
): SectionBackground | undefined {
  const part = spec.ir?.pages
    .find((item) => item.id === page)
    ?.sections.find((s) => s.name === section);
  if (!part || part.own || !spec.ux) return;
  const place = `pages.${page}.${section}`;
  const pageLook = spec.ux.pages[page];
  const look = pageLook?.looks?.[section];
  const picture = spec.content?.pages[page]?.sections?.[section]?.image;
  if (key === "band") {
    if (!SECTION_LOOKS[part.kind]?.band) return;
    if (picture && pictureBehind(part.kind, look)) return;
    if (picture && recordsPicture(part, look) === "behind") return;
    const value = choice ?? look?.band;
    const band = BANDS.find((band) => band === value);
    // A compact site header over an inverse band is generated only when the app has such a band.
    if (pageLook?.header?.compact === "scroll" && (band === "inverse" || look?.band === "inverse"))
      return;
    return { place, background: band ? { band } : {} };
  }
  if (part.kind !== "hero" || pageLook?.header?.over === "hero") return;
  // A split hero without an image uses the plain markup as well. Stage can change its loader.
  if (look?.layout !== "plain" && (picture || (look?.layout && look.layout !== "split"))) return;
  if (look?.field && look.field !== "none" && !SHAPE_LOOKS.includes(look.field)) return;
  if (choice && choice !== "plain" && !SHAPE_LOOKS.includes(choice)) return;
  return {
    place,
    background: { field: choice === "plain" ? "none" : (choice ?? look?.field ?? "none") },
  };
}

function target(operation: TraceEntry["operation"]): Target | undefined {
  if (!operation) return;
  const { op, args } = operation;
  if (op === "batch" && Array.isArray(args.operations) && args.operations.length === 2) {
    const [layout, field] = args.operations;
    const first = target(layout);
    const second = target(field);
    if (
      first?.key === "layout" &&
      second?.key === "layout" &&
      first.page === second.page &&
      first.section === second.section &&
      layout.args.key === "layout" &&
      layout.args.value === "plain" &&
      field.args.key === "field" &&
      SHAPE_LOOKS.includes(field.args.value)
    )
      return first;
    return;
  }
  if (op !== "setSectionLook" || typeof args.page !== "string" || typeof args.section !== "string")
    return;
  if (args.key === "band" && BANDS.some((band) => band === args.value))
    return { page: args.page, section: args.section, key: "band" };
  if (
    (args.key === "layout" && args.value === "plain") ||
    (args.key === "field" &&
      (args.value === "none" ||
        (typeof args.value === "string" && SHAPE_LOOKS.includes(args.value))))
  )
    return { page: args.page, section: args.section, key: "layout" };
}

/** The trace has to account for every change between reads before it can stand in for a reload. */
export function changesSince(previous: Project, next: Project): TraceEntry[] | undefined {
  if (previous.lookProject !== next.lookProject || previous.localDir !== next.localDir) return;
  if (!previous.trace.length) return next.trace;
  const index = next.trace.findIndex(({ id }) => id === previous.trace[0]?.id);
  if (index >= 0) return next.trace.slice(0, index);
}

export function onlyTextSince(previous: Project, next: Project): boolean {
  const changes = changesSince(previous, next);
  if (
    !changes?.length ||
    changes.some((change) => change.isUndo || change.operation?.op !== "setText")
  )
    return false;
  const { content: _before, translations: _beforeTranslations, ...before } = previous.files;
  const { content: _after, translations: _afterTranslations, ...after } = next.files;
  return JSON.stringify(before) === JSON.stringify(after);
}

/** Find the background affected by a recorded write, including the inverse of an ordinary undo. */
export function backgroundChange(
  change: Pick<TraceEntry, "files" | "operation">,
): Target | undefined {
  if (!change.files.length || change.files.some((file) => file !== "smithable.ux.yml")) return;
  // The trace carries the reverted operation on undo entries.
  return target(change.operation);
}

/** Pending choices mask confirmations until they settle. The newest choice is always the one painted. */
export class BackgroundPreview {
  private places = new Map<
    string,
    {
      base?: Background;
      confirmed?: Background;
      pending: Background[];
    }
  >();
  private supported = new Set<string>();
  private document?: string;

  constructor(private paint: (place: string, value: Background) => void) {}

  seen(place: string, document: string) {
    if (document === this.document) this.supported.add(place);
  }

  loaded(document: string) {
    if (this.document && document !== this.document) this.reload();
    this.document = document;
    this.supported.clear();
    for (const [place, state] of this.places)
      this.paint(place, state.pending.at(-1) ?? state.confirmed ?? {});
  }

  reload() {
    for (const [place, state] of this.places) {
      if (!state.pending.length) this.places.delete(place);
      else {
        state.confirmed = undefined;
        state.base = undefined;
      }
    }
    this.supported.clear();
  }

  reset() {
    this.places.clear();
    this.supported.clear();
  }

  tryOn({ place, background }: SectionBackground, base: Background) {
    const state = this.places.get(place) ?? { base, pending: [] };
    this.places.set(place, state);
    state.pending.push(background);
    this.paint(place, background);
    return (saved: boolean) => {
      const index = state.pending.indexOf(background);
      if (index < 0 || this.places.get(place) !== state) return;
      state.pending.splice(index, 1);
      if (saved) state.confirmed = background;
      this.paint(place, state.pending.at(-1) ?? state.confirmed ?? {});
    };
  }

  canConfirm({ place, background }: SectionBackground) {
    const state = this.places.get(place);
    return (
      this.supported.has(place) &&
      state &&
      (background.band !== undefined ||
        background.field !== undefined ||
        (state.base && state.base.band === undefined))
    );
  }

  confirm({ place, background }: SectionBackground) {
    const state = this.places.get(place);
    // Look can temporarily undo the last choice while replacing it. The reply to the
    // operation settles the pending choice, including restoration if its replacement fails.
    if (state && !state.pending.length) {
      state.confirmed = background;
      this.paint(place, background);
    }
  }
}
