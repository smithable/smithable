import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/** A connect middleware, as Vite's dev server takes them: every request, before Vite's own. */
/** What the guard reads and strips of a request: its headers, parsed and raw. */
export interface GuardedRequest {
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  rawHeaders?: string[];
  /** Node's per-name lists of the same headers (headersDistinct), kept apart from `headers`. */
  headersDistinct?: Record<string, string[] | undefined>;
}

export type Middleware = (
  req: GuardedRequest,
  res: {
    statusCode: number;
    setHeader(name: string, value: string): void;
    end(body: string): void;
  },
  next: () => void,
) => void;

/**
 * A preview on this machine may be framed only by a page on this machine (Studio, the theme
 * lab), never by a site the person happens to visit; a hosted preview has its own guard.
 */
export const framedLocally: Middleware = (req, res, next) => {
  const host = req.headers.host;
  if (typeof host === "string" && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host))
    // CSP's sources have no form for an IPv6 literal ([::1]): a browser drops such a source and
    // logs an error each load, so only the names it takes are listed.
    res.setHeader(
      "Content-Security-Policy",
      "frame-ancestors 'self' http://localhost:* http://127.0.0.1:* https://localhost:* https://127.0.0.1:*",
    );
  next();
};

function picturePath(path: string): boolean {
  try {
    const decoded = decodeURIComponent(path);
    return /^\/(images|media|uploads)\//.test(decoded) || /\.svg$/i.test(decoded);
  } catch {
    // When the path cannot be read, use the policy for pictures.
    return true;
  }
}

/**
 * A picture opened on its own runs nothing (as the app's own server, server.mjs): an SVG with a
 * script in it is only a picture, and none is read as anything but its type.
 */
export const picturesSandboxed: Middleware = (req, res, next) => {
  const path = (req.url ?? "").split("?")[0] ?? "";
  if (picturePath(path)) {
    res.setHeader(
      "Content-Security-Policy",
      "sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'",
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
  }
  next();
};

/**
 * The preview's own credential behind a proxy (T1001): derived from Studio's token, so the
 * service's proxy can make it too, and useless on Studio, which takes only its own token. The
 * preview runs the app's code, which can read whatever reaches its process, requests included:
 * Studio's token never does, by setting or by header.
 */
export const previewTokenOf = (studioToken: string) =>
  createHmac("sha256", studioToken).update("smithable-preview").digest("hex");

/** The header the preview's credential comes in: never Studio's own (x-smithable-studio-token). */
export const PREVIEW_TOKEN_HEADER = "x-smithable-preview-token";

/** The setting the preview's process gets: the credential's SHA-256 as hex, never the credential. */
export const PREVIEW_TOKEN_DIGEST = "SMITHABLE_PREVIEW_TOKEN_SHA256";

/** The credential's SHA-256, as the preview compares it. */
export const tokenDigest = (token: string) => createHash("sha256").update(token).digest("hex");

/**
 * Whether a request carries the preview's credential. The preview knows only its digest (the
 * daemon gives it `SMITHABLE_PREVIEW_TOKEN_SHA256`); both sides are compared as digests, so the
 * compare takes the same time whatever is given.
 */
function carriesToken(
  headers: Record<string, string | string[] | undefined>,
  digestHex: string | undefined,
): boolean {
  if (!digestHex) return false;
  const given = headers[PREVIEW_TOKEN_HEADER];
  if (typeof given !== "string") return false;
  const wanted = Buffer.from(digestHex, "hex");
  const got = Buffer.from(tokenDigest(given), "hex");
  return wanted.length === got.length && timingSafeEqual(wanted, got);
}

/**
 * Behind a proxy (`smithable studio --host` with SMITHABLE_STUDIO_TOKEN) the preview's dev server
 * listens on the host's interface like Studio does, so it takes its credential on every request:
 * the proxy adds it, and nothing else on the network reaches the app's pages or its data. Without
 * the digest to compare with, nothing is served at all (closed, never open by mistake).
 */
const TOKEN_HEADERS = [PREVIEW_TOKEN_HEADER, "x-smithable-studio-token"];

/**
 * The credential out of the request once it is checked, parsed and raw, so the app's pages do not
 * see it (Studio's own token too, should an older proxy still send it).
 */
export function stripToken(req: GuardedRequest): void {
  for (const name of TOKEN_HEADERS) {
    delete req.headers[name];
    // Node keeps a second, per-name view of the headers; it is read lazily and then kept.
    if (req.headersDistinct) delete req.headersDistinct[name];
  }
  if (!req.rawHeaders) return;
  for (let i = req.rawHeaders.length - 2; i >= 0; i -= 2)
    if (TOKEN_HEADERS.includes(req.rawHeaders[i]?.toLowerCase() ?? "")) req.rawHeaders.splice(i, 2);
}

export function tokenGuard(digestHex: string | undefined): Middleware {
  return (req, res, next) => {
    if (carriesToken(req.headers, digestHex)) {
      stripToken(req);
      return next();
    }
    res.statusCode = digestHex ? 401 : 503;
    res.setHeader("content-type", "text/plain");
    res.end(digestHex ? "The preview needs Studio's token." : "The preview has no token to check.");
  };
}

/** What the guard needs of the dev server's HTTP server: its upgrade listeners, to wrap. */
export interface UpgradeServer {
  listeners(event: string): ((...args: unknown[]) => void)[];
  removeAllListeners(event: string): void;
  on(event: string, listener: (...args: unknown[]) => void): void;
  once(event: string, listener: () => void): void;
}

/**
 * WebSocket upgrades (hot reload, and what a client may ask the dev server over it) do not pass
 * the middlewares: once the server listens, its upgrade listeners are wrapped so an upgrade
 * without the token is refused before any of them sees it. The proxy sends the token on
 * upgrades as on requests. What this cannot cover: a listener a plugin adds to the HTTP server
 * itself after it listens, or on its request event ahead of the middlewares, sees the request
 * first; the generated apps and Vite add none, and the preview's process never holds the token
 * itself, only its digest.
 */
export function guardUpgrades(server: UpgradeServer, digestHex: string | undefined): void {
  server.once("listening", () => {
    const inner = server.listeners("upgrade");
    server.removeAllListeners("upgrade");
    server.on("upgrade", (...args: unknown[]) => {
      const [req, socket] = args as [
        GuardedRequest,
        { write(text: string): void; destroy(): void },
      ];
      if (carriesToken(req.headers, digestHex)) {
        stripToken(req);
        for (const listener of inner) listener(...args);
        return;
      }
      socket.write(
        `HTTP/1.1 ${digestHex ? "401 Unauthorized" : "503 Service Unavailable"}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
      );
      socket.destroy();
    });
  });
}
