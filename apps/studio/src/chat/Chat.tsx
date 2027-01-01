// The chat's presentation, one for Studio's Smith, the website's Smith and a generated app's Ask
// (T2775): the launcher in the corner with a hint beside it, and the AI notice cut to its first
// sentence with the whole of it under "?". React only and no Studio imports: every generated app
// gets this file as src/kit/Chat.tsx (scripts/embed.mjs copies it, rule 4), and its look is
// chat.css, on the host's colours. What the chat says and does stays with each host.
import {
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

/**
 * Whether the hint beside the launcher shows: until the chat has opened once in this browser
 * (Johan, 2026-12-09), remembered under `seenKey`. Hidden on the server and the first paint.
 */
export function useFirstHint(seenKey: string, open: boolean): boolean {
  const [shown, setShown] = useState(false);
  // Kept here too, so a page without storage, or one that refuses a write, still drops the hint once opened.
  const seen = useRef(false);
  useEffect(() => {
    if (open) seen.current = true;
    let stored = false;
    try {
      if (open) localStorage.setItem(seenKey, "1");
      stored = localStorage.getItem(seenKey) === "1";
    } catch {}
    setShown(!open && !seen.current && !stored);
  }, [seenKey, open]);
  return shown;
}

/** The hint: no close of its own; a click opens the chat, as the face does. */
export function ChatHint({ text, onOpen }: { text: string; onOpen: () => void }) {
  return (
    <button type="button" data-chat="hint" onClick={onOpen}>
      {text}
    </button>
  );
}

/**
 * The launcher at the window's bottom right: a round button with the host's face or icon, named
 * for screen readers, and the hint beside it until the chat first opens.
 */
export function ChatLauncher({
  name,
  hint,
  seenKey,
  open,
  onOpen,
  ref,
  children,
  ...button
}: {
  name: string;
  hint: string;
  seenKey: string;
  open: boolean;
  onOpen: () => void;
  ref?: Ref<HTMLButtonElement>;
  children: ReactNode;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "children">) {
  const hinted = useFirstHint(seenKey, open);
  const [dismissed, setDismissed] = useState(false);
  const corner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!hinted || dismissed) return;
    const timer = setTimeout(() => {
      if (
        corner.current?.contains(document.activeElement) &&
        document.activeElement?.matches('[data-chat="hint"]')
      )
        corner.current.querySelector<HTMLElement>('[data-chat="launcher"]')?.focus();
      setDismissed(true);
    }, 8000);
    return () => clearTimeout(timer);
  }, [hinted, dismissed]);
  return (
    <div ref={corner} data-chat="corner" hidden={open}>
      {hinted && !dismissed && (
        <ChatHint
          text={hint}
          onOpen={() => {
            corner.current?.querySelector<HTMLElement>('[data-chat="launcher"]')?.focus();
            setDismissed(true);
          }}
        />
      )}
      <button
        type="button"
        ref={ref}
        data-chat="launcher"
        aria-label={name}
        title={name}
        {...button}
        onClick={onOpen}
      >
        {children}
      </button>
    </div>
  );
}

/** A notice's first sentence: up to its first full stop followed by a space. */
export function firstSentence(text: string): string {
  const end = text.indexOf(". ");
  return end < 0 ? text : text.slice(0, end + 1);
}

/**
 * The AI notice (legal-1.0 U6) as one sentence and "?", which opens the whole notice, word for
 * word, with what the host adds (which AI, what is sent, the privacy page). The box is a modal
 * dialog, so it lies over the chat's scrolling thread and over a dialog the chat is in. Its
 * button, Escape and a click beside it close it alone, and the focus goes back to "?".
 */
export function ChatNotice({
  text,
  label,
  close,
  closeLabel,
  onOpenChange,
  children,
}: {
  text: string;
  /** The overlay's name, and the accessible name of "?". */
  label: string;
  close: string;
  /** Accessible name of the close icon, when shown in the header. */
  closeLabel?: string;
  /** Told when the box opens, and when it closes or is unmounted open. */
  onOpenChange?: (open: boolean) => void;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const overlay = useRef<HTMLDialogElement>(null);
  const id = useId();
  const told = useRef(onOpenChange);
  told.current = onOpenChange;
  // Opened, the overlay takes the focus; Escape anywhere closes it first, not the chat around it,
  // and a chat that closes (a dialog) takes the overlay with it.
  useEffect(() => {
    const box = overlay.current;
    if (!open || !box) return;
    if (!box.open) box.showModal();
    box.focus();
    told.current?.(true);
    const key = (e: KeyboardEvent) => {
      // Not once the box has closed, in the moment before this listener is taken away.
      if (e.key !== "Escape" || !box.open) return;
      e.preventDefault();
      e.stopPropagation();
      box.close();
    };
    const sheet = box.parentElement?.closest("dialog");
    const reset = () => setOpen(false);
    document.addEventListener("keydown", key, true);
    sheet?.addEventListener("close", reset);
    return () => {
      document.removeEventListener("keydown", key, true);
      sheet?.removeEventListener("close", reset);
      told.current?.(false);
    };
  }, [open]);
  return (
    <div data-chat="notice" data-part="ai-notice">
      <p>
        {firstSentence(text)}{" "}
        <button
          type="button"
          ref={more}
          data-chat="more"
          data-part="which-ai"
          aria-label={label}
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(true)}
        >
          ?
        </button>
      </p>
      {open && (
        // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it too
        <dialog
          ref={overlay}
          aria-label={label}
          id={id}
          tabIndex={-1}
          data-chat="overlay"
          data-part="which-ai-overlay"
          onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
          // React hands a nested dialog's events on to the dialog around it: they stop here.
          onCancel={(e) => e.stopPropagation()}
          onClose={(e) => {
            e.stopPropagation();
            setOpen(false);
            more.current?.focus();
          }}
        >
          {closeLabel && (
            <header data-chat="notice-header">
              <button
                type="button"
                data-chat="close"
                aria-label={closeLabel}
                onClick={() => overlay.current?.close()}
              >
                <span aria-hidden>×</span>
              </button>
            </header>
          )}
          <div>
            <p>{text}</p>
            {children}
            {!closeLabel && (
              <button type="button" data-chat="close" onClick={() => overlay.current?.close()}>
                {close}
              </button>
            )}
          </div>
        </dialog>
      )}
    </div>
  );
}

/** The bubbles: the person's on the right, the chat's own on the left (chat.css). */
export const MINE = "chat-mine";
export const THEIRS = "chat-theirs";

/** Whether a scrolling log is at its end (within a few pixels), so a growing answer is followed. */
export function atEnd(box: { scrollTop: number; clientHeight: number; scrollHeight: number }) {
  return box.scrollHeight - box.scrollTop - box.clientHeight <= 24;
}

/**
 * The panel's log: a scrolling list the screen readers announce politely. While a turn grows it
 * follows the end, as long as the reader has not scrolled back; scrolling back stops the
 * following, and reaching the end again starts it.
 */
export function ChatLog({
  label,
  children,
  ref,
  ...div
}: {
  label: string;
  children: ReactNode;
  ref?: Ref<HTMLDivElement>;
} & Omit<HTMLAttributes<HTMLDivElement>, "children">) {
  const box = useRef<HTMLDivElement | null>(null);
  const follow = useRef(true);
  // Whatever grows in the log (a streamed answer, a new turn, a card opening) is followed only
  // while the reader is at its end.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const toEnd = () => {
      if (follow.current) el.scrollTop = el.scrollHeight;
    };
    toEnd();
    const watch = new MutationObserver(toEnd);
    watch.observe(el, { childList: true, subtree: true, characterData: true });
    // The log itself shrinking (a phone keyboard, a resize) keeps the end in view too.
    const resized = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(toEnd);
    resized?.observe(el);
    return () => {
      watch.disconnect();
      resized?.disconnect();
    };
  }, []);
  return (
    <div
      {...div}
      ref={(el) => {
        box.current = el;
        if (typeof ref === "function") ref(el);
        else if (ref) (ref as { current: HTMLDivElement | null }).current = el;
      }}
      role="log"
      aria-live="polite"
      aria-label={label}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must be reachable by keyboard
      tabIndex={0}
      data-chat="log"
      onScroll={(e) => {
        follow.current = atEnd(e.currentTarget);
        div.onScroll?.(e);
      }}
    >
      {children}
    </div>
  );
}

/** One turn in the log: the person's words in a bubble on the right, the chat's on the left. */
export function Turn({
  who,
  children,
  ...p
}: { who: "mine" | "theirs"; children: ReactNode } & Omit<
  HTMLAttributes<HTMLElement>,
  "children"
>) {
  return (
    <div {...p} className={who === "mine" ? MINE : THEIRS} data-chat="turn" data-who={who}>
      {children}
    </div>
  );
}

/**
 * The shared panel (T3977): a header, the log, and the dock under it for the composer and its
 * tools, each a slot the host fills, so what it says, sends and shows stays with the host. Opened
 * it takes the focus, Escape closes it unless something nested (the AI notice) took the key, and
 * closed it gives the focus back to where it was. `place` "floating" hangs it above the
 * launcher at the right, over the whole width on a phone; "inline" leaves the place to the host
 * (Studio's own layer). The layout changes by CSS alone, so a draft in the composer survives a
 * resize.
 */
export function ChatPanel({
  label,
  header,
  composer,
  children,
  place = "floating",
  onClose,
  returnFocus,
  ...section
}: {
  label: string;
  header: ReactNode;
  composer: ReactNode;
  children: ReactNode;
  place?: "floating" | "inline";
  onClose?: () => void;
  returnFocus?: () => void;
} & Omit<HTMLAttributes<HTMLElement>, "children" | "onKeyDown">) {
  const root = useRef<HTMLElement>(null);
  const focusBack = useRef(returnFocus);
  focusBack.current = returnFocus;
  // The focus goes in when it opens and back where it was when it closes.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    root.current?.focus();
    return () => {
      if (focusBack.current) {
        setTimeout(focusBack.current);
        return;
      }
      // The launcher may have been made anew while the panel was open: then the one there now.
      const back = before?.isConnected
        ? before
        : document.querySelector<HTMLElement>('[data-chat="launcher"]');
      back?.focus();
    };
  }, []);
  return (
    <section
      {...section}
      ref={root}
      aria-label={label}
      tabIndex={-1}
      data-chat="panel"
      data-place={place}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented && onClose) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      {header}
      {children}
      <div data-chat="dock">{composer}</div>
    </section>
  );
}

/** The panel's header: the host's face and title, then its controls (the notice, dock, close). */
export function ChatHeader({
  title,
  face,
  children,
}: {
  title: ReactNode;
  face?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header data-chat="header">
      {face}
      <h2>{title}</h2>
      {children}
    </header>
  );
}
