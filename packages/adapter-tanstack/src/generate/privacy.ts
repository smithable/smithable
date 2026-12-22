// Whether each privacy page's review is of its facts now (legal-page.md §6.4).
import { emptyContent, emptyUx, type SpecIR, withBusiness } from "@smithable/core";
import { privacyFacts, privacyFingerprint } from "../pages/legal.js";
import { type GenContext, type GenerateOptions, texts } from "../shared.js";

/**
 * Each privacy page's review (legal-page.md §6.4): the fingerprint of its facts now, the review
 * the content file records, and whether that review is of these facts. For validate, Studio and
 * the hosted service's publish card.
 */
export function privacyReviews(
  spec: SpecIR,
  given: GenerateOptions,
): {
  page: string;
  facts: string;
  reviewed?: { facts: string; on: string };
  state: "reviewed" | "changed" | "never";
  /** What the page describes now, as the files give it: what is compared with the reviewed. */
  described: Record<string, unknown>;
}[] {
  // As generateApp reads them: the operator may be the firm's own details (`business`).
  const options = given.content
    ? { ...given, content: withBusiness(given.content, spec).content }
    : given;
  const ctx: GenContext = {
    ir: spec,
    t: texts(options.content ?? emptyContent()),
    auth: options.auth,
    ux: options.ux ?? emptyUx(),
    options,
  };
  return spec.pages.flatMap((page) => {
    if (page.pattern.kind !== "legal") return [];
    const legal = page as Parameters<typeof privacyFingerprint>[0];
    const facts = privacyFingerprint(legal, ctx);
    const described = JSON.parse(JSON.stringify(privacyFacts(legal, ctx))) as Record<
      string,
      unknown
    >;
    const reviewed = ctx.t.privacy(page.id).reviewed;
    const state = !reviewed ? "never" : reviewed.facts === facts ? "reviewed" : "changed";
    return [{ page: page.id, facts, ...(reviewed ? { reviewed } : {}), state, described }];
  });
}
