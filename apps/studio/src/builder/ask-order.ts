// The order a request is asked in (ARCHITECTURE §9): the rules first, and for a question they do not
// settle the docs' search phrases, which a model writes, and then the model that answers.
import { type AskAround, api, type Proposal, StudioRequestError, StudioSendError } from "../api";
import { asksTheDocs, type DocsHit, docsIndex, searchDocs } from "./docs-search";

/** Transport failures take the same draft-preserving path as a failed model reply. */
export async function receiveAsk<T>(
  request: () => Promise<T>,
): Promise<T | Extract<Proposal, { kind: "failed" }>> {
  try {
    return await request();
  } catch (error) {
    if (error instanceof StudioRequestError || error instanceof StudioSendError)
      return { kind: "failed", reason: "not-sent", message: error.message, id: "", usage: "" };
    return { kind: "failed", reason: "no-answer", message: "", id: "", usage: "" };
  }
}

/** A reply may clear only the draft it read. Pausing keeps the existing thread behavior. */
export function clearsAskDraft(
  kind: Proposal["kind"],
  sent: number,
  current: number,
  inThread: boolean,
): boolean {
  return (
    sent === current &&
    (kind === "question" ||
      (inThread && (kind === "answer" || kind === "none" || kind === "paused")))
  );
}

/**
 * Smith's answer to a request. He looks in the docs for every one (studio-v3.md §2, T755): the parts
 * found go to the model (A 152), and `onDocs` gets a question's, to show beside the answer. A
 * question a rule answers has the docs searched by its own words, and is not kept waiting for them.
 */
export async function askInOrder(
  text: string,
  around: AskAround,
  onDocs: (docs: DocsHit[] | "unreachable") => void,
): Promise<Proposal> {
  const question = asksTheDocs(text);
  const index = docsIndex();
  const search = (phrases: string[]) =>
    index.then(
      (found) => {
        // A question gets five parts, a change three: its prompt is small (T844 D).
        const hits = searchDocs(found, text, phrases, question ? 5 : 3);
        if (question) onDocs(hits);
        return hits;
      },
      () => {
        if (question) onDocs("unreachable");
        return [];
      },
    );
  const ruled = question ? await api.askRules(text, around) : undefined;
  if (ruled) {
    void search([]);
    return ruled;
  }
  // Give the phrases and index one deadline. A phrase refusal before it ends the request.
  const docs = question
    ? api
        .docsPhrases(text)
        .then(async (result) => ("kind" in result ? result : await search(result.phrases)))
    : search([]);
  const found = await Promise.race([
    docs,
    new Promise<DocsHit[]>((done) => setTimeout(() => done([]), 2500)),
  ]);
  if (!Array.isArray(found)) return found;
  return api.ask(text, {
    ...around,
    docs: found.map(({ title, url, text, score }) => ({ title, url, text, score })),
  });
}
