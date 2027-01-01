// A refused change in Builder's words: what the files say (a file's line and column, an
// operation's name, the rule for writing a name) is for Code mode and the command line.
import { type Diagnostic, humanize } from "@smithable/core";

const KINDS: Record<string, string> = {
  Model: "a kind of record",
  Field: "a field",
  Page: "a page",
  Action: "a button",
  Role: "a role",
  Menu: "a menu",
  Query: "a query",
};

/** What was refused, as the tool printed it, and in plain words where core wrote them. */
export interface Refused {
  output: string;
  plain?: string | undefined;
}

/** Why the validator refused a change, from one of its errors: its plain words, or its own with its hint. */
export function refusalReason({ message, hint, plain }: Diagnostic): string {
  return plain?.message ?? (hint ? `${message}\n${hint}` : message);
}

/** A failed change may carry a plain explanation. Its diagnostic is kept in the report. */
export function plainFailure({ message, plain }: { message: string; plain?: string }): string {
  const reason =
    /^No model found a change that applies\. (?:[a-z]+[A-Z]\w*: )?(?:\w+ would make \S+ invalid\. )?(.*)$/s.exec(
      message,
    )?.[1];
  if (reason === undefined) return message;
  return `I could not make that change, so nothing was changed. ${plain ?? reason}`.trim();
}

const NO_ANSWER = "I could not get an answer just now. Nothing changed.";
const NOT_CHANGED = "Nothing changed.";
const DRAFT_KEPT = "Your words are still in the box.";

interface AskFailure {
  reason?: "no-model" | "no-answer" | "not-sent" | "not-applied" | "spec-errors";
  message: string;
  plain?: string;
}

export function plainAskFailure(failed: AskFailure, draftKept: boolean): string {
  const { reason, message, plain } = failed;
  const reply =
    reason === "no-model" || reason === "spec-errors"
      ? message
      : reason === "not-sent"
        ? `${message} ${NOT_CHANGED}`
        : reason === "not-applied"
          ? ["I could not make that change, so nothing was changed.", plain]
              .filter(Boolean)
              .join(" ")
          : NO_ANSWER;
  if (!draftKept) return reply;
  const kept = `${reply} ${DRAFT_KEPT}`;
  return reply === NO_ANSWER ? `${kept} You can try again.` : kept;
}

export const isUnanswered = (reply: string) =>
  reply.startsWith(NO_ANSWER) ||
  reply.endsWith(NOT_CHANGED) ||
  reply.endsWith(`${NOT_CHANGED} ${DRAFT_KEPT}`);

/** Where a problem is, as formatDiagnostic writes it: the file, its line, and in which text. */
const PLACE = String.raw`\S+:\d+:\d+(?: \([^)]*\))?\s+`;
const PROBLEM = new RegExp(`^${PLACE}(error|warning|note)\\s+(.*)$`);

/** One line of a refusal, in plain words; empty when it says nothing for the person. */
function line(text: string, asWritten: boolean): string {
  // "removeField would make smithable.yml invalid.": the problems that follow say why.
  if (/^(\w+ would make \S+ invalid|The new \S+ still has errors)\.$/.test(text)) return "";
  // The change is not at fault: what follows was wrong already.
  if (/^\S+ had errors before this change; fix them first\.$/.test(text))
    return "The app's description had a mistake before this change. Mend it under Code first:";
  // "smithable.yml:39:18  error  …" and its hint: the message alone.
  const problem = PROBLEM.exec(text);
  if (problem) return problem[1] === "error" ? (problem[2] ?? "") : "";
  const hint = /^\s+hint: (.*)$/.exec(text);
  if (hint) return hint[1] ?? "";
  // "addField: …": the operation's name.
  const plain = text.replace(/^[a-z]+[A-Z]\w*: /, "");
  const missing = /^"(\w+)" is missing\.$/.exec(plain);
  if (missing) return `Fill in “${humanize(missing[1] ?? "")}”.`;
  const name = /^(\w+) name "([^"]*)" must start with .*$/.exec(plain);
  if (name && !asWritten)
    return `“${name[2]}” cannot be the name of ${KINDS[name[1] ?? ""] ?? "this"}: use letters, digits and spaces, starting with a letter.`;
  const value = /^Choice value "([^"]*)" must start with .*$/.exec(plain);
  if (value)
    return `“${value[1]}” cannot be a choice: use letters, digits and spaces, starting with a letter.`;
  return plain;
}

/**
 * The tool's refusal as Builder shows it: core's plain words, or else its printed lines without the
 * files' terms. `asWritten`: the person wrote the name as the files have it, so the rule for writing
 * one is said as it is.
 */
export function plainRefusal({ output, plain }: Refused, asWritten = false): string {
  if (plain) return plain;
  // git.ts uncommittedRefusal: the files Git lists, never "commit or discard" (T1697).
  if (/^Commit or discard these changes first/.test(output)) {
    const files = output
      .split("\n")
      .slice(1)
      .map((l) => l.trim().replace(/^\S{1,2}\s+/, ""))
      .filter(Boolean);
    return `${files.join(", ")} changed outside Studio. This would take those edits along, so it waits until they are saved as a change or put back.`;
  }
  // The hint under a warning or a note goes with it. "do: …" is a command for the command line.
  let dropped = false;
  const lines = output
    .split("\n")
    .map((text) => {
      if (/^\s+do: smithable /.test(text) || (dropped && /^\s+hint: /.test(text))) return "";
      const severity = PROBLEM.exec(text)?.[1];
      dropped = severity === "warning" || severity === "note";
      return line(text, asWritten);
    })
    .filter((l) => l.trim());
  return lines.length ? [...new Set(lines)].join("\n") : output;
}
