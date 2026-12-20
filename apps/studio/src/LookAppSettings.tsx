import {
  FIELD_LOOKS,
  UX_CAPABILITIES,
  type UxCapabilityId,
  uxChoiceProblem,
} from "@smithable/core";
import { useId } from "react";
import { parseDocument } from "yaml";
import { AddTheme } from "./builder/LookTheme";
import { BrandColor, OWN, Row } from "./look-rows";
import { Select } from "./ui";

/** The Look settings of the whole app that are written at once, so Cancel undoes them with the rest. */
export const SHELL: UxCapabilityId[] = ["navigation", "chrome", "menuActive"];
const MOTIONS = ["none", "subtle", "lively"];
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

/** The pages whose own background (or one of their sections') comes before the app's. */
export function ownBackgrounds(text: string | undefined): string[] {
  const pages = parseDocument(text ?? "").getIn(["pages"]);
  const found: string[] = [];
  if (!pages || typeof pages !== "object" || !("items" in pages)) return found;
  for (const pair of pages.items as { key: { value: unknown }; value: unknown }[]) {
    const page = (pair.value as { toJSON?: () => unknown } | null)?.toJSON?.() as
      | { field?: unknown; sections?: Record<string, { field?: unknown } | null> }
      | undefined;
    if (
      page?.field !== undefined ||
      Object.values(page?.sections ?? {}).some((s) => s?.field !== undefined)
    )
      found.push(String(pair.key.value));
  }
  return found;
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
}: {
  text: string | undefined;
  write: Write;
  id: string;
}) {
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
        {ownBackgrounds(text).length > 0 &&
          ` ${ownBackgrounds(text).join(", ")} ${ownBackgrounds(text).length === 1 ? "has" : "have"} a background of ${ownBackgrounds(text).length === 1 ? "its" : "their"} own, so this does not show there: change it in Layout.`}
      </p>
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

/** The app's menu: its layout, its surface and how the active item shows (the Theme and settings tab's App-wide menu). */
export function MenuLook({ text, write }: { text: string | undefined; write: Write }) {
  const id = useId();
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-semibold">Menu</legend>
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
