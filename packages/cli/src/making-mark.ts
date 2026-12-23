// What a described app is being made from, kept on disk while Studio makes it, so that a Studio
// stopped in the middle takes it up again (T4956). The mark exists only while the project is
// closed to changes: a mark found at a start means nobody has worked in the app.
import { join } from "node:path";
import { readOwn } from "./secrets.js";
import { changeTree } from "./tree-files.js";

export const MAKING = join("data", ".smithable", "making.json");

/** Drafts that may be cut off before the closest starter is made without one. */
export const DRAFTS = 2;

/** The fields of a replacement that a mark may bring back: never `from` or `website`. */
export interface Marked {
  describe: string;
  answers?: string;
  instructions?: string;
  starter?: string;
  name?: string;
  admin?: string;
  timezone?: string;
  usual?: number;
  ask?: boolean;
}

export interface Mark {
  to: Marked;
  /** Drafts begun; reading the description and asking about it uses none. */
  drafts: number;
}

const TEXT = {
  describe: 20_000,
  answers: 4_000,
  instructions: 4_000,
  starter: 100,
  name: 200,
  admin: 320,
  timezone: 100,
} as const;

/** The mark's fields copied one by one: the file is the project's, and may say anything. */
function marked(value: unknown): Marked | undefined {
  if (!value || typeof value !== "object") return undefined;
  const given = value as Record<string, unknown>;
  const to: Partial<Record<keyof Marked, string | number | boolean>> = {};
  for (const [key, most] of Object.entries(TEXT)) {
    const text = given[key];
    if (typeof text === "string") to[key as keyof Marked] = text.slice(0, most);
  }
  if (typeof given.usual === "number") to.usual = given.usual;
  if (given.ask === true) to.ask = true;
  return typeof to.describe === "string" && to.describe.trim() ? (to as Marked) : undefined;
}

export function readMark(dir: string): Mark | undefined {
  try {
    const value = JSON.parse(readOwn(join(dir, MAKING)) ?? "") as {
      to?: unknown;
      drafts?: unknown;
    };
    const to = marked(value.to);
    const drafts = typeof value.drafts === "number" ? value.drafts : DRAFTS;
    return to ? { to, drafts } : undefined;
  } catch {
    return undefined;
  }
}

export function writeMark(dir: string, to: object, drafts: number): void {
  const kept = marked(to);
  if (kept)
    changeTree([{ path: join(dir, MAKING), data: `${JSON.stringify({ to: kept, drafts })}\n` }]);
}
