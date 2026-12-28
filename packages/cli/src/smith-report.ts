// The report of a plan or of a change Smith did not manage (docs/design/honest-plan.md §5): offered
// as a button and never sent, recorded or counted by itself. What it always holds is Smithable's
// own words; what the person asked, his plan, the app's description and the error are each theirs to add.
import type { Proposal } from "@smithable/ai";
import { operationsFor } from "@smithable/core";
import { planLines } from "./ask.js";
import {
  deliver,
  redact,
  reportChoice,
  reportsTaken,
  type Sent,
  specFilesOf,
  specLines,
} from "./report.js";
import { VERSION } from "./version.js";

type Ended = Extract<Proposal, { kind: "plan" | "failed" }>;

export interface SmithReport {
  /** Feedback to whoever takes it in: a service knows the kind already. */
  kind: "feedback";
  about: "broken" | "missing";
  smithable: string;
  /** The person's own words, or a sentence of ours when they gave none. */
  comment: string;
  smith: {
    reached: "no model" | "a smaller model" | "the strongest model allowed";
    ended: "gave up" | "failed" | "failed to build custom code";
    operations: string[];
    places: string[];
  };
  asked?: string;
  plan?: string;
  error?: string;
  specFiles?: Record<string, string>;
}

/** What each thing the person may add would send, in full. */
export interface SmithParts {
  smith: SmithReport["smith"];
  /** The same in words, always sent. */
  always: string;
  asked: string;
  plan?: string;
  error?: string;
  specFiles: Record<string, string>;
}

const ABOUT = { broken: "Something is broken", missing: "Something is missing" } as const;

const isEnded = (proposal: Proposal): proposal is Ended =>
  proposal.kind === "plan" || proposal.kind === "failed";

/** Whether a proposal has the button: where a report can go, to a person who may be asked. */
export const smithReportOffered = (proposal: Proposal): boolean =>
  isEnded(proposal) && reportsTaken() && reportChoice() !== "never";

/** Smithable's own operations: a name a model made up, or a plugin's, can be the app's words. */
const ours = (names: string[]) => {
  const known = new Set(operationsFor().map(({ name }) => name));
  return [...new Set(names)].filter((name) => known.has(name));
};

const smithOf = (proposal: Ended): SmithReport["smith"] => ({
  reached: !proposal.usage.length
    ? "no model"
    : proposal.kind === "failed" && proposal.unreached
      ? "a smaller model"
      : "the strongest model allowed",
  ended:
    proposal.kind === "plan"
      ? "gave up"
      : proposal.building
        ? "failed to build custom code"
        : "failed",
  operations: ours(
    proposal.kind === "plan"
      ? (proposal.can?.operations ?? []).map(({ op }) => op)
      : (proposal.tried ?? []),
  ),
  places: [
    ...new Set(
      proposal.kind === "plan"
        ? proposal.work.map(({ place }) => place)
        : (proposal.building ?? []),
    ),
  ],
});

const alwaysLines = (smith: SmithReport["smith"]) =>
  [
    `Smithable ${VERSION}`,
    `How far Smith got: ${smith.reached}, and it ${smith.ended}`,
    `Operations: ${smith.operations.join(", ") || "none"}`,
    `Places for custom code: ${smith.places.join(", ") || "none"}`,
  ].join("\n");

export function smithParts(
  dir: string,
  request: string,
  proposal: Proposal,
): SmithParts | undefined {
  if (!isEnded(proposal)) return undefined;
  const smith = smithOf(proposal);
  return {
    smith,
    always: alwaysLines(smith),
    asked: redact(request),
    ...(proposal.kind === "plan"
      ? { plan: redact(planLines(proposal).trim()) }
      : { error: redact(proposal.message) }),
    specFiles: specFilesOf(dir),
  };
}

/** The report with only what was ticked, of the parts as they were read once and compared. */
export function buildSmithReport(
  parts: SmithParts,
  chosen: {
    about: "broken" | "missing";
    comment: string;
    asked?: boolean;
    plan?: boolean;
    error?: boolean;
    specFiles?: boolean;
  },
): SmithReport {
  return {
    kind: "feedback",
    about: chosen.about,
    smithable: VERSION,
    comment: chosen.comment.trim().slice(0, 5000) || `${ABOUT[chosen.about]}, reported from Smith.`,
    smith: parts.smith,
    ...(chosen.asked ? { asked: parts.asked } : {}),
    ...(chosen.plan && parts.plan ? { plan: parts.plan } : {}),
    ...(chosen.error && parts.error ? { error: parts.error } : {}),
    ...(chosen.specFiles ? { specFiles: parts.specFiles } : {}),
  };
}

/** Sends it where feedback goes. */
export const sendSmithReport = (report: SmithReport, via: "issue" | "mail"): Promise<Sent> =>
  deliver(
    report,
    `Smith: ${ABOUT[report.about].toLowerCase()}`,
    (specFiles, note) =>
      [
        report.comment,
        "",
        `${ABOUT[report.about]}.`,
        alwaysLines(report.smith),
        ...(report.asked ? ["", "What I asked Smith:", report.asked] : []),
        ...(report.plan ? ["", "Its plan:", report.plan] : []),
        ...(report.error ? ["", "The error:", "```", report.error, "```"] : []),
        ...(note ? ["", note] : []),
        ...specLines(specFiles),
      ].join("\n"),
    report.specFiles,
    via,
  );
