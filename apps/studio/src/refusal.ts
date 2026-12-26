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

/**
 * One whole validator or operation message that names the files' terms, said for the owner with
 * what to do next; undefined for any other, or for one with more in it, so nothing is hidden.
 * `file` is the file the problem is in.
 */
export function ownerReason(message: string, file: string): string | undefined {
  const form =
    /^A contact form's model cannot link to other records \((\w+) has ([\w, ]+)\): visitors would have to choose among them\.$/.exec(
      message,
    );
  if (form) {
    const [, model = "", links = ""] = form;
    const fields = links
      .split(", ")
      .map((l) => `“${humanize(l)}”`)
      .join(" and ");
    return `The contact form cannot use “${humanize(model)}”: its field ${fields} links to another record, which a visitor would have to choose. Give the form its own kind of record, such as “Message” with a name, an email and a message.`;
  }
  const key = /^Unknown key "([^"]+)" in "([^"]+)"\.$/.exec(message);
  if (key && /smithable\.content/.test(file)) {
    // A nested path ("hero.settings") is said whole: its last part is no section.
    const path = (key[2] ?? "").split(".").map(humanize);
    const place = path.length > 1 ? `“${path.join(" › ")}”` : `The “${path[0]}” section`;
    return `${place} has no “${humanize(key[1] ?? "").toLowerCase()}” text. Quote the words you want changed, or change them under Content.`;
  }
  if (
    message ===
    "A section shows records, or is text, a calculator or custom, or of a kind: one of them."
  )
    return "A new section shows one thing only, such as records or a text. Ask for each as a section of its own.";
  return undefined;
}

/** Why the validator refused a change, from one of its errors: the owner's words, or its own with its hint. */
export function refusalReason({ message, hint, file }: Diagnostic): string {
  return ownerReason(message, file) ?? (hint ? `${message}\n${hint}` : message);
}

/** Smith's "nothing worked" answer: that nothing was changed, and why, without the operation's and the file's name. */
export function plainFailure(message: string): string {
  // propose.ts: the operation's name, its refusal, then the problems.
  const parts =
    /^No model found a change that applies\. (?:[a-z]+[A-Z]\w*: )?(?:\w+ would make (\S+) invalid\. )?(.*)$/s.exec(
      message,
    );
  if (!parts) return message;
  const reason = parts[2] ?? "";
  return `I could not make that change, so nothing was changed. ${ownerReason(reason, parts[1] ?? "") ?? reason}`.trim();
}

/** Where a problem is, as formatDiagnostic writes it: the file, its line, and in which text. */
const PLACE = String.raw`(\S+):\d+:\d+(?: \([^)]*\))?\s+`;
const PROBLEM = new RegExp(`^${PLACE}(error|warning|note)\\s+(.*)$`);

/** One line of a refusal, in plain words; empty when it says nothing for the person. */
function line(text: string, asWritten: boolean): string {
  // "removeField would make smithable.yml invalid.": the problems that follow say why.
  if (/^(\w+ would make \S+ invalid|The new \S+ still has errors)\.$/.test(text)) return "";
  // The change is not at fault: what follows was wrong already.
  if (/^\S+ had errors before this change; fix them first\.$/.test(text))
    return "The app's files had a mistake before this change. Mend it under Code first:";
  // "smithable.yml:39:18  error  …" and its hint: the message alone.
  const problem = PROBLEM.exec(text);
  if (problem) return problem[2] === "error" ? (problem[3] ?? "") : "";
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
 * The tool's refusal as Builder shows it. `asWritten`: the person wrote the name as the files have
 * it, so the rule for writing one is said as it is.
 */
export function plainRefusal(output: string, asWritten = false): string {
  // git.ts uncommittedRefusal: the files Git lists, never "commit or discard" (T1697).
  if (/^Commit or discard these changes first/.test(output)) {
    const files = output
      .split("\n")
      .slice(1)
      .map((l) => l.trim().replace(/^\S{1,2}\s+/, ""))
      .filter(Boolean);
    return `${files.join(", ")} changed outside Studio. This would take those edits along, so it waits until they are saved as a change or put back.`;
  }
  // The hint under a warning or a note goes with it, and so does the one under a reason said for
  // the owner, which carries its own next step. "do: …" is a command for the command line.
  let dropped = false;
  const lines = output
    .split("\n")
    .map((text) => {
      if (/^\s+do: smithable /.test(text) || (dropped && /^\s+hint: /.test(text))) return "";
      const [, file = "", severity, message = ""] = PROBLEM.exec(text) ?? [];
      const reason =
        severity === "error"
          ? ownerReason(message, file)
          : ownerReason(text.replace(/^\w+: /, ""), "");
      dropped = Boolean(reason) || severity === "warning" || severity === "note";
      return reason ?? line(text, asWritten);
    })
    .filter((l) => l.trim());
  return lines.length ? [...new Set(lines)].join("\n") : output;
}
