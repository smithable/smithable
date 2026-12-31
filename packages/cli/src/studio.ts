import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  type Assumption,
  describedWith,
  type Paused,
  PausedError,
  type Proposal,
} from "@smithable/ai";
import {
  builtInThemes,
  KEPT_PATH,
  type OperationArgs,
  PLUGIN_IMPORTS,
  pluginImports,
  themeThumbnail,
} from "@smithable/core";
import { aiState, goBackAtStart, providersFor } from "./ask.js";
import { betaObserver, readBeta } from "./beta.js";
import {
  type ChangeTiming,
  changeLine,
  changeTiming,
  during,
  type Followed,
  lapped,
} from "./change-timing.js";
import { SHUTDOWN_SIGNALS } from "./child-shutdown.js";
import { devServerEnv } from "./dev.js";
import { sayAsApp } from "./dev-server.js";
import {
  generationId,
  generationReceipt,
  generationRunning,
  hasGenerationReceipt,
  startGeneration,
} from "./generation-job.js";
import { asMade, git, noHistory, ownRepository, standing } from "./git.js";
import { hostedLevel } from "./hosted-level.js";
import { improvements } from "./improvements.js";
import { devServer, type Io, lapFrom, listening, portFault } from "./io.js";
import { checkKeptAfterChanges } from "./kept-run.js";
import { MARKS } from "./look-rules.js";
import { DRAFTS, RESUMES, readMark, removeMark, writeMark } from "./making-mark.js";
import { mcpServer } from "./mcp.js";
import { hostedMediaSource, mediaSyncer } from "./media-cache.js";
import type { ModelProgress } from "./model-progress.js";
import { openQuestions } from "./new.js";
import { starterFor } from "./new-access.js";
import { closeOldVersion, OLD_HOST, oldVersionsOffered } from "./old-version.js";
import type { Outcome, RuntimeStage } from "./op-flags.js";
import { stillCutOff } from "./op-recovery.js";
import { declaredPlugins, pluginFile, pluginPath } from "./plugins.js";
import {
  PREVIEW_TOKEN_DIGEST,
  PREVIEW_TOKEN_HEADER,
  previewConfig,
  previewTokenOf,
  tokenDigest,
  writePreviewConfig as writeConfig,
} from "./preview-editor.js";
import { previewProcess } from "./preview-process.js";
import { holdsProject, ProjectBusyError } from "./project-mutation.js";
import { PolicyError } from "./project-policy.js";
import { projectRevision } from "./project-revision.js";
import { warmTools } from "./project-worker.js";
import { type ProposalShown, proposalShown } from "./proposal-shown.js";
import { canRedo } from "./redo.js";
import {
  type AskingStage,
  DESCRIBED,
  type MakingStage,
  type Replacement,
  replaceProject,
} from "./replace.js";
import { buildReport, recordFailure, reportChoice, reportsTaken, traceIdOf } from "./report.js";
import { projectIndex, STATUS_TEXT } from "./rules.js";
import { doorAt, projectPeople } from "./sample-people.js";
import { sampleRunner } from "./sample-run.js";
import {
  childOptions,
  loadsNoProjectCode,
  projectUser,
  readOwn,
  readTreeOrNone,
  readTreeText,
  studioToken,
} from "./secrets.js";
import { endLeftovers, keepRecord, openStudio, STARTED_BY } from "./server-record.js";
import { sweepScratch } from "./stale-work.js";
import type { StudioContext } from "./studio-context.js";
import {
  closeStudioServer,
  eachAddress,
  listenAlsoOn,
  readJson,
  studioRequestUrl,
  TooLarge,
} from "./studio-http.js";
import { StudioInkWash } from "./studio-ink-wash.js";
import { askToOpen } from "./studio-open-question.js";
import { oldAppEcho } from "./studio-preview-log.js";
import { askRoutes } from "./studio-routes-ask.js";
import { changesRoutes } from "./studio-routes-changes.js";
import { contentRoutes } from "./studio-routes-content.js";
import { fixRoute } from "./studio-routes-fix.js";
import { ideaRoutes } from "./studio-routes-ideas.js";
import { lookRoutes, pictureRoutes } from "./studio-routes-look.js";
import { opRoute } from "./studio-routes-op.js";
import { panelRoutes, peopleRoute } from "./studio-routes-panels.js";
import { projectRoutes } from "./studio-routes-project.js";
import { reportRoutes } from "./studio-routes-report.js";
import { styleRoutes } from "./studio-routes-style.js";
import { redoRoute, undoRoute } from "./studio-routes-undo.js";
import { updateRoute } from "./studio-routes-update.js";
import { versionRoutes } from "./studio-routes-versions.js";
import { changeDetail, trace } from "./studio-trace.js";
import { changeTree } from "./tree-files.js";
import { loadSpec, projectTranslations } from "./validate.js";
import { readKept, verify } from "./verify.js";
import { warmPreview } from "./warm.js";

export {
  BODY_MAX,
  closeStudioServer,
  listenAlsoOn,
  readJson,
  studioRequestUrl,
  TooLarge,
} from "./studio-http.js";
export { oldAppEcho } from "./studio-preview-log.js";
export { labAdmin } from "./studio-routes-content.js";
export { cleanSvg, pictureBytes, pictureRefusal, unchangedEdit } from "./studio-routes-op.js";
export { changeDetail, editWords, ownFile, type TraceEntry, trace } from "./studio-trace.js";

/** The built Studio app (apps/studio), next to the CLI in the repository. */
/** A message shown once when Studio next opens, e.g. why a description could not be used. */
export const NOTICE = "data/.smithable/notice.txt";
/** Why this app is the starter and not the one described, kept while the app is (T1577). */
export const FALLBACK = "data/.smithable/fallback.txt";
// Installed from npm, the Studio app travels in the package (studio/, scripts/prepack.mjs); in the
// repository it is apps/studio's own build.
const PACKAGED = new URL("../studio/", import.meta.url).pathname;
const STUDIO = existsSync(join(PACKAGED, "index.html"))
  ? PACKAGED
  : new URL("../../../apps/studio/dist/", import.meta.url).pathname;

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

/** The Studio app itself; unknown paths get index.html (a single-page app). */
function sendPage(url: URL, res: ServerResponse): void {
  const path = normalize(url.pathname).replace(/^(\.\.[/\\])+/, "");
  let file = join(STUDIO, path);
  // The voice detector's files are not here (a local Studio fetches them from the docs site,
  // smith-speech.md §4.2): a plain 404 sends the page on to the next place at once.
  if (url.pathname.startsWith("/vad/") && !existsSync(file)) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not here.");
    return;
  }
  const page = join(STUDIO, "index.html");
  if (!existsSync(file) || !statSync(file).isFile()) file = page;
  // A built file's name carries a hash of its content, so the browser keeps it for good; the
  // page names the files of the version that runs, so it is asked for each time. Decided on the
  // file that is sent: a name from another version gets the page, which must not be kept.
  const keep = file.startsWith(join(STUDIO, "assets/"))
    ? "public, max-age=31536000, immutable"
    : file === page
      ? "no-cache"
      : undefined;
  res.writeHead(200, {
    "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
    ...(keep ? { "Cache-Control": keep } : {}),
  });
  res.end(readFileSync(file));
}

/**
 * Why a request may not reach Studio, if it may not. On this machine only this machine's own
 * addresses count, so a web page cannot reach the API through DNS rebinding. Behind a proxy
 * (--host) with a token (SMITHABLE_STUDIO_TOKEN), only requests carrying it: the proxy adds it,
 * so nothing else on the network can use Studio.
 */
export function refusal(
  headers: IncomingMessage["headers"],
  host: string | undefined,
  token: string | undefined,
  method = "GET",
  path = "/",
): { status: number; message: string } | undefined {
  // A change comes from Studio's own page: JSON with Studio's header (which a form or a simple
  // request from another site cannot send), and no other site's origin. MCP clients are not
  // pages and send no origin: one that names another site is a page there (MCP's own advice).
  const sameSite = !headers.origin || URL.parse(headers.origin)?.host === headers.host;
  if (path === "/mcp" && !sameSite)
    return { status: 403, message: "Only Studio's own page or an MCP client may use /mcp." };
  if (!["GET", "HEAD"].includes(method) && path !== "/mcp") {
    if (
      headers["x-smithable"] !== "1" ||
      !String(headers["content-type"] ?? "").startsWith("application/json") ||
      !sameSite
    )
      return { status: 403, message: "Only Studio's own page can make changes." };
  }
  if (!host) {
    const name = (headers.host ?? "").replace(/:\d+$/, "");
    return ["localhost", "127.0.0.1", "[::1]"].includes(name)
      ? undefined
      : { status: 403, message: "Unknown host." };
  }
  if (!token) return undefined;
  const given = headers["x-smithable-studio-token"];
  // Both hashed first, so the compare takes the same time whatever the length given: a length
  // check before it would say how long the token is (a second reviewer, 2026-10-17).
  const digest = (text: string) => createHash("sha256").update(text).digest();
  const ok = typeof given === "string" && timingSafeEqual(digest(given), digest(token));
  return ok ? undefined : { status: 401, message: "Studio needs its token." };
}
/**
 * `smithable studio [dir]`: the local daemon (ARCHITECTURE §11). It runs the app's dev
 * server as the preview (the Local runtime) and serves the Studio app with a small API:
 * the project, operations, undo, the last change's diff, and events.
 */

/**
 * A declared plugin's code as Studio serves it to the tab: the project's own file, or none, and
 * none where Studio loads no project code (hosted, beside a secret): the tab is Studio's origin.
 * A file that imports or requires is not handed over: the tab gets a module that says why.
 */
export const projectPlugin = (dir: string, name: string): Buffer | undefined => {
  if (loadsNoProjectCode() || !declaredPlugins(dir).includes(name)) return undefined;
  const code = readTreeOrNone(pluginPath(dir, name));
  return code && pluginImports(code.toString("utf8"))
    ? Buffer.from(`throw new Error(${JSON.stringify(PLUGIN_IMPORTS)});\n`)
    : code;
};

/** A declared plugin as the tab is told of it: what to import, or why it is not loaded. */
export type TabPlugin = { name: string; path: string; version: number } | { refused: string };

/**
 * The declared plugins for the tab, each with a version for its module cache and its path for what
 * is said of it, or refused in the CLI's words; none where projectPlugin serves none.
 */
export const tabPlugins = (dir: string): TabPlugin[] =>
  loadsNoProjectCode()
    ? []
    : declaredPlugins(dir).map((name, i, names) => {
        try {
          const path = pluginFile(dir, name, names.slice(0, i));
          return { name, path, version: statSync(path).mtimeMs };
        } catch (error) {
          return { refused: (error as Error).message };
        }
      });

export async function studio(
  dir: string,
  io: Io,
  port: number,
  options: {
    host?: string;
    previewUrl?: string;
    home?: string;
    insecure?: boolean;
    /**
     * The project may be replaced by another app, once (a hosted workspace that waits for
     * whoever claims it; docs/design/fast-start.md). Never for a person's own project.
     */
    replaceable?: boolean;
  } = {},
): Promise<number> {
  checkKeptAfterChanges("studio");
  // On the network, Studio without a token would let anyone who reaches it change the project:
  // a workspace image started without one refuses to run rather than run open.
  if (options.host && !studioToken() && !options.insecure) {
    io.err(
      `Studio would listen on ${options.host} without a token. Set SMITHABLE_STUDIO_TOKEN (the proxy sends it as X-Smithable-Studio-Token), or pass --insecure to allow anyone who can reach it to change the project.\n`,
    );
    return 1;
  }
  sweepScratch();
  // Where the project is now, in full: a relative folder follows this process when it is moved.
  const folder = resolve(dir);
  const manifest = join(folder, "smithable.yml");
  const previewPort = port + 1;
  // A second Studio on a project would share its preview's files and close its old version: it is
  // told of the first instead. Behind a proxy a workspace has one, and always starts.
  const refuse = (open: number) => {
    io.err(`Studio is already open on this project: http://localhost:${open}\n`);
    return 1;
  };
  const open = options.host ? undefined : await openStudio(folder);
  if (open !== undefined) return refuse(open);
  // What a closed terminal or a crash left running has the port.
  await endLeftovers(folder, io.err);
  // An interrupted change goes back before anything reads the project. Where records entered since
  // would go with it, it waits for the person's answer, which the next change asks for.
  const interrupted: Outcome = {};
  await goBackAtStart(dir, io, { outcome: interrupted, cutOffApart: true });
  const { ir, path } = loadSpec(dir, io);
  if (!ir && !interrupted.cutOff) {
    if (!existsSync(path))
      io.err(
        "To create a project, run `smithable new my-app`, then run `smithable studio` inside `my-app`.\n",
      );
    return 1;
  }
  if (!existsSync(join(STUDIO, "index.html"))) {
    io.err("The Studio app is not built: run `pnpm build` in the Smithable repository.\n");
    return 1;
  }
  // Half written, the project cannot be shown until the change has gone back: that is asked alone.
  if (!ir) {
    const answered = await askToOpen(dir, io, interrupted, {
      port,
      host: options.host,
      refused: (req, path) => refusal(req.headers, options.host, studioToken(), req.method, path),
      page: sendPage,
    });
    if (answered !== "open") return answered === "stopped" ? 0 : 1;
  }
  // Before anything is started. The preview of a Studio that was just stopped may still be ending.
  const taken =
    (options.host ? undefined : await portFault(port)) ?? (await portFault(previewPort, 5000));
  // Behind a proxy only the preview's port is looked at (listening, below, answers for Studio's),
  // and Studio starts without it: the project can still be opened, and the preview keeps trying.
  if (taken && options.host)
    io.err(`${taken.trimEnd()} Studio starts without the app's preview, which keeps trying.\n`);
  else if (taken) {
    io.err(taken);
    return 1;
  }
  // Recorded before the rest of the start, so one that comes during it is told of this one.
  const record = keepRecord(folder, "studio", port, io.err);
  if (record.other !== undefined && !options.host) return refuse(record.other);
  // The local Vite listener may resolve localhost to either loopback family.
  const localPreview = `http://localhost:${previewPort}`;
  const preview = options.previewUrl ?? localPreview;
  // Two identities for the look editor. The preview's, `previewId`, is fixed for this Studio run:
  // it goes in the preview's config and in its tickets, and the frame answers to it. The project's,
  // `lookProject`, is new every time the app is replaced by another (Smith's new draft): an Apply
  // or a Save asked for the old one is refused (/api/op's check). Only the first is written to the
  // preview's config, so a change never touches that file: a running dev server restarts when it
  // changes.
  const previewId = randomUUID();
  const configuredParent = process.env.STUDIO_ORIGIN;
  const parentUrl = configuredParent ? URL.parse(configuredParent) : undefined;
  const lookOrigins = options.host
    ? parentUrl &&
      parentUrl.origin === configuredParent &&
      ["https:", "http:"].includes(parentUrl.protocol)
      ? [parentUrl.origin]
      : []
    : [`http://localhost:${port}`, `http://127.0.0.1:${port}`];
  // The key that signs the look editor's preview tickets (look-ticket.ts): a secret of its own,
  // new each start and never the Studio bearer, since the preview's process holds it in full
  // (SMITHABLE_LOOK_KEY) to verify tickets. Of the Studio bearer the preview gets the digest only.
  const lookKey = randomBytes(32).toString("hex");
  // Behind a proxy the preview takes a credential of its own on every request (the editor plugin's
  // guard), derived from Studio's token and refused by Studio; the daemon's own requests to it carry
  // it too. The preview's process gets the credential's digest only, and Studio's token never.
  const hostToken = options.host ? studioToken() : undefined;
  const previewToken = hostToken ? previewTokenOf(hostToken) : undefined;
  const previewHeaders: Record<string, string> = previewToken
    ? { [PREVIEW_TOKEN_HEADER]: previewToken }
    : {};
  // Neither Studio's token nor the model key: the app's code runs in this process (secrets.ts).
  const previewEnv = childOptions().env;
  if (previewToken) previewEnv[PREVIEW_TOKEN_DIGEST] = tokenDigest(previewToken);
  previewEnv.SMITHABLE_LOOK_KEY = lookKey;
  // The development door's secret (sample-users.md §4), new each start: the sample users act
  // through it, and nobody without it can, a hosted preview's visitors included.
  const doorSecret = randomBytes(24).toString("hex");
  previewEnv.DEV_DOOR_SECRET = doorSecret;
  const logs: string[] = [];
  const clients = new Set<ServerResponse>();
  let checkingRuntime = false;
  let runtimeProgress: { stage: RuntimeStage; startedAt: number } | null = null;
  const runtimeSnapshot = () => runtimeProgress && { ...runtimeProgress, observedAt: Date.now() };
  const head = () => {
    const result = git(dir, ["rev-parse", "--short", "HEAD"]);
    return result.ok && /^[a-f0-9]{4,40}$/.test(result.out) ? result.out : undefined;
  };
  let observedHead = head();
  const observeHead = () => {
    const revision = head();
    if (revision) observedHead = revision;
    return revision;
  };
  let pendingPreviewRefreshes = 0;
  const whileRefreshing = async <T>(work: () => Promise<T>): Promise<T> => {
    pendingPreviewRefreshes++;
    try {
      return await work();
    } finally {
      pendingPreviewRefreshes--;
    }
  };
  // What the pages were last told of the project, as a number that only grows in this run: a project
  // read and a stream's opening both carry it, so a page knows whether it missed any between them.
  const run = randomUUID();
  let told = 0;
  const toldAt = () => `${run}.${told}`;
  const send = (event: string, data: unknown) => {
    if (event === "changed" && !(data as { change?: string } | null)?.change) observeHead();
    if (["changed", "making", "waiting", "beta"].includes(event)) told++;
    for (const client of clients)
      client.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  // The beta file written by the hosted service at a sandbox's hand-over (smith-first.md §8): its
  // facts sent to the page when it changes, without reloading anything.
  // Sampled against the state the page was last given, by an event or a project read (T2655).
  const beta = betaObserver(
    () => readBeta(dir),
    (value) => send("beta", value),
  );
  setInterval(beta.sample, 2000).unref();
  // When the app was last replaced: the dev server's last word about the old app's modules comes
  // just after, and is not about the app that is here now.
  let replacedAt = 0;
  const log = (text: string) => {
    for (const line of text.split("\n").filter((l) => l.trim())) {
      if (oldAppEcho(line, dir, replacedAt)) continue;
      logs.push(line);
      if (logs.length > 500) logs.shift();
      send("log", line);
    }
  };

  /** The preview's failure to answer, recorded once until it answers (and its report sent once). */
  let stuck: { report?: "sent" | "offer" } | undefined;
  const previewAnswers = () =>
    fetch(`${localPreview}/health`, {
      headers: previewHeaders,
      signal: AbortSignal.timeout(2000),
    }).then(
      (answer) => answer.ok,
      () => false,
    );
  /**
   * Tells Studio to reload the preview once the dev server has taken in a change: a moment
   * first (TanStack Start is still rebuilding after its watcher goes quiet), then the editor
   * plugin's /__smithable/settled. Reloading earlier can leave the preview's request hanging;
   * an operation that finished quickly made that likely. The operation's own answer does not
   * wait for this.
   */
  const settled = () =>
    new Promise((r) => setTimeout(r, 800))
      .then(() =>
        fetch(`${localPreview}/__smithable/settled`, {
          headers: previewHeaders,
          signal: AbortSignal.timeout(5000),
        }),
      )
      .catch(() => undefined);
  const settledAndRenders = () => settled().then(renders);
  /**
   * The watcher being quiet is not the server being whole: under load, TanStack Start writes
   * the route tree and rebuilds its modules for seconds after, and a page loaded then met a
   * loader or a server function mid-rebuild (the sign-in page without its data, crashed).
   * So the preview reloads only once the server renders a page cleanly: the app's front
   * page (which sends a visitor to the sign-in page where there is one), asked for until it
   * answers without a server error and without the error page's mark (a not-found page is a
   * clean answer), up to twenty seconds. The first answer also warms the server's modules.
   */
  const renders = async () => {
    const until = Date.now() + 20000;
    while (Date.now() < until) {
      const clean = await fetch(`${localPreview}/`, {
        headers: previewHeaders,
        signal: AbortSignal.timeout(5000),
      }).then(
        async (answer) =>
          answer.status < 500 && !(await answer.text()).includes('data-kit="error"'),
        () => false,
      );
      if (clean) return true;
      await new Promise((r) => setTimeout(r, 300));
    }
    return false;
  };
  // The project's stored pictures, fetched in a hosted workspace (media-storage.md §4): each one
  // cached is asked for again at start, and what a change puts in use is in place before the
  // preview reloads. Locally there is no source.
  const mediaSource = hostedMediaSource();
  const media = mediaSource ? mediaSyncer(dir, mediaSource, (line) => io.err(line)) : undefined;
  void media?.sync(true);
  // One line per change with SMITHABLE_TIMINGS (change-timing.ts), once the preview answers again.
  // The plain clock of the step lines starts here too: an undo has no start among its laps.
  const timeChange = (operation: string) => {
    lapFrom();
    return changeTiming(operation);
  };
  // An undo has no laps of its own: what its run leaves over is its lap.
  const undoing = <T>(timing: ChangeTiming, run: () => Promise<T>) =>
    during(timing, async () => {
      const result = await run();
      lapped("undo");
      return result;
    });
  const report = (timing: ChangeTiming, after: Followed) => {
    if (process.env.SMITHABLE_TIMINGS) process.stderr.write(`${changeLine(timing, after)}\n`);
  };
  // Resolves once the preview has answered again and Studio was told.
  const changed = (
    data: unknown,
    timing = changeTiming("other"),
    revision = head(),
  ): Promise<void> => {
    // Read now: a later change may have moved on by the time the preview answers.
    if (revision) observedHead = revision;
    const after: Followed = { change: revision };
    let step = Date.now();
    const lap = () => {
      const ms = Date.now() - step;
      step = Date.now();
      return ms;
    };
    return whileRefreshing(async () => {
      await settled();
      after.devServer = lap();
      const clean = await renders();
      after.previewReady = lap();
      if (!clean) after.previewTimedOut = true;
      const files = await media?.sync();
      if (files !== undefined) Object.assign(after, { mediaSync: lap(), mediaFiles: files });
      // The commit it reached, so a client can wait for its own change, not count events.
      send("changed", { ...(data as object), change: after.change });
      report(timing, after);
    });
  };
  // The sample users (sample-users.md §4–§6), acting in the preview through its door.
  const people = sampleRunner({
    door: doorAt(localPreview, doorSecret, previewHeaders),
    load: projectPeople(dir),
    providers: () => providersFor(process.env, dir),
    changed: (state) => send("people", state),
  });
  // The preview runs with the editor (select, drag columns) through a wrapper config in data/,
  // which Git ignores: the app's own config and builds stay as they are.
  const config = join("data", ".smithable", "preview.vite.config.mjs");
  // Packages in a pnpm virtual store outside the project (hosted workspaces with a prepared
  // dependency set) may be served too.
  const store = process.env.pnpm_config_virtual_store_dir;
  // Its text is the same for the whole run (previewId, never the rotating lookProject), so a
  // change leaves the file alone (writePreviewConfig writes only a text that is not there).
  const writePreviewConfig = () =>
    writeConfig(
      join(dir, config),
      previewConfig(
        options.previewUrl,
        store ? [resolve(dir), resolve(store)] : undefined,
        // Studio reloads the preview itself after a change (one reload, when the daemon says so);
        // on a host, the preview takes Studio's token on every request.
        {
          holdUpdates: true,
          token: Boolean(previewToken),
          ...(lookOrigins.length
            ? {
                look: {
                  project: previewId,
                  parentOrigins: lookOrigins,
                  previewOrigin: new URL(preview).origin,
                },
              }
            : {}),
        },
      ),
    );
  writePreviewConfig();
  const previewServer = previewProcess(() => {
    const child = spawn(...devServer(dir, previewPort, { config, host: options.host }), {
      cwd: dir,
      ...childOptions({
        ...devServerEnv(previewEnv),
        BETTER_AUTH_URL: preview,
        NO_COLOR: "1",
        ...STARTED_BY,
      }),
      detached: true,
    });
    record.server(child.pid);
    if (options.host) child.stdout?.on("data", (d) => log(String(d)));
    else void sayAsApp(child.stdout, log);
    child.stderr?.on("data", (d) => log(String(d)));
    // Once it answers, a preview that is stuck again later is a new failure to report.
    const { closed } = previewServer;
    void warmPreview(localPreview, log, undefined, previewHeaders, closed).then(async () => {
      if (!closed.aborted && (await previewAnswers())) stuck = undefined;
    });
    return child;
  }, log);
  const { start: startApp, stop: stopApp } = previewServer;
  /** What decides the install, to tell whether a change put other packages in place. */
  const installed = () => {
    return JSON.stringify(
      ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"].map((name) => {
        const path = join(dir, name);
        return existsSync(path) ? readFileSync(path, "utf8") : null;
      }),
    );
  };
  /**
   * After the database was put back (an undo, a redo, a change that was rolled back): the
   * preview opens it again, without being started again. Its dev server takes in the files that
   * went back as it takes in any change, and a start costs 15 s in a hosted workspace. Only
   * when the packages changed with it (an owner's own package came or went) is it started
   * again, since what it had loaded may be gone.
   */
  const restored = (packagesBefore: string, timing?: ChangeTiming): Promise<void> => {
    if (installed() !== packagesBefore) {
      const after: Followed = { change: observeHead(), previewRestarted: true };
      const since = Date.now();
      return whileRefreshing(async () => {
        stopApp();
        startApp();
        const files = await media?.sync();
        const synced = Date.now();
        if (files !== undefined)
          Object.assign(after, { mediaSync: synced - since, mediaFiles: files });
        send("changed", { change: after.change });
        if (!timing || !process.env.SMITHABLE_TIMINGS) return;
        if (!(await renders())) after.previewTimedOut = true;
        after.previewReady = Date.now() - synced;
        report(timing, after);
      });
    }
    return changed({}, timing);
  };
  // An old version a crash left open is removed before anything else (old-version-preview.md §3.6);
  // a server of it that cannot be told for its own (no /proc) is named below, once notice is there.
  const leftover = closeOldVersion(dir).unstopped;
  process.once("exit", () => closeOldVersion(dir));
  // Old versions run beside the preview on this machine's ports, which a hosted workspace has not
  // got (a visitor's own localhost) and whose memory it has not got either: there, until the
  // service passes a second port (old-version-preview.md §6), none is offered or opened.
  const oldVersions = oldVersionsOffered(options.host);

  // Each surface holds one pending proposal. Asking for help must leave the wizard's proposal usable.
  const pending: Partial<
    Record<
      "standard" | "referenceHelp",
      {
        id: string;
        request: string;
        proposal: Proposal;
        base?: string;
        held?: string;
        again?: string;
        unseen?: true;
      }
    >
  > = {};
  // An undo of the newest change (a revert and the snapshot put back) runs none of a change's
  // checks: its revision gets a result that says so, the spec checked (change-verified.md §7).
  // Written after the undo has answered and the preview has its database back: run inside the
  // request, it held Studio up while the preview's connection pointed at the replaced file, and
  // the preview could stay on a refusal (A 237's gates, 2026-11-08). It waits for the preview
  // to answer again: the check runs synchronously, and started on a timer it held up the
  // preview's own readiness poll, so an undo waited ~9 s where a change waits under one (T1830).
  // The undo's revision is read now: a change made while the preview settles has checks of its
  // own, and verify() checks what is on disk, so a moved HEAD leaves the undo's check out. A
  // preview that never settled still gets the check.
  const undoResult = (ready: Promise<void>) => {
    const undone = git(dir, ["rev-parse", "HEAD"]).out.trim();
    const check = () =>
      setTimeout(() => {
        try {
          const head = git(dir, ["rev-parse", "HEAD"]).out.trim();
          if (head !== undone) return;
          if (!readKept(dir, head, "studio") && !readKept(dir, head, "local"))
            verify(dir, { out: () => {}, err: () => {} }, { depth: "change", where: "studio" });
        } catch (error) {
          log(`Could not keep the undo's result: ${(error as Error).message}\n`);
        }
      }, 0);
    ready.then(check, (error) => {
      log(`The preview did not answer after the undo: ${(error as Error).message}\n`);
      check();
    });
  };
  // What a proposal will do before Apply (change-verified.md §4, §5.2): its consequences on
  // the project as it is now, every check not run, and the revision it was made against.
  const proposalVerification = (steps: { op: string; args: OperationArgs }[]): ProposalShown => {
    // What it will do is worked out beside the proposal: a failure here never loses the proposal,
    // and its Apply does not take anything away unseen (studio-routes-ask.ts).
    try {
      return proposalShown(dir, steps, "studio");
    } catch (error) {
      log(`Could not work out what the proposal will do: ${(error as Error).message}\n`);
      return { base: projectRevision(dir), failed: true };
    }
  };
  /**
   * Smith's thread lines that left no change (answers, questions, discarded proposals; A 152):
   * the same in every tab and after a reload, while Studio runs. Kept in memory only, never in
   * the project, so nothing of a conversation is committed.
   */
  let said: { at: string; request: string; reply: string }[] = [];
  /** Whether the project may still be replaced by another app (once; see the option). */
  let replaceable = options.replaceable === true;
  /**
   * A described app that is being made for this workspace while its person already looks at
   * Studio (docs/design/while-it-is-made.md): what they asked for, where the making is, when it
   * began and how long it usually takes, and the draft's files once the model has answered
   * (the page makes "What it does" from them). Until it is in place the project on disk is
   * still the one that waited here, which is nobody's app.
   */
  let making:
    | {
        description: string;
        stage: AskingStage | MakingStage | "failed";
        /** What the description leaves open, while the person is asked (stage "asking"). */
        questions?: { about?: string; question: string; options: string[] }[];
        /** The choices the draft made where the description left the shape open (smith-first.md §4). */
        assumptions?: Assumption[];
        since: string;
        usual?: number;
        files?: { spec?: string; auth?: string; content?: string; ux?: string; context?: string };
        /** While a local model reads or drafts: which, how long so far, how much it wrote (T2913). */
        model?: ModelProgress;
        /** A starter is being made instead of the description's app: said on the page. */
        instead?: string;
        error?: string;
      }
    | undefined;

  /** Studio offers the last failure's report, recorded `since` then, unless told never to. */
  const offerReport = (since = ""): "offer" | undefined => {
    const built = buildReport(dir, logs);
    return !built || built.at < since || reportChoice() === "never" || !reportsTaken()
      ? undefined
      : "offer";
  };

  /** Runs a command with its output captured for the response. */
  const capture = async (fn: (io: Io) => number | Promise<number>) => {
    let output = "";
    const code = await fn({ out: (t) => (output += t), err: (t) => (output += t) });
    log(output);
    return { ok: code === 0, output: output.trim() };
  };

  // A message for the first to open Studio, left by whoever made the project (a hosted
  // workspace says why a description could not be used), shown once.
  const noticeFile = join(dir, NOTICE);
  /** The description a starter came instead of, until the person next sends Smith something. */
  const describedFile = join(dir, DESCRIBED);
  const described = () => {
    try {
      return readOwn(describedFile)?.trim() || undefined;
    } catch {
      return undefined;
    }
  };
  let notice = readTreeOrNone(noticeFile, 64 * 1024)
    ?.toString("utf8")
    .trim();
  // Each notice has an id of its own, so a late acknowledgement of one never takes another in the
  // same words (T1602); and whether it is the maker's file, which goes once it is seen. The id is
  // this run's and a number that only grows ("<run>.<n>"), so the page can tell a late read's older
  // notice from a newer one and leave the newer on the page (T1604).
  const noticeRun = randomUUID();
  let noticeCount = 0;
  const nextNoticeId = () => `${noticeRun}.${++noticeCount}`;
  let noticeId = nextNoticeId();
  let noticeInFile = Boolean(notice);
  /** An app is coming in: the notice file may be the old app's or the new one's. */
  let replacing = false;
  const tell = (text: string) => {
    notice = text;
    noticeId = nextNoticeId();
    noticeInFile = false;
  };
  // The maker's message is also why this app is not the one described (a description that fell
  // back to the starter, T1577), and that holds for as long as the app does: kept for every read of
  // /api/project, not only the first, so whoever looks after the page's first read still sees it.
  // In a file of its own, so a Studio started again on the same app (a workspace woken) has it too.
  const fallbackFile = join(dir, FALLBACK);
  const keepFallback = (reason: string | undefined) =>
    changeTree([{ path: fallbackFile, data: reason ? `${reason}\n` : null }]);
  let fallback = notice;
  if (fallback) keepFallback(fallback);
  else
    fallback =
      readTreeOrNone(fallbackFile, 64 * 1024)
        ?.toString("utf8")
        .trim() || undefined;
  // After the maker's message, which stays the reason for a starter: what a change that was cut off
  // means for the app that is shown.
  const wentBack =
    interrupted.recovered ??
    (interrupted.cutOff &&
      `${interrupted.cutOff.question} The app is shown as that change left it, and you are asked at your next change.`);
  if (wentBack) {
    const inFile = noticeInFile;
    tell([notice, wentBack].filter(Boolean).join(" "));
    noticeInFile = inFile;
  }
  // A leftover server Studio could not stop: if its port still answers, the person is told.
  if (leftover)
    void fetch(`http://${OLD_HOST}:${leftover.port}/`, { signal: AbortSignal.timeout(3000) }).then(
      () => {
        tell(
          `An old version's server from before may still be running (process ${leftover.pid}, port ${leftover.port}). Studio cannot tell it is its own on this system, so it left it; stop it if it is.`,
        );
      },
      () => {},
    );
  // The maker's file stays until Builder says it showed the notice (/api/notice/seen), so a Studio
  // started again before that still has it (T1599).

  const state = () => {
    const quiet = { out: () => {}, err: () => {} };
    const { ir, auth, themes } = loadSpec(dir, quiet);
    const read = (f: string) => readTreeText(join(dir, f));
    const better = improvements(read(MARKS), auth);
    // Read once for everything below that asks it of Git: each asking is a process of its own.
    const history = standing(dir);
    return {
      at: toldAt(),
      name: ir?.app.name ?? "",
      // The themes the ux file may name, each with its picture, for the Look tab's cards.
      themes: [...builtInThemes(), ...(themes ?? [])].map((t) => ({
        name: t.name,
        source: t.source,
        font: t.font,
        thumbnail: themeThumbnail(t),
      })),
      // The project's own themes as parsed, for the engine in the tab to validate the ux file.
      ownThemes: themes ?? [],
      files: {
        spec: read("smithable.yml"),
        auth: read("smithable.auth.yml"),
        content: read("smithable.content.yml"),
        ux: read("smithable.ux.yml"),
        context: read("smithable.context.yml"),
        kept: read(KEPT_PATH),
        translations: projectTranslations(dir),
      },
      // Each model's sample records as written, for an outgoing mail's preview in Content.
      samples: Object.fromEntries(
        (ir?.models ?? []).flatMap((m) => {
          const text = read(`samples/${m.name}.yml`);
          return text === undefined ? [] : [[m.name, text]];
        }),
      ),
      // For the engine in the tab, which imports them from /api/plugins/; the version is for
      // its module cache.
      plugins: tabPlugins(dir),
      concepts: ir && auth ? projectIndex(dir, ir, auth).concepts : [],
      ruleStatusText: STATUS_TEXT,
      trace: trace(dir, history),
      // A new app opens with the look picker; one changed since it was made does not (T1163).
      ...(asMade(dir, history.own) ? { asMade: true as const } : {}),
      // Nothing has been recorded yet, which `asMade` alone does not tell from a changed app.
      ...(noHistory(dir) ? { noHistory: true as const } : {}),
      // Made from a website: what was measured to be better (from-website-looks.md §3).
      ...(better ? { improvements: better } : {}),
      revision: projectRevision(dir, true, history),
      // Whether Redo has a change it can make again.
      canRedo: canRedo(dir, history),
      // The Look entry shows only where its tickets can be minted: on a host, that needs a valid
      // STUDIO_ORIGIN for the parent origin.
      ...(lookOrigins.length ? { lookProject: ctx.lookProject } : {}),
      preview,
      ...(options.home ? { home: options.home } : {}),
      // On the person's own machine, where their editor can open the project's files.
      ...(options.host ? {} : { localDir: resolve(dir) }),
      // Whether Changes offers "See this version" (old-version-preview.md): not when hosted.
      ...(oldVersions ? { oldVersions: true as const } : {}),
      ...((found) => (found ? { beta: found } : {}))(beta.read()),
      // Where Smith's requests may go, for his AI notice (legal-1.0 U6), and where he may hear and
      // speak, from the same policy (smith-speech.md §3).
      ...aiState(process.env, dir),
      // Smithable's privacy page speaks for the hosted service's model only; a self-hosted Studio
      // sends to its own provider, so it links none.
      ...(hostedLevel() ? { aiPrivacy: "https://smithable.ai/legal/privacy" } : {}),
      // The hosted service's workspaces (it sets the level) run on its model, which it pays for:
      // Studio's change lines then show no amounts (T750, Johan 2026-11-13).
      ...(hostedLevel() ? { servicePays: true as const } : {}),
      // Where no kept rule is tried yet (keep-checking.md §8), as the release review says it.
      ...(options.home || hostedLevel() ? { hosted: true as const } : {}),
      ...(notice ? { notice, noticeId } : {}),
      ...(described() ? { described: described() } : {}),
      ...(fallback ? { fallback } : {}),
      ...(making ? { making } : {}),
      ...(waiting.length ? { waiting } : {}),
    };
  };

  /** What a replacement was asked with; a making that fails is tried again with it. */
  type Asked = Replacement & {
    wait?: boolean;
    usual?: number;
    /** Studio reads the description and asks what it leaves open, before the draft. */
    ask?: boolean;
  };
  /** Takes the person's answers to the questions that are being asked. */
  let answer: ((answers: string[]) => void) | undefined;
  /** What the person typed while their app was being made, to be made once it is in place. */
  let waiting: string[] = [];
  let asked: Asked | undefined;
  /** Studio is stopping: a making that ends now is left in its mark for the next start. */
  let stopping = false;
  /** A mark that could not be removed: the project stays closed, so that nothing is replaced. */
  let held = false;
  /**
   * The making is over: where it failed the words stay for Smith's box, and its mark goes before
   * the project opens to changes again.
   */
  const endMaking = (failed?: string) => {
    try {
      // The words first: a mark goes only once they are safe without it.
      if (failed) changeTree([{ path: describedFile, data: failed }]);
      removeMark(dir);
    } catch (error) {
      held = true;
      log(String(error));
    }
  };
  /** A local model's progress, while its call runs: the making's stage stays as it is (T2913). */
  const showModel = (model?: ModelProgress) => {
    if (!making || making.stage === "failed") return;
    const { model: _, ...was } = making;
    making = { ...was, ...(model ? { model } : {}) };
    send("making", making);
  };
  const replaceWith = async (to: Asked, paused?: Paused) => {
    // The notice file comes and goes with the app's other files (replace.ts writes the new app's
    // tree whole): an app that came in brings its own or none, and a replace refused or failed
    // before it leaves the old app's notice and its reason as they were, for a Studio started again
    // too (T1602). Meanwhile an acknowledgement is answered "say it again" and touches nothing: by
    // then the file may be the new app's.
    replacing = true;
    const result = await capture((io) =>
      replaceProject(
        dir,
        io,
        to,
        (stage, draft, assumptions, instead) => {
          if (!making) return;
          // The failed draft's name and choices are not the starter's.
          if (instead) {
            const { files: _, assumptions: __, ...rest } = making;
            making = { ...rest, instead };
          }
          making = {
            ...making,
            stage,
            ...(assumptions?.length ? { assumptions } : {}),
            ...(draft
              ? {
                  files: {
                    spec: draft["smithable.yml"],
                    auth: draft["smithable.auth.yml"],
                    content: draft["smithable.content.yml"],
                    ux: draft["smithable.ux.yml"],
                    context: draft["smithable.context.yml"],
                  },
                }
              : {}),
          };
          send("making", making);
        },
        undefined,
        showModel,
        () => stopping,
        paused,
      ),
    ).finally(() => {
      replacing = false;
    });
    if (result.ok) {
      ctx.lookProject = randomUUID();
      said = [];
    }
    // Stopped in the middle: the project stays closed, and the next start takes the making up.
    if (stopping && !result.ok) return result;
    // Refused (nothing was touched) or failed: it can be asked again.
    if (!result.ok) replaceable = true;
    writePreviewConfig();
    delete pending.standard;
    delete pending.referenceHelp;
    if (result.ok) {
      try {
        notice = readOwn(noticeFile)?.trim();
      } catch {
        notice = undefined;
      }
      noticeId = nextNoticeId();
      noticeInFile = Boolean(notice);
      // The app that came in replaces the old one's reason with its own, or with none.
      fallback = notice;
      keepFallback(fallback);
    }
    if (making) endMaking(result.ok ? undefined : making.description);
    const revision = observeHead();
    await whileRefreshing(async () => {
      await settledAndRenders();
      // The log starts with the person's app: nothing of the app that was here, and nothing
      // of what the dev server said while the files under it were being exchanged.
      logs.length = 0;
      if (result.ok) replacedAt = Date.now();
      if (making)
        making = result.ok
          ? undefined
          : {
              ...making,
              stage: "failed",
              // A plain sentence: the engine's own lines are for the log.
              error: "The app could not be made just now. Your description is kept: try again.",
            };
      send("making", making ?? null);
      send("changed", { change: revision });
    });
    return result;
  };
  /**
   * Reads the description before the draft, when asked to: the starter that is its example,
   * and the person's answers to what it leaves open, folded into it as the draft takes them.
   * Asking waits for the person as long as they take; nothing is drafted meanwhile.
   */
  const settle = async (to: Asked): Promise<Asked> => {
    const description = (to.describe ?? "").trim();
    if (!to.ask || to.answers?.trim()) return to;
    // No questions is better than no app: the draft goes on without them.
    const open = await openQuestions(description, showModel, dir).catch((error) => {
      if (error instanceof PolicyError) throw error;
      return undefined;
    });
    if (!open) return to;
    if (open.paused) throw new PausedError(open.paused);
    const starter = to.starter ?? open.starter;
    const { teamSendsForm } = open;
    const read = { ...to, ...(teamSendsForm ? { teamSendsForm } : {}) };
    if (open.questions.length === 0) return { ...read, ...(starter ? { starter } : {}) };
    if (making) making = { ...making, stage: "asking", questions: open.questions };
    send("making", making ?? null);
    const answers = await new Promise<string[]>((resolve) => {
      answer = resolve;
    });
    answer = undefined;
    const describe = describedWith(
      description,
      open.questions.map((q, i) => ({ question: q.question, answer: answers[i] ?? "" })),
    );
    // A public starter picked here is weighed again, now with what was answered (T4951).
    const weighed = open.picked ?? starter;
    const picked = to.starter ?? (weighed && starterFor(describe, weighed).name);
    return { ...read, ...(picked ? { starter: picked } : {}), describe };
  };
  /** Takes a described app on and answers for it later, through `making`. */
  const startMaking = (to: Asked, drafts = 0, resumes = 0) => {
    // On disk before the answer says it is taken on: the service counts on it from there.
    try {
      writeMark(dir, to, drafts, resumes);
    } catch (error) {
      // Not taken on: who asked makes the app another way.
      replaceable = true;
      throw error;
    }
    asked = to;
    replaceable = false;
    making = {
      description: (to.describe ?? "").trim(),
      stage: to.ask && !to.answers?.trim() ? "reading" : "drafting",
      since: new Date().toISOString(),
      ...(typeof to.usual === "number" && to.usual > 0 ? { usual: to.usual } : {}),
    };
    send("making", making);
    const make = async () => {
      let paused: Paused | undefined;
      const settled = await settle(to).catch((error: unknown) => {
        if (!(error instanceof PausedError)) throw error;
        paused = error.paused;
        return to;
      });
      // Tried again, it is not asked again; and the bar runs from where the draft begins.
      asked = { ...settled, ask: false };
      if (stopping) return;
      writeMark(dir, asked, drafts + 1, resumes);
      if (making) {
        const { questions: _, ...rest } = making;
        making = { ...rest, stage: "drafting", since: new Date().toISOString() };
        send("making", making);
      }
      return replaceWith(settled, paused);
    };
    void make().catch((error) => {
      log(String(error));
      if (stopping) return;
      replaceable = true;
      if (making) endMaking(making.description);
      if (making)
        making = {
          ...making,
          stage: "failed",
          error:
            error instanceof PolicyError
              ? error.message
              : "The app could not be made just now. Your description is kept: try again.",
        };
      send("making", making ?? null);
    });
  };

  // What the route groups in their own files share (studio-context.ts).
  const ctx: StudioContext = {
    dir,
    localPreview,
    preview,
    previewHeaders,
    previewId,
    lookProject: randomUUID(),
    lookKey,
    lookOrigins,
    inkWash: new StudioInkWash(),
    catalogPreviews: new Set(),
    pictureOffers: new Map(),
    oldVersions,
    log,
    previewClosed: previewServer.closed,
    installed,
    capture,
    restored,
    timeChange,
    mediaSource,
    changed,
    runtimeChecking(checking) {
      checkingRuntime = checking;
      send("runtime", checking);
    },
    runtimeProgress(stage) {
      runtimeProgress = stage ? { stage, startedAt: Date.now() } : null;
      send("runtime-progress", runtimeSnapshot());
    },
    lookingCloser: (turn) => send("closer", turn),
    offerReport,
    logs,
    pending,
    proposalVerification,
    host: options.host,
    undoing,
    undoResult,
    state,
    tell,
    home: options.home,
    people,
  };

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    // Studio is never shown inside another site's page (clickjacking its buttons).
    res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const json = (data: unknown, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
      return true as const;
    };
    const body = () => readJson(req, req.headers["content-length"]);
    try {
      const url = studioRequestUrl(req.url, json);
      if (!url) return;
      const refused = refusal(req.headers, options.host, studioToken(), req.method, url.pathname);
      if (refused) return json({ ok: false, output: refused.message }, refused.status);
      // The person moved the folder: said before anything reads the project or makes the old folder
      // again. The page itself and its event stream still come. Not on a host, where nobody moves it.
      if (
        !options.host &&
        (url.pathname === "/mcp" || url.pathname.startsWith("/api/")) &&
        url.pathname !== "/api/events" &&
        !existsSync(manifest)
      ) {
        // Git removes the old manifest before writing the replacement during Undo.
        // Wait only when a marked change could be between those two writes.
        const changing = existsSync(folder) && stillCutOff(folder);
        const deadline = Date.now() + 2000;
        while (changing && !existsSync(manifest) && existsSync(folder) && Date.now() < deadline)
          await pause(25);
        if (!existsSync(manifest)) {
          if (changing && existsSync(folder) && stillCutOff(folder))
            throw new ProjectBusyError(
              "The app description is unavailable while a change is in progress.",
            );
          return json(
            {
              ok: false,
              output: `The project is no longer at ${folder}. Start Studio again where it is now.`,
            },
            409,
          );
        }
      }
      const exchange = { req, res, url, json, body };
      // Someone is using Studio: running sample users keep going.
      if (req.method === "POST") people.touch();
      // MCP over HTTP: an agent's changes show up in Studio right away.
      if (url.pathname === "/mcp") {
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true,
        });
        const mcp = mcpServer(dir, () => send("changed", {}));
        res.on("close", () => {
          void transport.close();
          void mcp.close();
        });
        await mcp.connect(transport);
        return await transport.handleRequest(req, res);
      }
      // The look editor's (studio-routes-look.ts).
      if (await lookRoutes(ctx, exchange)) return;
      if (await projectRoutes(ctx, exchange)) return;
      if (await versionRoutes(ctx, exchange)) return;
      if (await panelRoutes(ctx, exchange)) return;
      // Ink wash, the image catalog, the picture styles and the project's pictures (studio-routes-look.ts).
      if (await pictureRoutes(ctx, exchange)) return;
      const plugin = /^\/api\/plugins\/([\w-]+)\.mjs$/.exec(url.pathname)?.[1];
      const code = plugin && projectPlugin(dir, plugin);
      if (code) {
        res.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "no-cache" });
        return res.end(code);
      }
      const change = /^\/api\/change\/([0-9a-f]{40})$/.exec(url.pathname)?.[1];
      if (change && ownRepository(dir)) {
        const detail = changeDetail(dir, change, url.searchParams.has("all"));
        if (!detail) return json({ error: "There is no such change." }, 404);
        return json(detail);
      }
      if (url.pathname === "/api/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        });
        res.write(": connected\n\n");
        res.write(`event: at\ndata: ${toldAt()}\n\n`);
        res.write(`event: runtime\ndata: ${checkingRuntime}\n\n`);
        res.write(`event: runtime-progress\ndata: ${JSON.stringify(runtimeSnapshot())}\n\n`);
        clients.add(res);
        res.once("close", () => clients.delete(res));
        return;
      }
      // Held: a mark may still be there, so nothing at all changes the project.
      if (
        held &&
        !["GET", "HEAD"].includes(req.method ?? "GET") &&
        url.pathname !== "/api/feedback"
      )
        return json(
          { ok: false, output: "This app cannot be changed just now. Open it again in a moment." },
          409,
        );
      if (await peopleRoute(ctx, exchange)) return;
      // While a described app is being made, the project here is not the person's yet:
      // nothing else changes it (what they type waits on the page until it is in place).
      if (
        ((making && making.stage !== "failed") || generationRunning(dir)) &&
        !["GET", "HEAD"].includes(req.method ?? "GET") &&
        ![
          "/api/project/replace",
          "/api/making/retry",
          "/api/making/answer",
          "/api/waiting",
          "/api/feedback",
          "/mcp",
        ].includes(url.pathname) &&
        !url.pathname.startsWith("/api/preview/")
      )
        return json(
          { ok: false, output: "Your app is being made. This can be done once it is in place." },
          409,
        );
      // Sent to Smith and taken: the kept description has done its work. A refused send keeps it.
      if (req.method === "POST" && url.pathname === "/api/ask" && described())
        res.once("finish", () => {
          if (res.statusCode !== 200) return;
          try {
            changeTree([{ path: describedFile, data: null }]);
          } catch (error) {
            log(String(error));
          }
        });
      if (await ideaRoutes(ctx, exchange)) return;
      if (await opRoute(ctx, exchange)) return;
      // Builder showed the one-time notice: it is not given again. Only that one, by its id, so a
      // newer notice that came meanwhile stays to be shown, even in the same words (T1599, T1602).
      if (req.method === "POST" && url.pathname === "/api/notice/seen") {
        const { id } = await body();
        if (notice && typeof id === "string" && id === noticeId) {
          // Builder says it again (the next read still has this notice): while an app comes in,
          // or when the file cannot be read.
          const again = { message: "Not yet: say it again once the app is in." };
          if (replacing) return json(again, 409);
          let file: string | undefined;
          try {
            file = readOwn(noticeFile)?.trim() || undefined;
          } catch {
            return json(again, 503);
          }
          // The maker's file goes with its notice, only while it still says it, and first, so a
          // failure leaves the notice to be said seen again.
          if (noticeInFile && file === notice) {
            changeTree([{ path: noticeFile, data: null }]);
            file = undefined;
          }
          // What the file still says is shown next: the maker's unseen notice that one told over
          // it (an old server, the dev data back) hid, or a newer one the maker wrote.
          notice = file;
          noticeId = nextNoticeId();
          noticeInFile = Boolean(file);
        }
        return json({ ok: true });
      }
      // The preview has not answered within Studio's wait: its last log lines, and the failure
      // kept for a report (seen on the hosted beta: a preview that never started).
      if (req.method === "POST" && url.pathname === "/api/preview/stuck") {
        const tail = logs.slice(-40);
        // Each Retry asks again: recorded once while it stays stuck.
        if (!stuck) {
          recordFailure(
            dir,
            "preview",
            { url: preview },
            tail.join("\n") || "No log lines.",
            traceIdOf(req.headers.traceparent),
          );
          stuck = { report: offerReport() };
        }
        return json({ log: tail.slice(-12), report: stuck.report });
      }
      // Whether the preview's own server answers, asked from here (inside a hosted workspace too):
      // the browser cannot read a status across origins, and a hosted service's "Starting…"
      // page (503) would pass for the app.
      if (url.pathname === "/api/preview/answers") return json({ ok: await previewAnswers() });
      // Retry: the preview's server starts again, rather than being asked once more.
      if (req.method === "POST" && url.pathname === "/api/preview/restart") {
        const { why } = await body();
        if (why === "unstyled")
          log("The preview's page came without its stylesheet; starting the preview again.\n");
        stopApp();
        startApp();
        return json({ ok: true });
      }
      if (await reportRoutes(ctx, exchange)) return;
      if (url.pathname === "/api/said") {
        if (req.method === "POST") {
          const { request, reply } = await body();
          if (typeof request === "string" && typeof reply === "string")
            said = [
              ...said,
              {
                at: new Date().toISOString(),
                request: request.slice(0, 2000),
                reply: reply.slice(0, 4000),
              },
            ].slice(-40);
        }
        return json({ said });
      }
      if (await askRoutes(ctx, exchange)) return;
      if (await styleRoutes(ctx, exchange)) return;
      if (await contentRoutes(ctx, exchange)) return;
      if (await redoRoute(ctx, exchange)) return;
      // A workspace that waited for whoever claims it gets their app: once, and only when
      // Studio was started for that. The app comes in under the running preview, which takes
      // it in as it takes in any change (only what differs is written): a finished project
      // as it is, an app from a description once it has been made beside the project. What
      // Studio remembered of the old app (its log, a proposal, a notice) goes with it.
      if (req.method === "GET" && url.pathname === "/api/making/job") {
        const id = url.searchParams.get("id");
        if (!generationId(id)) return json({ error: "The generation id is invalid." }, 400);
        const receipt = generationReceipt(dir, id);
        return json(receipt ?? { error: "No generation with that id." }, receipt ? 200 : 404);
      }
      if (req.method === "POST" && url.pathname === "/api/project/replace") {
        const request = await body();
        if (request.generation !== undefined) {
          const generation = request.generation as { id?: unknown; retry?: unknown };
          if (!generation || !generationId(generation.id))
            return json({ error: "The generation id is invalid." }, 400);
          if (
            request.website !== undefined &&
            (request.describe !== undefined || request.from !== undefined)
          )
            return json({ error: "Website input cannot be combined with describe or from." }, 400);
          const to: Replacement = {
            describe: typeof request.describe === "string" ? request.describe : undefined,
            ...(request.website === undefined
              ? {}
              : { website: request.website as Replacement["website"] }),
            instructions:
              typeof request.instructions === "string" ? request.instructions : undefined,
            starter: typeof request.starter === "string" ? request.starter : undefined,
            name: typeof request.name === "string" ? request.name.slice(0, 200) : undefined,
            admin: typeof request.admin === "string" ? request.admin.slice(0, 320) : undefined,
            timezone:
              typeof request.timezone === "string" ? request.timezone.slice(0, 100) : undefined,
          };
          try {
            const receipt = startGeneration(
              dir,
              generation.id,
              to,
              replaceable,
              { out: log, err: log },
              generation.retry === true,
              () => {
                replacedAt = Date.now();
                writePreviewConfig();
                send("changed", {});
              },
            );
            replaceable = false;
            return json(receipt, receipt.status === "running" ? 202 : 200);
          } catch (error) {
            return json({ error: error instanceof Error ? error.message : String(error) }, 409);
          }
        }
        if (hasGenerationReceipt(dir) || !replaceable)
          return json({ ok: false, output: "This project is not one that can be replaced." }, 403);
        replaceable = false;
        const to = request as Asked;
        // A described app whose person is let in at once: the answer says only that it was
        // taken on; where it is, and that it is in place or failed, Studio's pages are told.
        if (to.wait === false && typeof to.describe === "string" && to.describe.trim()) {
          startMaking(to);
          return json({ ok: true, accepted: true }, 202);
        }
        const result = await replaceWith(to);
        return json(result, result.ok ? 200 : 422);
      }
      // The person's answers to what is being asked, in the questions' order ("" skips one).
      if (req.method === "POST" && url.pathname === "/api/making/answer") {
        if (making?.stage !== "asking" || !answer)
          return json({ ok: false, output: "Nothing is being asked." }, 409);
        const given = (await body()).answers;
        answer(Array.isArray(given) ? given.map((a) => String(a ?? "")) : []);
        return json({ ok: true });
      }
      // What the person types while their app is being made waits here (so another tab or a
      // reload shows the same), and is theirs to take back; the page makes it afterwards.
      if (req.method === "POST" && url.pathname === "/api/waiting") {
        const { add, remove } = await body();
        if (typeof add === "string" && add.trim()) waiting = [...waiting, add.trim()].slice(-20);
        if (typeof remove === "number") waiting = waiting.filter((_, i) => i !== remove);
        send("waiting", waiting);
        return json({ ok: true, waiting });
      }
      // A making that failed is tried again as it was asked.
      if (req.method === "POST" && url.pathname === "/api/making/retry") {
        if (making?.stage !== "failed" || !asked)
          return json({ ok: false, output: "Nothing is waiting to be tried again." }, 409);
        startMaking({ ...asked, interrupted: false });
        return json({ ok: true, accepted: true }, 202);
      }
      if (await changesRoutes(ctx, exchange)) return;
      if (await fixRoute(ctx, exchange)) return;
      if (await undoRoute(ctx, exchange)) return;
      if (await updateRoute(ctx, exchange)) return;
      sendPage(url, res);
    } catch (error) {
      // A body too large was not read to its end: the connection closes, so no unread bytes meet the next request.
      if (error instanceof TooLarge) res.setHeader("Connection", "close");
      if (res.headersSent) res.end();
      else
        json(
          { ok: false, output: error instanceof Error ? error.message : String(error) },
          error instanceof TooLarge ? 413 : error instanceof ProjectBusyError ? 409 : 500,
        );
    }
  });
  // The app's own code runs once Studio has its port: where the port is taken, Studio ends here
  // and has started nothing.
  const fault = await listening(server, port, options.host ?? "127.0.0.1");
  if (fault) {
    io.err(fault);
    await previewServer.close();
    record.end();
    return 1;
  }
  if (options.host === "0.0.0.0") {
    const without = await listenAlsoOn(server, port, eachAddress());
    if (without.length) io.err(`Studio does not listen on ${without.join(", ")} by itself.\n`);
  }
  // Where this process ends with no stop asked for (a crash), its preview does not outlive it.
  process.once("exit", previewServer.drop);
  // Heard from before the preview starts: a signal in between would end Studio and leave it
  // running. A closed terminal sends SIGHUP.
  const stopAsked = new Promise<void>((resolve) => {
    const asked = () => {
      for (const signal of SHUTDOWN_SIGNALS) process.off(signal, asked);
      stopping = true;
      resolve();
    };
    for (const signal of SHUTDOWN_SIGNALS) process.on(signal, asked);
  });
  startApp();
  // The first operation then finds its tools loaded.
  void warmTools(dir);
  // A making the last Studio did not finish (T4956): taken up before any request is answered.
  // Only where its mark can be trusted to replace the project: a hosted workspace's is Studio's own
  // file; elsewhere only a Studio started as replaceable does, so a project that someone hands
  // over cannot replace itself.
  let cutOff: ReturnType<typeof readMark>;
  try {
    cutOff = readMark(dir);
  } catch (error) {
    // There may be one: nothing is changed until it can be read.
    held = true;
    log(String(error));
  }
  if (cutOff) {
    const trusted = Boolean(projectUser()) || options.replaceable === true;
    const interrupted = cutOff.drafts >= DRAFTS || cutOff.resumes >= RESUMES;
    if (
      trusted &&
      !hasGenerationReceipt(dir) &&
      cutOff.drafts <= DRAFTS &&
      cutOff.resumes <= RESUMES
    ) {
      try {
        startMaking(
          { ...cutOff.to, wait: false, ...(interrupted ? { ask: false, interrupted } : {}) },
          interrupted ? DRAFTS : cutOff.drafts,
          cutOff.resumes + 1,
        );
      } catch (error) {
        // The mark stays for the next start; the words are put in Smith's box too.
        held = true;
        log(String(error));
        try {
          if (!described()) changeTree([{ path: describedFile, data: cutOff.to.describe }]);
        } catch (failed) {
          log(String(failed));
        }
      }
    } else {
      // Not taken up, now or later, since the project opens to changes: the words are kept.
      // Words already saved are not written over.
      endMaking(described() ? undefined : cutOff.to.describe);
    }
  }
  if (options.host && !studioToken())
    io.err(`Studio listens on ${options.host} without a token (--insecure).\n`);
  io.out(`Smithable Studio: http://localhost:${port} (the app's preview runs on ${preview})\n`);
  // Changes from the terminal or another Studio do not go through this server's routes.
  const revisionTimer = setInterval(() => {
    if (!clients.size || replacing || pendingPreviewRefreshes) return;
    const revision = head();
    // Not while a change of this process holds the project: between its commit and its own event,
    // this look would tell the pages of it a second time (T6096). A route tells of its change as
    // soon as the project is let go, before a timer can run.
    if (!revision || revision === observedHead || holdsProject(dir)) return;
    const before = observedHead;
    void changed({}, undefined, revision).catch((error) => {
      if (observedHead === revision) observedHead = before;
      log(String(error));
    });
  }, 3_000).unref();
  await stopAsked;
  clearInterval(revisionTimer);
  // Asked to stop once more: nothing is waited for any longer.
  const hurry = () => {
    previewServer.hurry();
    server.closeAllConnections();
  };
  for (const signal of SHUTDOWN_SIGNALS) process.on(signal, hurry);
  const previewGone = previewServer.close();
  ctx.inkWash.clear();
  await closeStudioServer(server, clients);
  await previewGone;
  process.off("exit", previewServer.drop);
  record.end();
  for (const signal of SHUTDOWN_SIGNALS) process.off(signal, hurry);
  return 0;
}
