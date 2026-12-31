import { expect, test } from "vitest";
import type { ReleaseReview } from "./api";
import { recordVisit } from "./preview-coverage";
import {
  brokenRules,
  checksPassed,
  needsLook,
  newlyBroken,
  openItems,
  previewReviewItems,
  publishLabel,
  releaseProgress,
  reviewNextLabel,
  reviewSections,
  stuckHeading,
  trustedRelease,
} from "./release-review";

function fixture(): ReleaseReview {
  return {
    baselineState: "available",
    baseline: "2026-11-01",
    comparison: "available",
    accessUnchanged: true,
    access: [],
    migrations: [],
    maintenance: {
      generatedEngine: "1",
      currentEngine: "1",
      generatedProfile: "1",
      currentProfile: "1",
      generatedKit: "1",
      currentKit: "1",
      status: "Recorded versions match",
      dependencies: {},
    },
    checks: {
      at: "2026-11-15",
      level: "release",
      current: true,
      results: [{ what: "Tests", ok: true, checked: true }],
    },
    privacy: [{ page: "privacy", state: "reviewed", facts: "current", on: "2026-11-15" }],
    verifiedRestore: "2026-11-14",
  };
}

test("preview suggestions offer changed and single-width pages without adding open items", () => {
  const pages = ["home", "shop", "about"].map((id) => ({ id, title: id, path: `/${id}` }));
  const versions = new Map(pages.map(({ id }) => [id, "today"]));
  const opened = recordVisit(new Map(), { page: "home", width: "desktop" }, "today");
  const stale = recordVisit(opened, { page: "shop", width: "phone" }, "yesterday");
  const items = previewReviewItems(pages, ["shop"], versions, stale);
  expect(items.map(({ path, width, says }) => [path, width, says])).toEqual([
    ["/home", "tablet", "Not opened on a tablet"],
    ["/home", "phone", "Not opened on a phone"],
    ["/shop", "desktop", "Changed and not opened in the preview"],
  ]);
  expect(reviewSections(fixture(), { previewItems: items.length })).toContainEqual(
    expect.objectContaining({ id: "preview", state: "suggestion" }),
  );
  expect(openItems({ ...fixture(), previewChangedPages: ["shop"] })).toEqual(openItems(fixture()));
});

test("own code that uses what it may not is an open item, first in the list", () => {
  const stopped = { ...fixture(), ownCode: ["src/custom/a.ts:1 uses #/db."] };
  expect(reviewSections(stopped)[0]).toMatchObject({
    id: "own-code",
    title: "Your own code",
    state: "needs-look",
  });
  expect(needsLook(stopped)).toBe(needsLook(fixture()) + 1);
  expect(openItems(stopped)[0]?.lines).toEqual(stopped.ownCode);
  for (const ownCode of [[], undefined])
    expect(
      reviewSections({ ...fixture(), ...(ownCode ? { ownCode } : {}) }).some(
        (s) => s.id === "own-code",
      ),
    ).toBe(false);
});

test("the owner's own files are named, and never hold up publishing", () => {
  const some = { ...fixture(), ownFiles: ["src/custom/a.ts", "src/custom/b.ts"] };
  expect(reviewSections(some).find((s) => s.id === "own-files")).toMatchObject({
    state: "suggestion",
    summary: "2 files are outside the check by your choice",
  });
  expect(needsLook(some)).toBe(needsLook(fixture()));
  for (const ownFiles of [[], undefined])
    expect(
      reviewSections({ ...fixture(), ...(ownFiles ? { ownFiles } : {}) }).some(
        (s) => s.id === "own-files",
      ),
    ).toBe(false);
});

test("names an upgrade left are told, on the hosted service too, and are no open item", () => {
  const some = { ...fixture(), leftNames: ["Client (once Customer)"] };
  for (const hosted of [false, true]) {
    expect(reviewSections(some, { hosted }).find((s) => s.id === "left-names")).toMatchObject({
      state: "suggestion",
      summary: "some history stayed under an old name",
    });
    expect(needsLook(some, { hosted })).toBe(needsLook(fixture(), { hosted }));
  }
  for (const leftNames of [[], undefined])
    expect(
      reviewSections({ ...fixture(), ...(leftNames ? { leftNames } : {}) }).some(
        (s) => s.id === "left-names",
      ),
    ).toBe(false);
});

test("a kept rule is told as it stands, and never holds up publishing", () => {
  const at = (state: string) => {
    const rules = [{ rule: "late", asked: "Not after.", state, says: "It could." }];
    const kept = { id: "kept", kind: "unit", state, says: "It could.", evidence: { rules } };
    return { ...fixture(), kept } as unknown as ReleaseReview;
  };
  const part = (state: string) => reviewSections(at(state)).find((s) => s.id === "kept");
  expect(part("passed")).toMatchObject({ state: "fine", summary: "still as you confirmed" });
  expect(part("not-configured")).toBeUndefined();
  for (const state of ["failed", "inconclusive", "not-run"]) {
    expect(part(state)?.state).toBe("suggestion");
    expect(needsLook(at(state))).toBe(needsLook(fixture()));
  }
  // Only one that does not hold asks once more.
  expect(brokenRules(at("failed"))).toEqual([{ rule: "late", line: "“Not after.” It could." }]);
  for (const state of ["passed", "inconclusive", "not-run"])
    expect(brokenRules(at(state))).toEqual([]);
  expect(brokenRules(fixture())).toEqual([]);
  // A failure whose rules cannot be read still asks, in the check's own words.
  const bare = at("failed");
  if (bare.kept) bare.kept.evidence = undefined as never;
  expect(brokenRules(bare)).toEqual([{ rule: "", line: "It could." }]);
  // A yes is only to what it was shown with.
  expect(newlyBroken(at("failed"), [])).toBe(true);
  expect(newlyBroken(at("failed"), brokenRules(at("failed")))).toBe(false);
  expect(newlyBroken(at("not-run"), [])).toBe(false);
  // Another rule told in the very same words is another rule.
  expect(newlyBroken(at("failed"), [{ rule: "other", line: "“Not after.” It could." }])).toBe(true);
});

test("current evidence keeps fine and unchanged sections quiet, with zero attention count", () => {
  const review = fixture();
  expect(needsLook(review)).toBe(0);
  expect(reviewSections(review).find((s) => s.id === "access")?.state).toBe("unchanged");
  expect(reviewSections(review).find((s) => s.id === "checks")?.state).toBe("fine");
});

test("first local release keeps unverified access and migration comparisons visible", () => {
  const review = {
    ...fixture(),
    baseline: undefined,
    baselineState: "none" as const,
    comparison: "unavailable",
    verifiedRestore: undefined,
  };
  const sections = reviewSections(review);
  expect(sections.find((s) => s.id === "access")?.state).toBe("needs-look");
  expect(sections.find((s) => s.id === "access")?.summary).toContain("comparison unavailable");
  expect(sections.find((s) => s.id === "migrations")?.state).toBe("needs-look");
  expect(sections.find((s) => s.id === "recovery")?.state).toBe("not-applicable");
});

test("unavailable evidence stays visible even when delta arrays are empty", () => {
  const review = {
    ...fixture(),
    baselineState: "unavailable" as const,
    comparison: "unavailable",
    checks: undefined,
  };
  const sections = reviewSections(review);
  for (const id of ["access", "migrations", "checks"])
    expect(sections.find((s) => s.id === id)?.state).toBe("needs-look");
});

test("changed access without added grants still needs a look", () => {
  const review = { ...fixture(), accessUnchanged: false };
  expect(reviewSections(review).find((s) => s.id === "access")?.state).toBe("needs-look");
});

test.each([
  { level: "fast" },
  { current: false },
  { results: [] },
  { results: [{ what: "Tests", ok: true, checked: false }] },
  { results: [{ what: "Tests", ok: false, checked: true }] },
])("incomplete, stale and failed checks cannot become fine: %j", (change) => {
  const review = fixture();
  review.checks = { ...review.checks!, ...change };
  expect(checksPassed(review)).toBe(false);
  expect(reviewSections(review).find((s) => s.id === "checks")?.state).toBe("needs-look");
});

test("privacy and missing version evidence remain attention items", () => {
  const review = fixture();
  review.privacy = [];
  review.maintenance.generatedKit = undefined;
  expect(needsLook(review)).toBe(2);
});

test("absent version evidence is not fine even when both sides are missing", () => {
  const review = fixture();
  review.maintenance.generatedKit = undefined;
  Reflect.deleteProperty(review.maintenance, "currentKit");
  expect(reviewSections(review).find((s) => s.id === "maintenance")?.state).toBe("needs-look");
});

test("matching development versions still require source compatibility verification", () => {
  const review = fixture();
  review.maintenance.generatedEngine = "0.0.0";
  review.maintenance.currentEngine = "0.0.0";
  review.maintenance.status = "Development version; source compatibility needs verification";
  const maintenance = reviewSections(review).find((s) => s.id === "maintenance");
  expect(maintenance?.state).toBe("needs-look");
  expect(maintenance?.summary).toContain("needs verification");
});

test("the release flow's saved progress names the next step; a change since the review starts again from it (T879 S2)", () => {
  const base = {
    url: "https://smithable.test/projects/p1/release",
    reviewed: "a".repeat(40),
    staging: "todo",
    production: "locked",
    changed: false,
  } as const;
  expect(releaseProgress({ ...base, reviewed: null }).line).toMatch(/review this version/);
  expect(releaseProgress({ ...base, changed: true }).line).toMatch(/changed since you reviewed/);
  expect(releaseProgress(base).label).toBe("Continue: publish to staging");
  expect(releaseProgress({ ...base, staging: "ready" }).label).toBe("Continue: try staging");
  expect(releaseProgress({ ...base, staging: "confirmed", production: "todo" }).label).toBe(
    "Continue: put it live",
  );
  expect(releaseProgress({ ...base, staging: "confirmed", production: "live" }).line).toBe(
    "This version is live.",
  );
  expect(releaseProgress({ ...base, staging: "failed" }).line).toMatch(/failed/);
  expect(releaseProgress({ ...base, staging: "replaced" }).line).toMatch(/another build/);
});

test("the progress is shown only when its link is the service's own release page (a second reviewer)", () => {
  const home = "https://smithable.test/projects/p1";
  const release = {
    url: "https://smithable.test/projects/p1/release",
    reviewed: null,
    staging: "locked",
    production: "locked",
    changed: false,
  } as const;
  expect(trustedRelease(release, home)).toBe(release);
  expect(
    trustedRelease({ ...release, url: "https://evil.example/projects/p1/release" }, home),
  ).toBeUndefined();
  expect(
    trustedRelease({ ...release, url: "https://smithable.test/elsewhere" }, home),
  ).toBeUndefined();
  // Another project's release page on the same service is not this one's.
  expect(
    trustedRelease({ ...release, url: "https://smithable.test/projects/p2/release" }, home),
  ).toBeUndefined();
  expect(trustedRelease(release, undefined)).toBeUndefined();
});

test("hosted: only what the owner can check, warnings first, access quiet without a comparison", () => {
  const review: ReleaseReview = {
    ...fixture(),
    baselineState: "unavailable",
    comparison: "unavailable",
    accessUnchanged: false,
    checks: undefined,
    verifiedRestore: undefined,
    maintenance: { ...fixture().maintenance, currentEngine: "0.0.0" },
    warnings: ["The staff role can open the users page."],
  };
  const ids = reviewSections(review, { hosted: true }).map((s) => s.id);
  expect(ids).toEqual(["noting", "access", "privacy"]);
  expect(reviewSections(review, { hosted: true })[1]?.state).toBe("fine");
  expect(needsLook(review, { hosted: true })).toBe(1);
  // Locally (self-hosting) every part stays, as before.
  expect(reviewSections(review).map((s) => s.id)).toEqual([
    "noting",
    "access",
    "privacy",
    "migrations",
    "checks",
    "maintenance",
    "recovery",
  ]);
});

test("what visitors may read more of is an open item, compared or not", () => {
  const opens = "When you publish, visitors may read more records (Ticket).";
  const access = { state: "needs-look", summary: "visitors may read more records" };
  const compared = { ...fixture(), opens };
  expect(reviewSections(compared).find((s) => s.id === "access")).toMatchObject(access);
  expect(needsLook(compared)).toBe(needsLook(fixture()) + 1);
  const hosted: ReleaseReview = { ...compared, comparison: "unavailable", accessUnchanged: false };
  expect(reviewSections(hosted, { hosted: true }).find((s) => s.id === "access")).toMatchObject(
    access,
  );
});

test("hosted: model changes still show when a comparison found them", () => {
  const review: ReleaseReview = { ...fixture(), migrations: ["Added model Booking."] };
  expect(reviewSections(review, { hosted: true }).map((s) => s.id)).toEqual([
    "access",
    "privacy",
    "migrations",
  ]);
});

test("pictures an AI made are a suggestion: shown, never counted, publishing stays open (T1175)", () => {
  const review = {
    ...fixture(),
    pictures: [{ page: "home", section: "hero", src: "images/hero.webp", alt: "A roof" }],
  };
  expect(reviewSections(review).find((s) => s.id === "pictures")?.state).toBe("suggestion");
  expect(needsLook(review)).toBe(0);
  expect(needsLook(review, { hosted: true })).toBe(0);
  expect(reviewSections(fixture()).find((s) => s.id === "pictures")).toBeUndefined();
});

test("the owner's Review names no migrations", () => {
  const review = fixture();
  for (const migrations of [[], ["New kind of record: Note."]])
    for (const comparison of ["available", "unavailable"] as const) {
      const section = reviewSections({ ...review, migrations, comparison }).find(
        (s) => s.id === "migrations",
      );
      expect(`${section?.title} ${section?.summary}`).not.toMatch(/migration|model/i);
    }
});

test("the way to publishing says how many items are open, and lists the access lines (T4772)", () => {
  const review = {
    ...fixture(),
    warnings: ["The staff role can open the users page."],
    privacy: [],
  };
  const open = openItems(review, { hosted: true });
  expect(open.map((item) => item.title)).toEqual(["Broad access", "Privacy page"]);
  expect(open[0]?.lines).toEqual(review.warnings);
  // What may be lost is said in its own words, not only that the records changed.
  const removed = { ...fixture(), migrations: ["Removed field Customer.note."] };
  expect(openItems(removed, { hosted: true })[0]?.lines).toEqual(removed.migrations);
  expect(publishLabel(open.length)).toBe("Continue to publishing, 2 items open");
  expect(publishLabel(1)).toBe("Continue to publishing, 1 item open");
  expect(publishLabel(0)).toBe("Continue to publishing");
  expect(reviewNextLabel(open.length)).toBe("Next: confirm, 2 items open");
  expect(reviewNextLabel(0)).toBe("Next: confirm");
});

test("Review's headings are short enough for one line on a phone (T6911)", () => {
  const worst: ReleaseReview = {
    ...fixture(),
    comparison: "unavailable",
    baselineState: "none",
    ownCode: ["a.ts uses fetch"],
    ownFiles: ["a.ts", "b.ts"],
    pictures: [{}, {}] as ReleaseReview["pictures"],
    leftNames: ["Order"],
    migrations: ["Order: a field is removed"],
    checks: undefined,
    maintenance: { ...fixture().maintenance, currentEngine: "2" },
    verifiedRestore: undefined,
  };
  const many = [
    reviewSections(fixture(), { previewItems: 1 }),
    reviewSections({ ...fixture(), verifiedRestore: "2026-12-31T10:00:00.000Z" }),
    reviewSections({ ...fixture(), migrations: [], comparison: "unavailable" }),
    reviewSections(worst),
    reviewSections(worst, { hosted: true }),
  ].flat();
  for (const part of many)
    expect(`${part.title}: ${part.heading ?? part.summary}`.length).toBeLessThanOrEqual(38);
  expect(stuckHeading(1)).toBe("A record can get stuck");
  expect(stuckHeading(3)).toBe("A record can get stuck (3)");
});
