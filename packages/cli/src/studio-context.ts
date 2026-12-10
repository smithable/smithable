import type { IncomingMessage, ServerResponse } from "node:http";
import type { LibraryVersion } from "./picture-style.js";
import type { StudioInkWash } from "./studio-ink-wash.js";

/** A picture style offer Look holds for ten minutes: the version and pictures it was made from. */
export interface PictureOffer {
  project: string;
  version: LibraryVersion;
  hashes: string;
  expires: number;
}

/**
 * What Studio's routes share for its whole run (studio.ts): the route groups in their own files
 * take it with the request. Only `lookProject` and `catalogPreviews` change while Studio runs.
 */
export interface StudioContext {
  dir: string;
  /** The preview on this machine, which Studio itself asks, and the address the browser shows. */
  localPreview: string;
  preview: string;
  /** The credential Studio's own requests to the preview carry behind a proxy. */
  previewHeaders: Record<string, string>;
  /** The preview's identity for this run; `lookProject` is new each time the app is replaced. */
  previewId: string;
  lookProject: string;
  /** The key that signs the look editor's preview tickets, and the origins it mints them for. */
  lookKey: string;
  lookOrigins: string[];
  inkWash: StudioInkWash;
  /** The catalog's thumbnails as the last catalog listed them: only these are served. */
  catalogPreviews: Set<string>;
  pictureOffers: Map<string, PictureOffer>;
}

/** One request as a route group answers it. */
export interface Exchange {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  /** Answers with JSON; true, so a route can return what it answered. */
  json: (data: unknown, status?: number) => true;
  body: () => Promise<Record<string, unknown>>;
}
