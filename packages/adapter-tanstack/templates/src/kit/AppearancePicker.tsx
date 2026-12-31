// Smithable app kit: a person's own settings, in a small window behind a gear (in the menu, and in a
// public page's footer): the appearance (System, Light, Dark), which is the browser's
// (src/kit/appearance.ts), and in the menu a signed-in person's time zone, clock and notices.
import { Monitor, Moon, Settings, Sun, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button } from "#/components/ui/button";
import { Input, Label, NativeSelect } from "#/components/ui/input";
import { cn } from "#/lib/utils";
import { type Appearance, chooseAppearance, storedAppearance } from "./appearance";
import { type Person, personNow } from "./time-text";
import { w } from "./words";

const iconButton =
  "inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-hover focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-current lg:size-8";

export function SettingsButton({
  className,
  onTime,
  children,
}: {
  className?: string;
  /** Keeps the signed-in person's own time zone and clock. */
  onTime?: (time: Person) => Promise<void>;
  /** More of the person's own settings (the chime of live notices). */
  children?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // What is inside is read as the window opens, so it is drawn then and not with every page.
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        // With the appearance alone it goes where there is none to choose (a theme of one mode).
        data-part={onTime || children ? "settings" : "appearance"}
        aria-label={w.settings}
        aria-haspopup="dialog"
        title={w.settings}
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
        className={cn(iconButton, className)}
      >
        <Settings aria-hidden className="size-5 lg:size-4" />
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        data-kit="settings"
        onClose={() => setOpen(false)}
        className="m-auto w-[calc(100%-2.5rem)] max-w-sm rounded-xl border bg-card p-card text-left text-sm text-card-foreground backdrop:bg-black/50"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-lg">
            {w.settings}
          </h2>
          <button
            type="button"
            aria-label={w.close}
            onClick={() => dialog.current?.close()}
            className={cn(iconButton, "-mr-2")}
          >
            <X aria-hidden className="size-5" />
          </button>
        </div>
        {open && (
          <div className="space-y-5">
            <AppearanceChoice />
            {onTime && <OwnTime onTime={onTime} />}
            {children}
          </div>
        )}
      </dialog>
    </>
  );
}

const MODES = [
  { mode: "system", Icon: Monitor, name: () => w.appearanceSystem },
  { mode: "light", Icon: Sun, name: () => w.appearanceLight },
  { mode: "dark", Icon: Moon, name: () => w.appearanceDark },
] as const;

/** One of three, shown at once and kept in this browser. */
function AppearanceChoice() {
  const [choice, setChoice] = useState<Appearance>(storedAppearance);
  const name = useId();
  // Another tab may change it while the window is open.
  useEffect(() => {
    const read = () => setChoice(storedAppearance());
    window.addEventListener("storage", read);
    return () => window.removeEventListener("storage", read);
  }, []);
  return (
    <fieldset data-part="appearance">
      <legend className="mb-1.5 font-semibold">{w.appearance}</legend>
      <div className="grid grid-cols-3 gap-2">
        {MODES.map(({ mode, Icon, name: label }) => (
          <label
            key={mode}
            className={`relative flex min-h-11 items-center justify-center gap-2 rounded-(--button-radius) border px-2 has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-offset-2 has-focus-visible:ring-offset-card ${
              mode === choice
                ? "border-primary bg-primary text-primary-foreground"
                : "border-input hover:bg-hover"
            }`}
          >
            <input
              type="radio"
              name={name}
              value={mode}
              checked={mode === choice}
              onChange={() => {
                setChoice(mode);
                chooseAppearance(mode);
              }}
              className="absolute inset-0 cursor-pointer appearance-none focus-visible:outline-hidden"
            />
            <Icon aria-hidden className="size-4 shrink-0" />
            {label()}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The person's own time zone and clock: kept with a button, since the page is then read again. */
function OwnTime({ onTime }: { onTime: (time: Person) => Promise<void> }) {
  const [before] = useState(personNow);
  const [time, setTime] = useState(before);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const id = useId();
  const changed = time.zone !== before.zone || time.clock !== before.clock;
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFailure(undefined);
    try {
      await onTime(time);
    } catch {
      setFailure(w.tryAgain);
    }
    setBusy(false);
  }
  return (
    <form method="post" onSubmit={save} className="space-y-5">
      <div className="space-y-1.5">
        {/* The browser's own list: it filters as one types, and no dialog's edge clips it. */}
        <datalist id={`${id}zones`}>
          {Intl.supportedValuesOf("timeZone").map((z) => (
            <option key={z} value={z} />
          ))}
        </datalist>
        <Label htmlFor={`${id}zone`}>{w.yourTimeZone}</Label>
        <Input
          id={`${id}zone`}
          list={`${id}zones`}
          autoComplete="off"
          placeholder={w.asTheApp}
          value={time.zone ?? ""}
          onChange={(e) => setTime({ ...time, zone: e.target.value.trim() || undefined })}
          disabled={busy}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}clock`}>{w.yourClock}</Label>
        <NativeSelect
          id={`${id}clock`}
          value={time.clock ?? ""}
          onChange={(e) =>
            setTime({ ...time, clock: (e.target.value || undefined) as Person["clock"] })
          }
          disabled={busy}
        >
          <option value="">{w.asTheApp}</option>
          <option value="12h">{w.clock12}</option>
          <option value="24h">{w.clock24}</option>
        </NativeSelect>
      </div>
      {failure && (
        <p role="alert" className="text-destructive">
          {failure}
        </p>
      )}
      {changed && (
        <Button type="submit" disabled={busy}>
          {busy ? w.saving : w.saveChanges}
        </Button>
      )}
    </form>
  );
}
