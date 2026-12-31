// The order a request is asked in (ARCHITECTURE §9): the rules first, and for a question they do not
// settle the docs' search phrases, which a model writes, and then the model that answers.
import { type AskAround, api, type Proposal } from "../api";
import { asksTheDocs, type DocsHit, docsIndex, searchDocs } from "./docs-search";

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
  // Keep the docs deadline while waiting for the phrase model's pause or answer.
  const docsDeadline = Date.now() + 2500;
  const phrases = question ? await api.docsPhrases(text) : { phrases: [] };
  if ("kind" in phrases) return phrases;
  // Smith answers without the docs if the index still takes too long.
  const found = await Promise.race([
    search(phrases.phrases),
    new Promise<DocsHit[]>((done) =>
      setTimeout(() => done([]), Math.max(0, docsDeadline - Date.now())),
    ),
  ]);
  return api.ask(text, {
    ...around,
    docs: found.map(({ title, url, text, score }) => ({ title, url, text, score })),
  });
}
