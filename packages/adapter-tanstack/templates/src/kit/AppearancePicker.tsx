// Smithable app kit: the choice of appearance (System, Light, Dark), in the settings window
// (src/kit/Settings.tsx). The choice is the browser's (src/kit/appearance.ts).
import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { type Appearance, chooseAppearance, storedAppearance } from "./appearance";
import { w } from "./words";

const MODES = [
  { mode: "system", Icon: Monitor, name: () => w.appearanceSystem },
  { mode: "light", Icon: Sun, name: () => w.appearanceLight },
  { mode: "dark", Icon: Moon, name: () => w.appearanceDark },
] as const;

/** One of three, shown at once and kept in this browser. */
export function AppearancePicker() {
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
