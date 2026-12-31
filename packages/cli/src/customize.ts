import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  customPageFromEdit,
  customPageSource,
  implementationIndex,
} from "@smithable/adapter-tanstack";
import { goBackFirst } from "./ask.js";
import { CUSTOM_CODE, withoutGone } from "./custom-code.js";
import { hashFile, readRecord } from "./generate.js";
import { changeRefusal, historyReady } from "./git.js";
import type { Io } from "./io.js";
import { type LockedOperation, runFilesChange, updateTold, withOperationMutation } from "./op.js";
import type { GoBack, OpFlags } from "./op-flags.js";
import type { FilesPlan } from "./op-plan.js";
import type { UpdateFirst } from "./runtime-preflight.js";
import { treeText } from "./secrets.js";
import { askSpec } from "./validate.js";

/**
 * `smithable customize page:<page>`: gives a page its own component in src/custom/pages/,
 * starting from the generated one, or from a hand edit of the generated route, which moves
 * there (ARCHITECTURE §6.5). The route stays generated. Recorded as the host operation
 * customizePage.
 */
export async function customize(
  dir: string,
  io: Io,
  target: string | undefined,
  via = "cli",
  update?: UpdateFirst,
  goBack?: GoBack,
): Promise<number> {
  const back = await goBackFirst(dir, io, goBack);
  if (back !== true) return back;
  return withOperationMutation(dir, io, (root, run) =>
    customizePage(
      root,
      io,
      target,
      { ...(via === "mcp" ? { mcp: true } : {}), ...updateTold(root, update) },
      run,
    ),
  );
}

/** customize under the project's lock, which Redo runs again with the undo it takes back. */
export async function customizePage(
  dir: string,
  io: Io,
  target: string | undefined,
  flags: Partial<OpFlags>,
  run: LockedOperation,
): Promise<number> {
  const pageId = /^page:([\w-]+)$/.exec(target ?? "")?.[1];
  if (!pageId) {
    io.err("customize needs a page, like: smithable customize page:customers\n");
    return 2;
  }
  // Asked before the update, which nothing refused may bring; the same is made again after it.
  const page = customized(dir, io, pageId);
  if (!page) return 1;
  const code = await runFilesChange(
    dir,
    io,
    {
      op: "customizePage",
      build: (root) =>
        customized(root, io, pageId)?.plan ?? `The page ${pageId} was not customized.`,
    },
    // The update refuses a hand edit, and this is the way out of that: the edited route waits for it.
    { yes: false, ...flags, moves: page.moves },
    run,
  );
  if (code === 0)
    io.out(
      `The page is now ${customPath(pageId)}, which is yours. The route keeps loading and access.\n`,
    );
  return code;
}

const customPath = (pageId: string) => `src/custom/pages/${pageId}.tsx`;

/** The change that gives a page its own file, and the hand-edited route whose edit moves there; none when refused, as said. */
function customized(
  dir: string,
  io: Io,
  pageId: string,
): { plan: FilesPlan; moves: string[] } | undefined {
  const { ir, auth, content, ux } = askSpec(dir, io);
  if (!ir || !auth) return undefined;
  const page = ir.pages.find((p) => p.id === pageId);
  if (!page) {
    io.err(`There is no page named "${pageId}".\n`);
    return undefined;
  }
  // The page made from the generated one: a list's or a dashboard's (A 155); other kinds have none yet.
  if (page.pattern.kind !== "crud" && page.pattern.kind !== "dashboard") {
    io.err(
      `Only a list or dashboard page can be customized this way ("${pageId}" is a ${page.pattern.kind} page).\n`,
    );
    return undefined;
  }
  const path = customPath(pageId);
  if (existsSync(join(dir, path))) {
    io.err(`${path} already exists: the page is customized. Edit that file.\n`);
    return undefined;
  }
  if (!historyReady(dir, io)) return undefined;
  const refused = changeRefusal(dir, "so this can be undone on its own");
  if (refused) {
    io.err(refused);
    return undefined;
  }

  // The list page's route file; if it was edited by hand, the edit is what moves.
  const routePath = implementationIndex(ir, auth)[`page:${pageId}`]?.files.find((f) =>
    f.path.endsWith("/index.tsx"),
  )?.path as string;
  const options = {
    smithableVersion: "",
    auth,
    ...(content ? { content } : {}),
    ...(ux ? { ux } : {}),
  };
  const recorded = readRecord(dir).files[routePath];
  const current = treeText(join(dir, routePath));
  const edited = recorded !== undefined && recorded !== hashFile(join(dir, routePath));
  let source: string;
  if (edited) {
    const moved = customPageFromEdit(ir, pageId, options, current);
    if (!moved.ok) {
      io.err(`${routePath} was edited by hand, and the edit cannot move: ${moved.reason}\n`);
      return undefined;
    }
    source = moved.source;
  } else {
    source = customPageSource(ir, pageId, options);
  }
  const description = `Customize page ${pageId}${edited ? " (moving the hand edit of its route)" : ""}`;
  return {
    moves: edited ? [routePath] : [],
    plan: {
      files: {},
      brings: [
        ...withoutGone(dir).map(({ data }) => ({ path: CUSTOM_CODE, bytes: Buffer.from(data) })),
        { path, bytes: Buffer.from(source), fresh: true },
      ],
      filesOnly: true,
      subject: `smithable: ${description}`,
      body: "",
      description,
      recorded: { op: "customizePage", args: { page: pageId } },
    },
  };
}
