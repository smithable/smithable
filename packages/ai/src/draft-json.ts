import { answerOf } from "./answer-operations.js";
import {
  type CompletionRequest,
  CutOffAnswerError,
  completeJson,
  FailedAnswerError,
  JsonAnswerError,
  type Provider,
  rejectAnswer,
  type Usage,
} from "./provider.js";

/**
 * Repair only separator punctuation, never strings, numbers or a cut-off value. At the first
 * syntax fault, try a missing comma/closing bracket or an extra closing bracket. Keep a repair
 * only when the fewest edits produce exactly one valid JSON document. The search is bounded.
 * Engines without a positioned separator error simply leave the answer for the model retry.
 */
export function repairDraftJson(text: string): string | undefined {
  let candidates = new Set([text]);
  const seen = new Set(candidates);
  for (let edits = 0; edits <= 8; edits++) {
    const valid = new Set<string>();
    const faults: { candidate: string; close: string; at: number }[] = [];
    for (const candidate of candidates) {
      try {
        JSON.parse(candidate);
        valid.add(candidate);
      } catch (error) {
        const fault =
          /Expected ',' or '([}\]])' after (?:array element|property value) in JSON at position (\d+)/.exec(
            error instanceof Error ? error.message : "",
          );
        if (fault) faults.push({ candidate, close: fault[1] as string, at: Number(fault[2]) });
      }
    }
    if (valid.size) return valid.size === 1 ? [...valid][0] : undefined;
    if (edits === 8) return undefined;
    const next = new Set<string>();
    for (const { candidate, close, at } of faults) {
      const char = candidate[at];
      if (!char) continue; // Never complete an answer that stops before its next value.
      const before = candidate.slice(0, at);
      const replacements = /[}\]]/.test(char)
        ? [before + candidate.slice(at + 1), before + close + candidate.slice(at)]
        : // After a string or scalar this could be an unescaped quote, not a missing comma.
          // Only insert a comma after a completed container; ambiguous literals go to retry.
          /[}\]]$/.test(before.trimEnd()) && /["{[\-0-9tfn]/.test(char)
          ? [before + "," + candidate.slice(at)]
          : [];
      for (const repaired of replacements) {
        if (seen.has(repaired)) continue;
        seen.add(repaired);
        if (seen.size > 64) return undefined;
        next.add(repaired);
      }
    }
    if (!next.size) return undefined;
    candidates = next;
  }
  return undefined;
}

/**
 * The one JSON object with operations in an answer that has text around it: a sentence before it,
 * a code fence, a stray tag (59 of 182 kept draft answers, T4808). Nothing when there is none, or
 * when "operations" stands anywhere else in the text: which of two was meant is the model's to say.
 */
export function operationsInText(text: string): unknown {
  let depth = 0;
  let start = 0;
  let only: unknown;
  // Brackets inside a string do not count. A JSON string stays on its line, so a lone quote in the
  // text before the answer reaches no further than the end of its own.
  for (const { 0: token, index } of text.matchAll(/[{}[\]]|"(?:[^"\\\n]|\\.)*"?/g)) {
    if (/[{[]/.test(token[0] as string) && depth++ === 0) start = index;
    if (!/[}\]]/.test(token[0] as string) || depth === 0 || --depth > 0) continue;
    try {
      const answer = answerOf(JSON.parse(text.slice(start, index + 1)));
      if (!answer || typeof answer !== "object" || !("operations" in answer)) continue;
      const rest = text.slice(0, start) + text.slice(index + 1);
      if (only !== undefined || /"operations\\?"/.test(rest)) return undefined;
      only = answer;
    } catch {
      // Brackets in the text around the answer.
    }
  }
  return only;
}

/** What can be read of an answer that is not plain JSON, otherwise one fresh request naming the error. */
export async function completeDraftJson(
  provider: Provider,
  request: CompletionRequest,
  usage: Usage[],
): Promise<unknown> {
  // The small Claude draft can exceed its usual 16k allowance. Other providers keep their
  // existing limit: an arbitrary compatible endpoint may support less than 32k output.
  const draft = {
    ...request,
    ...(/claude-haiku-5-5(?:$|[-:])/.test(provider.model ?? "")
      ? { maxOutputTokens: request.maxOutputTokens ?? 32_000 }
      : {}),
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    const before = usage.length;
    try {
      return await completeJson(provider, draft, usage);
    } catch (error) {
      if (error instanceof JsonAnswerError) {
        const repaired = repairDraftJson(error.text);
        if (repaired !== undefined) return JSON.parse(repaired);
        const inText = operationsInText(error.text);
        if (inText !== undefined) return inText;
      } else if (
        !(error instanceof CutOffAnswerError) &&
        !(error instanceof FailedAnswerError && error.malformed)
      ) {
        throw error;
      }
      if (usage.length > before) rejectAnswer(usage.at(-1));
      if (attempt) throw error;
      // A distinct request also avoids replaying the same malformed cached answer.
      draft.user = `${request.user}\n\nThe previous answer could not be read: ${error instanceof Error ? error.message : String(error)}. Return the complete answer as valid JSON only. Keep it concise; do not omit required operations.`;
      draft.repair = true;
    }
  }
  throw new Error("No JSON draft was returned.");
}
