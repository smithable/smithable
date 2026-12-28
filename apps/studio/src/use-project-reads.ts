import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { api, type Making as MakingState, type PeopleState, type Project } from "./api";
import { keepNewerBeta } from "./beta-read";
import { pageForPreviewPath } from "./builder/preview-follow";
import { closerStore } from "./closer";
import { readSpec, type Spec } from "./engine";
import type { FirstLookReload } from "./first-look";
import { keepWaiting } from "./keep-waiting";
import { logStore } from "./logs";
import { backgroundPreview, touchesPage } from "./preview";
import {
  backgroundChange,
  changesSince,
  type SectionBackground,
  sectionBackground,
} from "./preview-background";
import type { previewWait } from "./preview-wait";
import { whyFailed } from "./ReadFailed";
import { type RuntimeProgress, readRuntimeProgress } from "./RuntimeProgress";
import { keptPage } from "./shared";
import { streamOpened } from "./stream-opened";

export type ReadProject = Project & { readAfterTextSave?: number };

/** What the reads and events write to, and ask. Each keeps its identity for the page's life. */
interface Studio {
  setProject: Dispatch<SetStateAction<Project | undefined>>;
  /** Says what a read left for Studio (its notice). */
  noticed: (next: Project) => Project;
  setVersion: Dispatch<SetStateAction<{ version: number; quiet: boolean }>>;
  setPeople: (people: PeopleState) => void;
  waiting: ReturnType<typeof previewWait>;
  firstLookReload: RefObject<FirstLookReload | undefined>;
  lastShown: RefObject<Project | undefined>;
  arrivingBuild: RefObject<{ location: string; since: string } | undefined>;
}

/**
 * The project as Studio reads it: at the start, after a change and after an event, and the event
 * stream. Reads and events come in any order; these rules say what is kept.
 *
 * - Every read is numbered as it is asked. An answer to an earlier read than one already taken is
 *   dropped, and its caller gets the newest project instead. A failed read takes no number, so an
 *   earlier one answering after it is taken.
 * - A failed read says why only while no project has been read; after that, what is shown stays.
 * - Beta facts: a read asked for before the latest "beta" event carries the event's facts, not its
 *   own. The read after a change (`catchUp`) does not ask this.
 * - Waiting requests follow the "waiting" events: a read keeps the page's, except the one after a
 *   reconnect, which takes the server's, since events were missed.
 * - "making", "waiting" and "beta" events change only a project that is shown; before that, only
 *   the beta facts are remembered for the reads on their way.
 * - The stream's first opening asks again only when the first read and the stream were not at the
 *   same point (stream-opened.ts); a later opening always does.
 */
export function useProjectReads({
  setProject,
  noticed,
  setVersion,
  setPeople,
  waiting,
  firstLookReload,
  lastShown,
  arrivingBuild,
}: Studio) {
  const [checkingRuntime, setCheckingRuntime] = useState(false);
  const [runtimeProgress, setRuntimeProgress] = useState<RuntimeProgress | null>(null);
  // The spec the preview shows now, for what a change touches (refresh).
  const shownSpec = useRef<Spec>({});
  // The newest change the preview has had: a "changed" without a new one (a file edited by hand,
  // a restart) always loads it again.
  const seen = useRef<string>(undefined);
  const previewRead = useRef<Project>(undefined);
  const previewedChanges = useRef(new Set<string>());
  // Beta events seen so far: a project read that was asked for before the last one carries the
  // beta file as it was, and must not bring back an intro its deletion took away (T2423).
  const betaEvents = useRef(0);
  const lastBeta = useRef<Project["beta"] | null>(null);
  const lastTextSave = useRef(0);
  const lastRead = useRef<ReadProject>(undefined);
  // Why the project could not be read the first time ("" when nothing said why).
  const [unread, setUnread] = useState<string>();
  const projectReads = useRef({ asked: 0, accepted: 0 });
  const readProject = useCallback(async () => {
    // Sample before requesting the project: a late answer to an older read proves nothing.
    const readAfterTextSave = lastTextSave.current;
    const asked = ++projectReads.current.asked;
    const next = await api.project();
    if (asked < projectReads.current.accepted && lastRead.current) return lastRead.current;
    projectReads.current.accepted = asked;
    const project = readAfterTextSave ? { ...next, readAfterTextSave } : next;
    lastRead.current = project;
    return project;
  }, []);
  const sinceAsked = useCallback(
    (asked: number) => (next: Project) =>
      keepNewerBeta(next, betaEvents.current === asked ? undefined : { beta: lastBeta.current }),
    [],
  );
  const refresh = useCallback(
    async (quiet = false, eventChange?: string) => {
      const asked = betaEvents.current;
      // While the daemon restarts, what is shown stays; the next event brings it up to date.
      // The first time nothing is shown yet, so a read that failed is said.
      const next = await readProject().catch((error) => {
        if (!lastRead.current) setUnread(whyFailed(error));
      });
      if (!next) return;
      noticed(next);
      setProject((p) => keepWaiting(p, sinceAsked(asked)(next)));
      // The preview loads again only when the change touches the page it shows (studio-v2 §2):
      // another kind of record's field leaves it, and the person's place in it, as it is.
      const change = next.trace[0];
      const previous = previewRead.current;
      previewRead.current = next;
      if (
        previous &&
        (previous.lookProject !== next.lookProject || previous.localDir !== next.localDir)
      )
        backgroundPreview.reset();
      // A project without changes yet has "" as its newest, so its first change is a new one too
      // and reloads the preview only when it touches the page shown (A 121).
      const key = change?.id ?? "";
      const fresh = seen.current !== undefined && key !== seen.current;
      seen.current = key;
      const path = keptPage();
      const eventEntry = eventChange
        ? next.trace.find(({ id }) => id.startsWith(eventChange))
        : undefined;
      const alreadyShown = eventEntry && previewedChanges.current.delete(eventEntry.id);
      const changes =
        !quiet && fresh && previous && eventEntry ? changesSince(previous, next) : undefined;
      const hasBackground = changes?.some(backgroundChange);
      let reconciled = false;
      if (hasBackground && changes && previous && shownSpec.current.plugins) {
        const plugins = shownSpec.current.plugins;
        const before = readSpec(previous.files, undefined, plugins, previous.ownThemes);
        const after = readSpec(next.files, undefined, plugins, next.ownThemes);
        const patches: SectionBackground[] = [];
        reconciled = changes.every((entry) => {
          const target = backgroundChange(entry);
          if (!target)
            return !touchesPage(
              entry.isUndo ? undefined : entry.operation,
              path,
              before.ir,
              entry.rewritten,
            );
          if (!before.ir || pageForPreviewPath(before.ir, path) !== target.page) return false;
          const prior = sectionBackground(before, target);
          const patch = sectionBackground(after, target);
          if (!prior || !patch || !backgroundPreview.canConfirm(patch)) return false;
          patches.push(patch);
          return true;
        });
        if (reconciled) {
          for (const patch of patches) backgroundPreview.confirm(patch);
          // A read can see further commits whose own events have not arrived.
          for (const entry of changes)
            if (entry.id !== eventEntry?.id) previewedChanges.current.add(entry.id);
        }
      }
      // An undo is reloaded as a change without an operation, unless it only changed words.
      if (
        !reconciled &&
        !(!quiet && alreadyShown && !fresh) &&
        (quiet ||
          !fresh ||
          !change ||
          hasBackground ||
          touchesPage(
            change.isUndo ? undefined : change.operation,
            path,
            shownSpec.current.ir,
            change.rewritten,
          ))
      ) {
        previewedChanges.current.clear();
        backgroundPreview.reload();
        setVersion(({ version }) => ({ version: version + 1, quiet }));
      }
      waiting.arrived();
    },
    [noticed, readProject, sinceAsked, waiting, setProject, setVersion],
  );
  /** The read after a change the person made here; `onRead` gets its number as it is asked. */
  const catchUp = async (
    onRead: ((read: number) => void) | undefined,
    read?: (next: ReadProject) => void,
  ) => {
    if (onRead) onRead(++lastTextSave.current);
    const next = await readProject().catch(() => undefined);
    if (next) {
      noticed(next);
      read?.(next);
      setProject((p) => keepWaiting(p, next));
    }
    return next;
  };

  useEffect(() => {
    const reconnected = () => {
      const asked = betaEvents.current;
      readProject().then(
        (next) => setProject(sinceAsked(asked)(noticed(next))),
        () => {},
      );
    };
    const opened = streamOpened(reconnected);
    const stop = api.events((event, data) => {
      if (event === "changed") {
        const { change } = (data ?? {}) as { change?: string };
        if (!firstLookReload.current?.changed(change)) void refresh(false, change);
      } else if (event === "runtime") setCheckingRuntime(data === true);
      else if (event === "runtime-progress") setRuntimeProgress(readRuntimeProgress(data));
      else if (event === "disconnect") {
        setCheckingRuntime(false);
        setRuntimeProgress(null);
      }
      // The final "changed" brings the replacement project. Keep the making state until that
      // read, so Studio never introduces the placeholder in the gap between the two events.
      else if (event === "making") {
        if (data) {
          arrivingBuild.current = undefined;
          setProject((p) => p && { ...p, making: data as MakingState });
        } else {
          const previous = lastShown.current;
          if (previous?.making && previous.making.stage !== "failed")
            arrivingBuild.current = {
              location: previous.localDir ?? "studio",
              since: previous.making.since,
            };
        }
      } else if (event === "waiting")
        setProject((p) => p && { ...p, waiting: (data as string[] | null) ?? undefined });
      // The hosted beta's facts, written at a sandbox's hand-over (smith-first.md §8).
      else if (event === "beta") {
        betaEvents.current++;
        lastBeta.current = (data as Project["beta"] | null) ?? null;
        setProject((p) => p && { ...p, beta: (data as Project["beta"] | null) ?? undefined });
      }
      // After a reconnect: the project as it is now, without reloading the preview.
      else if (event === "open") opened.open();
      else if (event === "at") opened.at(String(data));
      else if (event === "people") setPeople(data as PeopleState);
      else if (event === "closer") closerStore.set(String(data));
      else logStore.push(String(data));
    });
    void refresh().then(() => opened.read(lastRead.current?.at));
    api.logs().then(logStore.set, () => {});
    return stop;
  }, [
    refresh,
    noticed,
    readProject,
    sinceAsked,
    setProject,
    setPeople,
    firstLookReload,
    lastShown,
    arrivingBuild,
  ]);

  return {
    /** Reads again, and loads the preview again when the change calls for it. */
    refresh,
    catchUp,
    unread,
    setUnread,
    /** The newest project read, shown or not. */
    lastRead,
    /** The caller keeps the shown spec here, for what a change touches. */
    shownSpec,
    checkingRuntime,
    runtimeProgress,
  };
}
