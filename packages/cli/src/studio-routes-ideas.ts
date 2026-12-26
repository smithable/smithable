import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  IDEAS,
  type Idea,
  type IdeaEvent,
  type IdeaId,
  type IdeaMemory,
  ideaDue,
  ideaMemory,
  ideas,
  rememberIdea,
  unaskedIdeas,
} from "@smithable/index";
import { readBeta } from "./beta.js";
import { projectFiles } from "./op-files.js";
import { treeText } from "./secrets.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { writeTreeFile } from "./tree-files.js";
import { loadSpec } from "./validate.js";

/** Which ideas the app has met, in Studio's own state beside the project: sent nowhere. */
const KEPT = "data/.smithable/ideas.json";

function readMemory(dir: string): IdeaMemory {
  try {
    return ideaMemory(JSON.parse(treeText(join(dir, KEPT))));
  } catch {
    return ideaMemory(undefined);
  }
}

export function rememberIdeaIn(dir: string, event: IdeaEvent, now = new Date()): void {
  // Never the folder again of a project that was moved, or that is being replaced.
  if (!existsSync(join(dir, "smithable.yml"))) return;
  const memory = readMemory(dir);
  const next = rememberIdea(memory, event, now);
  if (JSON.stringify(next) !== JSON.stringify(memory))
    writeTreeFile(join(dir, KEPT), `${JSON.stringify(next, null, 2)}\n`);
}

/** The first of `wanted` that fits the app as it is; "errors" when its files have some. */
function firstIdea(dir: string, wanted: IdeaId[]): Idea | "errors" | undefined {
  const { ir, auth, content, plugins } = loadSpec(dir, { out: () => {}, err: () => {} });
  if (!ir || !auth) return "errors";
  const files = projectFiles(dir, plugins ?? []);
  // The rules keep to their own order; what was put away comes last because it is asked for last.
  for (const id of wanted) {
    const [idea] = ideas(files, ir, auth, content, [id]);
    if (idea) return idea;
  }
  return undefined;
}

/**
 * Smith's ideas for the app (POST /api/ideas): one the owner asks for, one that comes unasked when
 * its time has come, one shown again as the app is now, and what became of it. True when it
 * answered. Nothing is changed in the app here: an idea is added as any change, by /api/op.
 */
export async function ideaRoutes(ctx: StudioContext, x: Exchange): Promise<boolean> {
  const { req, url, json, body } = x;
  if (req.method !== "POST" || url.pathname !== "/api/ideas") return false;
  const { dir } = ctx;
  const asked = await body();
  const id = IDEAS.find((known) => known === asked.id);
  // A guest of a sandbox is not the app's owner.
  if (readBeta(dir)?.until) return json({ none: "guest" });
  switch (asked.do) {
    case "ask": {
      rememberIdeaIn(dir, { did: "asked" });
      const { passed } = readMemory(dir);
      const seen = Array.isArray(asked.seen) ? asked.seen : [];
      const left = IDEAS.filter((i) => !seen.includes(i));
      const idea = firstIdea(dir, [
        ...left.filter((i) => !passed.includes(i)),
        ...left.filter((i) => passed.includes(i)),
      ]);
      if (idea === "errors") return json({ none: "errors" });
      if (!idea) return json({ none: "no more" });
      return json({ idea, ...(passed.includes(idea.id) ? { passed: true } : {}) });
    }
    case "offer": {
      const memory = readMemory(dir);
      const idea = ideaDue(memory, new Date()) ? firstIdea(dir, unaskedIdeas(memory)) : undefined;
      return json(idea && idea !== "errors" ? { idea } : { none: "not now" });
    }
    // The app may have changed since it was offered: what it does is worked out again.
    case "show": {
      const idea = id && firstIdea(dir, [id]);
      return json(idea && idea !== "errors" ? { idea } : { none: idea ?? "has it" });
    }
    case "offered":
    case "added":
    case "passed":
      if (!id) break;
      rememberIdeaIn(dir, { did: asked.do, id });
      return json({ ok: true });
  }
  return json({ ok: false, output: "Ask, offer, show, offered, added or passed." }, 400);
}
