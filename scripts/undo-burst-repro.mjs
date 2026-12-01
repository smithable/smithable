// T1792 reproduction: access changes made one by one, then undone back to back through /api/undo
// (as test-studio's Who-can step does), then /customers/new opened in the preview. Each round's
// result is appended to OUT, so a cut-off run keeps what it did. LABELS=n then times n label
// edits (a change that leaves the route tree alone): until the server's page shows the label,
// and the server's next render of that page once Studio is done. CLI names another build's
// packages/cli/dist/bin.js, to time the same on main.
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { openPreviewAddress } from "./studio-form-checks.mjs";
import { walkGuard } from "./walk-guard.mjs";

// One heavy job at a time on this machine (T2027).
walkGuard();

const repo = resolve(import.meta.dirname, "..");
const rounds = Number(process.env.ROUNDS ?? 10);
const out = process.env.OUT ?? join(tmpdir(), "undo-burst.log");
const port = Number(process.env.PORT ?? 9150);
const base = `http://localhost:${port}`;
const root = mkdtempSync(join(tmpdir(), "smithable-undo-burst-"));
const dir = join(root, "crm");
const cli = process.env.CLI ?? join(repo, "packages/cli/dist/bin.js");
const say = (line) => {
  console.log(line);
  appendFileSync(out, `${new Date().toISOString()} ${line}\n`);
};
const env = { ...process.env, XDG_CONFIG_HOME: join(root, "config") };
for (const key of Object.keys(env))
  if (/^(SMITHABLE_|ANTHROPIC_|OPENAI_|GOOGLE_|GEMINI_|MISTRAL_|AWS_)/.test(key)) delete env[key];
execFileSync(
  process.execPath,
  [cli, "new", dir, "--starter", "crm", "--admin", "studio-test@example.invalid"],
  { cwd: repo, env, timeout: 120000, stdio: "pipe" },
);
let log = "";
const server = spawn(process.execPath, [cli, "studio", dir, "--port", String(port)], {
  cwd: repo,
  env,
  detached: true,
  stdio: ["ignore", "pipe", "pipe"],
});
// The whole log too, with a mark per round, when FULL_LOG names a file (DEBUG=vite:hmr adds the
// dev server's hot updates to it).
const fullLog = process.env.FULL_LOG;
for (const s of [server.stdout, server.stderr])
  s.on("data", (c) => {
    log = (log + c).slice(-20000);
    if (fullLog) appendFileSync(fullLog, c);
  });
const mark = (line) =>
  fullLog && appendFileSync(fullLog, `\n==== ${new Date().toISOString()} ${line}\n`);
const stop = () => {
  try {
    process.kill(-server.pid);
  } catch {}
};
process.on("exit", stop);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(1));
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const post = async (path, body) =>
  (
    await fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-smithable": "1" },
      body: JSON.stringify(body),
    })
  ).json();
const until = Date.now() + 180000;
for (;;) {
  try {
    const a = await fetch(`${base}/api/preview/answers`, { signal: AbortSignal.timeout(5000) });
    if (a.ok && (await a.json()).ok) break;
  } catch {}
  if (server.exitCode !== null || Date.now() > until) throw Error(`Studio did not start: ${log}`);
  await pause(300);
}
const authFile = join(dir, "smithable.auth.yml");
const auth = () => readFileSync(authFile, "utf8");
const roleNames = [...auth().matchAll(/^ {2}(\w+):\n {4}description:/gm)].map((m) => m[1]);
say(`roles ${roleNames.join(",")}; auth file:\n${auth()}`);
const role = roleNames.find((r) => r !== "admin") ?? roleNames[0];
const keepRoles = Object.fromEntries(roleNames.map((r) => [r, ""]));
const defaultRole = /defaultRole: (\w+)/.exec(auth())?.[1] ?? role;
const changes = [
  ["grant", { role, what: "create", names: ["Customer", "Order"] }],
  ["setDefaultAccess", { access: "private" }],
  ["grant", { role, what: "read", names: ["Customer"] }],
  ["setPublic", { read: ["Customer"] }],
  ["setRoles", { roles: { ...keepRoles, teacher: "Teaches the classes." }, defaultRole }],
  ["setRoles", { roles: { ...keepRoles, teacher: "" }, defaultRole: "teacher" }],
  ["setAssistant", { for: ["signed-in"] }],
  ["setAssistantTexts", { name: "Nova" }],
  ["setAssistant", { for: [] }],
];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1000 } });
await page.goto(base);
const preview = page.frameLocator('iframe[title="App preview"]');
const email = preview.locator('[data-sm-concept="field:Customer.email"]');
const open = async (path) => {
  await page
    .locator('section[aria-busy="true"]', { has: page.getByRole("heading", { name: "Preview" }) })
    .waitFor({ state: "detached", timeout: 120000 });
  const address = await openPreviewAddress(page);
  await address.fill(path);
  await address.press("Enter");
};
const seen = async (ms) => {
  try {
    await email.waitFor({ timeout: ms });
    return true;
  } catch {
    return false;
  }
};
await open("/customers/new");
if (!(await seen(60000))) throw Error("baseline: the email field is not shown at /customers/new");
say(`baseline ok (role ${role}, default ${defaultRole})`);
let failures = 0;
try {
  for (let round = 1; round <= rounds; round++) {
    mark(`round ${round} changes`);
    const before = auth();
    let made = 0;
    for (const [name, args] of changes) {
      const r = await post("/api/op", { name, args, confirm: true });
      if (!r.ok) {
        say(`round ${round}: ${name} refused: ${String(r.output).slice(0, 300)}`);
        continue;
      }
      made++;
      await pause(1500);
    }
    mark(`round ${round} undos`);
    const started = Date.now();
    const undos = [];
    for (let i = 0; i < made; i++) undos.push(await post("/api/undo", {}));
    const bad = undos.filter((u) => !u.ok);
    for (let i = 0; i < 100 && auth() !== before; i++) await pause(300);
    const fileBack = auth() === before;
    await page
      .getByText("Working…")
      .waitFor({ state: "detached", timeout: 120000 })
      .catch(() => {});
    await open("/customers/new");
    let shown = await seen(30000);
    let after = 30;
    if (!shown) {
      for (let tries = 0; tries < 4 && !shown; tries++) {
        await open("/customers/new");
        shown = await seen(30000);
        after += 30;
      }
      failures++;
      const status = execFileSync("git", ["status", "--short"], { cwd: dir, encoding: "utf8" });
      const text = await preview
        .locator("body")
        .innerText({ timeout: 5000 })
        .catch(() => "?");
      say(
        `round ${round}: FAIL made ${made}, undos refused ${bad.length}, file back ${fileBack}; shown after retries: ${shown} (${after} s); page: ${text.slice(0, 200).replace(/\n/g, " | ")}; git status: ${status.trim() || "clean"}`,
      );
      await page.screenshot({ path: `${out}.round${round}.png` });
      say(`studio log tail: ${log.slice(-3000)}`);
      // Which layer is stale: the route tree on disk, as the dev server serves it, the page
      // rendered on the server; then whether marking a file changed brings the page back.
      const tree = join(dir, "src/routeTree.gen.ts");
      const onDisk = readFileSync(tree, "utf8").includes("/customers/new");
      const served = await fetch(`http://localhost:${port + 1}/src/routeTree.gen.ts`)
        .then((r) => r.text())
        .catch((e) => `fetch failed ${e}`);
      const cookie = (await page.context().cookies(`http://localhost:${port + 1}`))
        .map((c) => `${c.name}=${c.value}`)
        .join("; ");
      const ssr = await fetch(`http://localhost:${port + 1}/customers/new`, { headers: { cookie } })
        .then(
          async (r) =>
            `${r.status} ${(await r.text()).includes("field:Customer.email") ? "has the field" : "no field"}`,
        )
        .catch((e) => `fetch failed ${e}`);
      say(
        `round ${round}: route tree on disk has /customers/new: ${onDisk}; served has it: ${served.includes("/customers/new")} (${served.length} chars); server render: ${ssr}`,
      );
      for (const file of [
        "src/routeTree.gen.ts",
        "src/routes/customers/new.tsx",
        "src/db/index.ts",
      ]) {
        utimesSync(join(dir, file), new Date(), new Date());
        await pause(3000);
        await open("/customers/new");
        const back = await seen(30000);
        say(`round ${round}: after marking ${file} changed: shown ${back}`);
        if (back) break;
      }
      if (process.env.STOP_AT_FAIL) break;
    } else
      say(
        `round ${round}: ok in ${Math.round((Date.now() - started) / 1000)} s (made ${made}, undos refused ${bad.length}, file back ${fileBack})`,
      );
  }
  const served = `http://localhost:${port + 1}/customers/new`;
  const cookie = async () =>
    (await page.context().cookies(`http://localhost:${port + 1}`))
      .map((c) => `${c.name}=${c.value}`)
      .join("; ");
  for (let i = 1; i <= Number(process.env.LABELS ?? 0); i++) {
    const label = `Mail ${i} ${Date.now() % 1000}`;
    const started = Date.now();
    const r = await post("/api/op", {
      name: "setText",
      args: { path: ["models", "Customer", "fields", "email", "label"], text: label },
      confirm: true,
    });
    if (!r.ok) {
      say(`label ${i}: refused: ${String(r.output).slice(0, 200)}`);
      continue;
    }
    let shown = -1;
    for (let tries = 0; tries < 300 && shown < 0; tries++) {
      const html = await fetch(served, { headers: { cookie: await cookie() } })
        .then((x) => x.text())
        .catch(() => "");
      if (html.includes(label)) shown = Date.now() - started;
      else await pause(100);
    }
    await pause(4000);
    const before = Date.now();
    const status = await fetch(served, { headers: { cookie: await cookie() } })
      .then((x) => x.status)
      .catch(() => 0);
    say(
      `label ${i}: shown by the server after ${shown} ms; next render ${Date.now() - before} ms (${status})`,
    );
  }
} finally {
  say(`done: ${failures} of ${rounds} rounds failed`);
  await browser.close();
  stop();
}
process.exit(failures ? 1 : 0);
