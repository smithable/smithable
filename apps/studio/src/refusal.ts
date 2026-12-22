// A refused change in Builder's words: what the files say (a file's line and column, an
// operation's name, the rule for writing a name) is for Code mode and the command line.
import { humanize } from "@smithable/core";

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
 * A validator's or an operation's reason that names the files' terms, said for the owner with
 * what to do next; undefined for any other. `file` is where the problem is, when the text does
 * not say.
 */
export function ownerReason(text: string, file = text): string | undefined {
  const form = /A contact form's model cannot link to other records \((\w+) has ([\w, ]+)\)/.exec(
    text,
  );
  if (form) {
    const [, model = "", links = ""] = form;
    const to = links
      .split(", ")
      .map((l) => `“${humanize(l)}”`)
      .join(" and ");
    return `The contact form cannot use “${humanize(model)}”: it is linked to ${to}, which a visitor would have to choose. Give the form its own kind of record, such as “Message” with a name, an email and a message.`;
  }
  const key = /Unknown key "(\w+)" in "([\w.]+)"/.exec(text);
  if (key && /smithable\.content/.test(file))
    return `The “${humanize(key[2]?.split(".").at(-1) ?? "")}” section has no “${humanize(key[1] ?? "").toLowerCase()}” text. Quote the words you want changed, or change them under Content.`;
  if (/A section shows records, or is text/.test(text))
    return "A new section shows one thing only: your records, a text or a calculator. Ask for one at a time.";
  return undefined;
}

/** Smith's "nothing worked" answer, in plain words when the reason is one known here. */
export function plainFailure(message: string): string {
  const reason = ownerReason(message);
  return reason ? `I could not make that change, so nothing was changed. ${reason}` : message;
}

/** One line of a refusal, in plain words; empty when it says nothing for the person. */
function line(text: string): string {
  // "removeField would make smithable.yml invalid.": the problems that follow say why.
  if (/^\w+ would make \S+ invalid\.$/.test(text)) return "";
  // "smithable.yml:39:18  error  …" and its hint: the message alone.
  const diagnostic = /^\S+:\d+:\d+\s+(error|warning|info)\s+(.*)$/.exec(text);
  if (diagnostic) return diagnostic[1] === "error" ? (diagnostic[2] ?? "") : "";
  const hint = /^\s+hint: (.*)$/.exec(text);
  if (hint) return hint[1] ?? "";
  // "addField: …": the operation's name.
  const plain = text.replace(/^[a-z]+[A-Z]\w*: /, "");
  const missing = /^"(\w+)" is missing\.$/.exec(plain);
  if (missing) return `Fill in “${humanize(missing[1] ?? "")}”.`;
  const name = /^(\w+) name "([^"]*)" must start with .*$/.exec(plain);
  if (name)
    return `“${name[2]}” cannot be the name of ${KINDS[name[1] ?? ""] ?? "this"}: use letters, digits and spaces, starting with a letter.`;
  const value = /^Choice value "([^"]*)" must start with .*$/.exec(plain);
  if (value)
    return `“${value[1]}” cannot be a choice: use letters, digits and spaces, starting with a letter.`;
  return plain;
}

/** The tool's refusal as Builder shows it. */
export function plainRefusal(output: string): string {
  // git.ts uncommittedRefusal: the files Git lists, never "commit or discard" (T1697).
  if (/^Commit or discard these changes first/.test(output)) {
    const files = output
      .split("\n")
      .slice(1)
      .map((l) => l.trim().replace(/^\S{1,2}\s+/, ""))
      .filter(Boolean);
    return `${files.join(", ")} changed outside Studio. This would take those edits along, so it waits until they are saved as a change or put back.`;
  }
  // A reason said for the owner carries its own next step, so the hint under it goes.
  let said = false;
  const lines = output
    .split("\n")
    .map((text) => {
      if (said && /^\s+hint: /.test(text)) return "";
      const reason = ownerReason(text, output);
      said = Boolean(reason);
      return reason ?? line(text);
    })
    .filter((l) => l.trim());
  return lines.length ? [...new Set(lines)].join("\n") : output;
}
