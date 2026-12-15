// The chat's presentation, one for Studio's Smith, the website's Smith and a generated app's Ask
// (T2775): the launcher in the corner with a hint beside it, and the AI notice cut to its first
// sentence with the whole of it under "?". React only and no Studio imports: every generated app
// gets this file as src/kit/Chat.tsx (scripts/embed.mjs copies it, rule 4), and its look is
// chat.css, on the host's colours. What the chat says and does stays with each host.
import {
  type ButtonHTMLAttributes,
  type ReactNode,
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
  children,
  ...button
}: {
  name: string;
  hint: string;
  seenKey: string;
  open: boolean;
  onOpen: () => void;
  children: ReactNode;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "children">) {
  const hinted = useFirstHint(seenKey, open);
  return (
    <div data-chat="corner">
      {hinted && <ChatHint text={hint} onOpen={onOpen} />}
      <button
        type="button"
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
  onOpenChange,
  children,
}: {
  text: string;
  /** The overlay's name, and the accessible name of "?". */
  label: string;
  close: string;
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
      if (e.key !== "Escape") return;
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
          <div>
            <p>{text}</p>
            {children}
            <button type="button" data-chat="close" onClick={() => overlay.current?.close()}>
              {close}
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
}

/** The bubbles: the person's on the right, the chat's own on the left (chat.css). */
export const MINE = "chat-mine";
export const THEIRS = "chat-theirs";
