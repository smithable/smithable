import type { TraceEntry } from "../api";
import { isUnanswered } from "../refusal";
import { Button } from "../ui";
import { useVerified, Verified } from "../Verified";
import { MINE, SMITHS } from "./chat-style";
import type { ShowMe, Words } from "./ProposalView";

/**
 * A line of the thread the change log does not hold: what was asked, and what came of it.
 * Studio's server keeps them while it runs (A 152), so every tab and a reload show the same.
 */
export interface Said {
  at: string;
  request: string;
  reply: string;
}

/**
 * The thread: the change log read as a conversation, oldest first, with what this tab's session
 * asked that left no change. Nothing new is stored but those lines.
 */
export function Thread({
  trace,
  said,
  words,
  showMe,
  upTo,
  since,
}: {
  trace: TraceEntry[];
  said: Said[];
  words?: Words;
  showMe?: ShowMe;
  /** Only the lines up to this time, or after it. */
  upTo?: string;
  since?: string;
}) {
  const lines = threadLines(trace, said, words).filter(
    (l) => (!upTo || l.at <= upTo) && (!since || l.at > since),
  );
  // What the newest change verified, under Smith's line for it (change-verified.md §5.2).
  const newest = trace[0] && !trace[0].isUndo && !trace[0].undone ? trace[0].id : "";
  const [verified, setVerified] = useVerified(newest ? [newest] : []);
  // Where the newest change shows: opened in the preview only when asked (T1682).
  const showNewest = newest ? showMe?.(trace[0]?.operation) : undefined;
  // Nothing yet: the greeting opens the conversation.
  if (!lines.length) return null;
  return (
    <ol aria-label="Thread" className="space-y-3">
      {lines.map((line, i) => (
        // A change's own id: two lines alike in the same second must not share a key, or the
        // verified line is drawn under the wrong one.
        <li key={`${"id" in line ? line.id : ""}|${line.at}|${line.reply}`} className="space-y-1">
          {line.request && !saidAbove(line, lines[i - 1]) && <p className={MINE}>{line.request}</p>}
          <p className={SMITHS}>{line.reply}</p>
          {"id" in line && line.id === newest && showNewest && (
            <div className="mr-auto px-3">
              <Button variant="ghost" onClick={showNewest}>
                Show me
              </Button>
            </div>
          )}
          {"id" in line && line.id === newest && verified[newest] && (
            <div className="mr-auto max-w-[85%] px-3">
              <Verified
                verification={verified[newest]}
                newest
                onTested={(v) => setVerified(newest, v)}
              />
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

/**
 * A request that made several changes is said once, above the first of its lines. Only the first
 * change carries what the model used, so words asked of a model again are said again.
 */
function saidAbove(line: ThreadLine, above: ThreadLine | undefined) {
  return "tokens" in line && line.tokens === 0 && above && "id" in above
    ? above.request === line.request
    : false;
}

type ThreadLine = ReturnType<typeof threadLines>[number];

/** Unanswered attempts stay visible in the thread and do not become context for a new prompt. */
export function askConversation(lines: ThreadLine[]) {
  return lines
    .filter((line) => !isUnanswered(line.reply))
    .slice(-6)
    .map((line) => ({ request: line.request ?? "", reply: line.reply }));
}

/**
 * The thread's lines, oldest first: the change log's latest with what left no change. Only what
 * was asked of Smith is answered here; a change made with Studio's own controls (a panel, the
 * template editor, Look) and its undo stay in the history alone (T2367).
 */
export function threadLines(trace: TraceEntry[], said: Said[], words?: Words) {
  const asked = new Set(trace.flatMap((t) => (t.request && t.number ? [t.number] : [])));
  return [
    ...trace
      .filter((t) => (t.isUndo ? t.undoes !== undefined && asked.has(t.undoes) : !!t.request))
      .slice(0, 30)
      // The log is newest first: changes of the same second must still read oldest first.
      .reverse()
      .map((t) => {
        const plain = t.operation && words?.(t.operation.op, t.operation.args);
        const what = plain ?? t.description;
        return {
          id: t.id,
          at: t.at,
          request: t.request,
          tokens: t.tokens,
          reply: t.isUndo
            ? what.startsWith("Undid: ")
              ? what
              : `Undid: ${what}`
            : t.undone
              ? `${what} (undone)`
              : `Done: ${what}`,
        };
      }),
    ...said,
  ].sort((a, b) => a.at.localeCompare(b.at));
}

/** Each line by its words, and which time they stand there: a line's time may still be replaced. */
export function lineKeys(lines: { request?: string | undefined; reply: string }[]): string[] {
  const seen = new Map<string, number>();
  return lines.map(({ request, reply }) => {
    const content = JSON.stringify([request, reply]);
    const time = (seen.get(content) ?? 0) + 1;
    seen.set(content, time);
    return `${content}|${time}`;
  });
}

/**
 * The lines that came after the one heard last ("" in a thread that was empty). Where that one is
 * no longer there (an undo writes "(undone)" on it), only the newest is new: the thread is never
 * read out from its start.
 */
export function linesAfter<T>(lines: T[], keys: string[], heard: string): T[] {
  const from = keys.indexOf(heard);
  return lines.slice(from < 0 && heard ? -1 : from + 1);
}
