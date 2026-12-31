import type { ReleaseReview as Review } from "./api";
import {
  openedWidths,
  type PreviewCoverage,
  type PreviewWidth,
  previewWidths,
} from "./preview-coverage";

/** A suggestion is shown open but is not an open item: it never holds up publishing. */
export type ReviewState = "needs-look" | "suggestion" | "fine" | "unchanged" | "not-applicable";
export type ReviewPart =
  | "noting"
  | "own-code"
  | "own-files"
  | "left-names"
  | "kept"
  | "pictures"
  | "preview"
  | "access"
  | "privacy"
  | "migrations"
  | "checks"
  | "maintenance"
  | "recovery";
export interface ReviewSection {
  id: ReviewPart;
  title: string;
  state: ReviewState;
  summary: string;
  /** What Review's heading says where its box says the rest: short enough for a phone's line. */
  heading?: string;
}

/** The heading over the rules no one can meet: a number only when there are several. */
export const stuckHeading = (rules: number) =>
  `A record can get stuck${rules > 1 ? ` (${rules})` : ""}`;

export type PreviewReviewItem = { title: string; path: string; width: PreviewWidth; says: string };

export function previewReviewItems(
  pages: { id: string; title: string; path: string }[],
  changed: string[],
  versions: Map<string, string>,
  coverage: PreviewCoverage,
): PreviewReviewItem[] {
  const widthName: Record<PreviewWidth, string> = {
    desktop: "at desktop width",
    tablet: "on a tablet",
    phone: "on a phone",
  };
  return pages.flatMap(({ id, path, title }) => {
    const version = versions.get(id);
    if (!version || path.includes("$")) return [];
    const widths = openedWidths(coverage, id, version);
    if (!widths.length)
      return changed.includes(id)
        ? [{ title, path, width: "desktop", says: "Changed and not opened in the preview" }]
        : [];
    if (widths.length !== 1) return [];
    return previewWidths
      .filter((width) => !widths.includes(width))
      .map((width) => ({ title, path, width, says: `Not opened ${widthName[width]}` }));
  });
}

export function checksPassed(review: Review): boolean {
  return Boolean(
    review.checks?.level === "release" &&
      review.checks.current &&
      review.checks.results.length &&
      review.checks.results.every((r) => r.ok && r.checked),
  );
}

/** A kept rule that does not hold, by its name, as it is told. */
export interface BrokenRule {
  rule: string;
  line: string;
}

/** The rules that do not hold now: Publish asks once more and names them, and goes on with a yes. */
export function brokenRules(review: Review | undefined): BrokenRule[] {
  const kept = review?.kept;
  if (kept?.state !== "failed") return [];
  const broken = (kept.evidence?.rules ?? [])
    .filter((rule) => rule.state === "failed")
    .map((rule) => ({ rule: rule.rule, line: `“${rule.asked}” ${rule.says}` }));
  return broken.length ? broken : [{ rule: "", line: kept.says }];
}

/** Whether a rule does not hold that the yes was not about: its run may have ended since. */
export const newlyBroken = (review: Review, agreed: BrokenRule[]): boolean =>
  brokenRules(review).some((b) => !agreed.some((a) => a.rule === b.rule && a.line === b.line));

const KEPT_WORDS = {
  failed: "one does not hold",
  inconclusive: "it cannot be told",
  "not-run": "not checked",
  passed: "still as you confirmed",
} as const;

/** Quiet states describe the evidence we have; missing evidence never means a check passed. */
export function reviewSections(
  review: Review,
  { hosted = false, previewItems = 0 }: { hosted?: boolean; previewItems?: number } = {},
): ReviewSection[] {
  const first = review.baselineState === "none";
  const compared = review.comparison === "available";
  const accessSame = compared && review.accessUnchanged === true && !review.opens;
  const privacyFine = Boolean(
    review.privacy?.length && review.privacy.every((p) => p.state === "reviewed"),
  );
  const versionsMatch = Boolean(
    review.maintenance.currentEngine !== "0.0.0" &&
      review.maintenance.generatedEngine &&
      review.maintenance.generatedProfile &&
      review.maintenance.generatedKit &&
      review.maintenance.generatedEngine === review.maintenance.currentEngine &&
      review.maintenance.generatedProfile === review.maintenance.currentProfile &&
      review.maintenance.generatedKit === review.maintenance.currentKit,
  );
  const warnings = review.warnings ?? [];
  const { kept } = review;
  const sections: ReviewSection[] = [
    ...(review.ownCode?.length
      ? [
          {
            id: "own-code" as const,
            title: "Your own code",
            state: "needs-look" as const,
            summary: "uses what it may not; this stops publishing",
            heading: "stops publishing",
          },
        ]
      : []),
    ...(review.ownFiles?.length
      ? [
          {
            id: "own-files" as const,
            title: "Files of your own",
            state: "suggestion" as const,
            summary:
              review.ownFiles.length === 1
                ? "1 file is outside the check by your choice"
                : `${review.ownFiles.length} files are outside the check by your choice`,
            heading: `${review.ownFiles.length} outside the check`,
          },
        ]
      : []),
    // On the hosted service too, where the owner sees nothing else of an upgrade.
    ...(review.leftNames?.length
      ? [
          {
            id: "left-names" as const,
            title: "Renamed earlier",
            state: "suggestion" as const,
            summary: "some history stayed under an old name",
            heading: "nothing to do",
          },
        ]
      : []),
    // Never an open item: a rule that does not hold asks at Publish and does not stop it.
    ...(kept && kept.state !== "not-configured"
      ? [
          {
            id: "kept" as const,
            title: "Rules you keep",
            state: kept.state === "passed" ? ("fine" as const) : ("suggestion" as const),
            summary: KEPT_WORDS[kept.state],
          },
        ]
      : []),
    ...(warnings.length
      ? [
          {
            id: "noting" as const,
            title: "Broad access",
            state: "needs-look" as const,
            summary:
              warnings.length === 1 ? "one thing to check" : `${warnings.length} things to check`,
          },
        ]
      : []),
    ...(review.pictures?.length
      ? [
          {
            id: "pictures" as const,
            title: "Pictures",
            state: "suggestion" as const,
            summary:
              review.pictures.length === 1
                ? "one made by an image model may pass for your work"
                : `${review.pictures.length} made by an image model may pass for your work`,
            heading: `${review.pictures.length === 1 ? "one" : review.pictures.length} may pass for yours`,
          },
        ]
      : []),
    ...(previewItems
      ? [
          {
            id: "preview" as const,
            title: "Pages to open",
            state: "suggestion" as const,
            summary: "take another look in the preview",
            heading: "look again",
          },
        ]
      : []),
    {
      id: "access",
      title: "Access",
      state: accessSame
        ? "unchanged"
        : hosted && !compared && !review.opens
          ? "fine"
          : "needs-look",
      summary: accessSame
        ? "unchanged since the last local release"
        : review.opens
          ? "visitors may read more records"
          : hosted && !compared
            ? "who can use the app"
            : compared
              ? "review changed access settings"
              : "comparison unavailable; review current access",
      heading: accessSame
        ? "unchanged"
        : review.opens || compared || hosted
          ? undefined
          : "comparison unavailable",
    },
    {
      id: "privacy",
      title: "Privacy page",
      state: privacyFine ? "fine" : "needs-look",
      summary: privacyFine
        ? "reviewed, with no changes since your review"
        : review.privacy?.length
          ? "needs your review"
          : "no privacy review is recorded",
      heading: privacyFine
        ? "reviewed, unchanged"
        : review.privacy?.length
          ? undefined
          : "not reviewed yet",
    },
    {
      id: "migrations",
      title: "Your saved records",
      state: !compared || review.migrations.length ? "needs-look" : "unchanged",
      summary: review.migrations.length
        ? "check what changes for records you already have"
        : !compared
          ? "comparison unavailable; check what you changed in your records"
          : "no change to your kinds of record or their fields",
      heading: review.migrations.length
        ? "check what changes"
        : !compared
          ? "cannot be compared"
          : "unchanged",
    },
    {
      id: "checks",
      title: "Release checks",
      state: checksPassed(review) ? "fine" : "needs-look",
      summary: checksPassed(review)
        ? "passed for the current project files"
        : "not verified for the current project files",
      heading: checksPassed(review) ? "passed" : "not verified",
    },
    {
      id: "maintenance",
      title: "Maintenance",
      state: versionsMatch ? "fine" : "needs-look",
      summary: versionsMatch ? "recorded versions match this tool" : review.maintenance.status,
      heading: versionsMatch ? "versions match" : "check the versions",
    },
    {
      id: "recovery",
      title: "Recovery",
      state: review.verifiedRestore ? "fine" : first ? "not-applicable" : "needs-look",
      summary: review.verifiedRestore
        ? `restore verified at ${review.verifiedRestore}`
        : first
          ? "no local release recorded; check your hosting recovery setup"
          : "no verified restore is recorded by this tool",
      heading: review.verifiedRestore
        ? "restore verified"
        : first
          ? "no local release recorded"
          : "no verified restore",
    },
  ];
  // On the hosted service, only what the owner can check here (Johan, 2026-11-18): publishing runs
  // its own checks and the service keeps the backups, so those parts and an unavailable comparison
  // only add words.
  return hosted
    ? sections.filter(
        (s) =>
          !["checks", "maintenance", "recovery"].includes(s.id) &&
          (s.id !== "migrations" || review.migrations.length > 0),
      )
    : sections;
}

export const needsLook = (review: Review, options: { hosted?: boolean } = {}) =>
  reviewSections(review, options).filter((s) => s.state === "needs-look").length;

/** An open item as the way to publishing says it, with its own lines where it has them. */
export type OpenItem = { title: string; summary: string; lines: string[] };
export const openItems = (review: Review, options: { hosted?: boolean } = {}): OpenItem[] => {
  const lines: Partial<Record<ReviewSection["id"], string[]>> = {
    "own-code": review.ownCode ?? [],
    noting: review.warnings ?? [],
    access: [...(review.noSignIn ? [review.noSignIn] : []), ...review.access],
    privacy: (review.privacy ?? []).flatMap((p) => p.changed ?? []),
    migrations: review.migrations,
  };
  return reviewSections(review, options)
    .filter((s) => s.state === "needs-look")
    .map(({ id, title, summary }) => ({ title, summary, lines: lines[id] ?? [] }));
};

/** Going on past open items is never silent: the button says how many there are. */
const openSuffix = (open: number) =>
  open ? `, ${open} ${open === 1 ? "item" : "items"} open` : "";
/** The confirmation's button. */
export const publishLabel = (open: number) => `Continue to publishing${openSuffix(open)}`;
/** Review's own button: it leads to the confirmation, so it has other words (T4784). */
export const reviewNextLabel = (open: number) => `Next: confirm${openSuffix(open)}`;

/** The hosted release flow's saved progress, as the service writes it (T879 S2). */
export type ReleaseProgress = NonNullable<NonNullable<import("./api").Project["beta"]>["release"]>;

/**
 * The link to the service's release page and one line on where the flow stands (display only:
 * the release page decides). A change since the review starts again from the review.
 */
export function releaseProgress(release: ReleaseProgress): { label: string; line: string } {
  if (!release.reviewed)
    return {
      label: "Continue to publishing",
      line: "Next: review this version on the release page.",
    };
  if (release.changed)
    return {
      label: "Continue to publishing",
      line: "Your app changed since you reviewed it: review the new version first.",
    };
  if (release.production === "live")
    return { label: "Open the release page", line: "This version is live." };
  if (release.production === "todo")
    return {
      label: "Continue: put it live",
      line: "You tried this version on staging and said it works.",
    };
  switch (release.staging) {
    case "building":
      return { label: "Open the release page", line: "Staging is being built for this version." };
    case "ready":
      return {
        label: "Continue: try staging",
        line: "Staging has this version: try it, then confirm it works.",
      };
    case "failed":
      return { label: "Open the release page", line: "The staging build of this version failed." };
    case "replaced":
      return {
        label: "Continue: publish to staging",
        line: "Staging now holds another build: publish this version again.",
      };
    default:
      return {
        label: "Continue: publish to staging",
        line: "Reviewed. Next: publish this version to staging.",
      };
  }
}

/**
 * The progress only when its link is the service's own release page: the same origin as the
 * project's home page (set by the service, not the workspace) and under /projects/. The facts file
 * lives in a workspace its owner can edit, so its address is never trusted on its own.
 */
export function trustedRelease(
  release: ReleaseProgress | undefined,
  home: string | undefined,
): ReleaseProgress | undefined {
  if (!release || !home) return undefined;
  const at = URL.parse(release.url);
  const from = URL.parse(home);
  // This project's own release page: home's origin and path, then /release (a second reviewer).
  return at &&
    from &&
    at.origin === from.origin &&
    at.pathname === `${from.pathname.replace(/\/$/, "")}/release`
    ? release
    : undefined;
}
