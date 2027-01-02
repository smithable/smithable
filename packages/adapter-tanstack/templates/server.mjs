// Smithable app kit: the production server (`pnpm start`, and the container). It serves the
// built files and the app, and gives every response the security headers and a cache rule (the
// hashed build files kept a year, pages never); pages also get a Content Security Policy from
// the root route (src/kit/security.ts).
import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { isIPv4, isIPv6 } from "node:net";
import { serve } from "srvx";
import { staticMiddleware } from "srvx/static";
import app from "./dist/server/server.js";

const HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

const TRUST_PROXY = process.env.TRUST_PROXY === "1";

/**
 * A demo (DEMO_VISITORS=1): each visitor works on a copy of the app's data of their own
 * (src/kit/visitor.ts), named by a cookie set on their first request. The request runs as its
 * visitor, which the database, the uploads and the outbox read through this shared store.
 */
const VISITOR = process.env.DEMO_VISITORS === "1" ? new AsyncLocalStorage() : undefined;
if (VISITOR) globalThis[Symbol.for("app.visitor")] = VISITOR;
// Over https the cookie is __Host-: only this host sets it, no neighbour on the same site. Its
// value carries the server's own signature, so only an id the server gave out names a visitor.
const VISITOR_KEY = process.env.BETTER_AUTH_SECRET || randomBytes(32).toString("hex");
const visitorCookie = (https) => (https ? "__Host-demo_visitor" : "demo_visitor");
const signedVisitor = (id) =>
  `${id}.${createHmac("sha256", VISITOR_KEY).update(id).digest("base64url")}`;
function visitorOf(request, https = overHttps(request)) {
  const cookie = request.headers.get("cookie") ?? "";
  const value = new RegExp(
    `(?:^|;\\s*)${visitorCookie(https)}=([0-9a-f-]{36}\\.[\\w-]+)(?:;|$)`,
  ).exec(cookie)?.[1];
  const id = value?.slice(0, 36);
  const issued =
    id &&
    Buffer.from(value).length === Buffer.from(signedVisitor(id)).length &&
    timingSafeEqual(Buffer.from(value), Buffer.from(signedVisitor(id)));
  return issued ? { id, fresh: false } : { id: randomUUID(), fresh: true };
}

/**
 * A limit per address of `burst` changes, then one a second, for at most `size` addresses: one
 * idle long enough to be full again is forgotten first, then the one seen longest ago, so many
 * addresses cannot make the list grow without end.
 */
function rateLimiter(burst, size) {
  const buckets = new Map();
  return (address, now = Date.now() / 1000) => {
    const bucket = buckets.get(address) ?? { tokens: burst, at: now };
    bucket.tokens = Math.min(burst, bucket.tokens + (now - bucket.at));
    bucket.at = now;
    // The latest seen last, so the oldest are first in line to go.
    buckets.delete(address);
    buckets.set(address, bucket);
    if (buckets.size > size) {
      // Never the address being counted.
      for (const [key, b] of buckets)
        if (key !== address && b.tokens + (now - b.at) >= burst) buckets.delete(key);
      for (const key of buckets.keys()) {
        if (buckets.size <= size) break;
        if (key !== address) buckets.delete(key);
      }
    }
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  };
}
/**
 * Changes (anything but GET and HEAD) per address: a burst of 60, then one a second. Enough
 * for anyone using the app, and a brake on a script filling a public form.
 */
const limited = rateLimiter(60, 10_000);

/**
 * A demo's new visitors per address (each a copy of the database): a burst of 20, then one a
 * second, so a client that never sends its cookie back cannot make copies without end.
 */
const newVisitors = rateLimiter(20, 10_000);

function allowed(request) {
  if (request.method === "GET" || request.method === "HEAD") return true;
  return limited(addressOf(request));
}

function addressOf(request) {
  // Only behind a proxy that says who the visitor is (TRUST_PROXY=1, e.g. the hosted service)
  // is X-Forwarded-For believed, and then only its last hop, the one that proxy added; anyone
  // else could send a new address with every request.
  const forwarded =
    TRUST_PROXY && request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  return addressKey(forwarded || request.ip || "");
}

/**
 * An address as the limits count it: without a port, brackets or a zone; IPv4 as it is (also
 * when written IPv4-mapped), IPv6 by its /64, which is what one subscriber is given. As
 * src/kit/address.server.ts.
 */
function addressKey(address) {
  const unbracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(address.trim())?.[1] ?? address.trim();
  const bare =
    (/^(\d+\.\d+\.\d+\.\d+):\d+$/.exec(unbracketed)?.[1] ?? unbracketed).split("%")[0] ?? "";
  if (isIPv4(bare) || !isIPv6(bare)) return bare;
  let s = bare.toLowerCase();
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number);
    s = `${s.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = "", tail] = s.split("::");
  const front = head ? head.split(":") : [];
  const back = tail === undefined ? [] : tail ? tail.split(":") : [];
  const g = (
    tail === undefined
      ? front
      : [...front, ...Array(8 - front.length - back.length).fill("0"), ...back]
  ).map((x) => Number.parseInt(x, 16));
  // IPv4-mapped (::ffff:a.b.c.d) is that IPv4 address.
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff)
    return [g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255].join(".");
  return `${g
    .slice(0, 4)
    .map((x) => x.toString(16))
    .join(":")}::/64`;
}

function picturePath(path) {
  try {
    const decoded = decodeURIComponent(path);
    return /^\/(images|media|uploads)\//.test(decoded) || /\.svg$/i.test(decoded);
  } catch {
    // When the path cannot be read, use the policy for pictures.
    return true;
  }
}

/**
 * The most a request may carry, 1 MB (a picture's limit too), and 10 MB for a document
 * (src/kit/uploads.ts FILE_MAX_BYTES) sent to a record: by its page before saving (POST /files/…)
 * or through the API (PUT /api/v1/…, whose JSON bodies the API itself holds to 1 MB). Told by
 * Content-Length before anything is read. A body without a length (sent in chunks) is refused,
 * so nothing unbounded is ever read into memory.
 */
const MAX_BODY = 1_000_000;
const MAX_UPLOAD = 10_000_000;
function maxBody(request) {
  const path = new URL(request.url).pathname;
  return (request.method === "POST" && path.startsWith("/files/")) ||
    (request.method === "PUT" && path.startsWith("/api/v1/"))
    ? MAX_UPLOAD
    : MAX_BODY;
}
function tooLarge(request) {
  if (request.method === "GET" || request.method === "HEAD" || !request.body) return undefined;
  const length = request.headers.get("content-length");
  if (length === null) return 411;
  return Number(length) > maxBody(request) ? 413 : undefined;
}

/** Whether the visitor came over https: the request's own scheme, or a trusted proxy's word. */
function overHttps(request) {
  if (new URL(request.url).protocol === "https:") return true;
  return (
    TRUST_PROXY && request.headers.get("x-forwarded-proto")?.split(",").at(-1)?.trim() === "https"
  );
}

/**
 * A request the browser left before its answer (another page, a closed tab) is no fault of the
 * app's: its error says 499, or the framework prints it with its stack like one without a status.
 */
function markLeft({ signal }) {
  const mark = () => Object.assign(signal.reason, { status: 499 });
  if (signal.aborted) mark();
  else signal.addEventListener("abort", mark, { once: true });
}

// Asked to stop, the outbox finishes what it is sending and begins nothing new: the rest is still
// due, and goes at the next start.
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    globalThis[Symbol.for("app.stopping")] = true;
  });

serve({
  port: Number(process.env.PORT ?? 3000),
  gracefulShutdown: true,
  fetch: app.fetch,
  middleware: [
    async (request, next) => {
      markLeft(request);
      if (!allowed(request))
        return new Response("Too many requests; try again in a moment.", {
          status: 429,
          headers: { "Retry-After": "5", ...HEADERS },
        });
      const refused = tooLarge(request);
      if (refused)
        return new Response(
          refused === 413 ? `≤ ${maxBody(request) / 1_000_000} MB` : "Say the request's length.",
          // The body was not read: the connection closes, so no unread bytes meet the next request.
          { status: refused, headers: { ...HEADERS, Connection: "close" } },
        );
      // A demo's request runs as its visitor; a new one gets their cookie with the answer.
      const guest = VISITOR && visitorOf(request);
      if (guest?.fresh && !newVisitors(addressOf(request)))
        return new Response("Too many new visitors; try again in a moment.", {
          status: 429,
          headers: { "Retry-After": "5", ...HEADERS },
        });
      const response = guest ? await VISITOR.run(guest.id, next) : await next();
      if (guest?.fresh)
        response.headers.append(
          "Set-Cookie",
          `${visitorCookie(overHttps(request))}=${signedVisitor(guest.id)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400${overHttps(request) ? "; Secure" : ""}`,
        );
      for (const [name, value] of Object.entries(HEADERS))
        if (!response.headers.has(name)) response.headers.set(name, value);
      // Reached over https (or, behind a trusted proxy, its visitor was): the browser keeps to
      // https for this host for a year, so no later visit can be turned back to http.
      if (overHttps(request) && !response.headers.has("Strict-Transport-Security"))
        response.headers.set("Strict-Transport-Security", "max-age=31536000");
      if (!response.headers.has("Cache-Control")) {
        // The build's files have their content's hash in the name, and a stored file's copy its
        // id and width, neither ever changed, so a browser keeps them a year; a page (often a
        // signed-in person's own) is asked for again every time.
        const kept = new URL(request.url).pathname;
        const stored =
          /^\/media\/m_[0-9a-hjkmnp-tv-z]{26}\/w[1-9]\d{1,3}\.webp$/.test(kept) &&
          response.headers.get("Content-Type")?.split(";")[0]?.trim() === "image/webp";
        if (response.ok && (kept.startsWith("/assets/") || stored))
          response.headers.set("Cache-Control", "public, max-age=31536000, immutable");
        else if (response.headers.get("Content-Type")?.startsWith("text/html"))
          response.headers.set("Cache-Control", "no-store");
      }

      // The static files' types do not know this one.
      if (response.ok && new URL(request.url).pathname === "/manifest.webmanifest")
        response.headers.set("Content-Type", "application/manifest+json");

      // A picture opened on its own runs nothing: an SVG with a script in it is only a picture.
      if (response.ok && picturePath(new URL(request.url).pathname)) {
        response.headers.set(
          "Content-Security-Policy",
          "sandbox; default-src 'none'; style-src 'unsafe-inline'",
        );
      }

      return response;
    },
    staticMiddleware({ dir: new URL("./dist/client", import.meta.url).pathname }),
  ],
});

// The app's clocks (src/generated/clocks.server.ts) start with the server, not with its first
// visitor: its own health is asked for once.
Promise.resolve(app.fetch(new Request("http://localhost/health"))).catch((error) =>
  console.error("The app's clocks did not start:", error),
);
