// Asked once, before a command starts (cli.ts): is the folder it is told a project? A command
// that needs one must not find out halfway, with a stack trace or a Git history started.
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { findOperation } from "@smithable/core";
import { COMMANDS, strayThemeWord } from "./help.js";
import { isDirectory } from "./validate.js";

/** The commands that need a project, by the file that shows the folder is one. */
export const NEEDS = {
  "smithable.yml": [
    "android",
    "apply-version",
    "ask",
    "card",
    "code",
    "context",
    "customize",
    "detach",
    "generate",
    "import",
    "inspect",
    "mcp",
    "op",
    "own",
    "preview",
    "record-kinds",
    "redo",
    "report",
    "review-assets",
    "run",
    "static",
    "studio",
    "style",
    "teach",
    "theme",
    "timers",
    "translate",
    "undo",
    "update",
    "upgrade",
    "verify",
  ],
  // These read no spec: they also serve an app that was detached (detach.ts).
  "package.json": ["backup", "build", "deploy", "restore", "security", "test"],
};

type Values = Record<string, unknown>;

/** Whether a command in the lists, as it was called, does without a project after all. */
function doesWithout(command: string, args: string[], values: Values): boolean {
  // `op` alone lists the operations, and a wrong name is answered as one.
  if (command === "op") return !args[0] || !findOperation(args[0], []);
  // The lab makes an app of its own to show.
  // A word that is no theme command is answered as one, wherever it is typed.
  if (command === "theme") return args[0] === "lab" || strayThemeWord(args[0], values.from);
  // Whether reports are offered is the person's setting, not the project's.
  if (command === "report") return (values.never || values.ask) === true && !values.send;
  // The stream needs the app's data folder alone (--data), and says when there is none.
  return command === "backup" && values.continuous === true;
}

/** The one line that says there is no project where `command` was told to look, or undefined. */
export function noProject(command: string, args: string[], values: Values): string | undefined {
  const file = (Object.keys(NEEDS) as (keyof typeof NEEDS)[]).find((f) =>
    NEEDS[f].includes(command),
  );
  if (!file || doesWithout(command, args, values)) return undefined;
  const about = COMMANDS.find((c) => c.name === command);
  // --dir where the command has it, else the path it takes as a word, else the current folder.
  const named = about?.options?.includes("dir") ? values.dir : undefined;
  const word = about?.usage.includes("[dir]") || command === "verify" ? args[0] : undefined;
  return notAProject(String(named ?? word ?? "."), file);
}

/** The same line for a folder a command was given, by the file that would show it is a project. */
export function notAProject(dir: string, file: keyof typeof NEEDS): string | undefined {
  if (existsSync(join(dir, file))) return undefined;
  // Those that read the spec take its file for the folder too.
  if (file === "smithable.yml" && existsSync(dir) && !isDirectory(dir)) return undefined;
  const why = existsSync(dir) ? `there is no ${file} in it` : "there is no such folder";
  return `${resolve(dir)} is not a Smithable project: ${why}. Run this in a project's folder, or make a project with smithable new my-app.\n`;
}
