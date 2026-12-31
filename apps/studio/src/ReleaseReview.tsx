import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { AppName } from "./AppName";
import { api, type Project, type ReleaseReview as Review } from "./api";
import { YourCode } from "./builder/YourCode";
import { ReviewPictures } from "./ReviewPictures";
import {
  type BrokenRule,
  checksPassed,
  needsLook,
  type OpenItem,
  type PreviewReviewItem,
  publishLabel,
  reviewNextLabel,
  reviewSections,
} from "./release-review";
import { type CheckedRule, type CheckedRules, mendRequest } from "./rules-checked";
import { Button, Tabs, WindowCloseButton } from "./ui";
import { BlockedRules, WhatWasChecked } from "./WhatWasChecked";

/** One current read shared by the top-bar count and the open review. Older replies cannot win. */
export function useReleaseReview(project: Project | undefined, enabled: boolean) {
  const [state, setState] = useState<{ review?: Review; error?: string; loading?: boolean }>({});
  const request = useRef(0);
  const reload = useCallback(async (invalidate = false) => {
    const mine = ++request.current;
    setState((before) =>
      invalidate ? { loading: true } : { ...before, error: undefined, loading: true },
    );
    try {
      const review = await api.releaseReview();
      if (request.current !== mine) return;
      setState({ review });
      return review;
    } catch (error) {
      if (request.current === mine)
        setState({ error: error instanceof Error ? error.message : String(error) });
    }
  }, []);
  const source = project
    ? JSON.stringify([project.lookProject, project.revision ?? project.files])
    : undefined;
  useEffect(() => {
    if (enabled && source) void reload(true);
    else setState({});
    return () => {
      request.current++;
    };
  }, [source, enabled, reload]);
  useEffect(() => {
    if (!enabled) return;
    const focus = () => void reload();
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [enabled, reload]);
  return { ...state, reload };
}

/** The whole list, read only when it is opened. */
function AllOwnCode({ dir }: { dir?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-accent underline">All your own code</summary>
      {open && (
        <div className="pt-2">
          <YourCode dir={dir} />
        </div>
      )}
    </details>
  );
}

export function ReleaseReview({
  review,
  error,
  loading = false,
  reload,
  home,
  dir,
  newestChange,
  project,
  rules,
  onAsk,
  notice,
  publishHint,
  summary,
  map,
  onContinue,
  onClose,
  previewItems = [],
  onOpenPreview,
}: {
  review?: Review;
  error?: string;
  loading?: boolean;
  reload: () => Promise<Review | undefined>;
  home?: string;
  /** The project's folder where it is on the person's own computer. */
  dir?: string;
  /** The newest change's commit, whose verification is what was checked. */
  newestChange?: string;
  /** Which project is open: what one was tested with is never shown for another, or a newer change. */
  project?: string;
  /** The app's rules as checked, undefined when they could not be; none without the app read. */
  rules?: CheckedRules;
  /** Puts words in Smith's box, for the person to send; false when it holds words of theirs. */
  onAsk: (words: string) => boolean;
  notice?: string;
  publishHint?: ReactNode;
  summary: ReactNode;
  map: ReactNode;
  /** On the hosted service: on to publishing, open items or not. */
  onContinue?: () => void;
  onClose: () => void;
  previewItems?: PreviewReviewItem[];
  onOpenPreview?: (item: PreviewReviewItem) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<"items" | "summary" | "map">("items");
  const [refused, setRefused] = useState<string>();
  const [reviewingPrivacy, setReviewingPrivacy] = useState(false);
  // The page just confirmed, said in its section, which stays open (Johan, 2026-11-18: the button
  // seemed to do nothing but disable itself).
  const [readPrivacy, setReadPrivacy] = useState<string>();
  // The hosted service sets home; its release progress is trusted only with home (trustedRelease).
  const hosted = Boolean(home);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  // This existing operation records only that the owner read the privacy description.
  const reviewPrivacy = async (page: string, facts: string) => {
    setReviewingPrivacy(true);
    setRefused(undefined);
    const on = new Date().toISOString().slice(0, 10);
    const result = await api
      .operation("reviewPrivacyPage", { page, facts, on })
      .catch((e: Error) => ({ ok: false, output: e.message }));
    if (!result.ok) setRefused(result.output);
    else setReadPrivacy(page);
    await reload();
    setReviewingPrivacy(false);
  };
  const content = review && {
    preview: (
      <ul className="space-y-2">
        {previewItems.map((item) => (
          <li key={`${item.path}:${item.width}`}>
            <button
              type="button"
              className="text-left text-accent underline"
              onClick={() => onOpenPreview?.(item)}
            >
              {item.title}. {item.says}
            </button>
          </li>
        ))}
      </ul>
    ),
    noting: (
      <ul className="list-disc space-y-1 pl-5" data-review-warnings>
        {review.warnings?.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    ),
    "own-code": (
      <>
        <p>
          A part of the app written in code uses what such code may not. The app cannot be published
          until it is changed. Ask Smith to put it right, or change the file.
          {!hosted && (
            <>
              {" "}
              Or take the file as your own, in a terminal: <code>smithable own &lt;file&gt;</code>.
            </>
          )}
        </p>
        <ul className="list-disc space-y-1 pl-5 break-words" data-review-own-code>
          {review.ownCode?.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <AllOwnCode dir={dir} />
      </>
    ),
    "own-files": (
      <>
        <p>
          These may use the database directly, so what they show and change is yours to check. Smith
          does not write in them.
        </p>
        <ul className="list-disc space-y-1 pl-5 break-words" data-review-own-files>
          {review.ownFiles?.map((file) => (
            <li key={file}>{file}</li>
          ))}
        </ul>
        <AllOwnCode dir={dir} />
      </>
    ),
    "left-names": (
      <>
        <p>
          What the app keeps beside the records from before a rename (activity, reviews, mail
          threads, number series, what went to the trash together) stays under the old name, because
          that name has stood for something else too. The records themselves are complete, and there
          is nothing you need to do.
        </p>
        <ul className="list-disc space-y-1 pl-5 break-words" data-review-left-names>
          {review.leftNames?.map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
      </>
    ),
    kept: (
      <ul className="list-disc space-y-1 pl-5" data-review-kept={review.kept?.state}>
        {(review.kept?.evidence?.rules ?? []).map((rule) => (
          <li key={rule.rule}>
            “{rule.asked}” {rule.says}
          </li>
        ))}
        {!review.kept?.evidence?.rules?.length && <li>{review.kept?.says}</li>}
      </ul>
    ),
    pictures: (
      <ReviewPictures pictures={review.pictures ?? []} revision={review.revision} reload={reload} />
    ),
    access: (
      <>
        {review.opens && (
          <p role="note" className="font-medium" data-review-opens>
            {review.opens}
          </p>
        )}
        {review.noSignIn && (
          <p role="note" className="font-medium">
            {review.noSignIn}
          </p>
        )}
        {review.currentAccess?.length ? (
          <details data-review-roles>
            <summary className="cursor-pointer font-semibold">Who can use the current app</summary>
            <ul className="mt-2 space-y-1">
              {review.currentAccess.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </details>
        ) : (
          <p>
            Current access could not be read. Review the app's access settings before publishing.
          </p>
        )}
        {review.comparison === "available" ? (
          <>
            <p className="text-sm text-muted">
              Compared with the local deployment recorded at {review.baseline}.
            </p>
            {review.access.length ? (
              <ul className="list-disc pl-5">
                {review.access.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            ) : (
              <p>
                {review.accessUnchanged
                  ? review.opens
                    ? "The app's own access rules are unchanged in this comparison."
                    : "Access is unchanged in this comparison."
                  : "No added access detected. Other access settings changed; review the current map."}
              </p>
            )}
          </>
        ) : (
          review.baselineState !== "none" &&
          !hosted && (
            <p>
              {review.comparisonReason ?? "Comparison is unavailable."} Review the current access
              map before publishing.
            </p>
          )
        )}
      </>
    ),
    privacy: (
      <>
        {!review.privacy?.length && (
          <p>
            No privacy-page review is recorded. Check what the app needs to tell the people who use
            it.
          </p>
        )}
        {review.privacy?.map((p) => (
          <div key={p.page} className="space-y-1" data-privacy={p.state}>
            <p>
              {p.state === "reviewed"
                ? `You reviewed the description of the app on the ${p.page} page on ${p.on}.`
                : p.state === "changed"
                  ? `The description of the app on the ${p.page} page changed since your review on ${p.on}.`
                  : `The description of the app on the ${p.page} page has not been reviewed yet.`}
            </p>
            {p.changed && (
              <ul className="list-disc pl-5">
                {p.changed.map((part) => (
                  <li key={part}>{part}</li>
                ))}
              </ul>
            )}
            {p.state === "reviewed" && readPrivacy === p.page && (
              <p role="status" data-privacy-recorded>
                Recorded: you read it today.
              </p>
            )}
            {p.state !== "reviewed" && (
              <div className="space-y-2">
                <p className="text-sm text-muted">
                  Open the {p.page} page in the preview and read it. When it says what the app does,
                  confirm here.
                </p>
                <Button
                  disabled={reviewingPrivacy}
                  onClick={() => void reviewPrivacy(p.page, p.facts)}
                >
                  {reviewingPrivacy ? "Recording…" : "I have read it"}
                </Button>
              </div>
            )}
          </div>
        ))}
        {refused && <p role="alert">{refused}</p>}
        <p className="text-sm text-muted">
          Confirming records that you read this description as it is now, until it changes. It is
          not legal advice.
        </p>
      </>
    ),
    migrations:
      review.comparison !== "available" && !review.migrations.length ? (
        <p>
          This version cannot be compared with the published one. Before publishing, check what you
          removed or changed: a removed field or kind of record can lose saved values.
        </p>
      ) : review.migrations.length ? (
        <ul className="list-disc pl-5">
          {review.migrations.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : (
        <p>
          No change to your kinds of record or their fields. Try the new version on a copy before
          publishing.
        </p>
      ),
    checks: (
      <>
        <p>
          {checksPassed(review)
            ? "Release checks passed for the current project files."
            : "Release checks are not verified for the current project files."}
        </p>
        {review.checks && (
          <>
            <p className="text-sm text-muted">
              Latest recorded run: {review.checks.level}, {review.checks.at}.{" "}
              {review.checks.current
                ? "Project files match that run."
                : "Project files differ or their revision is unknown."}
            </p>
            <ul className="list-disc pl-5">
              {review.checks.results.map((result) => (
                <li key={result.what}>
                  {result.what}: {!result.checked ? "not checked" : result.ok ? "passed" : "failed"}
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="text-sm text-muted">
          These checks cover the files saved in your project's history. Server settings, other files
          and your host need checks of their own.
        </p>
      </>
    ),
    maintenance: (
      <>
        <p>{review.maintenance.status}.</p>
        <p>
          A published app keeps running the version it was built with until you publish again. Try
          an upgrade on a copy first.
        </p>
        <details>
          <summary>Technical details</summary>
          <p>
            Generated engine: {review.maintenance.generatedEngine ?? "unknown"}; this tool:{" "}
            {review.maintenance.currentEngine}.
          </p>
          <p>
            Generated stack profile: {review.maintenance.generatedProfile ?? "unknown"}; this tool:{" "}
            {review.maintenance.currentProfile}.
          </p>
          <p>Recorded template kit: {review.maintenance.generatedKit ?? "unknown"}.</p>
          {review.maintenance.pinsNotice ? (
            <p>{review.maintenance.pinsNotice}</p>
          ) : !review.maintenance.generatedPins ? (
            <p>Recorded stack pins are unknown.</p>
          ) : null}
          <p>
            Last recorded tested upgrade:{" "}
            {review.maintenance.upgrade
              ? `${review.maintenance.upgrade.from} to ${review.maintenance.upgrade.to} (${review.maintenance.upgrade.commit.slice(0, 12)})`
              : "none recorded"}
            .
          </p>
          <p>Declared dependency versions:</p>
          <ul className="list-disc pl-5">
            {Object.entries(review.maintenance.dependencies).map(([name, version]) => (
              <li key={name}>
                {name}: {version}
              </li>
            ))}
          </ul>
        </details>
      </>
    ),
    recovery: (
      <>
        <p>
          Last verified restore: {review.verifiedRestore ?? "none recorded by this local tool"}.
        </p>
        <p>
          A successful backup or file copy does not verify recovery. Use the hosting recovery view
          for deployed evidence.
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>Editor undo</strong> reverses a local change and may restore its development
            database snapshot. It does not restore a published app.
          </li>
          <li>
            <strong>Code rollback</strong> restores an earlier version of the code. It may require
            the matching database schema.
          </li>
          <li>
            <strong>Data restore</strong> replaces data with a snapshot. Records and uploads added
            after that snapshot may be lost. Verify credentials and files as well as the database.
          </li>
        </ul>
      </>
    ),
  };
  const openItems = review ? needsLook(review, { hosted }) : undefined;
  const blocked = rules?.filter((rule) => rule.verdict === "blocked") ?? [];
  // Said here and Review left open: the person's words are theirs to send or clear.
  const [held, setHeld] = useState(false);
  const mend = (rule: CheckedRule) => {
    const taken = onAsk(mendRequest(rule));
    setHeld(!taken);
    if (taken) dialog.current?.close();
  };
  return (
    <dialog
      ref={dialog}
      aria-labelledby="studio-review-title"
      aria-busy={loading || undefined}
      onClose={onClose}
      className={reviewDialog}
    >
      <header className="sticky -top-4 z-10 -mx-4 -mt-4 flex items-center justify-between gap-3 rounded-t-xl bg-panel px-4 pt-4">
        <h2 id="studio-review-title" className="text-lg font-semibold">
          Review
        </h2>
        <WindowCloseButton label="Close Review" onClose={() => dialog.current?.close()} />
      </header>
      <Tabs
        tabs={[
          ["items", openItems ? `Items · ${openItems}` : "Items"],
          ["summary", "Summary"],
          ["map", "Map"],
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "summary" ? (
        <div className="max-h-[65vh] overflow-auto">{summary}</div>
      ) : tab === "map" ? (
        <div className="mt-2 h-[min(60vh,34rem)] min-h-52">{map}</div>
      ) : (
        <div className="mt-3 space-y-3">
          {publishHint && (
            <div className="relative" data-studio-hint-anchor>
              <div className="sr-only" tabIndex={-1} data-studio-hint-target>
                Review items
              </div>
              {publishHint}
            </div>
          )}
          {notice && (
            <p role="status" className="text-sm text-muted">
              {notice}
            </p>
          )}
          {loading && !review ? (
            <p role="status" className="text-sm text-muted">
              Reading release evidence…
            </p>
          ) : error || !review ? (
            <>
              <p role="alert">
                {error
                  ? `The release review could not be read: ${error}`
                  : "Release evidence is unavailable."}
              </p>
              <Button onClick={() => void reload()}>Retry review</Button>
            </>
          ) : (
            <>
              {loading && (
                <p role="status" className="text-sm text-muted">
                  Refreshing release evidence…
                </p>
              )}
              <p className="text-sm text-muted" data-review-count>
                {openItems === 0
                  ? "Review complete · 0 open items"
                  : hosted
                    ? `${openItems} open ${openItems === 1 ? "item" : "items"} to look through. Publishing does not wait for ${openItems === 1 ? "it" : "them"}.`
                    : `${openItems} ${openItems === 1 ? "item needs" : "items need"} a look before publishing.`}
              </p>
              {review.baselineState === "none" && !hosted && (
                <p data-first-release className="text-sm">
                  No local release is recorded yet. Review who can use the current app, its privacy
                  page and whether the checks are current.
                </p>
              )}
              {reviewSections(review, { hosted, previewItems: previewItems.length }).map((part) => (
                <details
                  key={`${part.id}:${part.state}:${part.summary}`}
                  data-review-part={part.id}
                  data-review-state={part.state}
                  open={
                    part.state === "needs-look" ||
                    part.state === "suggestion" ||
                    (part.id === "privacy" && readPrivacy !== undefined)
                  }
                  className={`rounded-md border p-3 ${part.state === "needs-look" || part.state === "suggestion" ? "border-accent text-fg" : "border-line text-muted open:text-fg"}`}
                >
                  <summary className="cursor-pointer text-sm">
                    <span className="font-semibold">{part.title}:</span> {part.summary}
                  </summary>
                  <div className="mt-3 space-y-2 text-sm">{content?.[part.id]}</div>
                </details>
              ))}
              {/* A finding is the person's to choose about: shown open, never an open item. */}
              {blocked.length > 0 && (
                <details
                  open
                  data-review-part="rules"
                  data-review-state="suggestion"
                  className="rounded-md border border-accent p-3 text-fg"
                >
                  <summary className="cursor-pointer text-sm">
                    <span className="font-semibold">A record can get stuck:</span>{" "}
                    {blocked.length === 1
                      ? "one rule to look at"
                      : `${blocked.length} rules to look at`}
                  </summary>
                  <div className="mt-3 text-sm">
                    <BlockedRules rules={blocked} onMend={mend} />
                    {held && (
                      <p role="status">Smith's box has words of yours. Send or clear them first.</p>
                    )}
                  </div>
                </details>
              )}
              <WhatWasChecked
                key={`${project}:${newestChange}`}
                newest={newestChange}
                rules={rules}
              />
              {onContinue && (
                <Button disabled={loading || !!review?.ownCode?.length} onClick={onContinue}>
                  {reviewNextLabel(openItems ?? 0)}
                </Button>
              )}
              {!hosted && (
                <a
                  href={selfHostPublishing}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sm text-accent hover:underline"
                >
                  Publish on your own server
                </a>
              )}
            </>
          )}
        </div>
      )}
    </dialog>
  );
}

const selfHostPublishing = "https://docs.smithable.ai/self-host.html";

const reviewDialog =
  "fixed inset-x-0 top-auto bottom-0 m-0 max-h-[85dvh] w-full max-w-none overflow-auto rounded-t-xl border border-line bg-panel p-4 text-fg shadow-xl backdrop:bg-black/15 md:inset-x-auto md:top-16 md:right-4 md:bottom-auto md:w-[min(46rem,calc(100vw-2rem))] md:rounded-xl";

export function PublishConfirmation({
  project,
  hosted,
  testHosting,
  busy,
  progress,
  open,
  publishHint,
  broken = [],
  onConfirm,
  onClose,
}: {
  project: string;
  /** The review's open items, listed here so that none is passed unseen. */
  open: OpenItem[];
  /** The kept rules that do not hold: publishing them takes one more yes (keep-checking.md §8). */
  broken?: BrokenRule[];
  /** On the hosted service: the app's address on a shared domain (T771). */
  hosted?: boolean;
  testHosting?: boolean;
  busy: boolean;
  progress?: string;
  publishHint?: ReactNode;
  /** With the broken rules the yes was about. */
  onConfirm: (agreed: BrokenRule[]) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  // A yes is to the rules it was shown with, and to no other that is found broken meanwhile.
  const asked = JSON.stringify(broken);
  const [agreed, setAgreed] = useState<string>();
  const anyway = agreed === asked;
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="studio-publish-title"
      aria-busy={busy || undefined}
      onClose={onClose}
      className={`${reviewDialog} md:w-96`}
    >
      <header className="sticky -top-4 z-10 -mx-4 -mt-4 mb-3 flex items-center justify-between gap-3 rounded-t-xl bg-panel px-4 pt-4">
        <h2 id="studio-publish-title" className="text-lg font-semibold">
          Publish {project}?
        </h2>
        <WindowCloseButton
          label="Close publish confirmation"
          onClose={() => dialog.current?.close()}
        />
      </header>
      <div data-studio-hint-anchor>
        <div className="rounded-md bg-subtle p-3 text-sm" tabIndex={-1} data-studio-hint-target>
          {open.length === 0 ? (
            "Review complete · 0 open items"
          ) : (
            <div data-open-items>
              <p>{`${open.length} open ${open.length === 1 ? "item" : "items"} in Review`}</p>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {open.map((item) => (
                  <li key={item.title}>
                    <span className="font-semibold">{item.title}:</span> {item.summary}
                    {item.lines.map((line) => (
                      <p key={line}>{line}</p>
                    ))}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        {publishHint}
      </div>
      {hosted && <AppName />}
      {testHosting && (
        <p className="my-3 text-sm">
          This hosting is for testing with fictional data only. Keep real bookings, customer
          records, and mailbox messages out of the test app.
        </p>
      )}
      {broken.length > 0 && (
        <div role="note" data-publish-kept className="my-3 space-y-2 text-sm">
          <p className="font-medium">A rule you asked to keep does not hold in this version:</p>
          <ul className="list-disc pl-5">
            {broken.map(({ rule, line }) => (
              <li key={rule}>{line}</li>
            ))}
          </ul>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={anyway}
              onChange={(e) => setAgreed(e.target.checked ? asked : undefined)}
            />
            Publish it all the same
          </label>
        </div>
      )}
      <p className="my-3 text-sm">{progress ?? "Continue to publishing for this version."}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" onClick={() => dialog.current?.close()}>
          Cancel
        </Button>
        <Button disabled={busy || (broken.length > 0 && !anyway)} onClick={() => onConfirm(broken)}>
          {busy ? "Checking review…" : publishLabel(open.length)}
        </Button>
      </div>
    </dialog>
  );
}
