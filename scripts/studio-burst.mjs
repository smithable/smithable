// Quick runs of mixed changes against a local Studio, under a made load, and after each run: the
// files are clean, every page the spec lists answers from the server render with its own heading,
// and a page that is gone answers not found. For what only a busy machine shows (a preview left
// behind its files after back-to-back undos).
//
// Not in the gate. A heavy job, run by hand after `pnpm build`:
//   node scripts/studio-burst.mjs [--rounds 30] [--seed N] [--load N] [--out DIR] [--undo-slack MS]
// --undo-slack fails the run when undo's wait for the preview (its previewReady), at the 90th
// percentile over every round, is more than MS above the other changes' in the same run, or fewer
// than five of either were timed (T1870). Relative, because a loaded machine slows every change
// alike; the undo bug T1830 fixed made undo alone wait for an 8 s reload.
// TEST_STUDIO_PORT is Studio's port (default 4400); the preview takes the next one.
// No browser: only what the server renders is checked.
import { execFileSync, spawn } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { Worker } from "node:worker_threads";
import { loadSpec } from "../packages/cli/dist/validate.js";

const { values } = parseArgs({
  options: {
    rounds: { type: "string", default: "30" },
    seed: { type: "string", default: String(Date.now() % 100000) },
    load: { type: "string", default: String(Math.max(1, availableParallelism() - 2)) },
    out: { type: "string" },
    "undo-slack": { type: "string" },
  },
});
const rounds = Number(values.rounds);
const seed = Number(values.seed);
const load = Number(values.load);
const port = Number(process.env.TEST_STUDIO_PORT ?? 4400);
const studio = `http://localhost:${port}`;
const preview = `http://localhost:${port + 1}`;
const root = resolve(import.meta.dirname, "..");
const cli = join(root, "packages/cli/dist/bin.js");
const work = mkdtempSync(join(tmpdir(), "studio-burst-"));
const dir = join(work, "app");
if (!Number.isInteger(rounds) || rounds < 1)
  throw new Error("--rounds takes a whole number from 1.");
const out = values.out ? resolve(values.out) : mkdtempSync(join(tmpdir(), "studio-burst-out-"));
mkdirSync(out, { recursive: true });
const admin = "studio-test@smithable.ai";
const env = {
  ...process.env,
  XDG_CONFIG_HOME: join(work, "config"),
  SMITHABLE_TIMINGS: "1",
  GIT_AUTHOR_NAME: "burst",
  GIT_AUTHOR_EMAIL: "burst@example.invalid",
  GIT_COMMITTER_NAME: "burst",
  GIT_COMMITTER_EMAIL: "burst@example.invalid",
};

/** Seeded, so a failing run's changes can be made again. */
let state = seed;
const random = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (list) => list[Math.floor(random() * list.length)];

const run = (command, args) => execFileSync(command, args, { cwd: dir, env, encoding: "utf8" });
const spec = () => {
  const { ir } = loadSpec(dir, { out() {}, err() {} });
  if (!ir) throw new Error("The spec does not load.");
  return ir;
};

// The app: the CRM, with a landing page whose picture the runs switch.
console.log(`Seed ${seed}, ${rounds} rounds, load ${load}; results in ${out}`);
execFileSync("node", [cli, "new", dir, "--starter", "crm", "--admin", admin], {
  env,
  stdio: "ignore",
});
mkdirSync(join(dir, "public/images"), { recursive: true });
const PICTURES = ["burst-a.png", "burst-b.png"];
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
for (const name of PICTURES)
  writeFileSync(join(dir, "public/images", name), Buffer.from(PNG, "base64"));
run("git", ["add", "public/images"]);
run("git", ["commit", "-qm", "burst pictures"]);
run("node", [cli, "op", "addLandingPage", "welcome", "/welcome", "--setup"]);

let log = "";
let timings = [];
/** Each undo's previewReady in ms over the whole run, and every other change's. */
const undoWaits = [];
const otherWaits = [];
const slack = values["undo-slack"] === undefined ? undefined : Number(values["undo-slack"]);
if (slack !== undefined && !(Number.isFinite(slack) && slack >= 0))
  throw new Error("--undo-slack takes a number of ms.");
let server;
const workers = [];
/** Whether anything of Studio's group (the preview too) could still be signalled. */
const signal = (name) => {
  try {
    return Boolean(server?.pid) && process.kill(-server.pid, name);
  } catch {
    return false;
  }
};
const stop = async () => {
  for (const worker of workers) worker.terminate();
  signal("SIGTERM");
  for (let i = 0; i < 100 && signal(0); i++) await delay(100);
  signal("SIGKILL");
};
process.on("exit", () => signal("SIGTERM"));
for (const name of ["SIGINT", "SIGTERM"]) process.on(name, () => process.exit(130));

const until = async (what, ok, seconds = 300) => {
  for (let i = 0; i < seconds * 5; i++) {
    if (await ok().catch(() => false)) return;
    if (server.exitCode !== null) break;
    await delay(200);
  }
  throw new Error(`${what} did not answer.\n${log.slice(-3000)}`);
};
const get = (url, options) =>
  fetch(url, { redirect: "manual", signal: AbortSignal.timeout(60_000), ...options });

// --- Signing in, as a person does: a code by mail, which development keeps in the outbox.
const outbox = join(dir, "data/mail/outbox");
const mails = () =>
  existsSync(outbox)
    ? readdirSync(outbox)
        .filter((f) => !f.startsWith("."))
        .sort()
    : [];
const auth = (path, body) =>
  get(`${preview}/api/auth/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: preview },
    body: JSON.stringify(body),
  });
const signIn = async () => {
  const before = new Set(mails());
  const sent = await auth("email-otp/send-verification-otp", { email: admin, type: "sign-in" });
  if (!sent.ok) throw new Error(`Sending a code answered ${sent.status}.`);
  let mail;
  await until(
    "The code's mail",
    async () => {
      mail = mails().find((f) => !before.has(f));
      return Boolean(mail);
    },
    30,
  );
  const text = readFileSync(join(outbox, mail), "utf8");
  // Written in two groups of three: "123 456".
  const otp = / is (\d{3}) ?(\d{3})\./.exec(text)?.slice(1).join("");
  if (!otp) throw new Error(`No code in the mail:\n${text}`);
  const signed = await auth("sign-in/email-otp", { email: admin, otp });
  if (!signed.ok) throw new Error(`Signing in answered ${signed.status}.`);
  return signed.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
};

// --- The changes.
const api = async (path, body) => {
  const answer = await get(`${studio}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-smithable": "1" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(600_000),
  });
  const result = await answer.json().catch(() => undefined);
  // A change may be refused; a server error or an answer that is none is a fault.
  const fault = answer.status >= 500 || result === undefined;
  const ok = answer.ok && !fault && result.ok !== false;
  return { ok, fault, status: answer.status, result: result ?? {} };
};
const op = (name, args) => ({
  // A page this change adds, to be asked for even if the same burst takes it away again.
  route: name === "addPage" ? args.route : undefined,
  label: `${name} ${Object.values(args).join(" ")}`,
  send: () => api("/api/op", { name, args, confirm: true }),
});
const undo = { label: "undo", send: () => api("/api/undo", { confirm: true }) };
const redo = {
  label: "redo",
  // One that takes values away asks first: the digest of what it showed is the yes.
  send: async () => {
    const asked = await api("/api/redo", {});
    const { digest } = asked.result.confirmation ?? {};
    return digest ? api("/api/redo", { confirmationDigest: digest }) : asked;
  },
};

let added = 0;
/** One change that fits the spec as it stands, or none when it has nothing to change. */
const change = () => {
  const ir = spec();
  const extra = ir.pages.filter((p) => p.id.startsWith("extra"));
  const models = ir.models.map((m) => m.name).filter((name) => name !== "User");
  const add = () => {
    added++;
    return op("addPage", { page: `extra${added}`, model: pick(models), route: `/extra-${added}` });
  };
  const remove = () => extra.length > 0 && op("removePage", { page: pick(extra).id });
  // The roles as the auth file has them now; the administrators' stays whatever is asked.
  const auth = readFileSync(join(dir, "smithable.auth.yml"), "utf8");
  const roles = [...auth.matchAll(/^ {2}(\w+):[^\n]*\n {4}description:/gm)].map((m) => m[1]);
  const role = roles.find((name) => name !== "admin" && name !== "teacher");
  const kinds = [
    // Twice each: pages that come and go are what changes the routes.
    add,
    add,
    remove,
    remove,
    () => {
      const [from, to] = models.includes("FollowUp")
        ? ["FollowUp", "Reminder"]
        : ["Reminder", "FollowUp"];
      return models.includes(from) && op("renameModel", { from, to });
    },
    () => op("setDefaultAccess", { access: pick(["shared", "private"]) }),
    () => op("setTheme", { density: pick(["comfortable", "standard", "compact"]) }),
    () =>
      ir.pages.some((p) => p.id === "welcome") &&
      op("setSectionPicture", {
        page: "welcome",
        section: "hero",
        src: `images/${pick(PICTURES)}`,
        alt: "A picture",
      }),
    // Access and the assistant, as in the first fault this found its use for.
    () => op("grant", { role, what: pick(["read", "create"]), names: [pick(models)] }),
    // A role more or less, which is sometimes what a new person gets.
    () => {
      const kept = Object.fromEntries(roles.filter((n) => n !== "teacher").map((n) => [n, ""]));
      const more = random() < 0.7;
      return op("setRoles", {
        roles: more ? { ...kept, teacher: "Teaches the classes." } : kept,
        defaultRole: more && random() < 0.5 ? "teacher" : role,
      });
    },
    () => op("setPublic", { read: random() < 0.5 ? [pick(models)] : [] }),
    () => op("setAssistant", { for: random() < 0.5 ? ["signed-in"] : [] }),
    () => undo,
    () => redo,
  ];
  return pick(kinds)();
};
/** Every route a page has had: what the pages are checked against. */
const seen = new Set();
/** A burst: changes one after another, or a few and then as many undos at once. */
const burst = async (done) => {
  const make = async (step) => {
    if (!step) return;
    const { ok, fault, status, result } = await step.send();
    if (ok && step.route) seen.add(step.route);
    const why = ok
      ? ""
      : ` (refused ${status}: ${String(result.message ?? result.output).slice(0, 200)})`;
    done.push(step.label + why);
    if (fault) throw new Error(`${step.label}${why}`);
  };
  const count = 3 + Math.floor(random() * 6);
  // Half the rounds leave the preview time to take each change, so the undos meet it settled.
  const pace = random() < 0.5 ? 1500 : 0;
  for (let i = 0; i < count; i++) {
    await make(change());
    await delay(pace);
  }
  if (random() < 0.6) {
    const back = 2 + Math.floor(random() * 6);
    for (let i = 0; i < back; i++) await make(undo);
    if (random() < 0.3) await make(redo);
  }
};

// --- The checks.
const titles = () => {
  const text = readFileSync(join(dir, "src/generated/pages.ts"), "utf8");
  const block = /export const pageUi = \{([\s\S]*?)\n\} satisfies/.exec(text)?.[1] ?? "";
  return new Map(
    [...block.matchAll(/^ {2}"?(\w+)"?: \{\s*title: ("(?:[^"\\]|\\.)*")/gm)].map((m) => [
      m[1],
      JSON.parse(m[2]),
    ]),
  );
};
const unescaped = (html) => {
  // Until nothing changes, so taking one tag out cannot leave another behind.
  let text = html;
  let before;
  do {
    before = text;
    text = text.replace(/<!--[\s\S]*?-->|<[^>]+>/g, "");
  } while (text !== before);
  return text
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();
};

/** What each route should answer, from the files as they now are. */
const expected = (seen) => {
  const names = titles();
  const wanted = new Map();
  for (const page of spec().pages) {
    const landing = page.pattern.kind === "landing";
    const title = names.get(page.id);
    if (!landing && !title) throw new Error(`No title for the page ${page.id}.`);
    wanted.set(page.route, { status: 200, heading: landing ? undefined : title });
    // A list's form for a new record has a route of its own.
    if (existsSync(join(dir, "src/routes", page.route, "new.tsx")))
      wanted.set(`${page.route}/new`, { status: 200 });
  }
  for (const route of seen) if (!wanted.has(route)) wanted.set(route, { status: 404 });
  return wanted;
};
// What the round's first page with a server error said.
let broken;
const wrong = async (route, want, cookie) => {
  try {
    const answer = await get(`${preview}${route}`, { headers: { cookie } });
    const html = await answer.text();
    if (answer.status !== want.status) {
      if (answer.status >= 500) broken ??= `${route} answered: ${html.trim().slice(0, 1500)}`;
      return `${route}: ${answer.status}, not ${want.status}`;
    }
    if (want.status !== 200) return;
    const headings = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => unescaped(m[1]));
    if (!headings.length) return `${route}: no heading`;
    if (want.heading && !headings.includes(want.heading))
      return `${route}: heading ${JSON.stringify(headings)}, not ${JSON.stringify(want.heading)}`;
  } catch (error) {
    return `${route}: ${error.message}`;
  }
};
/** What is still wrong after a short while, and what was wrong only at first. */
const check = async (wanted, cookie) => {
  let still = [];
  let first;
  // The whole sweep again after a failure: a page that was right may have gone wrong meanwhile.
  for (let attempt = 0; attempt < 8; attempt++) {
    if (attempt) await delay(2000);
    still = [];
    for (const [route, want] of wanted) {
      const why = await wrong(route, want, cookie);
      if (why) still.push(why);
    }
    first ??= still;
    if (!still.length) break;
  }
  return { still, late: first.filter((why) => !still.includes(why)), routes: wanted.size };
};

const results = [];
try {
  server = spawn("node", [cli, "studio", dir, "--port", String(port)], {
    env,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [server.stdout, server.stderr]) {
    // A chunk can end inside a line: only whole lines are read, the rest waits for the next one.
    let rest = "";
    stream.on("data", (chunk) => {
      log += chunk;
      appendFileSync(join(out, "studio.log"), chunk);
      const lines = (rest + chunk).split("\n");
      rest = lines.pop();
      for (const line of lines) {
        if (!line.includes("[time] change")) continue;
        timings.push(line);
        try {
          const time = JSON.parse(line.slice(line.indexOf("{")));
          if (Number.isFinite(time.ms?.previewReady))
            (time.operation === "undo" ? undoWaits : otherWaits).push(time.ms.previewReady);
        } catch {}
      }
    });
  }
  await until("Studio", async () => (await get(`${studio}/api/project`)).ok);
  await until("The preview", async () => (await get(`${preview}/sign-in`)).ok);
  let cookie = await signIn();
  const start = await check(expected(seen), cookie);
  if (start.still.length) throw new Error(`Wrong before any change:\n${start.still.join("\n")}`);
  for (let i = 0; i < load; i++) workers.push(new Worker("for (;;) {}", { eval: true }));

  for (let round = 1; round <= rounds; round++) {
    const began = Date.now();
    timings = [];
    broken = undefined;
    const logFrom = log.length;
    for (const route of expected(seen).keys()) seen.add(route);
    // Someone looking at the app meanwhile: the server renders pages while the files change.
    let looking = true;
    const looked = (async () => {
      while (looking) {
        for (const route of seen) {
          if (!looking) break;
          await get(`${preview}${route}`, { headers: { cookie } })
            .then((answer) => answer.arrayBuffer())
            .catch(() => {});
        }
        await delay(100);
      }
    })();
    const changes = [];
    let found = { still: [], late: [] };
    let broke;
    try {
      await burst(changes);
      const settled = await get(`${preview}/__smithable/settled`, {
        signal: AbortSignal.timeout(600_000),
      });
      if (!settled.ok || (await settled.text()) !== "settled")
        throw new Error(`the preview's settled answered ${settled.status}.`);
    } catch (error) {
      // A change or the preview that never answers fails the round; the next one goes on.
      broke = `the burst did not finish: ${error.message}`;
    } finally {
      looking = false;
      await looked;
    }
    const dirty = run("git", ["status", "--porcelain"]).trim();
    // Signing in is a route of the app too: tried again, and the pages are checked either way.
    let lost;
    for (let attempt = 0; attempt < 8; attempt++) {
      if (attempt) await delay(2000);
      try {
        cookie = await signIn();
        lost = undefined;
        break;
      } catch (error) {
        lost = error.message;
      }
    }
    try {
      found = await check(expected(seen), cookie);
    } catch (error) {
      found.still.push(error.message);
    }
    if (lost) found.still.push(`signing in: ${lost}`);
    // No change leaves files for the next one to trip over.
    found.still.push(...changes.filter((line) => line.includes("Commit or discard")));
    if (broke) found.still.push(broke);
    if (dirty) found.still.push(`files not clean:\n${dirty}`);
    for (const route of expected(seen).keys()) seen.add(route);
    const result = {
      round,
      ms: Date.now() - began,
      changes,
      failures: found.still,
      late: found.late,
      routes: found.routes,
      timings,
    };
    results.push(result);
    writeFileSync(
      join(out, `round-${String(round).padStart(2, "0")}.json`),
      `${JSON.stringify(result, null, 2)}\n`,
    );
    console.log(
      `Round ${round}/${rounds}: ${found.still.length ? "FAILED" : "ok"}, ${changes.length} changes, ${found.routes ?? 0} routes, ${Math.round(result.ms / 1000)} s${found.late.length ? `, ${found.late.length} right only after a wait` : ""}`,
    );
    for (const why of found.still) console.log(`  ${why}`);
    // CI keeps only what is printed: the error the page gave, and what Studio and the app logged.
    if (found.still.length) {
      if (broken) console.log(`  ${broken}`);
      const logged = log
        .slice(logFrom)
        .split("\n")
        .filter((line) => line.trim() && !line.includes("[time]"));
      console.log(`  Logged in the round (the last 80 of ${logged.length} lines):`);
      for (const line of logged.slice(-80)) console.log(`    ${line}`);
    }
  }
} finally {
  await stop();
  const failed = results.filter((r) => r.failures.length);
  const slowest = results.toSorted((a, b) => b.ms - a.ms)[0];
  const p90 = (list) => {
    const sorted = list.toSorted((a, b) => a - b);
    const at = (q) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
    return sorted.length ? { median: at(0.5), p90: at(0.9), max: sorted.at(-1) } : undefined;
  };
  const undo = p90(undoWaits);
  const other = p90(otherWaits);
  const few = undoWaits.length < 5 || otherWaits.length < 5;
  const tooSlow = slack !== undefined && (few || undo.p90 > other.p90 + slack);
  const lines = [
    `Seed ${seed}, load ${load}: ${results.length}/${rounds} rounds, ${failed.length} failed.`,
    ...[
      ["undos", undoWaits.length, undo],
      ["other changes", otherWaits.length, other],
    ]
      .filter(([, , w]) => w)
      .map(
        ([what, n, w]) =>
          `Preview wait over ${n} ${what}: median ${w.median} ms, p90 ${w.p90} ms, max ${w.max} ms.`,
      ),
    ...(tooSlow
      ? [
          few
            ? `Too few timed (${undoWaits.length} undos, ${otherWaits.length} other changes) to check undo's slack of ${slack} ms.`
            : `Undo's p90 ${undo.p90} ms is more than ${slack} ms above the other changes' ${other.p90} ms.`,
        ]
      : []),
    ...failed.flatMap((r) => [
      `Round ${r.round}: ${r.changes.join("; ")}`,
      ...r.failures.map((f) => `  ${f}`),
    ]),
    ...(slowest ? [`Slowest, round ${slowest.round} (${slowest.ms} ms):`, ...slowest.timings] : []),
  ];
  writeFileSync(join(out, "summary.txt"), `${lines.join("\n")}\n`);
  console.log(lines.join("\n"));
  rmSync(work, { recursive: true, force: true });
  process.exitCode = failed.length || results.length < rounds || tooSlow ? 1 : 0;
}
