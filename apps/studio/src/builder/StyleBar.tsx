import { useEffect, useState } from "react";
import { api, type Result, type StyleProposal } from "../api";
import { isPreviewMessage, showStyleInPreview } from "../preview";
import {
  openedWidths,
  type PreviewCoverage,
  type PreviewVisit,
  previewWidths,
  recordVisit,
} from "../preview-coverage";
import { plainRefusal } from "../refusal";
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

/** The bar's warnings, each a line: the host's contrast lines, then what the preview saw. */
export function styleBarWarnings(
  style: StyleProposal,
  pages: string[],
  coverage: PreviewCoverage,
  count?: number | null,
): string[] {
  const reaches =
    style.where.kind === "everywhere" ? pages : [style.where.page].filter((p) => pages.includes(p));
  const widths = (page: string) => openedWidths(coverage, page, style.hash);
  const unopened = reaches.filter((p) => !widths(p).length);
  const shown = previewWidths.filter((width) =>
    reaches.some((page) => widths(page).includes(width)),
  );
  return [
    ...style.warnings,
    ...(count === 0 ? ["It reaches nothing on this page."] : []),
    ...(count === null ? ["What it reaches on this page is unknown."] : []),
    ...(unopened.length
      ? [`It also applies on pages not opened while this was shown: ${unopened.join(", ")}.`]
      : []),
    ...(shown.length ? [`Shown at: ${shown.join(", ")}.`] : []),
    ...previewWidths.flatMap((width) => {
      const missing = reaches.filter(
        (page) => widths(page).length && !widths(page).includes(width),
      );
      return missing.length ? [`Not opened at ${width} width: ${missing.join(", ")}.`] : [];
    }),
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
  visit,
  onClose,
}: {
  style: StyleProposal;
  /** The request's words, kept in the change's description. */
  request: string;
  /** Every page of the app, to say which the rule reaches and were not opened. */
  pages: string[];
  visit?: PreviewVisit;
  onClose: (applied?: Result) => void;
}) {
  const [coverage, setCoverage] = useState<PreviewCoverage>(() => new Map());
  const [match, setMatch] = useState<{ page: string | null; count: number | null }>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    showStyleInPreview({ css: style.css, selector: style.selector, hash: style.hash });
    const heard = (e: MessageEvent) => {
      if (!isPreviewMessage(e) || e.data.type !== "style-matched") return;
      if (e.data.hash !== style.hash) return;
      const { page, count } = e.data;
      setMatch({ page, count });
    };
    window.addEventListener("message", heard);
    return () => {
      window.removeEventListener("message", heard);
      showStyleInPreview(undefined);
    };
  }, [style]);
  useEffect(() => {
    if (visit && match?.page === visit.page)
      setCoverage((previous) => recordVisit(previous, visit, style.hash));
  }, [visit, match, style.hash]);
  const count = match?.count;
  const warnings = styleBarWarnings(style, pages, coverage, count);
  const apply = () => {
    setBusy(true);
    setProblem(undefined);
    api.styleApply(style, request).then(
      (result) => {
        setBusy(false);
        if (result.ok) onClose(result);
        else setProblem(plainRefusal(result));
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
        {typeof count === "number" && count > 0 && (
          <span className="text-muted">
            {" "}
            — it reaches {count} part{count > 1 ? "s" : ""} on this page.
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
          disabled={busy || count === undefined}
          title={count === undefined ? "Waiting for the preview to show it" : undefined}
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
