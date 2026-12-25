import { useEffect, useState } from "react";
import { api, type Result, type StyleProposal } from "../api";
import { isPreviewMessage, showStyleInPreview } from "../preview";
import { plainRefusal } from "../refusal";
import { keptWidth } from "../shared";
import { Button } from "../ui";

/** Where a style rule applies, in the bar's words. */
export function styleWhereText(where: StyleProposal["where"]): string {
  return where.kind === "everywhere"
    ? "on every page"
    : where.kind === "page"
      ? `on the page ${where.page}`
      : `in the section ${where.section} on the page ${where.page}`;
}

/** The notice of a rule applied, with the change its Undo takes back. */
export const styleApplied = (style: StyleProposal, { change }: Pick<Result, "change">) => ({
  ok: true,
  text: `Applied the style rule ${styleWhereText(style.where)}.`,
  change,
});

/** What the preview has seen while the bar is open: pages, widths and the match count on this page. */
export type StyleSeen = { pages: string[]; widths: string[]; count?: number | null };

/** The bar's warnings, each a line: the host's contrast lines, then what the preview saw. */
export function styleBarWarnings(style: StyleProposal, pages: string[], seen: StyleSeen): string[] {
  const reaches =
    style.where.kind === "everywhere" ? pages : [style.where.page].filter((p) => pages.includes(p));
  const unopened = reaches.filter((p) => !seen.pages.includes(p));
  return [
    ...style.warnings,
    ...(seen.count === 0 ? ["It reaches nothing on this page."] : []),
    ...(seen.count === null ? ["What it reaches on this page is unknown."] : []),
    ...(unopened.length
      ? [`It also applies on pages not opened while this was shown: ${unopened.join(", ")}.`]
      : []),
    `Shown at: ${seen.widths.join(", ")} width${seen.widths.length > 1 ? "s" : ""} only.`,
  ];
}

/**
 * The bar over the preview for a style rule Smith proposed (T3060, smith-style-rules.md): what
 * changes and where, a prompt to look through the app, the warnings, Apply and Discard. The rule
 * is shown in the preview while the bar is open and taken off when it closes. Warnings never stop
 * the person.
 */
export function StyleBar({
  style,
  request,
  pages,
  onClose,
}: {
  style: StyleProposal;
  /** The request's words, kept in the change's description. */
  request: string;
  /** Every page of the app, to say which the rule reaches and were not opened. */
  pages: string[];
  onClose: (applied?: Result) => void;
}) {
  const [seen, setSeen] = useState<StyleSeen>({
    pages: [],
    widths: [keptWidth()],
  });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    showStyleInPreview({ css: style.css, selector: style.selector, hash: style.hash });
    const heard = (e: MessageEvent) => {
      if (!isPreviewMessage(e) || e.data.type !== "style-matched") return;
      if (e.data.hash !== style.hash) return;
      const { page, count } = e.data;
      setSeen((s) => ({
        ...s,
        count,
        pages: page && !s.pages.includes(page) ? [...s.pages, page] : s.pages,
      }));
    };
    window.addEventListener("message", heard);
    // The widths it was shown at, until the record of pages and widths seen (T3046).
    const widths = setInterval(() => {
      const now = keptWidth();
      setSeen((s) => (s.widths.includes(now) ? s : { ...s, widths: [...s.widths, now] }));
    }, 500);
    return () => {
      window.removeEventListener("message", heard);
      clearInterval(widths);
      showStyleInPreview(undefined);
    };
  }, [style]);
  const warnings = styleBarWarnings(style, pages, seen);
  const apply = () => {
    setBusy(true);
    setProblem(undefined);
    api.styleApply(style, request).then(
      (result) => {
        setBusy(false);
        if (result.ok) onClose(result);
        else setProblem(plainRefusal(result.output));
      },
      (error: Error) => {
        setBusy(false);
        setProblem(error.message);
      },
    );
  };
  return (
    <section
      aria-label="Style rule"
      data-testid="style-bar"
      className="absolute inset-x-2 top-2 z-20 space-y-2 rounded-md border border-line bg-panel p-3 text-sm shadow-lg"
    >
      <p>
        {style.note ?? "A style rule"}{" "}
        <span className="text-muted">({styleWhereText(style.where)})</span>
        {typeof seen.count === "number" && seen.count > 0 && (
          <span className="text-muted">
            {" "}
            — it reaches {seen.count} part{seen.count > 1 ? "s" : ""} on this page.
          </span>
        )}
      </p>
      <p className="text-muted">
        Look through the whole app before applying: open the pages it reaches, at each width.
      </p>
      <ul aria-label="Warnings" className="space-y-1">
        {warnings.map((w) => (
          <li key={w} className="text-warning">
            {w}
          </li>
        ))}
      </ul>
      {problem && <p role="alert">{problem}</p>}
      <div className="flex gap-2">
        {/* Only once the preview has answered that it shows the rule: nothing applied unseen. */}
        <Button
          disabled={busy || seen.count === undefined}
          title={seen.count === undefined ? "Waiting for the preview to show it" : undefined}
          onClick={apply}
        >
          Apply
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => onClose()}>
          Discard
        </Button>
      </div>
    </section>
  );
}
