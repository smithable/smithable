// Smithable app kit: a record's parts read one at a time (docs/design/reading-view.md). A picture, a
// text or both fill the window, with nothing of the app around them. The Read button of the record's
// title row, and the view it opens. When what happens is decided in turning.ts.
import { useLocation } from "@tanstack/react-router";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Maximize,
  Minimize,
  Moon,
  Pause,
  Play,
  RotateCcw,
  X,
} from "lucide-react";
import {
  type MouseEvent,
  type PointerEvent,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { buttonVariants } from "#/components/ui/button";
import { cn } from "#/lib/utils";
import { AiMarked, type PictureKind } from "./AiMark";
import { pictureSet, versioned } from "./file-address";
import type { FieldUi, ModelUi, Row } from "./model";
import { inOrder, type Lock, paces, partAt, TIMES, type Turned, turning } from "./turning";
import { w } from "./words";

/** The address's key: no field's name begins with an underscore, so no filter can have it. */
const KEY = "_part";
/** Where the browser keeps the pace this reader chose. */
const PACE = "reading:seconds";
/** How far a finger goes, in pixels, before it is a swipe; and how far it may and still be a tap. */
const SWIPE = 50;
const STILL = 10;
/** How long after a finger or a key is lifted, in ms, its own click may still come. */
const LATE = 400;
/** How long a tap's click is waited for, in ms, before the view presses the button itself. */
const SOON = 80;
/** Held longer than this, in ms, it is no tap. */
const HELD = 500;

interface Picture {
  src: string;
  srcSet?: string | undefined;
  alt: string;
  generated?: boolean | undefined;
  kind?: PictureKind | undefined;
}
interface Part {
  id: number;
  text?: string;
  picture?: Picture;
}
type Stored = {
  alt?: string;
  generated?: boolean;
  kind?: PictureKind;
} & NonNullable<Parameters<typeof pictureSet>[1]>;

function pictureOf(address: string, stored: unknown): Picture | undefined {
  if (!stored) return undefined;
  const p = stored as Stored;
  return {
    src: versioned(address, p),
    srcSet: pictureSet(address, p),
    alt: p.alt ?? "",
    generated: p.generated,
    kind: p.kind,
  };
}

/**
 * Writes the part into the address past the router: a turn neither loads the page again nor runs
 * its cross-fade, and goes on without a network.
 */
function address(part: number | undefined, how: "pushState" | "replaceState" = "replaceState") {
  const url = new URL(location.href);
  if (part === undefined) url.searchParams.delete(KEY);
  else url.searchParams.set(KEY, String(part + 1));
  History.prototype[how].call(history, history.state, "", url);
}

export function Reading({
  title,
  ui,
  rows,
  order,
  descending,
  text,
  picture,
  pictures,
  files,
  atOnce = false,
  ...view
}: {
  title: string;
  /** The parts' model. */
  ui: ModelUi;
  rows: readonly Row[];
  /** The field that puts them in order, the largest or latest first when `descending`. */
  order?: string;
  descending?: boolean;
  text?: string;
  picture?: string;
  /** Instead of a text and a picture: the field of the one row whose pictures are the parts. */
  pictures?: string;
  /** Where the parts' pictures are, up to the record's number; said when they have any. */
  files?: string;
  /** The page opens in the view: for whoever may not change the record. */
  atOnce?: boolean;
  /** The view offers Play. */
  timed?: boolean;
  seconds?: number;
  fade?: boolean;
  awake?: boolean;
}) {
  const parts = useMemo((): Part[] => {
    if (pictures)
      return rows.flatMap((row) =>
        ((row[pictures] as unknown[] | null) ?? []).map((p, i) => ({
          id: i,
          picture: pictureOf(`${files}/${row.id}/${pictures}/${i}`, p),
        })),
      );
    return inOrder(rows, order, descending).map((row) => ({
      id: row.id,
      text: text ? String(row[text] ?? "") : "",
      picture: picture ? pictureOf(`${files}/${row.id}/${picture}`, row[picture]) : undefined,
    }));
  }, [files, rows, order, descending, text, picture, pictures]);
  // Which part the address asks for, from 0; none while the view is closed. Known in the browser
  // alone: without scripts the page is the record's, with no button that does nothing.
  const [asked, setAsked] = useState<{ at: number }>();
  const [ready, setReady] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  /** The view's own entry in the history, made by the button: Close goes back from it. */
  const own = useRef(false);
  /** The reader has closed the view once: the page no longer opens in it. */
  const left = useRef(false);
  const count = parts.length;

  const follow = useEffectEvent(() => {
    const named = new URLSearchParams(location.search).get(KEY);
    if (named === null) own.current = false;
    if (named !== null) setAsked({ at: partAt(named, count) });
    else setAsked(atOnce && !left.current ? { at: 0 } : undefined);
  });
  const search = useLocation({ select: (l) => l.searchStr });
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new address is why it looks again
  useEffect(() => {
    follow();
    setReady(true);
    // Back and Forward to an address the router has not heard of.
    const moved = () => follow();
    window.addEventListener("popstate", moved);
    return () => window.removeEventListener("popstate", moved);
  }, [search]);

  if (!ready || !count) return null;
  return (
    <>
      <button
        ref={button}
        type="button"
        className={buttonVariants({ variant: "outline" })}
        onClick={() => {
          address(0, "pushState");
          own.current = true;
          setAsked({ at: 0 });
        }}
      >
        <BookOpen aria-hidden />
        {w.read}
      </button>
      {asked && (
        <View
          {...view}
          title={title}
          parts={parts}
          shown={ui.fields.find((f) => f.name === text)?.view}
          asked={asked}
          onClose={() => {
            if (own.current) history.back();
            else address(undefined);
            own.current = false;
            left.current = true;
            setAsked(undefined);
            // Also when the page opened in the view, and the focus had nowhere to go back to.
            requestAnimationFrame(() => button.current?.focus());
          }}
        />
      )}
    </>
  );
}

async function askForScreen(): Promise<Lock> {
  const lock = await navigator.wakeLock.request("screen");
  return {
    release: () => lock.release(),
    onRelease: (done) => lock.addEventListener("release", done),
  };
}

function keptPace(own: number): number {
  try {
    const kept = Number(localStorage.getItem(PACE));
    return paces(own).includes(kept) ? kept : own;
  } catch {
    return own;
  }
}

function View({
  title,
  parts,
  shown,
  asked,
  timed = false,
  seconds = 20,
  fade = false,
  awake = true,
  onClose,
}: {
  title: string;
  parts: Part[];
  /** How the text's own field is shown, when plain text does not do (Markdown). */
  shown: FieldUi["view"];
  asked: { at: number };
  timed?: boolean;
  seconds?: number;
  fade?: boolean;
  awake?: boolean;
  onClose: () => void;
}) {
  const [now, setNow] = useState<Turned>({
    at: Math.min(asked.at, parts.length - 1),
    playing: false,
    over: false,
    fade: false,
    dark: false,
  });
  const [pace, setPace] = useState(() => keptPace(seconds));
  const [full, setFull] = useState<"cannot" | "off" | "on">("cannot");
  const dialog = useRef<HTMLDialogElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const teller = useRef<ReturnType<typeof turning>>(null);
  /**
   * The finger or key whose own click is not meant: it lit the page, or has done its part. Any other
   * click counts, such as a screen reader's, which comes with neither finger nor key.
   */
  const noClick = useRef<{ by: number | "key"; until: number } | null>(null);
  const from = useRef<{ x: number; y: number; at: number } | null>(null);
  const owed = useRef<ReturnType<typeof setTimeout>>(undefined);

  const part = parts[now.at] ?? parts[parts.length - 1];
  const last = now.at >= parts.length - 1;
  const following = parts[now.at + 1]?.picture;

  const begin = useEffectEvent(() =>
    turning({
      count: parts.length,
      at: now.at,
      seconds: pace,
      askForScreen: awake && "wakeLock" in navigator ? askForScreen : null,
      changed: setNow,
    }),
  );
  useEffect(() => {
    const mine = begin();
    teller.current = mine;
    const shown = () => mine.setShown(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", shown);
    return () => {
      document.removeEventListener("visibilitychange", shown);
      clearTimeout(owed.current);
      mine.close();
    };
  }, []);

  // A real dialog: what lies behind can be neither seen nor reached. The focus starts on Play or
  // Next, not on Close, or Space would close the view.
  useLayoutEffect(() => {
    const view = dialog.current;
    view?.showModal();
    first.current?.focus();
    return () => view?.close();
  }, []);

  useEffect(() => {
    const look = () =>
      setFull(!document.fullscreenEnabled ? "cannot" : document.fullscreenElement ? "on" : "off");
    look();
    document.addEventListener("fullscreenchange", look);
    return () => {
      document.removeEventListener("fullscreenchange", look);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, []);

  // The address names another part: Back, Forward or a link.
  useEffect(() => teller.current?.show(asked.at), [asked]);

  // The parts may be read again meanwhile: the view stays on the one shown, wherever it stands now.
  const held = useRef(parts.map((p) => p.id));
  const recount = useEffectEvent(() => {
    const id = held.current[now.at];
    held.current = parts.map((p) => p.id);
    const at = held.current.findIndex((p) => p === id);
    teller.current?.recount(parts.length, at < 0 ? Math.min(now.at, parts.length - 1) : at);
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: other parts are why it counts again
  useEffect(() => recount(), [parts]);

  const before = useRef(now.at);
  // A text starts at its top, however far the one before was scrolled.
  useLayoutEffect(() => {
    if (now.at === before.current) return;
    before.current = now.at;
    words.current?.scrollTo(0, 0);
    address(now.at);
  }, [now.at]);

  // The next picture, so that it is there at the turn.
  useEffect(() => {
    if (!following) return;
    const image = new Image();
    image.sizes = SIZES;
    if (following.srcSet) image.srcset = following.srcSet;
    image.src = following.src;
  }, [following]);

  const leave = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else onClose();
  };
  // Granted only at a press, and not everywhere: the view is good without it.
  const goFull = () => {
    if (full === "off") screen.current?.requestFullscreen().catch(() => {});
  };
  const playOrPause = () => (now.playing ? teller.current?.pause() : teller.current?.play());
  /** Forward is to the left where the text is written from right to left. */
  const mirrored = () =>
    dialog.current !== null && getComputedStyle(dialog.current).direction === "rtl";
  const turn = (forward: boolean) =>
    forward ? teller.current?.next() : teller.current?.previous();

  const key = useEffectEvent((e: KeyboardEvent) => {
    // Escape is the dialog's own (its cancel, below).
    if (e.key === "Escape" || e.ctrlKey || e.metaKey || e.altKey || e.key === "Shift") return;
    // Still held since it lit the page.
    if (e.repeat && noClick.current?.by === "key") return e.preventDefault();
    noClick.current = teller.current?.touch() === false ? { by: "key", until: Infinity } : null;
    if (noClick.current) return e.preventDefault();
    if (e.target instanceof HTMLSelectElement) return;
    const across = e.key === "ArrowRight" || e.key === "ArrowLeft";
    const pressed = e.target instanceof Element && e.target.closest("button, a");
    if (across) {
      // A key held down turns one part, not all of them.
      if (!e.repeat) turn((e.key === "ArrowRight") !== mirrored());
    } else if (e.key === " " && timed && !pressed) {
      if (!e.repeat) playOrPause();
    } else return;
    e.preventDefault();
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => key(e);
    const lifted = (e: KeyboardEvent) => {
      if (noClick.current?.by === "key") noClick.current.until = e.timeStamp + LATE;
    };
    window.addEventListener("keydown", listen, true);
    window.addEventListener("keyup", lifted, true);
    return () => {
      window.removeEventListener("keydown", listen, true);
      window.removeEventListener("keyup", lifted, true);
    };
  }, []);

  const down = (e: PointerEvent) => {
    noClick.current =
      teller.current?.touch() === false ? { by: e.pointerId, until: Infinity } : null;
    from.current = e.isPrimary ? { x: e.clientX, y: e.clientY, at: e.timeStamp } : null;
  };
  const up = (e: PointerEvent) => {
    const start = from.current;
    from.current = null;
    const done = { by: e.pointerId, until: e.timeStamp + LATE };
    if (noClick.current) noClick.current = done;
    if (!start || noClick.current || e.pointerType === "mouse") return;
    const across = e.clientX - start.x;
    // Chromium often makes no click of the first tap after a swipe: the button is then pressed here.
    const button = e.target instanceof Element && e.target.closest<HTMLElement>("button, a[href]");
    if (
      button &&
      Math.hypot(across, e.clientY - start.y) < STILL &&
      e.timeStamp - start.at < HELD
    ) {
      clearTimeout(owed.current);
      owed.current = setTimeout(() => {
        button.click();
        noClick.current = done;
      }, SOON);
      return;
    }
    if (Math.abs(across) < SWIPE || Math.abs(across) < 1.5 * Math.abs(e.clientY - start.y)) return;
    // The button under the finger is not meant as well.
    noClick.current = done;
    turn(across < 0 !== mirrored());
  };
  const click = (e: MouseEvent) => {
    const not = noClick.current;
    if (e.detail > 0) clearTimeout(owed.current);
    // A click made by no finger has the detail 0. Not every browser says which finger made one.
    const { pointerId = not?.by } = e.nativeEvent as Partial<globalThis.PointerEvent>;
    const same =
      not &&
      e.timeStamp <= not.until &&
      (not.by === "key" ? e.detail === 0 : e.detail > 0 && pointerId === not.by);
    if (same) noClick.current = null;
    // One that comes by itself lights a dark page, as a touch does, and no more.
    else if (teller.current?.touch() !== false) return;
    e.preventDefault();
    e.stopPropagation();
  };

  if (!part) return null;
  const { picture, text } = part;
  const icon = "rtl:-scale-x-100";
  return (
    <dialog
      ref={dialog}
      data-kit="reading"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (teller.current?.touch() !== false) leave();
      }}
      // A browser may close it at Escape although the view said no. The word of it comes later, and
      // is not meant for a view that stands open again.
      onClose={() => !dialog.current?.open && onClose()}
      className="m-0 h-dvh max-h-none w-dvw max-w-none border-0 bg-background p-0 text-foreground"
    >
      <div
        ref={screen}
        data-dark={now.dark}
        onPointerDownCapture={down}
        onPointerUpCapture={up}
        onPointerCancel={() => {
          from.current = null;
          noClick.current = null;
        }}
        // A list of paces opens at the press, before any click.
        onMouseDownCapture={(e) => noClick.current && e.preventDefault()}
        onClickCapture={click}
        className={cn(
          "relative flex h-full w-full touch-pan-y touch-pinch-zoom flex-col bg-background",
          now.dark && "cursor-none",
        )}
      >
        <header className="flex items-center justify-between gap-4 py-2 ps-4 pe-2">
          <p className="truncate text-sm text-muted-foreground">{title}</p>
          <button
            type="button"
            aria-label={w.close}
            onClick={onClose}
            className={cn(buttonVariants({ variant: "ghost", size: "icon" }), TOUCH)}
          >
            <X aria-hidden />
          </button>
        </header>

        {/* A turn is told to a screen reader, except while the parts turn by themselves. */}
        <div
          aria-live={now.playing ? "off" : "polite"}
          aria-atomic="true"
          data-part="part"
          className="min-h-0 grow px-4"
        >
          <div
            key={part.id}
            className={cn(
              "flex h-full flex-col items-center justify-center gap-4 transition-opacity duration-(--motion-slow) starting:opacity-0",
              picture && text && "lg:flex-row lg:gap-10",
            )}
          >
            <p className="sr-only">{w.partOf(now.at + 1, parts.length)}</p>
            {picture && (
              <div className={cn("flex justify-center", text && "lg:flex-3")}>
                <AiMarked generated={picture.generated} kind={picture.kind} full className="w-fit">
                  <img
                    src={picture.src}
                    srcSet={picture.srcSet}
                    sizes={SIZES}
                    alt={picture.alt}
                    className={cn(
                      "max-w-full rounded-md object-contain lg:max-h-[calc(100dvh-10rem)]",
                      text ? "max-h-[45dvh]" : "max-h-[calc(100dvh-12rem)]",
                    )}
                  />
                </AiMarked>
              </div>
            )}
            {text && (
              <div
                ref={words}
                data-part="words"
                className={cn(
                  "max-h-full min-h-0 w-full max-w-prose overflow-y-auto text-xl leading-relaxed md:text-2xl md:leading-relaxed",
                  picture && "lg:flex-2",
                )}
              >
                {shown ? shown({ text }) : <p className="whitespace-pre-wrap">{text}</p>}
              </div>
            )}
          </div>
        </div>

        <footer className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 px-2 py-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label={w.previous}
              aria-disabled={now.at === 0}
              onClick={() => teller.current?.previous()}
              className={cn(buttonVariants({ variant: "outline", size: "icon" }), TOUCH, OFF)}
            >
              <ChevronLeft aria-hidden className={icon} />
            </button>
            <span aria-hidden className="min-w-16 text-center text-sm text-muted-foreground">
              {w.partOf(now.at + 1, parts.length)}
            </span>
            <button
              ref={timed ? undefined : first}
              type="button"
              aria-label={w.next}
              aria-disabled={last}
              onClick={() => teller.current?.next()}
              className={cn(buttonVariants({ variant: "outline", size: "icon" }), TOUCH, OFF)}
            >
              <ChevronRight aria-hidden className={icon} />
            </button>
          </div>
          {timed && (
            <div className="flex items-center gap-2">
              <button
                ref={first}
                type="button"
                onClick={playOrPause}
                className={cn(buttonVariants(), TOUCH)}
              >
                {now.playing ? (
                  <Pause aria-hidden />
                ) : now.over ? (
                  <RotateCcw aria-hidden />
                ) : (
                  <Play aria-hidden />
                )}
                {now.playing ? w.pause : now.over ? w.again : w.play}
              </button>
              <select
                aria-label={w.pace}
                value={pace}
                onChange={(e) => {
                  const chosen = Number(e.target.value);
                  setPace(chosen);
                  teller.current?.pace(chosen);
                  try {
                    localStorage.setItem(PACE, String(chosen));
                  } catch {
                    // A browser that keeps nothing: chosen for this time.
                  }
                }}
                className="h-11 rounded-md border border-input bg-card px-2 text-sm"
              >
                {paces(seconds).map((n) => (
                  <option key={n} value={n}>
                    {w.secondsEach(n)}
                  </option>
                ))}
              </select>
            </div>
          )}
          {(full !== "cannot" || fade) && (
            <div className="flex items-center gap-2">
              {full !== "cannot" && (
                <button
                  type="button"
                  aria-pressed={full === "on"}
                  onClick={full === "on" ? leave : goFull}
                  className={cn(buttonVariants({ variant: "outline" }), TOUCH)}
                >
                  {full === "on" ? <Minimize aria-hidden /> : <Maximize aria-hidden />}
                  {w.fullScreen}
                </button>
              )}
              {fade && (
                <button
                  type="button"
                  aria-pressed={now.fade}
                  onClick={() => {
                    if (!now.fade) goFull();
                    teller.current?.setFade(!now.fade);
                  }}
                  className={cn(
                    buttonVariants({ variant: now.fade ? "secondary" : "outline" }),
                    TOUCH,
                  )}
                >
                  <Moon aria-hidden />
                  {w.fade}
                </button>
              )}
            </div>
          )}
        </footer>

        {/* The dark is paint over everything. It takes no press itself: see down and click above. */}
        <div
          aria-hidden="true"
          data-part="dark"
          className="pointer-events-none absolute inset-0 bg-black transition-opacity ease-linear motion-reduce:transition-none"
          style={{
            opacity: now.dark ? 1 : 0,
            transitionDuration: `${now.dark ? TIMES.darkOver : 400}ms`,
          }}
        />
      </div>
    </dialog>
  );
}

const SIZES = "(min-width: 1024px) 60vw, 100vw";
/** At least 44 pixels, whatever the theme's controls are. */
const TOUCH = "min-h-11 min-w-11";
/** Nothing further this way: said and shown, but it keeps the focus it has. */
const OFF = "aria-disabled:opacity-40";
