import { areaChoices, sectionImages, stageThemeSelection, type UxIR } from "@smithable/core";
import type { Project } from "./api";
import type { Spec } from "./engine";

/**
 * What Look has tried on in the preview and not yet kept (T4161): a theme, and the font, density
 * and brand color; "" puts a setting back to the theme's own. Nothing in it is written until Apply.
 */
export interface LookDraft {
  preset?: string;
  font?: string;
  density?: string;
  primary?: string;
}

const SETTINGS = ["font", "density", "primary"] as const;

/**
 * The seed Studio's caller gives the picker in its address (?lookSeed=N, a whole number), as
 * `smithable new --seed` takes one: never stored, never made up. Without it, none.
 */
export function lookSeed(search: string): number | undefined {
  const given = new URLSearchParams(search).get("lookSeed");
  return given !== null && /^\d{1,9}$/.test(given) ? Number(given) : undefined;
}

/**
 * Other themes made for a trade, after the area's two suggestions: they come before the rest of
 * the gallery (T7338: a bakery's café themes stood after Arcade).
 */
const ALSO_FITS: Partial<Record<string, string[]>> = {
  food: ["cafe", "warm-service", "street-food"],
};

/**
 * The themes the picker shows first for the app's area (theme.area), in areaChoices' order: the
 * order `smithable new --area` takes its first from, so the same area and seed give the same first
 * theme. Only those offered, each once.
 */
export function areaThemes(
  theme: UxIR["theme"] | undefined,
  offered: readonly string[],
  seed?: number,
): string[] {
  if (!theme?.area) return [];
  const names: string[] = areaChoices(theme.area, seed).map((choice) => choice.preset);
  names.push(...(ALSO_FITS[theme.area] ?? []));
  return [...new Set(names)].filter((name) => offered.includes(name));
}

export const draftIsEmpty = (draft: LookDraft): boolean =>
  Object.values(draft).every((value) => value === undefined);

/** The draft in a few words, for the line that says only the preview shows it. */
export function draftWords(draft: LookDraft, humanize: (name: string) => string): string {
  const parts = [
    ...(draft.preset !== undefined ? [humanize(draft.preset)] : []),
    ...(draft.font !== undefined
      ? [draft.font ? `the font ${draft.font}` : "the theme's font"]
      : []),
    ...(draft.density !== undefined
      ? [draft.density ? `${draft.density} density` : "the theme's density"]
      : []),
    ...(draft.primary !== undefined
      ? [draft.primary ? "the brand color" : "the theme's color"]
      : []),
  ];
  return parts.length > 1
    ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`
    : (parts[0] ?? "");
}

/** What is still only tried on after an Apply that kept `applied`: a change made meanwhile stays. */
export function draftAfterApply(now: LookDraft, applied: LookDraft): LookDraft {
  return Object.fromEntries(
    Object.entries(now).filter(([key, value]) => applied[key as keyof LookDraft] !== value),
  ) as LookDraft;
}

/**
 * The operations that keep a draft, for one Undo step when there are several: a setting put back
 * to the theme's own is a reset, and the rest is one setTheme.
 */
export function draftSteps(
  draft: LookDraft,
  /** The landing page the draft is for (T4296); none is the whole app. */
  page?: string,
): { op: string; args: Record<string, unknown> }[] {
  const set = Object.fromEntries(
    (["preset", ...SETTINGS] as const).flatMap((key) => (draft[key] ? [[key, draft[key]]] : [])),
  );
  return [
    ...SETTINGS.filter((key) => draft[key] === "").map((key) => ({
      op: "resetThemeOverride",
      args: { key, ...(page ? { page } : {}) },
    })),
    ...(Object.keys(set).length
      ? [{ op: "setTheme", args: { ...set, ...(page ? { page } : {}) } }]
      : []),
  ];
}

/** The settings of a draft as applyTheme takes them: values to set, and keys put back to the theme's own. */
export function draftSettings(draft: LookDraft) {
  return {
    settings: Object.fromEntries(
      SETTINGS.flatMap((key) => (draft[key] ? [[key, draft[key]]] : [])),
    ),
    resets: SETTINGS.filter((key) => draft[key] === "").map((key) => ({ key })),
  };
}

/**
 * The CSS of a look tried on in the preview (T1164, T4161): the app's look as it is, with the
 * draft's changes (a theme alone, for the first visit's picker). Nothing is written; the
 * adapter's themes module is passed in, since Studio loads it lazily.
 */
export function triedThemeCss(
  adapter: typeof import("@smithable/adapter-tanstack/themes"),
  spec: Spec,
  project: Project,
  tried: string | LookDraft,
  /** The landing page the draft is for (T4296); none is the whole app. */
  page?: string,
): string {
  if (!spec.ir) throw new Error("The app's description could not be read.");
  const draft = typeof tried === "string" ? { preset: tried } : tried;
  const { ux } = stageThemeSelection(
    {
      ir: spec.ir,
      sectionImages: sectionImages(spec.content),
      uxText: project.files.ux ?? "",
      themes: project.ownThemes,
      ...(spec.auth ? { auth: spec.auth } : {}),
    },
    {
      ...(page ? { page } : {}),
      ...(draft.preset ? { preset: draft.preset } : {}),
      ...Object.fromEntries(SETTINGS.flatMap((key) => (draft[key] ? [[key, draft[key]]] : []))),
      resets: SETTINGS.filter((key) => draft[key] === "").map((key) => ({
        key,
        ...(page ? { page } : {}),
      })),
    },
  );
  return adapter.themeCss(ux, project.ownThemes);
}

let labKeys = 0;
/**
 * A key for a change the look editor makes in Look's session. The session outlives the editor (Back
 * and Customize again), and it skips a write whose key already holds the value, so a key is never
 * used twice, whichever visit made it (T4298).
 */
export const labKey = (kind: string): string => `${kind}-${++labKeys}`;

/**
 * Whether an Apply of the look editor, to `applied` (a landing page's id, or none for the whole
 * app), keeps what Look had tried on, which was for `looked`: only the same scope spends it.
 */
export const spendsLookDraft = (applied: unknown, looked: string | undefined): boolean =>
  (typeof applied === "string" ? applied : undefined) === looked;

/** A picker owns one change at a time. Its exact revision travels with every write. */
export interface LookChange {
  ok: boolean;
  output: string;
  change?: string;
  revision?: string;
}

/**
 * A look panel's own changes, one per setting at most: choosing a setting again undoes its
 * previous change first when that change is the latest, and Cancel undoes them newest first.
 * Every write carries the exact revision, so another writer's change in between is refused,
 * never undone or guessed at.
 */
export class LookSession {
  private turn: Promise<unknown> = Promise.resolve();
  private changes: {
    key: string;
    change: string;
    before: string | undefined;
    page?: string;
    /** What it wrote and how, to write it again when its replacement is refused. */
    value: string;
    apply: (revision: string) => Promise<LookChange>;
  }[] = [];
  private revision: string;
  private readonly values: Record<string, string | undefined>;
  private refusal?: string;
  private closing = false;
  private removed = false;
  private latestWasOurs = true;
  private preserveIntervening = false;

  constructor(
    opening: { values: Record<string, string | undefined>; revision: string },
    private readonly undo: (
      change: string,
      revision: string,
      keepNewerLook?: true,
    ) => Promise<LookChange>,
  ) {
    this.revision = opening.revision;
    this.values = { ...opening.values };
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.turn.then(work);
    this.turn = next.catch(() => undefined);
    return next;
  }

  private async undoLatest(): Promise<void> {
    const latest = this.changes.at(-1);
    if (!latest) return;
    const result =
      this.removed || this.preserveIntervening
        ? await this.undo(latest.change, this.revision, true)
        : await this.undo(latest.change, this.revision);
    if (!result.ok || !result.revision) throw new Error(result.output);
    this.changes.pop();
    this.revision = result.revision;
    this.values[latest.key] = latest.before;
  }

  /** A change undone for a replacement that was refused, written again as it was. */
  private async writeAgain(
    previous: (typeof this.changes)[number],
    refused: string,
  ): Promise<void> {
    let again: LookChange;
    try {
      again = await previous.apply(this.revision);
    } catch (error) {
      this.refusal = error instanceof Error ? error.message : String(error);
      throw new Error(`${refused} The choice before could not be put back: ${this.refusal}`);
    }
    if (!again.ok || !again.change || !again.revision) {
      this.refusal = again.output || refused;
      throw new Error(`${refused} The choice before could not be put back: ${this.refusal}`);
    }
    this.changes.push({ ...previous, change: again.change });
    this.revision = again.revision;
    this.values[previous.key] = previous.value;
  }

  /** An opening value read after the session began (the picture style), unless already changed. */
  know(key: string, value: string): void {
    if (!this.changes.some((change) => change.key === key)) this.values[key] = value;
  }

  /** Whether an uncertain write stopped this session: it changes and undoes nothing more. */
  get refused(): boolean {
    return this.refusal !== undefined;
  }

  /** Whether this session has changes of its own that Cancel would undo. */
  get changed(): boolean {
    return this.changes.length > 0;
  }

  /** The section form has verified that only text saves came between these project reads. */
  followText(from: string | undefined, to: string | undefined): void {
    if (from !== this.revision || !to || to === from) return;
    this.revision = to;
    if (this.changes.length) {
      this.latestWasOurs = false;
      this.preserveIntervening = true;
    }
  }

  value(key: string): string | undefined {
    return this.values[key];
  }

  set(
    key: string,
    value: string,
    apply: (revision: string) => Promise<LookChange>,
    page?: string,
  ): Promise<void> {
    if (this.closing) return Promise.resolve();
    return this.enqueue(async () => {
      if (this.refusal) throw new Error(this.refusal);
      if (this.values[key] === value) return;
      let result: LookChange;
      const replaced =
        this.latestWasOurs && this.changes.at(-1)?.key === key ? this.changes.at(-1) : undefined;
      try {
        if (replaced) await this.undoLatest();
        if (this.values[key] === value) return;
        result = await apply(this.revision);
      } catch (error) {
        this.refusal = error instanceof Error ? error.message : String(error);
        throw error;
      }
      // A refused operation changed nothing (an offline picture library): the session goes on,
      // with the change it was to replace written again, so a refusal keeps the last choice.
      // One that says it changed something without its change and revision cannot be undone.
      if (!result.ok) {
        if (replaced) await this.writeAgain(replaced, result.output);
        throw new Error(result.output);
      }
      if (!result.change || !result.revision) {
        this.refusal = result.output;
        throw new Error(result.output);
      }
      this.changes.push({
        key,
        change: result.change,
        before: this.values[key],
        page,
        value,
        apply,
      });
      this.revision = result.revision;
      this.values[key] = value;
      this.latestWasOurs = true;
    });
  }

  /** A confirmed removal survives Cancel, including any earlier Apply to the removed page. */
  remove(
    revision: string,
    apply: (revision: string) => Promise<LookChange>,
    page?: string,
  ): Promise<void> {
    return this.enqueue(async () => {
      if (this.closing || this.refusal) throw new Error(this.refusal ?? "Look is closing.");
      let result: LookChange;
      try {
        result = await apply(revision);
      } catch (error) {
        this.refusal = error instanceof Error ? error.message : String(error);
        throw error;
      }
      if (!result.ok) throw new Error(result.output);
      if (!result.change || !result.revision) {
        this.refusal = result.output || "The removal could not be confirmed.";
        throw new Error(this.refusal);
      }
      this.revision = result.revision;
      this.removed = true;
      if (page !== undefined) this.changes = this.changes.filter((change) => change.page !== page);
    });
  }

  finish(
    keep: boolean,
    apply?: (revision: string) => Promise<LookChange>,
    observedRevision?: string,
  ): Promise<void> {
    this.closing = true;
    const revisionAtRequest = this.revision;
    return this.enqueue(async () => {
      try {
        if (keep) {
          if (apply) {
            const result = await apply(this.revision);
            if (!result.ok) throw new Error(result.output);
          }
          return;
        }
        // A refused/uncertain mutation is never guessed at or undone by a generic Undo.
        if (this.refusal) throw new Error(this.refusal);
        if (this.removed && observedRevision && this.revision === revisionAtRequest)
          this.revision = observedRevision;
        while (this.changes.length) await this.undoLatest();
      } catch (error) {
        this.closing = false;
        throw error;
      }
    });
  }
}

/**
 * Keep in the first-look picker (T1164): a choice there was only tried on in the preview, so Keep
 * makes the look's real changes, one operation each, every one on the revision the last left.
 * The picture style goes first: it needs the picture library and is the one likely to be refused.
 */
export async function keepLook(
  revision: string,
  steps: ((revision: string) => Promise<LookChange>)[],
  recorded?: (change: string) => void,
): Promise<void> {
  let at = revision;
  for (const step of steps) {
    const result = await step(at);
    if (!result.ok) throw new Error(result.output);
    if (result.revision) at = result.revision;
    if (result.change) recorded?.(result.change);
  }
}

/** Once Keep has written the look, only the last operation needs its own preview reload. */
export class FirstLookReload {
  private saving = true;
  private changes: string[] = [];
  private early: (string | undefined)[] = [];
  private final?: string;
  private waiting?: () => void;

  constructor(private reload: (quiet: boolean) => void) {}

  record(change: string) {
    this.changes.push(change);
  }

  /** The daemon reports a short commit. Its notice can arrive before the operation response. */
  changed(change: string | undefined) {
    if (this.saving) {
      this.early.push(change);
      return true;
    }
    const index = change ? this.changes.findIndex((id) => id.startsWith(change)) : -1;
    if (index < 0) return false;
    const [seen] = this.changes.splice(index, 1);
    if (seen === this.final) this.reload(true);
    return true;
  }

  finish(kept: boolean, pictures = false): Promise<void> {
    this.saving = false;
    this.final = kept ? this.changes.at(-1) : undefined;
    if (!this.final) this.changes = [];
    const wait =
      this.final && pictures
        ? new Promise<void>((resolve) => {
            const timer = setTimeout(() => this.ready(), 4000);
            this.waiting = () => {
              clearTimeout(timer);
              resolve();
            };
          })
        : Promise.resolve();
    // If Keep refused, replay any already announced changes as a normal refresh. With a saved
    // look, the one refresh fetches the latest project, including changes announced meanwhile.
    if (this.final) {
      for (const change of this.early) this.changed(change);
    } else if (this.early.length) this.reload(false);
    this.early = [];
    return wait;
  }

  ready() {
    const waiting = this.waiting;
    this.waiting = undefined;
    waiting?.();
  }
}

/** Separate from the presentation and guide marks, scoped to this browser and app. */
export const lookSeenKey = (app: string) => `lookPickerSeen:${app}`;
