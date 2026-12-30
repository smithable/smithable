import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  checkStyleRule,
  styleRuleHash,
  styleRuleId,
  withoutStyleRule,
  withStyleRule,
} from "@smithable/core";
import { goBackFirst } from "./ask.js";
import { changeRefusal, git, historyReady } from "./git.js";
import type { Io } from "./io.js";
import type { GoBack, Outcome } from "./op-flags.js";
import { projectCommand } from "./project-command.js";
import { projectRevision } from "./project-revision.js";
import { withProjectWrites } from "./project-writes.js";
import { treeText } from "./secrets.js";

export type StyleOptions = Pick<GoBack, "yes" | "cutOffApart"> & {
  /** The rule's hash the person approved (styleRuleHash); refused when the rule differs. */
  hash?: string;
  /** The source revision the preview showed (`smithable theme revision`); refused when it moved. */
  revision?: string;
  /** The request's words, kept in the checkpoint's description, never in the stylesheet. */
  words?: string;
  /** The Smithable-AI trailer's JSON when a model proposed the rule. */
  ai?: string;
  /** Told the change it made, by its id. */
  outcome?: Outcome;
};

const STYLES = join("src", "custom", "styles.css");

/**
 * `smithable style add '<rule>'` and `smithable style remove <id>` (docs/design/smith-style-rules.md):
 * a checked style rule written into, or taken out of, the marked block of src/custom/styles.css,
 * the file's other bytes untouched. One rule set, one checkpoint, one undo.
 */
export async function styleRules(
  dir: string,
  io: Io,
  args: string[],
  options: StyleOptions = {},
): Promise<number> {
  const [verb, target] = args;
  if ((verb !== "add" && verb !== "remove") || !target || args.length > 2) {
    io.err(
      "style needs add and a rule, or remove and its id, like: smithable style add '[data-part=\"title\"] { font-weight: bold }'\n",
    );
    return 2;
  }
  const back = await goBackFirst(dir, io, options);
  if (back !== true) return back;
  return projectCommand(dir, io, (root) => styleLocked(root, io, verb, target, options));
}

async function styleLocked(
  dir: string,
  io: Io,
  verb: "add" | "remove",
  target: string,
  options: StyleOptions,
): Promise<number> {
  let trailer = "";
  if (options.ai !== undefined) {
    try {
      JSON.parse(options.ai);
    } catch {
      io.err("--ai must be the Smithable-AI trailer's JSON.\n");
      return 2;
    }
    trailer = `Smithable-AI: ${options.ai.replace(/\s*\n\s*/g, " ")}\n`;
  }
  if (!historyReady(dir, io)) return 1;
  const refused = changeRefusal(dir, "so this can be undone on its own");
  if (refused) {
    io.err(refused);
    return 1;
  }
  if (options.revision !== undefined && options.revision !== projectRevision(dir)) {
    io.err("The app changed since the rule was previewed; preview it again before applying.\n");
    return 1;
  }
  const path = join(dir, STYLES);
  const before = existsSync(path) ? treeText(path) : "";
  let after: string;
  let description: string;
  if (verb === "add") {
    const checked = checkStyleRule(target);
    if (!checked.ok) {
      io.err(`The rule is refused at "${checked.part}": ${checked.reason}. Nothing was written.\n`);
      return 1;
    }
    if (options.hash !== undefined && options.hash !== styleRuleHash(checked.rule)) {
      io.err("The rule is not the one approved; preview it again before applying.\n");
      return 1;
    }
    const edit = withStyleRule(before, checked.rule);
    if (!edit.ok) {
      io.err(`${edit.reason}.\n`);
      return 1;
    }
    after = edit.text;
    const where = checked.where;
    const on =
      where.kind === "everywhere"
        ? "everywhere"
        : where.kind === "page"
          ? `on page ${where.page}`
          : `on page ${where.page}, section ${where.section}`;
    description = `Style rule ${styleRuleId(checked.rule)} ${on}`;
  } else {
    const edit = withoutStyleRule(before, target);
    if (!edit.ok) {
      io.err(`${edit.reason}.\n`);
      return 1;
    }
    after = edit.text;
    description = `Remove style rule ${target}`;
  }
  const words = options.words?.replace(/\s+/g, " ").trim();
  return withProjectWrites(dir, io, async (writes) => {
    writes.change([{ path, data: after, ...(existsSync(path) ? {} : { fresh: true }) }]);
    const commit = writes.commit(
      `smithable: ${description}\n\n${words ? `Asked: ${words}\n\n` : ""}Smithable-Snapshot: none\n${trailer}`,
    );
    if (!commit.ok) {
      io.err(`Could not checkpoint the style rule: ${commit.out}\n`);
      return 1;
    }
    if (options.outcome) options.outcome.change = git(dir, ["rev-parse", "HEAD"]).out;
    io.out(`${description}, in ${STYLES}. Undo with: smithable undo\n`);
    return 0;
  });
}
