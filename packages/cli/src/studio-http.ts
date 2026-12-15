import type { Server } from "node:http";

/** The most a request to Studio may carry: a change with a picture it brings (base64) fits. */
export const BODY_MAX = 20_000_000;

export class TooLarge extends Error {
  constructor() {
    super(`The request is larger than ${BODY_MAX / 1_000_000} MB.`);
  }
}

/** A request's JSON body, refused past `max` bytes: by its stated length before anything is read, and while it is read. */
export async function readJson(
  chunks: AsyncIterable<Buffer | string>,
  length: string | undefined,
  max = BODY_MAX,
): Promise<Record<string, unknown>> {
  if (Number(length ?? 0) > max) throw new TooLarge();
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of chunks) {
    const part = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    size += part.length;
    if (size > max) throw new TooLarge();
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString("utf8") || "{}") as Record<string, unknown>;
}

export function studioRequestUrl(
  target: string | undefined,
  json: (body: { ok: false; output: string }, status: number) => void,
): URL | null {
  const url = URL.parse(target ?? "/", "http://localhost");
  if (!url) json({ ok: false, output: "Invalid request target." }, 400);
  return url;
}

export async function closeStudioServer(
  server: Server,
  clients: Set<{ end(): unknown }>,
): Promise<void> {
  for (const client of clients) client.end();
  clients.clear();
  await new Promise<void>((resolve) => {
    const deadline = setTimeout(() => {
      server.closeAllConnections();
      resolve();
    }, 5000);
    server.close(() => {
      clearTimeout(deadline);
      resolve();
    });
  });
}
