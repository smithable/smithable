// `smithable own`: the owner of a project takes one file of its custom code outside the approved
// surface, knowingly, and can give it back (docs/design/custom-code-surface.md §5). A command for a
// person: no operation, no model and no MCP client is offered it.
import { lstatSync } from "node:fs";
import { join, posix } from "node:path";
import { confirm, goBackFirst } from "./ask.js";
import {
  CUSTOM_CODE,
  customCodeText,
  customNew,
  customOutside,
  mayBeOwn,
  outsideLines,
  ownFiles,
} from "./custom-code.js";
import { changeRefusal, historyReady } from "./git.js";
import type { Io } from "./io.js";
import { projectCommand } from "./project-command.js";
import { withProjectWrites } from "./project-writes.js";
import { loadSpec } from "./validate.js";

const MEANS =
  "This file may use the database directly. Its access rules are then yours to keep, and an update of Smithable may break it. Smith does not write in it, nor start to use it from another file.\n";

/** False too where it cannot be looked at, as under a file: that path is refused as any other. */
function nothingAt(path: string): boolean {
  try {
    return !lstatSync(path, { throwIfNoEntry: false });
  } catch {
    return false;
  }
}

export async function own(
  dir: string,
  io: Io,
  target: string | undefined,
  { back = false, yes = false }: { back?: boolean; yes?: boolean } = {},
): Promise<number> {
  if (!target) {
    io.err("own needs a file, like: smithable own src/custom/actions/merge.ts\n");
    return 2;
  }
  const path = posix.normalize(target.replaceAll("\\", "/"));
  /** Why it cannot be done or need not be, with the exit code; undefined to go on. */
  const settled = (at: string): number | undefined => {
    const is = ownFiles(at).includes(path);
    if (back ? !is : is) {
      io.out(`${path} is ${back ? "not" : "already"} your own file. Nothing was changed.\n`);
      return 0;
    }
    if (back || mayBeOwn(at, path)) return undefined;
    // Only where there is nothing at all: a dangling link is told what a file of yours is.
    if (path.startsWith("src/custom/") && nothingAt(join(at, path))) {
      io.err(`There is no file ${path}.\n`);
      return 1;
    }
    io.err(
      `${path} cannot be your own file: that is a file of code in src/custom/, named from the project's folder, not a link, and not src/custom/auth.ts, which is not held to the approved surface.\n`,
    );
    return 1;
  };
  const before = settled(dir);
  if (before !== undefined) return before;
  if (!back) {
    // Asked before the project is held, so that nothing waits for the answer.
    io.out(MEANS);
    const confirmed = await confirm(io, `Make ${path} your own file?`, yes);
    if (confirmed !== true) return confirmed;
  }
  const gone = await goBackFirst(dir, io, { yes });
  if (gone !== true) return gone;
  return projectCommand(dir, io, async (root) => {
    const now = settled(root);
    if (now !== undefined) return now;
    const { ir, auth, content, ux } = loadSpec(root, { out: () => {}, err: () => {} });
    if (!ir || !auth) {
      io.err("The spec has errors. Run smithable validate.\n");
      return 1;
    }
    const loaded = { ir, auth, content, ux };
    if (!historyReady(root, io)) return 1;
    const refused = changeRefusal(root, "so this can be undone on its own");
    if (refused) {
      io.err(refused);
      return 1;
    }
    const files = ownFiles(root).filter((f) => f !== path);
    return withProjectWrites(root, io, async (writes) => {
      writes.change([
        {
          path: join(root, CUSTOM_CODE),
          data: customCodeText(root, customOutside(root, loaded), back ? files : [...files, path]),
        },
      ]);
      const says = back
        ? `Hold ${path} to the approved surface again`
        : `Make ${path} the owner's own file`;
      const commit = writes.commit(`smithable: ${says}\n\nSmithable-Snapshot: none\n`);
      if (!commit.ok) {
        io.err(`Could not commit: ${commit.out}\n`);
        return 1;
      }
      io.out(`${says}. Undo with: smithable undo\n`);
      const left = back ? (customNew(root, loaded) ?? []).filter(({ file }) => file === path) : [];
      if (left.length)
        io.out(
          `It uses what custom code may not, which stops publishing until it is put right:\n${outsideLines(
            left,
          )
            .map((l) => `  ${l}\n`)
            .join("")}`,
        );
      return 0;
    });
  });
}
