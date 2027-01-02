// What the person answered to a question about access (T3291): a loss (access-loss.ts) or records
// opened to visitors (visitor-gaps.ts). Each option of such a question carries what it stands for,
// and only the host that asked brings one back, by the question's own id. The words of a request
// never count as an answer, however they are written: "I reject this option (Yes, …)" is no yes.
import type { ProjectFiles } from "@smithable/core";

/** What one option stands for. */
export interface AccessMeaning {
  /** The losses it lets through, line by line; none for the option that keeps the access. */
  loss?: string[];
  /** The records it lets every visitor read. */
  opens?: string[];
  /** The records it keeps closed to visitors. */
  closes?: string[];
}

/** An answer given to a question that was asked. */
export interface AccessAnswer extends AccessMeaning {
  /** The spec and the access it was asked about: after a change a name may be another record's. */
  on: string;
}

/** A question about access, with what its options stand for, in their order. */
export interface AccessQuestion {
  question: string;
  options: string[];
  means: AccessMeaning[];
}

const basis = (files: ProjectFiles) => JSON.stringify([files.spec, files.auth ?? null]);

/** The question as a proposal carries it: each option's answer, for the host alone. */
export const asked = (files: ProjectFiles, { question, options, means }: AccessQuestion) => ({
  question,
  options,
  answers: means.map((m): AccessAnswer => ({ ...m, on: basis(files) })),
});

/** The answers given about these very files; one given before a change is asked again. */
export const standing = (files: ProjectFiles, answers: readonly AccessAnswer[] = []) =>
  answers.filter((a) => a.on === basis(files));

/** What the chosen option of a question stands for; undefined when it is none of its options. */
export const answerTo = (
  proposal: { options: readonly string[]; answers?: readonly AccessAnswer[] },
  option: unknown,
): AccessAnswer | undefined => proposal.answers?.[proposal.options.findIndex((o) => o === option)];
