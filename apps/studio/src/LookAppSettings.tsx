import { FONT_ASSETS } from "@smithable/adapter-tanstack/fonts";
import {
  FIELD_LOOKS,
  HEADER_MATERIALS,
  UX_CAPABILITIES,
  type UxCapabilityId,
  uxChoiceProblem,
} from "@smithable/core";
import { useEffect, useId, useRef } from "react";
import { parseDocument } from "yaml";
import { AddTheme } from "./builder/LookTheme";
import { MenuChoices } from "./builder/MenuChoices";
import { BrandColor, OWN, Row } from "./look-rows";
import { Select } from "./ui";

/** The Look settings of the whole app that are written at once, so Cancel undoes them with the rest. */
export const SHELL: UxCapabilityId[] = ["navigation", "chrome", "menuActive"];
const MOTIONS = ["none", "subtle", "lively"];
/**
 * Links each hosted font's stylesheet from the app's own packages, once: only when the font list
 * is about to show, so Look loads no font before then.
 */
export function linkFonts(page: Document = document): void {
  for (const { package: pkg } of FONT_ASSETS) {
    const id = `studio-font:${pkg}`;
    if (page.getElementById(id)) continue;
    const link = page.createElement("link");
    link.id = id;
    link.rel = "stylesheet";
    link.href = `/api/fonts/${pkg}/index.css`;
    // One that failed (packages still installing) is asked for again the next time.
    link.onerror = () => link.remove();
    page.head.append(link);
  }
}

/** Whether a select's list is open; false in a browser that cannot say, whose native list keeps its keys. */
function listOpen(select: HTMLSelectElement): boolean {
  try {
    return select.matches(":open");
  } catch {
    return false;
  }
}

/** The app's font: each name in its own font, in browsers that style a select's list. */
export function FontSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (font: string) => void;
}) {
  return (
    <Select
      id={id}
      className="font-list"
      value={value}
      options={[
        [OWN, "Theme's own"],
        ...FONT_ASSETS.map(
          ({ font, family }) =>
            [font, font, { fontFamily: `"${family}"` }] as [string, string, React.CSSProperties],
        ),
      ]}
      // A keyboard opens a focused list with no event of its own; not every browser focuses on a press.
      onFocus={() => linkFonts()}
      onPointerDown={() => linkFonts()}
      // Escape closes the open list and goes no further: Look would close and apply what is tried on.
      onKeyDown={(event) => {
        if (event.key === "Escape" && listOpen(event.currentTarget)) event.stopPropagation();
      }}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

/** The app's background: the field looks of the landing pages' sections (T4163), by plain name. */
const BACKGROUNDS: [string, string][] = [
  ["none", "Plain"],
  ["soft-pools", "Soft pools"],
  ["aurora", "Aurora"],
  ["rays-soft", "Soft rays"],
  ["rays-bold", "Bold rays"],
  ["shapes-horizon", "Horizon"],
  ["shapes-slopes", "Slopes"],
  ["shapes-fan", "Fan"],
];

/** The public header's style (T4211): a header look by plain name, in the order Look offers them. */
export const HEADER_STYLES: [string, string][] = [
  ["translucent", "Glass"],
  ["own-design", "Own design"],
  ["seamless-line", "Seamless + line"],
  ["translucent-own", "Translucent own"],
  ["flat-tint", "Flat tint"],
  ["flat-contrast", "Flat contrast"],
  ["none", "Plain"],
  ["floating-glass", "Floating glass"],
];

/** Why a header style was not changed: the engine's words, and that the last choice stays. */
export function headerStyleRefusal(message: string, uncertain = false): string {
  return uncertain
    ? `The header style could not be confirmed. (${message}) Close Look and open it again to read the app again.`
    : `Header style not changed; the last choice stays. (${message})`;
}

/** The pages with a background of their own, and those whose sections have one: they keep it. */
export function ownBackgrounds(text: string | undefined): { pages: string[]; sections: string[] } {
  const found = { pages: [] as string[], sections: [] as string[] };
  const pages = parseDocument(text ?? "").getIn(["pages"]);
  if (!pages || typeof pages !== "object" || !("toJSON" in pages)) return found;
  const all = (pages as { toJSON: () => unknown }).toJSON() as Record<
    string,
    { field?: unknown; sections?: Record<string, { field?: unknown } | null> } | null
  >;
  for (const [id, page] of Object.entries(all)) {
    if (page?.field !== undefined) found.pages.push(id);
    if (Object.values(page?.sections ?? {}).some((section) => section?.field !== undefined))
      found.sections.push(id);
  }
  return found;
}

/** Why a background was not changed: the engine's words, with what they mean for the starter's header. */
export function backgroundRefusal(message: string, uncertain = false): string {
  if (uncertain)
    return `The background could not be confirmed. (${message}) Close Look and open it again to read the app again.`;
  const why = /over: hero/.test(message)
    ? " This app's header sits over the hero, which needs a background or a cover photo."
    : "";
  return `Background not changed; the last choice stays.${why} (${message})`;
}

/** What the Background helper says of the pages and sections that keep their own. */
export function keepsOwn({ pages, sections }: ReturnType<typeof ownBackgrounds>): string {
  const said = [
    pages.length > 0 && `Pages with a background of their own keep it: ${pages.join(", ")}.`,
    sections.length > 0 &&
      `Sections with a background of their own keep it, on: ${sections.join(", ")}.`,
  ].filter(Boolean);
  return said.join(" ");
}

/** What smithable.ux.yml says at a path; "" when it says nothing (the theme's own). */
export function authoredAt(text: string | undefined, path: readonly string[]): string {
  const value = parseDocument(text ?? "").getIn([...path]);
  return value === undefined || value === null ? OWN : String(value);
}

/** The values an app-wide write starts from, for the session that can undo it. */
export const appSettingValues = (text: string | undefined): Record<string, string> => ({
  background: authoredAt(text, ["theme", "brand", "background"]),
  field: authoredAt(text, ["field"]),
  headerLook: authoredAt(text, ["header", "look"]),
  menuPlacement: authoredAt(text, ["menu", "placement"]),
  menuTone: authoredAt(text, ["menu", "tone"]),
  motion: authoredAt(text, ["theme", "motion"]),
  ...Object.fromEntries(
    SHELL.map((shell) => [`menu.${shell}`, authoredAt(text, UX_CAPABILITIES[shell].rawPath)]),
  ),
});

/** One app-wide write: its key in the session, the value it leaves, and the operation. */
export type Write = (
  key: string,
  value: string,
  operation: string,
  args: Record<string, unknown>,
) => Promise<boolean>;

/** Base color and motion, beside the brand color and the density. */
export function AppLook({
  text,
  write,
  id,
  refusal,
}: {
  text: string | undefined;
  write: Write;
  id: string;
  /** Why the last background choice was not made, said beside it; uncertain when Look cannot say what the file holds. */
  refusal?: { message: string; uncertain: boolean };
}) {
  const kept = keepsOwn(ownBackgrounds(text));
  // A refusal appears where the choice was made: brought into view, on a phone's short sheet too.
  const said = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (refusal) said.current?.scrollIntoView({ block: "nearest" });
  }, [refusal]);
  return (
    <>
      <BrandColor
        id={`${id}-background`}
        label="Base color"
        fallback="#f8fafc"
        value={authoredAt(text, ["theme", "brand", "background"])}
        settle
        onChange={(color) =>
          void (color === OWN
            ? write("background", OWN, "resetThemeOverride", { key: "background" })
            : write("background", color, "setTheme", { background: color }))
        }
      />
      <Row label="Background" htmlFor={`${id}-field`}>
        <Select
          id={`${id}-field`}
          value={authoredAt(text, ["field"])}
          options={[
            [OWN, "Theme's own"],
            ...BACKGROUNDS.filter(([value]) => (FIELD_LOOKS as readonly string[]).includes(value)),
          ]}
          onChange={(event) => {
            const value = event.target.value;
            void write("field", value, "setAppLook", {
              slot: "field",
              look: value === OWN ? "default" : value,
            });
          }}
        />
      </Row>
      <p className="-mt-1 text-sm text-muted" data-background-help>
        Applies to landing pages. Soft pools, Horizon, Slopes and Fan appear only on a plain hero.
        {kept && ` ${kept}`}
      </p>
      {refusal && (
        <p ref={said} role="alert" className="-mt-1 text-sm text-danger" data-background-refusal>
          {backgroundRefusal(refusal.message, refusal.uncertain)}
        </p>
      )}
      <Row label="Motion" htmlFor={`${id}-motion`}>
        <Select
          id={`${id}-motion`}
          value={authoredAt(text, ["theme", "motion"])}
          options={[
            [OWN, "Theme's own"],
            ["none", "None"],
            ["subtle", "Subtle"],
            ["lively", "Lively"],
          ]}
          onChange={(event) => {
            const value = event.target.value;
            if (value !== OWN && !MOTIONS.includes(value)) return;
            void (value === OWN
              ? write("motion", OWN, "resetThemeOverride", { key: "motion" })
              : write("motion", value, "setTheme", { motion: value }));
          }}
        />
      </Row>
    </>
  );
}

/**
 * The public header's style, one choice beside which parts it shows (a style is neither
 * visibility nor background): written at once, so Cancel takes it back. Theme's own leaves the
 * app saying nothing, and a page's own choice in Layout still wins.
 */
export function HeaderStyle({
  text,
  write,
  id,
  refusal,
}: {
  text: string | undefined;
  write: Write;
  id: string;
  refusal?: { message: string; uncertain: boolean };
}) {
  const said = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (refusal) said.current?.scrollIntoView({ block: "nearest" });
  }, [refusal]);
  return (
    <>
      <Row label="Header style" htmlFor={`${id}-header-style`}>
        <Select
          id={`${id}-header-style`}
          value={authoredAt(text, ["header", "look"])}
          options={[
            [OWN, "Theme's own"],
            ...HEADER_STYLES.filter(([value]) =>
              (HEADER_MATERIALS as readonly string[]).includes(value),
            ),
          ]}
          onChange={(event) => {
            const value = event.target.value;
            void write("headerLook", value, "setAppLook", {
              slot: "header",
              look: value === OWN ? "default" : value,
            });
          }}
        />
      </Row>
      <p className="-mt-1 text-sm text-muted" data-header-style-help>
        Applies to landing pages; a page's own choice in Layout wins. Over a hero the bar stays
        clear until the page scrolls. Glass styles keep the header sticky.
      </p>
      {refusal && (
        <p ref={said} role="alert" className="-mt-1 text-sm text-danger" data-header-style-refusal>
          {headerStyleRefusal(refusal.message, refusal.uncertain)}
        </p>
      )}
    </>
  );
}

/** The app's menu: its layout, its surface and how the active item shows (the Theme and settings tab's App-wide menu). */
/**
 * The open page's own menu placement (a landing page, T4299): Automatic or another choice wins over
 * the whole app's, Inherited takes the page's own away, which is how a hidden menu comes back.
 */
/** What one menu choice of a page writes: its session key, the word, the operation and its arguments. */
export function menuWrite(
  page: string | undefined,
  key: "placement" | "tone",
  value: string,
): [string, string, string, Record<string, unknown>] {
  return [
    `${key === "placement" ? "menuPlacement" : "menuTone"}${page ? `:${page}` : ""}`,
    value,
    key === "placement" ? "setMenuPlacement" : "setMenuTone",
    { ...(page ? { page } : {}), [key]: value === OWN ? "inherit" : value },
  ];
}

export function PageMenuLook({
  text,
  write,
  page,
  appPlacement,
  siteFrame = true,
  label = "this page",
}: {
  text: string | undefined;
  write: Write;
  page: string;
  /** The page is drawn in the public site's frame: Side is not offered, and the bar's tone is its header style. */
  siteFrame?: boolean;
  /** How the page is named in the labels. */
  label?: string;
  /** What the app says (its own choice, else the theme's): what an inherited page does. */
  appPlacement: string;
}) {
  const id = useId();
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-semibold">Menu on {label}</legend>
      <MenuChoices
        idPrefix={id}
        scope={label}
        value={{
          placement: authoredAt(text, ["pages", page, "menu", "placement"]),
          tone: authoredAt(text, ["pages", page, "menu", "tone"]),
        }}
        inheritedFrom="the whole app"
        inheritedPlacement={appPlacement || "auto"}
        siteFrame={siteFrame}
        showTone={!siteFrame}
        headerMenuHidden={authoredAt(text, ["header", "menu"]) === "false"}
        onChange={(key, value) => void write(...menuWrite(page, key, value))}
      />
    </fieldset>
  );
}

export function MenuLook({
  text,
  write,
  themePlacement,
}: {
  text: string | undefined;
  write: Write;
  /** The placement a theme default gives while the file says none: what Inherited does. */
  themePlacement?: string | undefined;
}) {
  const id = useId();
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-semibold">Menu</legend>
      <MenuChoices
        idPrefix={id}
        scope="the whole app"
        value={{
          placement: authoredAt(text, ["menu", "placement"]),
          tone: authoredAt(text, ["menu", "tone"]),
        }}
        inheritedFrom="the theme"
        inheritedPlacement={themePlacement || "auto"}
        headerMenuHidden={authoredAt(text, ["header", "menu"]) === "false"}
        onChange={(key, value) =>
          void write(
            key === "placement" ? "menuPlacement" : "menuTone",
            value,
            key === "placement" ? "setMenuPlacement" : "setMenuTone",
            { [key]: value === OWN ? "inherit" : value },
          )
        }
      />
      {SHELL.map((shell) => {
        const cap = UX_CAPABILITIES[shell];
        return (
          <Row key={shell} label={cap.label} htmlFor={`${id}-${shell}`}>
            <Select
              id={`${id}-${shell}`}
              value={authoredAt(text, cap.rawPath)}
              options={[
                [OWN, "Theme's own"],
                ...cap.values
                  .filter((value) => !uxChoiceProblem(shell, value, {}))
                  .map((value) => [value, value.replace(/-/g, " ")] as [string, string]),
              ]}
              onChange={(event) =>
                void write(`menu.${shell}`, event.target.value, cap.operation, {
                  [cap.argument]: event.target.value === OWN ? cap.reset : event.target.value,
                })
              }
            />
          </Row>
        );
      })}
    </fieldset>
  );
}

/** "Add a theme", written inside Look's session: Cancel takes it back. */
export function ImportTheme({ add }: { add: (args: Record<string, unknown>) => Promise<boolean> }) {
  return (
    <AddTheme run={(name, args) => (name === "addTheme" ? add(args) : Promise.resolve(false))} />
  );
}
