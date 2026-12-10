// When a walk step fails with the preview answering Not found (T2928, from T2915), what the
// picture cannot say is saved beside failure.png: Studio's log, the dev server's own answer for
// the page, the app's route tree and the machine's load, so the next one is read, not guessed.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, freemem, loadavg, totalmem } from "node:os";
import { join } from "node:path";

/** Each fetch, its body included, ends within this: a stalled server must not hold the walk. */
const DEADLINE = 5000;

/** The preview frame showing Not found, if one does. */
async function notFoundFrame(page) {
  for (const frame of page.frames()) {
    if (frame === page.mainFrame() || frame.isDetached()) continue;
    const text = await frame
      .locator("body")
      .innerText({ timeout: 1000 })
      .catch(() => "");
    if (/not found/i.test(text)) return frame;
  }
  return null;
}

/**
 * Saves the trace when the page shows a preview answering Not found, and names the files saved
 * (none when it does not). Each part is saved on its own: one that fails is written as its error.
 */
export async function saveNotFoundTrace({ page, studio, appDir, into, deadline = DEADLINE }) {
  const frame = await notFoundFrame(page).catch(() => null);
  if (!frame) return [];
  const saved = [];
  const save = async (name, what) => {
    const file = join(into, name);
    try {
      writeFileSync(file, await what());
    } catch (error) {
      writeFileSync(file, `could not be read: ${error?.message ?? error}\n`);
    }
    saved.push(file);
  };
  const address = new URL(frame.url(), studio).href;
  await save("not-found-logs.json", async () =>
    JSON.stringify(
      await (await fetch(`${studio}/api/logs`, { signal: AbortSignal.timeout(deadline) })).json(),
      null,
      2,
    ),
  );
  // Asked again outside the frame: the dev server's answer now, its status and headers first.
  await save("not-found-answer.txt", async () => {
    const answer = await fetch(address, {
      headers: { accept: "text/html" },
      signal: AbortSignal.timeout(deadline),
    });
    // A cookie the app sets is a session: it stays out of a file CI keeps.
    const headers = [...answer.headers]
      .map(([k, v]) => `${k}: ${k === "set-cookie" ? "(left out)" : v}`)
      .join("\n");
    return `GET ${address}\n${answer.status} ${answer.statusText}\n${headers}\n\n${await answer.text()}`;
  });
  const tree = join(appDir, "src/routeTree.gen.ts");
  if (existsSync(tree)) await save("not-found-routeTree.gen.ts", async () => readFileSync(tree));
  // Process names only: a command line may carry a key.
  await save("not-found-load.txt", async () => {
    const top = spawnSync("ps", ["-eo", "pcpu,pmem,etimes,comm", "--sort=-pcpu"], {
      encoding: "utf8",
    });
    return [
      `at ${new Date().toISOString()}`,
      `load ${loadavg()
        .map((n) => n.toFixed(2))
        .join(" ")} on ${cpus().length} cpus`,
      `memory free ${Math.round(freemem() / 2 ** 20)} of ${Math.round(totalmem() / 2 ** 20)} MiB`,
      "",
      (top.stdout ?? "").split("\n").slice(0, 16).join("\n"),
    ].join("\n");
  });
  return saved;
}
