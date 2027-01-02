// The model answers of a website's generation, kept for a while so that a build that stopped can
// be run again without a model call (`new --from <site> --retry-saved`). Only what came back through
// the privacy boundary is kept, never a request, a page or the private map.

import { createHmac, randomBytes } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { askedAs, type Completion, type CompletionRequest, type Provider } from "@smithable/ai";
import type { SitePersonalMap } from "./site-personal.js";
import {
  SAVED_ANSWERS_LIFE_MS as LIFE_MS,
  privateText,
  savedAnswersRoot,
  sweepSavedAnswers,
} from "./stale-work.js";
import { STARTERS } from "./starters.gen.js";
import { inertSampleContactText } from "./website-personal-files.js";

/** Raised when the entry format, or what the privacy boundary does to an answer, changes. */
const FORMAT = 1;
const BOUNDARY = 1;

type Miss = "none saved" | "expired" | "changed input or settings" | "damaged entry";

const said = (why: Miss) =>
  `The saved answers do not cover this run (${why}). Nothing was asked of a model. Run again without --retry-saved to make new paid calls.`;

/** A retry that cannot go on without a paid call. */
export class SavedAnswerMiss extends Error {
  constructor(why: Miss) {
    super(said(why));
  }
}

export interface SavedAnswers {
  readonly retry: boolean;
  /** The key of this run's private map, so that a retry asks the same. */
  readonly personalKey: string;
  /** The day sample records are asked around (YYYY-MM-DD). */
  readonly day: string;
  /** An answer of a saving run that is not one to keep: no retry could go past it. */
  lost(): void;
  /** A call of a saving run that failed: a retry could not go past it unless it is made again. */
  failed(provider: Provider, request: CompletionRequest): void;
  /** The saved answer of a retry's request; a miss is thrown and remembered. */
  take(provider: Provider, request: CompletionRequest): Completion;
  /** Told before every call of a saving run: its last run's answers go. */
  starting(): void;
  keep(
    provider: Provider,
    request: CompletionRequest,
    answer: Completion,
    map: SitePersonalMap,
  ): void;
  /** The miss that stops a retry, also where a caller took the thrown error for a model's. */
  failure(): Error | undefined;
  /** The run made its app: nothing is left to retry. */
  done(): void;
  /** The folder a retry can use. What no retry could use is removed, and said so. */
  kept(): string | undefined;
}

/** Whether every directory is ours alone, made so where it is not there. */
function privateDir(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const stat = lstatSync(path);
  if (!stat.isDirectory() || (process.getuid && stat.uid !== process.getuid()))
    throw new Error("The saved answers' folder is not this user's own.");
  chmodSync(path, 0o700);
}

function writePrivate(path: string, text: string): void {
  const temporary = `${path}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    writeFileSync(temporary, text, { mode: 0o600, flag: "wx" });
    chmodSync(temporary, 0o600);
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

/** JSON with every object's keys in order: the same value is always the same text. */
const ordered = (value: unknown): string =>
  JSON.stringify(value, (_, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );

const RESERVED_HOST = /(?:^|\.)(?:example(?:\.(?:com|org|net))?|test|invalid)$/i;

/** The made-up addresses and numbers of our own starters, which a draft may carry over. */
const STARTER_CONTACTS = [
  ...new Set(
    Object.values(STARTERS)
      .flatMap((files) => Object.values(files))
      .join("\n")
      .match(/[\w.+-]+@[\w.-]+\.(?:example|invalid)\b|\+\d[\d ]{5,18}\d/g),
  ),
];

/**
 * Whether an answer may be written to disk: nothing of the map that stands on its own, the site's
 * address, another address, a number to call, or what reads as a credential. A single word of a
 * name is the boundary's to replace: the answer is its output.
 */
export function mayKeep(text: string, map: SitePersonalMap, site: string): boolean {
  const samples = map.entries.map((entry) => entry.replacement);
  let rest = text;
  for (const sample of [...samples].sort((a, b) => b.length - a.length))
    rest = rest.split(sample).join(" ");
  // Only as they stand: a longer number or address that begins the same is another one.
  for (const own of STARTER_CONTACTS)
    rest = rest.replace(
      new RegExp(`(?<![\\w.+-])${own.replace(/[.+]/g, "\\$&")}(?![\\w-]|[ .]?\\d)`, "g"),
      " ",
    );
  const lower = rest.normalize("NFKC").toLowerCase();
  const originals = [
    ...map.entries
      .filter((entry) => entry.kind !== "name" || /\s/u.test(entry.original.trim()))
      .map((entry) => entry.original),
    ...map.handles.map((handle) => handle.original),
    new URL(site).hostname.replace(/^www\./, ""),
  ];
  if (originals.some((value) => lower.includes(value.normalize("NFKC").toLowerCase())))
    return false;
  if (inertSampleContactText(rest) !== rest) return false;
  const hosts = [
    ...rest.matchAll(/https?:\/\/(?:[^/\s"'@]*@)?([^/\s"'?#:\\]+)/giu),
    ...rest.matchAll(/[\p{L}\p{N}._%+-]+@([\p{L}\p{N}.-]+\.\p{L}{2,})/gu),
  ].map((match) => String(match[1]).replace(/\.$/, ""));
  if (hosts.some((host) => !RESERVED_HOST.test(host))) return false;
  // Dates and opening hours are not numbers to call.
  const untimed = rest.replace(
    /\d{4}-\d{2}-\d{2}(?:[T ]\d{2}[:.]\d{2}(?:[:.]\d{2})?)?|\d{1,2}[.:]\d{2}\s*[-–]\s*\d{1,2}[.:]\d{2}/gu,
    " ",
  );
  if (/(?<![\p{L}\p{N}])(?:\+\d|0\d)[\d ().-]{5,20}\d(?![\p{L}\p{N}])/u.test(untimed)) return false;
  return !/-----BEGIN [A-Z ]*PRIVATE KEY|\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[A-Z0-9]{16}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[A-Za-z0-9_-]{30,}|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,})|(?:password|passwd|secret|api[_-]?key|token)\s*=\s*["']?[^\s"'<>{}]{8,}/iu.test(
    rest,
  );
}

function secretOf(dir: string): Buffer {
  const path = join(dir, "secret");
  try {
    writeFileSync(path, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const hex = privateText(path);
  if (!/^[a-f\d]{64}$/.test(hex)) throw new Error("The saved answers' secret is damaged.");
  return Buffer.from(hex, "hex");
}

interface Run {
  format: number;
  boundary: number;
  seed: string;
  createdAt: number;
  day: string;
}

/**
 * The saved answers of the run that builds `dir` from `site`. A retry that has none to go on is a
 * miss here, before the site is read. A run that only saves goes on without them when the folder
 * cannot be used (undefined, told once through `tell`).
 */
export function savedAnswers(options: {
  site: string;
  dir: string;
  retry: boolean;
  day: string;
  tell: (line: string) => void;
  now?: () => number;
}): SavedAnswers | undefined {
  const { retry, tell, now = Date.now } = options;
  const address = new URL(options.site);
  address.hash = "";
  let base: string;
  let secret: Buffer;
  let id: string;
  const mac = (...parts: unknown[]) =>
    createHmac("sha256", secret).update(ordered(parts)).digest("hex");
  try {
    base = savedAnswersRoot();
    privateDir(base);
    secret = secretOf(base);
    id = mac("run", address.href, resolve(options.dir));
    sweepSavedAnswers(now(), retry ? id : undefined);
  } catch {
    if (retry) throw new SavedAnswerMiss("none saved");
    tell("The model's answers cannot be saved here, so no retry without a model will be possible.");
    return undefined;
  }
  const folder = join(base, id);
  const signed = (run: Run) =>
    mac("run.json", id, run.format, run.boundary, run.seed, run.createdAt, run.day);

  let run: Run;
  if (retry) {
    let text: string;
    try {
      text = privateText(join(folder, "run.json"));
    } catch {
      throw new SavedAnswerMiss("none saved");
    }
    try {
      const { mac: check, ...read } = JSON.parse(text) as Run & { mac: string };
      if (signed(read) !== check) throw new Error("altered");
      run = read;
    } catch {
      throw new SavedAnswerMiss("damaged entry");
    }
    if (run.format !== FORMAT || run.boundary !== BOUNDARY)
      throw new SavedAnswerMiss("changed input or settings");
    if (now() - run.createdAt >= LIFE_MS) {
      rmSync(folder, { recursive: true, force: true });
      throw new SavedAnswerMiss("expired");
    }
  } else
    run = {
      format: FORMAT,
      boundary: BOUNDARY,
      seed: randomBytes(32).toString("hex"),
      createdAt: now(),
      day: options.day,
    };

  const counts = new Map<string, number>();
  let miss: Error | undefined;
  let cleared = false;
  let saved = false;
  let broken = false;
  let unkept = false;
  const unmade = new Set<string>();
  const remove = () => {
    try {
      rmSync(folder, { recursive: true, force: true });
    } catch {
      tell(`The saved answers could not be removed: ${folder}`);
    }
  };
  const identity = (provider: Provider, request: CompletionRequest) =>
    ordered({
      provider: [
        provider.name,
        provider.tier,
        provider.location,
        askedAs(provider, request).model,
        provider.stronger,
      ],
      request: {
        system: request.system,
        user: request.user,
        schema: request.schema,
        fallbackSchema: request.fallbackSchema,
        repair: request.repair,
        maxOutputTokens: request.maxOutputTokens,
      },
    });
  const nameOf = (asked: string, n: number) =>
    `${mac("name", id, run.seed, run.createdAt, asked, n)}.json`;
  const sign = (name: string, entry: Omit<Completion, "cost" | "cached">) =>
    mac(
      "entry",
      id,
      run.seed,
      run.createdAt,
      name,
      entry.text,
      entry.model,
      entry.inputTokens,
      entry.outputTokens,
    );
  const missed = (why: Miss): never => {
    miss = new SavedAnswerMiss(why);
    throw miss;
  };

  return {
    retry,
    personalKey: mac("personal-key", run.seed),
    day: run.day,
    lost() {
      unkept = true;
    },
    failed(provider, request) {
      unmade.add(identity(provider, request));
    },
    take(provider, request) {
      if (miss) throw miss;
      if (now() - run.createdAt >= LIFE_MS) missed("expired");
      const asked = identity(provider, request);
      const n = counts.get(asked) ?? 0;
      const name = nameOf(asked, n);
      let text: string;
      try {
        text = privateText(join(folder, name));
      } catch {
        return missed("changed input or settings");
      }
      try {
        const { mac: check, ...entry } = JSON.parse(text) as Completion & { mac: string };
        if (sign(name, entry) !== check) throw new Error("altered");
        counts.set(asked, n + 1);
        return {
          text: entry.text,
          model: entry.model,
          inputTokens: entry.inputTokens,
          outputTokens: entry.outputTokens,
          cached: true,
        };
      } catch {
        return missed("damaged entry");
      }
    },
    starting() {
      if (retry || cleared) return;
      cleared = true;
      try {
        rmSync(folder, { recursive: true, force: true });
      } catch {
        broken = true;
      }
    },
    keep(provider, request, answer, map) {
      if (retry || broken) return;
      if (!mayKeep(answer.text, map, address.href)) {
        unkept = true;
        return;
      }
      const asked = identity(provider, request);
      const n = counts.get(asked) ?? 0;
      const name = nameOf(asked, n);
      const entry = {
        text: answer.text,
        model: answer.model,
        inputTokens: answer.inputTokens,
        outputTokens: answer.outputTokens,
      };
      try {
        privateDir(folder);
        if (!saved) writePrivate(join(folder, "run.json"), ordered({ ...run, mac: signed(run) }));
        writePrivate(join(folder, name), ordered({ ...entry, mac: sign(name, entry) }));
        counts.set(asked, n + 1);
        unmade.delete(asked);
        saved = true;
      } catch {
        broken = true;
      }
    },
    failure: () => miss,
    done: remove,
    kept() {
      // A retry that ran past the life may have had its folder deleted by another command.
      if (retry) return miss || now() - run.createdAt >= LIFE_MS ? undefined : folder;
      if (!broken && !unkept && !unmade.size) return saved ? folder : undefined;
      remove();
      tell(
        "Not every model answer of this run could be saved, so running it again takes new model calls.",
      );
    },
  };
}
