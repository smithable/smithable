// What the public site's top bar shows (docs/design/page-sections.md §4): the whole bar, its page
// menu and its Sign in. Look applies a switch at once; the top bar's own panel with its Apply.
import type { SiteHeaderPart, UxIR } from "@smithable/core";
import { useState } from "react";
import { Button } from "../ui";

const SWITCHES: [SiteHeaderPart, string][] = [
  ["bar", "Show top bar"],
  ["menu", "Show page menu"],
  ["signIn", "Show Sign in to visitors"],
];

export function SiteHeader({
  header,
  signIn,
  onChange,
}: {
  header: UxIR["header"];
  /** Whether the app has a sign-in page at all. */
  signIn: boolean;
  onChange: (part: SiteHeaderPart, shown: boolean) => void;
}) {
  const [copied, setCopied] = useState(false);
  const noBar = header?.bar === false;
  return (
    <div className="space-y-2 text-sm">
      {SWITCHES.filter(([part]) => part !== "signIn" || signIn).map(([part, label]) => (
        <label key={part} className="flex min-h-6 items-center gap-2 has-disabled:text-quiet">
          <input
            type="checkbox"
            checked={header?.[part] !== false}
            disabled={noBar && part !== "bar"}
            onChange={(event) => onChange(part, event.target.checked)}
          />
          {label}
        </label>
      ))}
      <p className="text-xs text-quiet">
        {noBar
          ? "A page leads home by the site's name above its title, and the footer lists the pages. The other two choices are kept for when the bar is shown again."
          : "The footer lists the pages either way."}
      </p>
      {signIn && (noBar || header?.signIn === false) && (
        <div className="space-y-1 rounded border border-line p-2">
          <p className="text-xs">
            Staff sign in at your site's address followed by <code>/sign-in</code>. Who may sign in
            does not change.
          </p>
          <Button
            type="button"
            variant="ghost"
            onClick={() =>
              void Promise.resolve()
                .then(() => navigator.clipboard.writeText("/sign-in"))
                .then(
                  () => setCopied(true),
                  () => setCopied(false),
                )
            }
          >
            {copied ? "Copied" : "Copy /sign-in"}
          </Button>
        </div>
      )}
    </div>
  );
}
