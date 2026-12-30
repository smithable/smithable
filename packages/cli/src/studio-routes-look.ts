import { randomUUID } from "node:crypto";
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { FONT_PACKAGES } from "@smithable/adapter-tanstack/fonts";
import { lookContext } from "./look-context.js";
import { mintLookTicket } from "./look-ticket.js";
import { librarySlots, libraryVersion, placedRealistic } from "./picture-style.js";
import { projectRevision } from "./project-revision.js";
import { readTreeOrNone, readTreeText } from "./secrets.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { catalogPictureUrl, publicCatalog } from "./studio-image-catalog.js";
import {
  pictureHashes,
  pictureStyleCards,
  stylePreview,
  verifiedLibraryPreview,
} from "./studio-picture-styles.js";

/**
 * The look editor's routes: the preview's generation, its tickets and the page it opens on.
 * True when one answered.
 */
export async function lookRoutes(ctx: StudioContext, x: Exchange): Promise<boolean> {
  const { req, url, json } = x;
  const { dir } = ctx;
  if (url.pathname === "/api/look-generation" && req.method === "GET") {
    try {
      const response = await fetch(`${ctx.localPreview}/__smithable/look/generation`, {
        headers: ctx.previewHeaders,
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) return json({ error: "Preview generation unavailable." }, 409);
      return json(await response.json());
    } catch {
      return json({ error: "Preview generation unavailable." }, 409);
    }
  }
  if (url.pathname === "/api/look-ticket" && req.method === "POST") {
    const value = await x.body();
    const parentOrigin = req.headers.origin;
    if (
      typeof parentOrigin !== "string" ||
      !ctx.lookOrigins.includes(parentOrigin) ||
      value.project !== ctx.previewId ||
      // The dialog's project too: one left open from a replaced project mints no ticket.
      value.lookProject !== ctx.lookProject ||
      typeof value.document !== "string" ||
      !/^[\w-]{8,100}$/.test(value.document) ||
      typeof value.generation !== "string" ||
      !/^[\w-]{8,100}:[a-f0-9]{64}$/.test(value.generation)
    )
      return json({ error: "Preview binding refused." }, 403);
    return json(
      mintLookTicket(ctx.lookKey, {
        project: ctx.previewId,
        document: value.document,
        generation: value.generation,
        parentOrigin,
      }),
    );
  }
  if (url.pathname.startsWith("/api/fonts/") && req.method === "GET") {
    const font = projectFont(dir, url.pathname.slice("/api/fonts/".length));
    if (!font) return json({ ok: false }, 404);
    x.res.writeHead(200, {
      "Content-Type": font.type,
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    });
    x.res.end(font.bytes);
    return true;
  }
  if (url.pathname === "/api/look" && req.method === "GET") {
    try {
      // projectId is the preview's identity (the frames answer to it); lookProject the
      // project's, which the dialog compares with the one it opened.
      return json({
        ...lookContext(dir, ctx.preview, ctx.previewId, url.searchParams.get("path") ?? "/"),
        lookProject: ctx.lookProject,
      });
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : String(error) }, 409);
    }
  }
  return false;
}

/**
 * The pictures Look and the Photos panel show: Ink wash's offer, the image catalog, the picture
 * styles, and the project's own pictures and stored files. True when one answered.
 */
export async function pictureRoutes(ctx: StudioContext, x: Exchange): Promise<boolean> {
  const { req, res, url, json } = x;
  const { dir } = ctx;
  const picturePreview = (preview: Awaited<ReturnType<typeof verifiedLibraryPreview>>) => {
    if ("error" in preview) return json({ error: preview.error }, preview.status);
    res.writeHead(200, {
      "Content-Type": "image/webp",
      "Content-Length": preview.bytes.length,
      // The address names the picture's hash, so it never changes under it.
      "Cache-Control": "private, max-age=31536000, immutable",
      ETag: `"${preview.sha256}"`,
      "X-Content-Type-Options": "nosniff",
    });
    res.end(preview.bytes);
    return true;
  };
  if (req.method === "GET" && url.pathname === "/api/ink-wash") {
    const revision = projectRevision(dir);
    if (
      url.searchParams.get("project") !== ctx.lookProject ||
      url.searchParams.get("revision") !== revision
    )
      return json({}, 409);
    return json(ctx.inkWash.get(dir, ctx.lookProject, revision));
  }
  if (req.method === "GET" && url.pathname === "/api/ink-wash/preview") {
    const held = ctx.inkWash.read(dir, ctx.lookProject, url.searchParams.get("id") ?? "");
    const index = url.searchParams.get("index");
    const file =
      index && /^(0|[1-9]\d*)$/.test(index) ? held?.placement.files[Number(index)] : undefined;
    if (!file) return json({}, 404);
    res.writeHead(200, {
      "Content-Type": "image/webp",
      "Content-Length": file.bytes.length,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(file.bytes);
    return true;
  }
  if (req.method === "GET" && url.pathname === "/api/image-catalog") {
    const version = await libraryVersion(fetch);
    if (typeof version === "string")
      return json({ error: "The image catalog is unavailable." }, 502);
    const catalog = publicCatalog(version);
    ctx.catalogPreviews = new Set(catalog.images.map((image) => image.thumbnail));
    return json(catalog);
  }
  const catalogHash = /^\/api\/image-catalog\/preview\/([a-f0-9]{64})\.webp$/.exec(
    url.pathname,
  )?.[1];
  if (req.method === "GET" && catalogHash) {
    if (!ctx.catalogPreviews.has(url.pathname))
      return json({ error: "No such catalog image." }, 404);
    const preview = await verifiedLibraryPreview(catalogPictureUrl(catalogHash), catalogHash);
    return picturePreview(preview);
  }
  if (req.method === "GET" && url.pathname === "/api/picture-styles") {
    const project = ctx.lookProject;
    if (url.searchParams.get("project") !== project)
      return json({ styles: [], error: "The app changed. Reopen Look." }, 409);
    const version = await libraryVersion(fetch);
    if (project !== ctx.lookProject)
      return json({ styles: [], error: "The app changed. Reopen Look." }, 409);
    if (typeof version === "string")
      return json({
        styles: [],
        error: "Picture styles could not be reached. You can still choose a theme.",
        realistic: placedRealistic(dir),
      });
    const hashes = pictureHashes(dir);
    const offer = randomUUID();
    const language = url.searchParams.get("language") ?? "en";
    const cards = pictureStyleCards(dir, version, language, offer);
    if (hashes !== pictureHashes(dir))
      return json({ styles: [], error: "The app's pictures changed. Reopen Look." }, 409);
    for (const [key, value] of ctx.pictureOffers)
      if (value.expires < Date.now()) ctx.pictureOffers.delete(key);
    while (ctx.pictureOffers.size >= 20)
      ctx.pictureOffers.delete(ctx.pictureOffers.keys().next().value as string);
    ctx.pictureOffers.set(offer, { project, version, hashes, expires: Date.now() + 10 * 60_000 });
    // The section pictures a licensed style would replace, each with its subject (T1877).
    const content = readTreeText(join(dir, "smithable.content.yml"));
    const slots = content ? librarySlots(dir, version, content) : [];
    // Whether switching the AI badge off asks first (picture-kinds.md §3).
    return json({ ...cards, offer, project, slots, realistic: placedRealistic(dir) });
  }
  // A style card's preview, served by Studio from its offer's pinned version (T951).
  if (req.method === "GET" && url.pathname === "/api/picture-styles/preview") {
    const held = ctx.pictureOffers.get(url.searchParams.get("offer") ?? "");
    if (!held || held.expires < Date.now() || held.project !== ctx.lookProject)
      return json({ error: "This offer has ended. Reopen Look." }, 404);
    const preview = await stylePreview(held.version, url.searchParams.get("entry") ?? "");
    return picturePreview(preview);
  }
  // A picture of the project's (the Look tab shows its logo); an SVG may not run anything.
  const image =
    /^\/api\/images\/((?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.(webp|avif|jpe?g|png|svg))$/.exec(
      url.pathname,
    );
  if (image) {
    const bytes = projectImage(dir, image[1] as string);
    if (!bytes) return json({ ok: false }, 404);
    res.writeHead(200, {
      "Content-Type":
        image[2] === "svg" ? "image/svg+xml" : `image/${image[2] === "jpg" ? "jpeg" : image[2]}`,
      "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
      "Cache-Control": "no-cache",
    });
    res.end(bytes);
    return true;
  }
  if (url.pathname === "/api/photos" && req.method === "GET")
    return json({ photos: projectPhotos(dir) });
  if (url.pathname.startsWith("/api/media/")) {
    const bytes = projectMedia(dir, url.pathname.slice("/api/media/".length));
    if (!bytes) return json({ ok: false }, 404);
    res.writeHead(200, {
      "Content-Type": "image/webp",
      "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
      "Cache-Control": "public, max-age=31536000, immutable",
    });
    res.end(bytes);
    return true;
  }
  return false;
}

/**
 * A hosted font of the app's as Studio's font list loads it: `<package>/index.css` or
 * `<package>/files/<name>.woff2`, of the packages in FONT_PACKAGES and no other.
 */
export function projectFont(
  dir: string,
  path: string,
): { type: string; bytes: Buffer } | undefined {
  const pkg = Object.values(FONT_PACKAGES).find((name) => path.startsWith(`${name}/`));
  if (!pkg) return undefined;
  const file = path.slice(pkg.length + 1);
  const css = file === "index.css";
  if (!css && !/^files\/[a-z0-9-]+\.woff2$/.test(file)) return undefined;
  const bytes = readTreeOrNone(join(dir, "node_modules", pkg, file));
  return bytes && { type: css ? "text/css; charset=utf-8" : "font/woff2", bytes };
}

/** A picture of the project's as Studio serves it: the project's own file, or none. */
export const projectImage = (dir: string, path: string): Buffer | undefined =>
  readTreeOrNone(join(dir, "public", "images", path), 32 << 20);

/**
 * A stored file's copy as Studio serves it (media-storage.md): `<id>/w<width>.webp` under
 * public/media/, where the workspace fetched it; none before the fetch.
 */
export const projectMedia = (dir: string, path: string): Buffer | undefined =>
  /^m_[0-9a-hjkmnp-tv-z]{26}\/w[1-9]\d{1,3}\.webp$/.test(path)
    ? readTreeOrNone(join(dir, "public", "media", path), 32 << 20)
    : undefined;

/**
 * The project's own pictures for the Photos panel (media-storage.md §6): plain files of a picture
 * type under public/images/, in up to two folders below it too (a starter's gallery, T1818),
 * through no link; sorted.
 */
export function projectPhotos(dir: string): string[] {
  const images = join(dir, "public", "images");
  // A folder or file removed while it is read is left out, never a failed list.
  const is = (path: string, kind: "isFile" | "isDirectory") => {
    try {
      return lstatSync(path)[kind]();
    } catch {
      return false;
    }
  };
  if (!is(join(dir, "public"), "isDirectory") || !is(images, "isDirectory")) return [];
  const found: string[] = [];
  const visit = (folder: string, at: string, depth: number) => {
    let names: string[];
    try {
      names = readdirSync(folder);
    } catch {
      return;
    }
    for (const name of names) {
      if (!/^[\w-][\w.-]*$/.test(name)) continue;
      const path = join(folder, name);
      if (/\.(webp|avif|jpe?g|png)$/i.test(name) && is(path, "isFile")) found.push(`${at}${name}`);
      else if (depth < 3 && is(path, "isDirectory")) visit(path, `${at}${name}/`, depth + 1);
    }
  };
  visit(images, "images/", 1);
  return found.sort();
}
