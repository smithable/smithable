import { existsSync } from "node:fs";
import { join } from "node:path";
import { themeOf } from "@smithable/adapter-tanstack";
import {
  appliedStyleRules,
  type ScopedStyleRule,
  type StyleWhere,
  scopeStyleRule,
  styleContrast,
} from "@smithable/core";
import type { Outcome } from "./op-flags.js";
import { projectRevision } from "./project-revision.js";
import { treeText } from "./secrets.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { styleRules } from "./style-rules.js";
import { loadSpec } from "./validate.js";

/** Where the person may put a proposed style rule: the page and section the preview showed. */
export type StylePlace = { page?: string; section?: string };

/** The question asked each time Smith proposes a style rule (docs/design/smith-style-rules.md). */
export function styleQuestion(place: StylePlace): { question: string; options: string[] } {
  return {
    question: "Where should this look apply?",
    options: [
      "Everywhere",
      ...(place.page ? [`On this page (${place.page})`] : []),
      ...(place.page && place.section ? [`In this section (${place.section})`] : []),
    ],
  };
}

/** The place an answer to `styleQuestion` names, or none. */
export function styleWhere(answer: string, place: StylePlace): StyleWhere | undefined {
  if (/^everywhere/i.test(answer)) return { kind: "everywhere" };
  if (/^on this page/i.test(answer) && place.page) return { kind: "page", page: place.page };
  if (/^in this section/i.test(answer) && place.page && place.section)
    return { kind: "section", page: place.page, section: place.section };
  return undefined;
}

/** The rule set's selector, for the preview to count what it matches (its first rule set's). */
export function selectorOf(css: string): string {
  const line = css.split("\n").find((l) => l.includes("{") && !l.trim().startsWith("@")) ?? "";
  return line.slice(0, line.lastIndexOf("{")).trim();
}

/** The warnings Studio's bar shows before Apply that the host can work out: contrast, in each mode. */
export function styleWarnings(dir: string, scoped: ScopedStyleRule): string[] {
  const { ux, themes } = loadSpec(dir, { out: () => {}, err: () => {} });
  if (!ux) return [];
  // Each line is already a whole sentence with its mode.
  return styleContrast(scoped.rule, themeOf(ux, themes ?? [])).map((c) => c.text);
}

/** Applied style rules, adding a checked one and removing one: the host command's own checks. */
export async function styleRoutes(ctx: StudioContext, x: Exchange): Promise<boolean> {
  const { req, url, json, body } = x;
  const { dir, pending, capture, changed } = ctx;
  if (req.method === "GET" && url.pathname === "/api/style") {
    const path = join(dir, "src", "custom", "styles.css");
    const read = appliedStyleRules(existsSync(path) ? treeText(path) : "");
    return json(read.ok ? { rules: read.rules } : { rules: [], problem: read.reason });
  }
  if (req.method === "POST" && url.pathname === "/api/style/place") {
    // The answer to where it applies: the rule placed there, checked, with its warnings.
    const { id, answer } = await body();
    const current = pending.standard;
    if (!current || current.id !== id || current.proposal.kind !== "style")
      return json({
        kind: "failed",
        reason: "not-applied",
        stale: true,
        message: "That proposal is no longer the latest one.",
        plain: "That proposal is no longer the latest one.",
      });
    const where = styleWhere(String(answer ?? ""), current.place ?? {});
    if (!where)
      return json({
        kind: "failed",
        reason: "not-applied",
        message: "Say Everywhere, this page or this section.",
        plain: "Say Everywhere, this page or this section.",
      });
    const scoped = scopeStyleRule(current.proposal.rule, where);
    if (!scoped.ok) return json({ kind: "none", reason: `${scoped.part}: ${scoped.reason}.` });
    const revision = projectRevision(dir);
    current.placed = { css: scoped.css, hash: scoped.hash, revision };
    return json({
      kind: "style",
      id,
      css: scoped.css,
      selector: selectorOf(scoped.css),
      hash: scoped.hash,
      where,
      revision,
      warnings: styleWarnings(dir, scoped),
      ...(current.proposal.note ? { note: current.proposal.note } : {}),
    });
  }
  if (req.method === "POST" && url.pathname === "/api/style") {
    // Apply: the rule this proposal placed and showed, kept here, on the revision shown, once;
    // Remove: an applied rule by its id. One undo each.
    const { id, hash, revision, words, remove } = await body();
    const shown = typeof remove === "string" ? undefined : pending.standard;
    // The placement shown: this proposal, this rule set, on this revision.
    const same =
      shown !== undefined &&
      shown.id === id &&
      shown.placed !== undefined &&
      shown.placed.hash === hash &&
      shown.placed.revision === revision;
    if (typeof remove !== "string" && !same)
      return json({ ok: false, output: "That style rule is no longer the one shown." });
    // Taken before the write: a newer proposal meanwhile is never cleared by this one.
    const placed = shown?.placed;
    if (shown) delete shown.placed;
    const args = placed ? ["add", placed.css] : ["remove", String(remove)];
    const outcome: Outcome = {};
    const result = await capture((io) =>
      styleRules(dir, io, args, {
        ...(placed ? { hash: placed.hash, revision: placed.revision } : {}),
        ...(typeof words === "string" ? { words } : {}),
        outcome,
        cutOffApart: true,
      }),
    );
    // Placed again while this wrote: the newer placement is kept, whatever this write did.
    const untouched = shown !== undefined && pending.standard === shown && !shown.placed;
    if (!result.ok && placed && untouched) shown.placed = placed;
    if (result.ok) {
      if (untouched) delete pending.standard;
      await changed({ description: result.output });
    }
    // The change it made, for the Undo of its notice.
    return json({
      ...result,
      ...(outcome.change ? { change: outcome.change } : {}),
      ...(outcome.cutOff ? { cutOff: outcome.cutOff } : {}),
      ...(outcome.recovered ? { recovered: outcome.recovered } : {}),
    });
  }
  return false;
}
