import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { applyOperations } from "@smithable/core";
import type { Io } from "./io.js";
import { placeStyle } from "./picture-style.js";
import type { Fetch } from "./pictures.js";
import type { WebsiteContext } from "./website-generation.js";

/** Where `smithable content` keeps what it picked, beside the drafted files (T2340). */
export const DRAFT_DIR = join(".smithable", "content");

export interface ContentDraft {
  version: 1;
  /** Made from a description (its missing pictures are dropped at the build, as `new` does). */
  described: boolean;
  /** Each slot the library filled: the hero, the mark, a model's records; and why. */
  picks: { slot: string; file: string; alt: string; why: string[] }[];
  /** What no picture fitted. */
  misses: { hero: boolean; logo: boolean; models: string[] };
  /** Whether the library was looked in at all (not offline, not SMITHABLE_NO_PICTURES). */
  looked: boolean;
  /** As `new` was asked: sample records and a seeded database, or none. */
  sampleData: boolean;
  /**
   * From a site: what its build checks the generated files against (its people, replaced). It
   * stays on this machine, in this folder, and goes with it at the build.
   */
  website?: WebsiteContext;
}

const esc = (text: string) =>
  text.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string,
  );

/** draft.json and preview.html: every slot's picture and why, the misses, the sample records. */
/** The slots the library had no good picture for, in words. */
export const missedSlots = (draft: ContentDraft): string[] => [
  ...(draft.misses.hero ? ["the hero"] : []),
  ...(draft.misses.logo ? ["the mark"] : []),
  ...draft.misses.models.map((m) => `${m}'s records`),
];

export function writeDraft(dir: string, draft: ContentDraft): string {
  const out = join(dir, DRAFT_DIR);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "draft.json"), `${JSON.stringify(draft, null, 2)}\n`);
  const samples = existsSync(join(dir, "samples"))
    ? readdirSync(join(dir, "samples"))
        .filter((f) => f.endsWith(".yml"))
        .sort()
    : [];
  const missed = missedSlots(draft);
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Content draft</title>
<style>body{font:15px system-ui;margin:2rem;max-width:60rem}figure{display:inline-block;margin:0 1rem 1rem 0;width:14rem;vertical-align:top}img{width:100%;border-radius:6px}figcaption{font-size:13px}pre{background:#f4f4f4;padding:1rem;overflow:auto}</style></head><body>
<h1>Content draft</h1>
<p>Nothing is built yet. Change the files, restyle with <code>smithable content --restyle STYLE</code>, then build with <code>smithable new --from-draft .</code></p>
<h2>Pictures</h2>
${draft.picks
  .map(
    (p) =>
      `<figure><img src="../../public/images/${esc(p.file)}" alt="${esc(p.alt)}"><figcaption><b>${esc(p.slot)}</b>: ${esc(p.file)}<br>why: ${esc(p.why.join(", ") || "the closest fit")}</figcaption></figure>`,
  )
  .join("\n")}
<p>${!draft.looked ? "The picture library was not looked in (offline, or SMITHABLE_NO_PICTURES)." : missed.length ? `Nothing fitted: ${esc(missed.join(", "))}.` : "Every slot has a picture."}</p>
<h2>Sample records</h2>
${samples.map((f) => `<h3>${esc(f)}</h3><pre>${esc(readFileSync(join(dir, "samples", f), "utf8"))}</pre>`).join("\n")}
</body></html>
`;
  writeFileSync(join(out, "preview.html"), html);
  return join(out, "preview.html");
}

/** The draft a folder holds, or why there is none. */
export function readDraft(dir: string): ContentDraft | string {
  const path = join(dir, DRAFT_DIR, "draft.json");
  if (!existsSync(path)) return `${dir} holds no content draft: make one with smithable content.`;
  const draft = JSON.parse(readFileSync(path, "utf8")) as ContentDraft;
  return draft.version === 1 ? draft : "The content draft is of an unknown version.";
}

/** The draft's own folder goes at the build, so the project is the same as `new` makes it. */
/** Move the draft beside the project, out of it: restore() puts it back, drop() removes it. */
export function stashDraft(dir: string) {
  const at = join(dir, DRAFT_DIR);
  // A folder of its own, made new each time, so nothing else is touched: beside the project, or
  // in the system's temporary folder when the project's parent cannot be written (copied there,
  // as a rename cannot cross disks).
  let own: string;
  try {
    own = mkdtempSync(`${resolve(dir)}.content-draft-`);
  } catch {
    own = mkdtempSync(join(tmpdir(), "smithable-content-draft-"));
  }
  // A temporary folder inside the project would go into its first commit, people map and all.
  // Real paths, so a link cannot hide it; ".." only as a whole first step, so "..cache" is inside.
  const inside = relative(realpathSync(dir), realpathSync(own));
  if (inside && inside.split(sep)[0] !== ".." && !isAbsolute(inside)) {
    rmSync(own, { recursive: true, force: true });
    throw new Error(`The draft cannot be set aside in ${own}: it is inside the project.`);
  }
  const aside = join(own, "content");
  const move = (from: string, to: string) => {
    try {
      renameSync(from, to);
    } catch {
      try {
        cpSync(from, to, { recursive: true });
      } catch (error) {
        // Half a copy holds part of a site's people map: it goes, and the draft stays where it was.
        rmSync(to, { recursive: true, force: true });
        throw error;
      }
      try {
        rmSync(from, { recursive: true, force: true });
      } catch (error) {
        // The copy may be the only whole draft now: it stays, and the message says where.
        throw Object.assign(
          new Error(`The draft is copied to ${to}, but ${from} could not be removed: ${error}`),
          { kept: to },
        );
      }
    }
  };
  try {
    move(at, aside);
  } catch (error) {
    if (!(error as { kept?: string }).kept) rmSync(own, { recursive: true, force: true });
    throw error;
  }
  return {
    restore: () => {
      move(aside, at);
      rmSync(own, { recursive: true, force: true });
    },
    drop: () => rmSync(own, { recursive: true, force: true }),
  };
}

export const dropDraft = (dir: string) =>
  rmSync(join(dir, ".smithable", "content"), { recursive: true, force: true });

/**
 * `smithable content --restyle STYLE [dir]`: the draft's library pictures in another style,
 * through the operation (the ux key) and the library's own files; no model, nothing committed.
 */
export async function restyleDraft(
  dir: string,
  style: string,
  io: Io,
  fetchFn: Fetch = fetch,
): Promise<number> {
  const draft = readDraft(dir);
  if (typeof draft === "string") {
    io.err(`${draft}\n`);
    return 1;
  }
  const read = (file: string) =>
    existsSync(join(dir, file)) ? readFileSync(join(dir, file), "utf8") : undefined;
  const result = applyOperations(
    {
      spec: read("smithable.yml") ?? "",
      auth: read("smithable.auth.yml"),
      content: read("smithable.content.yml"),
      ux: read("smithable.ux.yml"),
    },
    [{ op: "setPictureStyle", args: { style } }],
  );
  if (!result.ok) {
    io.err(`${result.message}\n`);
    return 1;
  }
  const placed = await placeStyle(dir, style, fetchFn);
  if (typeof placed === "string") {
    io.err(`${placed}\n`);
    return 1;
  }
  if (result.files.ux !== undefined) writeFileSync(join(dir, "smithable.ux.yml"), result.files.ux);
  for (const file of placed.files) {
    mkdirSync(dirname(join(dir, file.path)), { recursive: true });
    writeFileSync(join(dir, file.path), file.bytes);
  }
  for (const file of placed.texts)
    if (file.text) writeFileSync(join(dir, file.path), file.text);
    else rmSync(join(dir, file.path), { force: true });
  const preview = writeDraft(dir, draft);
  io.out(`Pictures in the ${style} style: ${placed.files.length}. See ${preview}\n`);
  return 0;
}
