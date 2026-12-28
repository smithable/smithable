// Smithable app kit: the appearance picker (System, Light, Dark): a labelled choice in the menu,
// and a small icon button in a public page's footer that moves to the next one. The choice is the
// browser's (src/kit/appearance.ts).
import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { type Appearance, chooseAppearance, storedAppearance } from "./appearance";
import { w } from "./words";

const NEXT: Record<Appearance, Appearance> = { system: "light", light: "dark", dark: "system" };
const ICON = { system: Monitor, light: Sun, dark: Moon };

export function AppearancePicker({ className, icon }: { className?: string; icon?: boolean }) {
  const [choice, setChoice] = useState<Appearance>("system");
  // Read in the browser (the server cannot know it), and again when another picker or tab changes it.
  useEffect(() => {
    const read = () => setChoice(storedAppearance());
    read();
    window.addEventListener("sm-appearance", read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener("sm-appearance", read);
      window.removeEventListener("storage", read);
    };
  }, []);
  const choose = (next: Appearance) => {
    setChoice(next);
    chooseAppearance(next);
  };
  const names = {
    system: w.appearanceSystem,
    light: w.appearanceLight,
    dark: w.appearanceDark,
  };
  if (icon) {
    const Icon = ICON[choice];
    const name = w.appearanceButton(names[choice], names[NEXT[choice]]);
    return (
      <button
        type="button"
        data-part="appearance"
        data-choice={choice}
        aria-label={name}
        title={name}
        // From the kept choice: a click can come before the effect has read it.
        onClick={() => choose(NEXT[storedAppearance()])}
        className={`inline-flex size-11 items-center justify-center rounded-md hover:text-foreground lg:size-8 ${className ?? ""}`}
      >
        <Icon aria-hidden className="size-4" />
      </button>
    );
  }
  return (
    <label
      data-part="appearance"
      className={`inline-flex min-h-11 items-center lg:min-h-0 ${className ?? ""}`}
    >
      <span>{w.appearance}</span>
      <select
        value={choice}
        onChange={(event) => choose(event.target.value as Appearance)}
        className="ml-2 rounded-md border border-input bg-transparent px-1.5 py-0.5 text-current"
      >
        <option value="system">{names.system}</option>
        <option value="light">{names.light}</option>
        <option value="dark">{names.dark}</option>
      </select>
    </label>
  );
}
