import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Diagnostic, EDITABLE_FILES, type OperationArgs, sameContent } from "@smithable/core";
import { during } from "./change-timing.js";
import { readFilm, sizeProblems } from "./film-check.js";
import { git } from "./git.js";
import { hostRecord } from "./media-cache.js";
import { BATCH_STEPS, type Outcome, runOperation } from "./op.js";
import type { AskedApart, OpFlags } from "./op-flags.js";
import { libraryVersion, linkedRecordPath } from "./picture-style.js";
import { projectRevision } from "./project-revision.js";
import { traceIdOf } from "./report.js";
import { studioToken } from "./secrets.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import {
  inkWashVersionRefusal,
  opRefusal,
  projectRefusal,
  setupRefusal,
} from "./studio-op-checks.js";
import { pictureHashes, pinnedPictureVersion } from "./studio-picture-styles.js";

/** Look writes whose exact change and source revision are returned to their editor. */
export const TRY_ONS = [
  "setTheme",
  "resetThemeOverride",
  "setPictureStyle",
  "setAiBadge",
  "setSiteHeader",
  "setBuiltWith",
  // Look's menu and added themes (T4298): written at once, undone by Cancel with the rest.
  "setMenuLayout",
  "setChrome",
  "setMenuActive",
  // The menu's placement and background (T4299).
  "setMenuPlacement",
  "setMenuTone",
  "addTheme",
  // The app's background (T4163).
  "setAppLook",
  "setSectionLook",
  "setSectionPicture",
  "setSectionFilm",
  // The look editor's Apply, when it was opened from Look's Customize (T1195, T4161).
  "applyTheme",
  "removeLookOverride",
];

/**
 * An editSpec of a whole file whose text says the same as the file (formatting, whitespace or
 * comments apart): formatting is never a change (docs/design/studio-v3.md §7), so the daemon
 * answers as if done and writes nothing; the formatted text reaches the file with the next edit.
 */
/**
 * Whether the bytes begin as a file of the extension's kind does (webp, avif, jpeg, png): its
 * header, not its name. An AVIF may name itself mif1 first and avif among its other brands.
 */
export function pictureBytes(bytes: Uint8Array, ext: string): boolean {
  if (bytes.byteLength < 16) return false;
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (ext === "webp") return ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP";
  if (ext === "png") return ascii(0, 8) === "\x89PNG\r\n\x1a\n";
  if (ext === "jpg" || ext === "jpeg")
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (ext !== "avif" || ascii(4, 8) !== "ftyp") return false;
  // The ftyp box: its length, the major brand at 8, the minor version at 12, other brands from 16.
  const box = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
  if (box < 16 || box > bytes.byteLength || box % 4) return false;
  const brands = [8, ...Array.from({ length: (box - 16) / 4 }, (_, k) => 16 + 4 * k)];
  return brands.some((at) => /^avi[fs]$/.test(ascii(at, at + 4)));
}

/**
 * Why a picture a change brings is refused, or undefined. The Look tab's logo brings one, and a
 * section's picture (setSectionPicture): under public/images/, at most 2 MB. The logo has no
 * smaller copies, so a file written over one with the same name never leaves another picture's
 * widths pointing at the old picture. A section's picture is a new file, named as its src, never
 * one that is there (a library picture with its record, or another section's), and a picture file
 * by its bytes, not only by its name. A hero's film (setSectionFilm) is a new MP4 named as its
 * src, read against section-film.md §2 as `smithable validate` reads it, each broken rule named.
 */
export function pictureRefusal(
  operation: string,
  path: unknown,
  bytes: Uint8Array | undefined,
  args: Record<string, unknown> = {},
  there: (path: string) => boolean = () => false,
): string | undefined {
  if (operation === "setSectionPicture") {
    if (
      typeof path !== "string" ||
      !/^public\/images\/[\w-][\w.-]*\.(webp|avif|jpe?g|png)$/.test(path) ||
      path !== `public/${String(args.src)}` ||
      !bytes ||
      bytes.byteLength > 2 * 1024 * 1024 ||
      !pictureBytes(bytes, path.slice(path.lastIndexOf(".") + 1))
    )
      return "A picture must be a webp, avif, jpg or png file of at most 2 MB.";
    if (there(path)) return `${path} is already there: a new picture gets a name of its own.`;
    return undefined;
  }
  if (operation === "setSectionFilm") {
    if (
      typeof path !== "string" ||
      !/^public\/images\/[\w-][\w.-]*\.mp4$/.test(path) ||
      path !== `public/${String(args.src)}` ||
      !bytes
    )
      return "A film must be an MP4 file.";
    if (bytes.byteLength > 50_000_000) return sizeProblems(bytes.byteLength).join(" ");
    const { problems } = readFilm(bytes);
    if (problems.length) return problems.join(" ");
    if (there(path)) return `${path} is already there: a new film gets a name of its own.`;
    return undefined;
  }
  if (operation !== "setLogo")
    return "Only the logo, a section's picture and a hero's film are uploaded with a change.";
  if (
    typeof path !== "string" ||
    !/^public\/images\/[\w-][\w.-]*\.(webp|avif|jpe?g|png|svg)$/.test(path) ||
    !bytes ||
    bytes.byteLength === 0 ||
    bytes.byteLength > 2 * 1024 * 1024
  )
    return "A picture must be a webp, avif, jpg, png or svg file of at most 2 MB.";
  return undefined;
}

export function unchangedEdit(dir: string, name: string, args: Record<string, unknown>): boolean {
  if (name !== "editSpec" || typeof args.text !== "string" || args.path) return false;
  const file = typeof args.file === "string" ? args.file : "smithable.yml";
  if (!(file in EDITABLE_FILES)) return false;
  const path = join(dir, file);
  return existsSync(path) && sameContent(readFileSync(path, "utf8"), args.text);
}

/**
 * An SVG without obvious scripts, objects, handlers or script links. Each pass may bring a new one
 * together from the pieces around what it took out, so it runs until nothing changes; one still
 * changing after ten passes is refused (undefined). Full defence is the sandbox every server sends
 * with a picture.
 */
export function cleanSvg(text: string): string | undefined {
  let rounds = 0;
  let before: string;
  do {
    if (++rounds > 10) return undefined;
    before = text;
    let previous: string;
    let passes = 0;
    do {
      if (++passes > 10) return undefined;
      previous = text;
      text = text.replace(
        /<(script|foreignObject|iframe|object|embed|animate|set|handler)[\s\S]*?(<\/\1>|\/>|>)/gi,
        "",
      );
    } while (text !== previous);
    passes = 0;
    do {
      if (++passes > 10) return undefined;
      previous = text;
      text = text.replace(/\bon[a-z]+\s*=\s*(?:'[^']*'|"[^"]*"|[^\s>]+)/gi, "");
    } while (text !== previous);
    passes = 0;
    do {
      if (++passes > 10) return undefined;
      previous = text;
      text = text.replace(
        /(?:href|xlink:href)\s*=\s*['"]?(?:&#[xX]?[0-9a-fA-F]+;|javascript:|data:text\/html)[^'">\s]*/gi,
        "",
      );
    } while (text !== previous);
  } while (text !== before);
  return text;
}

/** A change through the operation layer (POST /api/op), after its checks. True when it answered. */
export async function opRoute(ctx: StudioContext, x: Exchange): Promise<boolean> {
  const { req, url, json, body } = x;
  const { dir, installed, capture, changed, restored, timeChange, mediaSource, offerReport } = ctx;
  if (req.method === "POST" && url.pathname === "/api/op") {
    // The look editor's Apply brings its envelope beside the arguments: the project it opened,
    // the source revision its draft was opened on and its request id (OpFlags).
    const asks = await body();
    const { setup } = asks;
    const notSetup =
      setup === undefined ? undefined : setupRefusal(asks, req.headers, studioToken());
    if (notSetup) return json({ ok: false, output: notSetup.output }, notSetup.status);
    const { name, args } = (setup ?? asks) as { name?: unknown; args?: unknown };
    const {
      confirm,
      confirmationDigest,
      file,
      lookProject: expectedLookProject,
      expectedRevision,
      requestId,
      pictureOffer,
      inkWashOffer,
    } = asks;
    const openedProject = ctx.lookProject;
    const timing = timeChange(String(name));
    const op = {
      name,
      args,
      lookProject: expectedLookProject,
      expectedRevision,
      pictureOffer,
      inkWashOffer,
    };
    const early = projectRefusal(op, ctx.lookProject);
    if (early) return json({ ok: false, output: early.output }, early.status);
    const pageChoices = String(name) === "applyPageChoices";
    if (
      pageChoices &&
      (expectedLookProject !== openedProject ||
        typeof expectedRevision !== "string" ||
        !/^[a-f0-9]{64}$/.test(expectedRevision))
    )
      return json(
        { ok: false, output: "Page choices need the project and revision you saw." },
        400,
      );
    // A stored file's sizes or film record are the service's, never the caller's
    // (media-storage.md §2, §7): read here, and given as the host's.
    let filled = false;
    // A batch's steps each, so a list that places stored files gets their records too.
    const listed = args as { operations?: { op?: unknown; args?: unknown }[] } | undefined;
    const steps =
      (name === "batch" || pageChoices) && Array.isArray(listed?.operations)
        ? listed.operations
        : [{ op: name, args }];
    // Over the cap, refused below before any step is looked up.
    try {
      if (steps.length <= BATCH_STEPS)
        for (const step of steps)
          if (await hostRecord(String(step?.op), step?.args, mediaSource)) filled = true;
    } catch {
      return json(
        { ok: false, output: "The photo library could not be reached. Try again in a moment." },
        503,
      );
    }
    const offeredPictures =
      typeof pictureOffer === "string" ? ctx.pictureOffers.get(pictureOffer) : undefined;
    const preparedInkWash =
      typeof inkWashOffer === "string"
        ? ctx.inkWash.read(dir, ctx.lookProject, inkWashOffer)
        : undefined;
    const offerRefused = opRefusal(op, {
      lookProject: ctx.lookProject,
      offeredPictures,
      preparedInkWash,
      now: Date.now(),
    });
    if (offerRefused) return json({ ok: false, output: offerRefused.output }, offerRefused.status);
    // An Ink wash offer holds only for the library version it was prepared on.
    if (preparedInkWash) {
      // The project as it is once the library answered: it may have been replaced meanwhile.
      const version = await libraryVersion(fetch);
      const late = inkWashVersionRefusal(op, ctx.lookProject, preparedInkWash, version);
      if (late?.clearOffer && typeof inkWashOffer === "string") ctx.inkWash.clear(inkWashOffer);
      if (late) return json({ ok: false, output: late.output }, late.status);
    }
    const given = file as { path?: unknown; data?: unknown } | undefined;
    let bytes = typeof given?.data === "string" ? Buffer.from(given.data, "base64") : undefined;
    const there = (path: string) =>
      linkedRecordPath(dir) !== undefined ||
      lstatSync(join(dir, path), { throwIfNoEntry: false }) !== undefined;
    const files: NonNullable<OpFlags["files"]> = [];
    // New pictures travel beside the operations. Only the paths those operations name
    // are accepted, and only the paths (never the bytes) go into the operation log.
    if (pageChoices && asks.files !== undefined) {
      if (
        !Array.isArray(asks.files) ||
        asks.files.length > BATCH_STEPS ||
        steps.length > BATCH_STEPS
      )
        return json({ ok: false, output: "Give a list of the page's picture files." }, 400);
      for (const upload of asks.files) {
        const path = upload?.path;
        const picture = steps.find(
          (step) =>
            step?.op === "setSectionPicture" &&
            typeof path === "string" &&
            typeof (step.args as OperationArgs)?.src === "string" &&
            path === `public/${(step.args as OperationArgs).src}`,
        );
        if (!picture || typeof upload?.data !== "string" || files.some((f) => f.path === path))
          return json({ ok: false, output: "Give each new picture once, with its section." }, 400);
        const bytes = Buffer.from(upload.data, "base64");
        const refusal = pictureRefusal(
          "setSectionPicture",
          path,
          bytes,
          picture.args as OperationArgs,
          there,
        );
        if (refusal) return json({ ok: false, output: refusal }, 400);
        files.push({ path, bytes, fresh: true });
      }
    }
    const refused =
      given &&
      pictureRefusal(
        String(name),
        given.path,
        bytes,
        (args ?? {}) as Record<string, unknown>,
        // A link for public/ or images/ would lead the write out of the project: refused as there.
        there,
      );
    if (refused) return json({ ok: false, output: refused }, 400);

    if (given?.path && typeof given.path === "string" && given.path.endsWith(".svg") && bytes) {
      const text = cleanSvg(bytes.toString("utf8"));
      if (text === undefined)
        return json(
          {
            ok: false,
            output: "This SVG could not be cleaned of scripts and links: save it without them.",
          },
          400,
        );
      bytes = Buffer.from(text, "utf8");
    }

    if (given && bytes)
      files.push({
        path: given.path as string,
        bytes,
        fresh: ["setSectionPicture", "setSectionFilm"].includes(String(name)),
      });
    const asked = new Date().toISOString();
    const packages = installed();
    let diagnostics: Diagnostic[] | undefined;
    let themeChange: { change: string; revision: string } | undefined;
    let confirmation: ({ digest: string; impact: string } & AskedApart) | undefined;
    let unchanged = false;
    const outcome: Outcome = {};
    const result = await during(timing, () =>
      capture((io) =>
        runOperation(dir, io, String(name), (args ?? {}) as OperationArgs, {
          yes: confirm === true,
          confirmation: {
            project: openedProject,
            digest: typeof confirmationDigest === "string" ? confirmationDigest : undefined,
            mediaChoice:
              expectedLookProject === openedProject && typeof expectedRevision === "string",
            offer: (digest, impact, apart) => {
              confirmation = { digest, impact, ...apart };
            },
          },
          skipUnchanged: (root) => {
            unchanged = unchangedEdit(root, String(name), (args ?? {}) as OperationArgs);
            return unchanged;
          },
          ...(filled ? { from: "host" as const } : {}),
          ...(setup === undefined ? {} : { setup: true }),
          onResult: (result) => {
            if (!result.ok && result.diagnostics.length) diagnostics = result.diagnostics;
            if (
              // Look's and a section form's try-on (T1196): the change, so Cancel can undo it;
              // a batch of try-ons too, as the one change it is (T1818).
              steps.length > 0 &&
              (pageChoices || steps.every((step) => TRY_ONS.includes(String(step?.op)))) &&
              result.ok &&
              result.verification?.revision
            )
              themeChange = {
                change: result.verification.revision,
                revision: projectRevision(dir),
              };
          },
          projectCheck: () =>
            openedProject === ctx.lookProject &&
            (!offeredPictures || offeredPictures.hashes === pictureHashes(dir)),
          ...(offeredPictures ? { fetch: pinnedPictureVersion(offeredPictures.version) } : {}),
          ...(preparedInkWash ? { preparedPictures: preparedInkWash.placement } : {}),
          ...(typeof expectedRevision === "string" ? { expectedRevision } : {}),
          ...(typeof requestId === "string" ? { requestId } : {}),
          reportLater: true,
          outcome,
          cutOffApart: true,
          runtimeChecking: ctx.runtimeChecking,
          runtimeProgress: ctx.runtimeProgress,
          where: "studio",
          trace: traceIdOf(req.headers.traceparent),
          ...(files.length ? { files } : {}),
        }),
      ),
    );
    const forSetup = setup === undefined ? {} : { setup: true };
    if (unchanged) return json({ ...result, unchanged: true, ...forSetup });
    // The change the edit made, for the Changes window to open at.
    const change =
      result.ok && name === "editSpec" ? git(dir, ["rev-parse", "HEAD"]).out : undefined;
    if (outcome.runtime || outcome.rolledBack) {
      if (outcome.runtime) ctx.inkWash.clear();
      restored(packages, { ...timing, ...(outcome.rolledBack ? { rolledBack: true } : {}) });
    } else if (result.ok) {
      ctx.inkWash.clear();
      changed({ description: result.output }, timing);
    }
    // A failure of this change (not a refusal, and not an earlier failure).
    const report = result.ok ? undefined : offerReport(asked);
    return json({
      ...result,
      ...outcome,
      needsConfirm: confirmation !== undefined,
      ...(confirmation ? { confirmation } : {}),
      report,
      ...(change ? { change } : {}),
      ...forSetup,
      ...themeChange,
      ...(diagnostics ? { diagnostics } : {}),
    });
  }
  return false;
}
