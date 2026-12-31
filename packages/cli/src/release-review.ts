import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  type Stats,
  unlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Allowed,
  type AuthIR,
  actionAccess,
  adminOnly,
  type ContentImage,
  type ContentIR,
  type Diagnostic,
  modelAccess,
  pageAccess,
  type SpecIR,
  type UxIR,
  validateAuth,
  visitorWarnings,
} from "@smithable/core";
import { noSignIn, summarize } from "@smithable/index";
import { readBeta } from "./beta.js";
import { leftNames } from "./carried-names.js";
import { customNew, outsideLines, ownFiles } from "./custom-code.js";
import { recordedFixes } from "./generation-lock.js";
import { gitRead } from "./git.js";
import type { Io } from "./io.js";
import { maintenanceInfo } from "./maintenance.js";
import { showAt } from "./managed.js";
import { publishOpens } from "./new-fixes.js";
import { lostFields } from "./op.js";
import { loadPlugins } from "./plugins.js";
import { privacyStates } from "./privacy-review.js";
import { projectRevision } from "./project-revision.js";
import { type Dropped, journalOf, publishLosses, sayDrops } from "./publish-drops.js";
import { changedPreviewPages, deployedPreviewPages } from "./release-preview.js";
import { treeText } from "./secrets.js";
import type { Level, Result } from "./security.js";
import { specOf } from "./spec-of.js";
import { projectMigrations, startOf } from "./taken-back.js";
import { changeTree } from "./tree-files.js";
import { loadSpec } from "./validate.js";
import { assetReview } from "./website-assets.js";

const STATE = "data/.smithable/release-review";
type Files = { spec: string; auth?: string };
type CheckRecord = {
  version: 1;
  run: string;
  at: string;
  revision?: string;
  level: Level;
  results: { what: string; ok: boolean; checked: boolean }[];
};
type Deployment = {
  version: 1;
  run?: string;
  at: string;
  revision?: string;
  files: Files;
  /** The migrations the version had, in order: what the published app has run. */
  migrations?: string[];
  /** The fixes it was generated with, when its lock listed them. */
  fixes?: string[];
  /** Optional page fingerprints for Studio's preview suggestion. */
  previewPages?: [string, string][];
};
const files = (dir: string): Files => ({
  spec: treeText(join(dir, "smithable.yml")),
  ...(existsSync(join(dir, "smithable.auth.yml"))
    ? { auth: treeText(join(dir, "smithable.auth.yml")) }
    : {}),
});
const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const timestamp = (value: unknown): value is string =>
  typeof value === "string" && Number.isFinite(Date.parse(value));
const revisionOf = (value: unknown) =>
  value === undefined || (typeof value === "string" && /^[a-f0-9]{64}$/.test(value));
function readRecord(dir: string, name: string): unknown {
  let fd: number | undefined;
  try {
    const path = join(dir, STATE, name),
      info = lstatSync(path);
    if (!info.isFile() || info.size > 4 * 1024 * 1024) return undefined;
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    const opened = fstatSync(fd);
    if (
      opened.dev !== info.dev ||
      opened.ino !== info.ino ||
      !opened.isFile() ||
      opened.size > 4 * 1024 * 1024
    )
      return undefined;
    return JSON.parse(readFileSync(fd, "utf8"));
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
function checksRecord(dir: string): CheckRecord | undefined {
  const value = readRecord(dir, "checks.json");
  if (
    !isObject(value) ||
    value.version !== 1 ||
    typeof value.run !== "string" ||
    !timestamp(value.at) ||
    !revisionOf(value.revision) ||
    typeof value.level !== "string" ||
    !["fast", "normal", "release"].includes(value.level) ||
    !Array.isArray(value.results) ||
    value.results.length > 50
  )
    return undefined;
  if (
    !value.results.every(
      (row) =>
        isObject(row) &&
        typeof row.what === "string" &&
        row.what.length <= 500 &&
        typeof row.ok === "boolean" &&
        typeof row.checked === "boolean",
    )
  )
    return undefined;
  return {
    version: 1,
    run: value.run,
    at: value.at,
    revision: value.revision as string | undefined,
    level: value.level as Level,
    results: value.results.map((row) => ({ what: row.what, ok: row.ok, checked: row.checked })),
  };
}
function deploymentRecord(dir: string): Deployment | undefined {
  const value = readRecord(dir, "deployment.json");
  if (
    !isObject(value) ||
    value.version !== 1 ||
    !timestamp(value.at) ||
    !revisionOf(value.revision) ||
    !isObject(value.files) ||
    typeof value.files.spec !== "string" ||
    (value.files.auth !== undefined && typeof value.files.auth !== "string")
  )
    return undefined;
  return {
    version: 1,
    run: typeof value.run === "string" ? value.run : undefined,
    at: value.at,
    revision: value.revision as string | undefined,
    files: {
      spec: value.files.spec,
      ...(typeof value.files.auth === "string" ? { auth: value.files.auth } : {}),
    },
    ...(Array.isArray(value.fixes)
      ? { fixes: value.fixes.filter((id) => typeof id === "string") }
      : {}),
    ...(Array.isArray(value.previewPages) &&
    value.previewPages.every(
      (row) =>
        Array.isArray(row) &&
        row.length === 2 &&
        typeof row[0] === "string" &&
        typeof row[1] === "string" &&
        /^[0-9a-f]{16}$/.test(row[1]),
    )
      ? { previewPages: value.previewPages }
      : {}),
  };
}
/** The writer's lock: this process's own file, outside the tree the project can change. */
export function writerLock(dir: string): string {
  const root = join(tmpdir(), `smithable-release-locks-${process.getuid?.() ?? "user"}`);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const owner = lstatSync(root);
  if (
    !owner.isDirectory() ||
    (process.getuid && (owner.uid !== process.getuid() || (owner.mode & 0o077) !== 0))
  )
    throw new Error(`${root} is not a private folder of this user. Fix or remove it, then retry.`);
  return join(root, `${createHash("sha256").update(realpathSync(dir)).digest("hex")}.lock`);
}
/** Short synchronous metadata writes are serialized; interrupted locks fail closed. */
function locked<T>(dir: string, write: () => T): T {
  changeTree([{ path: join(dir, STATE), folder: true }]);
  const path = writerLock(dir);
  let fd: number;
  try {
    fd = openSync(path, "wx", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      throw new Error("Release evidence is locked by another writer; retry after it finishes.");
    throw error;
  }
  const owned = fstatSync(fd);
  try {
    return write();
  } finally {
    closeSync(fd);
    const kept = lstatSync(path, { throwIfNoEntry: false });
    if (kept?.dev === owned.dev && kept.ino === owned.ino) unlinkSync(path);
  }
}
function save(
  dir: string,
  name: string,
  value:
    | CheckRecord
    | Deployment
    | { version: 1; run: string; status: "pending"; at: string; migrations?: string[] },
): void {
  const path = join(dir, STATE, name),
    staging = `${path}.${randomUUID()}`;
  changeTree([
    { path: staging, data: JSON.stringify(value), mode: 0o600 },
    { path, from: staging },
  ]);
}
/** Git-visible project files only; configuration, live data and ignored files are separate. */
export function releaseRevision(dir: string): string | undefined {
  try {
    const ls = gitRead(
      dir,
      ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ".", ":(exclude)data"],
      4 * 1024 * 1024,
    );
    if (!ls.ok) return undefined;
    const listed = ls.out;
    if (!Buffer.from(listed).equals(ls.bytes)) return undefined;
    const root = realpathSync(dir);
    const hash = createHash("sha256");
    let total = 0;
    const paths = [
      ...new Set(
        listed.split("\0").filter((path) => path && path !== "data" && !path.startsWith("data/")),
      ),
    ].sort();
    if (paths.length > 20000) return undefined;
    for (const path of paths) {
      if (path === "data" || path.startsWith("data/")) continue;
      const file = join(root, path);
      const parents = path.split("/").slice(0, -1);
      let parent = root;
      for (const part of parents) {
        parent = join(parent, part);
        const entry = lstatSync(parent, { throwIfNoEntry: false });
        if (entry && (!entry.isDirectory() || entry.isSymbolicLink())) return undefined;
      }
      let digest = "missing";
      let stat: Stats | undefined;
      try {
        stat = lstatSync(file);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") return undefined;
      }
      if (stat) {
        total += stat.size;
        if (!stat.isFile() || stat.size > 32 * 1024 * 1024 || total > 128 * 1024 * 1024)
          return undefined;
        if (realpathSync(file) !== file) return undefined;
        const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
        try {
          const opened = fstatSync(fd);
          if (opened.dev !== stat.dev || opened.ino !== stat.ino || !opened.isFile())
            return undefined;
          digest = createHash("sha256").update(readFileSync(fd)).digest("hex");
          const after = fstatSync(fd);
          if (
            after.size !== opened.size ||
            after.mtimeMs !== opened.mtimeMs ||
            realpathSync(file) !== file
          )
            return undefined;
        } finally {
          closeSync(fd);
        }
      }
      // Frame each path/digest; binary source bytes cannot impersonate a file boundary.
      hash.update(JSON.stringify([path, digest])).update("\n");
    }
    return hash.digest("hex");
  } catch {
    return undefined;
  }
}
export function beginChecks(dir: string, level: Level, revision: string | undefined): string {
  const run = randomUUID();
  locked(dir, () =>
    save(dir, "checks.json", {
      version: 1,
      run,
      at: new Date().toISOString(),
      revision,
      level,
      results: [{ what: "Checks did not finish", ok: false, checked: false }],
    }),
  );
  return run;
}
export function recordChecks(
  dir: string,
  level: Level,
  results: Result[],
  revision: string | undefined,
  run?: string,
): boolean {
  return locked(dir, () => {
    if (run && checksRecord(dir)?.run !== run) return false;
    save(dir, "checks.json", {
      version: 1,
      run: run ?? randomUUID(),
      at: new Date().toISOString(),
      revision,
      level,
      results: results.map((r) => ({ what: r.what, ok: r.ok, checked: r.checked !== false })),
    });
    return true;
  });
}
export function deploymentSnapshot(dir: string): Deployment {
  const fixes = recordedFixes(dir);
  const revision = releaseRevision(dir);
  const previewPages = revision ? deployedPreviewPages(dir) : undefined;
  return {
    version: 1,
    at: new Date().toISOString(),
    revision,
    files: files(dir),
    migrations: journalOf(dir).map((e) => e.tag),
    ...(fixes ? { fixes: [...fixes] } : {}),
    ...(previewPages ? { previewPages } : {}),
  };
}
/**
 * How many of the project's migrations the published app has run, by the last deploy recorded here;
 * undefined when none is, or it had others. A deploy that did not finish leaves the one before it.
 */
export function publishedMigrations(dir: string): number | undefined {
  const value = readRecord(dir, "deployment.json");
  const journal = journalOf(dir);
  if (isObject(value) && Array.isArray(value.migrations))
    return value.migrations.every((tag, i) => journal[i]?.tag === tag)
      ? value.migrations.length
      : undefined;
  // A record from before they were kept: those made before it.
  const record = deploymentRecord(dir);
  return record && journal.filter((e) => e.when <= Date.parse(record.at)).length;
}
/**
 * What an app that has run the first `published` migrations may lose at this version. What agrees to
 * it is given by the app itself, whose start looks at its own records (src/db/index.ts).
 */
export interface PublishDeletes {
  deletes: (Dropped & { says: string })[];
}
/** What is said beside it when this version's start deletes without asking. */
export const NOT_ASKED =
  "This version's own start does not ask first: an earlier Smithable made it. Run smithable upgrade before publishing, and the app asks, with the number of records, before anything goes.";
/** The word that agrees to it where the start does not ask: of these migrations and no others. */
export function publishWord(dir: string): string {
  const files = projectMigrations(dir).map(({ tag, when, sql }) => [tag, when, sql]);
  const all = JSON.stringify([publishedMigrations(dir), files]);
  return createHash("sha256").update(all).digest("hex").slice(0, 32);
}
export function deletesSince(dir: string, published: number, was: Files): PublishDeletes {
  const lost = publishLosses(dir, published);
  if (!lost.length) return { deletes: [] };
  const ir = specOf({ spec: was.spec, auth: was.auth, plugins: loadPlugins(dir) });
  return {
    deletes: lost.map((d) => ({ ...d, says: sayDrops(dir, "HEAD", ir, [d])[0] ?? d.table })),
  };
}
/** The same since the last deploy recorded here; undefined when it is not known which version that was. */
export function deletedByPublish(dir: string): PublishDeletes | undefined {
  const published = publishedMigrations(dir);
  return published === undefined
    ? undefined
    : deletesSince(dir, published, deploymentRecord(dir)?.files ?? files(dir));
}
/**
 * The same since the version a commit holds, for a host that knows which one is live
 * (`smithable release-deletes`); undefined when the project does not go on from it.
 */
export function deletedSince(dir: string, commit: string): PublishDeletes | undefined {
  const [spec, text] = [
    showAt(dir, commit, "smithable.yml"),
    showAt(dir, commit, "drizzle/meta/_journal.json"),
  ];
  if (spec === null) return undefined;
  const had = text
    ? (JSON.parse(text) as { entries: { tag: string; when: number }[] }).entries
    : [];
  const now = journalOf(dir);
  // Its migrations are this version's first ones, the files too: else the app would not start. An
  // older version has fewer, starts on the newer database as it is, and deletes nothing.
  const same = had
    .slice(0, now.length)
    .every(
      ({ tag, when }, i) =>
        now[i]?.tag === tag &&
        now[i]?.when === when &&
        showAt(dir, commit, `drizzle/${tag}.sql`) === treeText(join(dir, "drizzle", `${tag}.sql`)),
    );
  const auth = showAt(dir, commit, "smithable.auth.yml");
  return same ? deletesSince(dir, had.length, { spec, ...(auth ? { auth } : {}) }) : undefined;
}
/** `smithable release-deletes --from <commit> [--json]`. */
export function releaseDeletes(dir: string, io: Io, commit: string | undefined, json: boolean) {
  if (!commit || !/^[0-9a-f]{40}$/.test(commit)) {
    io.err("release-deletes needs --from <commit>, its whole id.\n");
    return 2;
  }
  let found: PublishDeletes | undefined;
  try {
    found = deletedSince(dir, commit);
  } catch {}
  if (json) io.out(`${JSON.stringify({ known: found !== undefined, ...found })}\n`);
  if (!found) {
    io.err("What this version deletes is not known: the project does not go on from that one.\n");
    return 1;
  }
  if (!json)
    io.out(
      found.deletes.length
        ? `This version deletes, where the app has any:\n${found.deletes.map((d) => `  ${d.says}\n`).join("")}${startOf(dir).asks ? "The app's start says how many records, and asks for MIGRATION_DELETES or says what to correct first." : NOT_ASKED}\n`
        : `Nothing found in this version's migrations that says a table, a column or values go or change; SQL written by hand is not read in full. ${startOf(dir).asks ? "The app's start compares the records itself, and asks before any is lost." : "This version's own start does not look for that, and does not ask."}\n`,
    );
  return 0;
}
/** Only an unfinished deployment from this checkout can be rolled back automatically. */
export function pendingDeployment(dir: string): string | undefined {
  const value = readRecord(dir, "deployment.json");
  return isObject(value) &&
    value.version === 1 &&
    value.status === "pending" &&
    typeof value.run === "string" &&
    /^[0-9a-f-]{36}$/.test(value.run)
    ? value.run
    : undefined;
}

export function beginDeployment(dir: string): string {
  const run = randomUUID();
  const before = publishedMigrations(dir);
  const had = before === undefined ? undefined : journalOf(dir).slice(0, before);
  locked(dir, () =>
    save(dir, "deployment.json", {
      version: 1,
      run,
      status: "pending",
      at: new Date().toISOString(),
      ...(had ? { migrations: had.map((e) => e.tag) } : {}),
    }),
  );
  return run;
}
export function recordDeployment(
  dir: string,
  snapshot = deploymentSnapshot(dir),
  run?: string,
): void {
  locked(dir, () => {
    const current = readRecord(dir, "deployment.json");
    if (run && (!isObject(current) || current.run !== run))
      throw new Error("A newer deployment replaced this release evidence run.");
    save(dir, "deployment.json", {
      ...snapshot,
      run: run ?? randomUUID(),
      at: new Date().toISOString(),
    });
  });
}
function wider(before: Allowed, after: Allowed, roles: string[]): string[] {
  if (before.public && !before.where) return [];
  const changes: string[] = [];
  if (after.public && !before.public) changes.push("public access added");
  for (const role of after.roles)
    if (!before.roles.includes(role)) changes.push(`role ${role} added`);
  if (after.owner && !before.owner && roles.some((role) => !before.roles.includes(role)))
    changes.push("owner access added");
  if (after.public && before.public && JSON.stringify(before.where) !== JSON.stringify(after.where))
    changes.push(
      after.where
        ? "public record condition changed; review its effect"
        : "public record condition removed",
    );
  return changes;
}
/** The validator's warnings an owner can act on before publishing: data shown more widely than usual. */
const WORTH_NOTING = new Set([
  "public-personal-data",
  "open-shared-access",
  "api-personal-data",
  "computed-personal-data",
  "visitors-read-drafts",
]);
const list = (names: string[]) =>
  names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
/**
 * Roles other than admin with an administrator's kind of power (T879, Johan 2026-11-18): every
 * grant, an administrator's page, everyone's records in every model, or, for the role anyone who
 * signs up gets, everyone's records in any model.
 */
export function powerfulRoles(ir: SpecIR, auth: AuthIR): string[] {
  if (auth.signIn === "none") return [];
  const open = auth.signIn.selfSignUp && !auth.signIn.allowedDomains?.length;
  const joining = (role: string) =>
    role !== auth.defaultRole
      ? ""
      : open
        ? ", and everyone who signs up gets it"
        : ", and every new user gets it";
  const found: string[] = [];
  if (auth.defaultRole === "admin")
    found.push(
      open
        ? "Everyone who signs up becomes an administrator."
        : "Every new user becomes an administrator.",
    );
  for (const role of auth.roles) {
    if (role.name === "admin") continue;
    const everyones = ir.models
      .filter((m) => {
        const a = modelAccess(m, auth);
        return a.write.roles.includes(role.name) || a.delete.roles.includes(role.name);
      })
      .map((m) => m.name);
    const pages = ir.pages
      .filter((p) => adminOnly(p) && pageAccess(p, auth).roles.includes(role.name))
      .map((p) => p.id);
    const all = role.grants === "all";
    const every = ir.models.length > 0 && everyones.length === ir.models.length;
    const anyone = role.name === auth.defaultRole && open && everyones.length > 0;
    if (!all && !every && !pages.length && !anyone) continue;
    const can = all
      ? ["do everything an administrator can"]
      : [
          ...(everyones.length ? [`change or delete everyone's ${list(everyones)} records`] : []),
          ...(pages.length
            ? [`open the ${list(pages)} ${pages.length === 1 ? "page" : "pages"}`]
            : []),
        ];
    found.push(`The ${role.name} role can ${can.join(" and ")}${joining(role.name)}.`);
  }
  return found;
}
/** Compare the complete effective access map, not just the list of added grants. */
function accessFacts(ir: SpecIR, auth: AuthIR) {
  return {
    auth,
    models: ir.models.map((m) => [m.name, modelAccess(m, auth)]),
    pages: ir.pages.map((p) => [p.id, pageAccess(p, auth)]),
    actions: ir.actions.map((a) => [a.name, actionAccess(a, auth, ir.models)]),
  };
}

/** A picture an image model made, where it would present the owner or their work. */
export interface ReviewPicture {
  page: string;
  section: string;
  /** An item's place, for gallery and media collage pictures. */
  item?: number;
  src: string;
  alt: string;
}

/**
 * The hero's picture, and those of sections whose pictures are the owner's work ("pictures: work"),
 * that an image model made (docs/design/picture-kinds.md §6): published as they are they would
 * present work nobody did. One the owner kept is not listed again (keepPicture). Decoration
 * elsewhere is never listed, and the list never stops a release.
 */
export function picturesToReview(
  ir: SpecIR,
  content: ContentIR | undefined,
  ux: UxIR | undefined,
): ReviewPicture[] {
  const found: ReviewPicture[] = [];
  for (const page of ir.pages)
    for (const section of page.sections) {
      if (section.kind !== "hero" && section.pictures !== "work") continue;
      const texts = content?.pages[page.id]?.sections?.[section.name];
      const look = (image: ContentImage | undefined, item?: number) => {
        // A stored file is the owner's own picture (media-storage.md §6): only a file's is asked about.
        if (image?.generated && !image.kept && image.src !== undefined)
          found.push({
            page: page.id,
            section: section.name,
            ...(item === undefined ? {} : { item }),
            src: image.src,
            alt: image.alt,
          });
      };
      look(texts?.image);
      const collage =
        section.kind === "mediaText" &&
        ux?.pages[page.id]?.looks?.[section.name]?.layout === "collage";
      if (section.kind === "gallery" || collage)
        texts?.items?.forEach((entry, i) => {
          look(
            typeof entry.image === "object" && !Array.isArray(entry.image)
              ? entry.image
              : undefined,
            i,
          );
        });
    }
  return found;
}

export function releaseReview(dir: string, options: { hosted?: boolean } = {}) {
  const revision = releaseRevision(dir);
  // What /api/op checks a change against (not the files revision above), read before the files.
  const sourceRevision = projectRevision(dir);
  const recorded = { checks: checksRecord(dir), deployment: deploymentRecord(dir) };
  const found: Diagnostic[] = [];
  const current = loadSpec(dir, { out: () => {}, err: () => {} }, [], found);
  const baseline = recorded.deployment;
  const release = readBeta(dir)?.release;
  // The version visitors use now: the service's word on a hosted app, else the last deploy here.
  const live =
    release?.live ?? (release?.production === "live" ? (release.reviewed ?? undefined) : undefined);
  const published = live
    ? recordedFixes(dir, () => showAt(dir, live, "smithable.lock") ?? "")
    : baseline?.fixes && new Set(baseline.fixes);
  const plugins = loadPlugins(dir);
  const before =
    baseline?.revision && plugins.length === 0
      ? specOf({ spec: baseline.files.spec, auth: baseline.files.auth, plugins })
      : undefined;
  const beforeAuth =
    before && baseline
      ? validateAuth(
          {
            path: "previous smithable.auth.yml",
            text: baseline.files.auth ?? "smithableAuth: 0.1\nsignIn: none\n",
          },
          before,
        ).auth
      : undefined;
  const access: string[] = [],
    migrations: string[] = [];
  // From the migrations the published app has yet to run, so a change and its undo that both run there count.
  const deleted = deletedByPublish(dir);
  for (const { says } of deleted?.deletes ?? [])
    migrations.push(`Publishing deletes ${says} in the published app; they do not come back.`);
  if (deleted?.deletes.length && !startOf(dir).asks) migrations.push(NOT_ASKED);
  if (before && beforeAuth && current.ir && current.auth) {
    const none: Allowed = { public: false, roles: [], owner: false };
    if (JSON.stringify(beforeAuth.signIn) !== JSON.stringify(current.auth.signIn))
      access.push(
        "Sign-in settings changed; review providers, self-sign-up and who can obtain each role.",
      );
    if (beforeAuth.defaultRole !== current.auth.defaultRole)
      access.push(
        `New users' default role changed from ${beforeAuth.defaultRole} to ${current.auth.defaultRole}; review its access.`,
      );
    if (JSON.stringify(beforeAuth.admins) !== JSON.stringify(current.auth.admins))
      access.push("Administrator membership changed; review who receives administrator access.");
    for (const model of current.ir.models) {
      const old = before.models.find((m) => m.name === model.name);
      const previous = old ? modelAccess(old, beforeAuth) : undefined,
        next = modelAccess(model, current.auth);
      for (const op of ["read", "create", "write", "delete"] as const)
        for (const change of wider(
          previous?.[op] ?? none,
          next[op],
          current.auth.roles.map((role) => role.name),
        ))
          access.push(`${model.name} ${op}: ${change}`);
      if (!old) migrations.push(`New kind of record: ${model.name}.`);
      if (
        old &&
        JSON.stringify([old.unique, old.ownedBy, old.trash, old.capacity, old.occupies]) !==
          JSON.stringify([model.unique, model.ownedBy, model.trash, model.capacity, model.occupies])
      )
        migrations.push(
          `Changed rules for ${model.name} records; check that the records you already have still fit.`,
        );
      for (const field of model.fields) {
        const was = old?.fields.find((f) => f.name === field.name);
        if (!was && old)
          migrations.push(
            `New field ${model.name}.${field.name}; check what your existing records will show in it.`,
          );
        else if (was && JSON.stringify(was) !== JSON.stringify(field))
          migrations.push(
            `Changed field ${model.name}.${field.name}; check that existing values still fit.`,
          );
      }
    }
    for (const name of deleted?.deletes.length ? [] : lostFields(before, current.ir))
      migrations.push(`Removed field ${name}; its saved values may be lost.`);
    for (const model of before.models)
      if (!deleted?.deletes.length && !current.ir.models.some((m) => m.name === model.name))
        migrations.push(`Removed the ${model.name} kind of record; its records may be lost.`);
    for (const page of current.ir.pages) {
      const old = before.pages.find((p) => p.id === page.id);
      for (const change of wider(
        old ? pageAccess(old, beforeAuth) : none,
        pageAccess(page, current.auth),
        current.auth.roles.map((role) => role.name),
      ))
        access.push(`Page ${page.id}: ${change}`);
    }
    for (const action of current.ir.actions) {
      const old = before.actions.find((a) => a.name === action.name);
      for (const change of wider(
        old ? actionAccess(old, beforeAuth, before.models) : none,
        actionAccess(action, current.auth, current.ir.models),
        current.auth.roles.map((role) => role.name),
      ))
        access.push(`Action ${action.name}: ${change}`);
    }
  }
  const latestChecks = checksRecord(dir);
  const latestDeployment = deploymentRecord(dir);
  const busy = existsSync(writerLock(dir));
  const baselineChanged =
    latestDeployment?.run !== baseline?.run || latestDeployment?.at !== baseline?.at;
  const comparable =
    !busy && !baselineChanged && before && beforeAuth && current.ir && current.auth;
  return {
    // No record differs from an unreadable, pending or unsupported record; neither is proof
    // that a hosted project has never been published.
    baselineState: comparable
      ? "available"
      : !options.hosted &&
          !busy &&
          !baselineChanged &&
          current.ir &&
          current.auth &&
          !lstatSync(join(dir, STATE, "deployment.json"), { throwIfNoEntry: false })
        ? "none"
        : "unavailable",
    accessUnchanged: Boolean(
      comparable &&
        before &&
        beforeAuth &&
        current.ir &&
        current.auth &&
        JSON.stringify(accessFacts(before, beforeAuth)) ===
          JSON.stringify(accessFacts(current.ir, current.auth)),
    ),
    // Beside the comparison, which a hosted app has none of: the rules may be the same.
    opens: live || baseline ? publishOpens(dir, published, current) || undefined : undefined,
    currentAccess:
      current.ir && current.auth
        ? summarize(current.ir, current.auth, current.content, plugins).find(
            (s) => s.concept === "auth",
          )?.sentences
        : undefined,
    // What an owner may not expect, at the top of the review (T879, Johan 2026-11-18).
    warnings:
      current.ir && current.auth
        ? [
            ...powerfulRoles(current.ir, current.auth),
            ...new Set(
              found
                .filter((d) => d.severity === "warning" && WORTH_NOTING.has(d.code))
                .map((d) => d.plain?.message ?? d.message),
            ),
            // What visitors would find broken: a page with no records, a form they cannot send.
            ...visitorWarnings(current.ir, current.auth, found)
              .filter((w) => !WORTH_NOTING.has(w.code))
              .map((w) => w.says),
          ]
        : [],
    // What the app's own code uses that it may not: it stops the release, whoever wrote it.
    ownCode:
      current.ir && current.auth
        ? outsideLines(
            customNew(dir, {
              ir: current.ir,
              auth: current.auth,
              content: current.content,
              ux: current.ux,
            }) ?? [],
          )
        : [],
    // The files the owner has taken as their own (smithable own): told, and no reason to stop.
    ownFiles: ownFiles(dir),
    // What an upgrade could not carry to a new name: told until the next publish, and nothing to do
    // about it. A hosted app's publish leaves no record here: the service says which version is live.
    leftNames: leftNames(dir, {
      at: baseline?.at,
      commit: live,
    }),
    assets: assetReview(dir),
    // Generated pictures that would present the owner's work, each with a choice (§6 of picture-kinds.md).
    pictures: current.ir ? picturesToReview(current.ir, current.content, current.ux) : [],
    previewChangedPages:
      !busy && !baselineChanged
        ? changedPreviewPages(dir, current, live, before, baseline?.previewPages)
        : [],
    // The source revision the review was read at: its pictures' Keep and Remove send it, so a
    // change that came between refuses them rather than hitting another place (T1231).
    revision: sourceRevision,
    // The privacy page: reviewed, changed since its review (and what), or never (§6.4).
    privacy: privacyStates(dir),
    baseline: baseline?.at,
    maintenance: maintenanceInfo(dir),
    comparison:
      !busy && !baselineChanged && before && beforeAuth && current.ir && current.auth
        ? "available"
        : "unavailable",
    comparisonReason: busy
      ? "Release evidence is being updated or a writer was interrupted; retry after the writer finishes."
      : baselineChanged
        ? "Deployment evidence changed while reading; reopen this review."
        : !baseline
          ? "No valid local deployment baseline is recorded."
          : !baseline.revision
            ? "The recorded deployment source revision is unknown; check who can do what, and your records, yourself."
            : plugins.length
              ? "Plugin-aware deployment comparison is not available; check who can do what, and your records, yourself."
              : !current.ir || !current.auth
                ? "Current project files could not be validated for comparison."
                : !before || !beforeAuth
                  ? "The recorded deployment files could not be validated for comparison."
                  : undefined,
    // An app with no sign-in, said on every review, the first publish included (T769).
    ...((closed) => (closed ? { noSignIn: closed } : {}))(
      current.ir && current.auth ? noSignIn(current.ir, current.auth, current.content) : undefined,
    ),
    access,
    migrations,
    checks: latestChecks
      ? { ...latestChecks, current: !busy && !!revision && revision === latestChecks.revision }
      : undefined,
    verifiedRestore: undefined as string | undefined,
  };
}
