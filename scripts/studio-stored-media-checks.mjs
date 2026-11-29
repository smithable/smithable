import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

// A stored picture and a stored film the stand-in service knows (T1567).
const PICTURE = "m_01hz8k3q4r5s6t7v8w9x0y1z2a";
const FILM = "m_7zzzzzzzzzzzzzzzzzzzzzzzzz";
const HASH = "a".repeat(64);
const records = {
  [PICTURE]: { kind: "image", state: "ready", width: 1600, widths: [480, 960], variants: {} },
  [FILM]: {
    kind: "video",
    state: "ready",
    width: 3840,
    height: 2160,
    heights: [720, 1080],
    duration: 5,
    sound: true,
    variants: { "poster.webp": HASH, "720.mp4": HASH, "1080.mp4": HASH },
  },
};

/**
 * A stand-in for the service's media records, and the token file Studio reads it with, under a
 * HOME of the run's own: the env Studio is started with points at both.
 */
export async function startFakeMedia(root) {
  const token = "stand-in-media-token";
  const server = createServer((req, res) => {
    const record = records[(req.url ?? "").replace(/^\/media\//, "")];
    if (req.headers["x-smithable-media-token"] !== token) res.writeHead(401).end();
    else if (!record) res.writeHead(404).end();
    else res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(record));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const home = join(root, "home");
  mkdirSync(join(home, ".smithable"), { recursive: true });
  writeFileSync(join(home, ".smithable", "media-token"), `${token}\n`);
  return {
    env: { SMITHABLE_MEDIA_URL: `http://127.0.0.1:${server.address().port}`, HOME: home },
    close: () => server.close(),
  };
}

/**
 * Studio's own /api/op, not a copy of it: a caller's sizes and film record are dropped, and the
 * service's land in the content (stored-media-op.test.ts mirrors the route; this is the route).
 */
export async function checkStoredMediaRoute(base, dir) {
  const op = async (name, args) => {
    const answer = await fetch(`${base}/api/op`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-smithable": "1" },
      body: JSON.stringify({ name, args }),
    });
    const body = await answer.json().catch(() => ({}));
    assert.ok(answer.ok && body.ok !== false, `${name}: ${answer.status} ${JSON.stringify(body)}`);
  };
  await op("setSectionPicture", {
    page: "home",
    section: "hero",
    asset: PICTURE,
    alt: "A quiet room",
    rendition: { width: 9999, widths: [111] },
    library: { source: "forged" },
  });
  await op("setSectionFilm", {
    page: "home",
    section: "hero",
    asset: FILM,
    record: { width: 1920, height: 1080, heights: [720], duration: 99, sound: false },
  });
  const text = readFileSync(join(dir, "smithable.content.yml"), "utf8");
  assert.match(text, new RegExp(`asset: ${PICTURE}`), text);
  assert.match(text, /widths: \[480, 960\]/, text);
  assert.match(
    text,
    new RegExp(`film:\\n\\s+asset: ${FILM}\\n\\s+heights: \\[720, 1080\\]\\n`),
    text,
  );
  for (const forged of ["9999", "111", "forged", "duration: 99"])
    assert.ok(!text.includes(forged), `The caller's ${forged} reached the content:\n${text}`);
  console.log(
    "  ✓ Studio's /api/op places a stored picture and film with the service's record only",
  );
}
