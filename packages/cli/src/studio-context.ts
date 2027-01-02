import type { IncomingMessage, ServerResponse } from "node:http";
import type { AccessAnswer, Proposal } from "@smithable/ai";
import type { OperationArgs } from "@smithable/core";
import type { ChangeTiming } from "./change-timing.js";
import type { Io } from "./io.js";
import type { MediaSource } from "./media-cache.js";
import type { OpFlags } from "./op-flags.js";
import type { LibraryVersion } from "./picture-style.js";
import type { ProposalShown } from "./proposal-shown.js";
import type { sampleRunner } from "./sample-run.js";
import type { StudioInkWash } from "./studio-ink-wash.js";

/** A picture style offer Look holds for ten minutes: the version and pictures it was made from. */
export interface PictureOffer {
  project: string;
  version: LibraryVersion;
  hashes: string;
  expires: number;
}

/**
 * What Studio's routes share for its whole run (studio.ts): the route groups in their own files
 * take it with the request. Only `lookProject` and `catalogPreviews` change while Studio runs.
 */
export interface StudioContext {
  dir: string;
  /** The preview on this machine, which Studio itself asks, and the address the browser shows. */
  localPreview: string;
  preview: string;
  /** The credential Studio's own requests to the preview carry behind a proxy. */
  previewHeaders: Record<string, string>;
  /** The preview's identity for this run; `lookProject` is new each time the app is replaced. */
  previewId: string;
  lookProject: string;
  /** The key that signs the look editor's preview tickets, and the origins it mints them for. */
  lookKey: string;
  lookOrigins: string[];
  inkWash: StudioInkWash;
  /** The catalog's thumbnails as the last catalog listed them: only these are served. */
  catalogPreviews: Set<string>;
  pictureOffers: Map<string, PictureOffer>;
  /** Whether old versions are offered here (not in a hosted workspace yet). */
  oldVersions: boolean;
  log: (text: string) => void;
  /** Aborted when Studio closes the preview for good. */
  previewClosed: AbortSignal;
  /** What decides the install, to tell whether a change put other packages in place. */
  installed: () => string;
  /** Runs a command with its output captured for the response. */
  capture: (fn: (io: Io) => number | Promise<number>) => Promise<{ ok: boolean; output: string }>;
  /** After the database was put back: the preview opens it again, or starts again. */
  restored: (packagesBefore: string, timing?: ChangeTiming) => Promise<void>;
  /** Starts a change's timing line (SMITHABLE_TIMINGS). */
  timeChange: (operation: string) => ChangeTiming;
  /** The project's stored pictures in a hosted workspace; none locally. */
  mediaSource: MediaSource | undefined;
  /** Resolves once the preview has answered again after a change and Studio was told. */
  changed: (data: unknown, timing?: ChangeTiming) => Promise<void>;
  runtimeChecking?: (checking: boolean) => void;
  runtimeProgress?: OpFlags["runtimeProgress"];
  /** Tells Studio that a stronger model has the request it sent as `turn`: "Looking closer…". */
  lookingCloser?: (turn: string) => void;
  /** "offer" when Studio offers the report of a failure recorded since then. */
  offerReport: (since?: string) => "offer" | undefined;
  /** The preview's last 500 log lines, for a failure's report. */
  logs: string[];
  /** Each surface's one pending proposal (the wizard's, and asking for help's). */
  pending: Partial<
    Record<
      "standard" | "referenceHelp",
      {
        id: string;
        request: string;
        proposal: Proposal;
        /** What the person answered to the questions about access on the way to it (T3291). */
        answers?: readonly AccessAnswer[];
        base?: string;
        /** The records there were as it was shown: a yes holds for these only (proposal-shown.ts). */
        held?: string;
        /** Names the question asked again: a yes to the one before it does not answer this one. */
        again?: string;
        /** What it does could not be worked out, so nobody was shown it. */
        unseen?: true;
        /** The plan this change is a part of: what is left of it is offered once the part is in. */
        plan?: Extract<Proposal, { kind: "plan" }>;
        /** A style rule's: the page and section the preview showed, asked about (T3060). */
        place?: { page?: string; section?: string };
        /** The rule as placed and shown, on the revision shown: the only one Apply writes. */
        placed?: { css: string; hash: string; revision: string };
      }
    >
  >;
  /** What a proposal will do before Apply, and the revision it was worked out on. */
  proposalVerification: (steps: { op: string; args: OperationArgs }[]) => ProposalShown;
  /** Where Studio listens behind a proxy (--host); none on the person's own machine. */
  host: string | undefined;
  /** Runs an undo inside its timing, what is left of its run being its lap. */
  undoing: <T>(timing: ChangeTiming, run: () => Promise<T>) => Promise<T>;
  /** Keeps an undo's result once the preview is ready again. */
  undoResult: (ready: Promise<void>) => void;
  /** The project as the page reads it (GET /api/project). */
  state: () => Record<string, unknown>;
  /** Says a notice to the page on its next read. */
  tell: (text: string) => void;
  /** The hosted service's page for the person, when Studio runs in a workspace (--home). */
  home: string | undefined;
  /** The sample users, acting in the preview. */
  people: ReturnType<typeof sampleRunner>;
}

/** One request as a route group answers it. */
export interface Exchange {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  /** Answers with JSON; true, so a route can return what it answered. */
  json: (data: unknown, status?: number) => true;
  body: () => Promise<Record<string, unknown>>;
}
