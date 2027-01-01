import type { Depth, OperationResult } from "@smithable/core";
import type { PlacedStyle } from "./picture-style.js";
import type { Where } from "./verify.js";

export type RuntimeStage =
  | "preparing"
  | "dependencies"
  | "routes"
  | "typecheck"
  | "tests"
  | "publishing"
  | "applying-edit";

/** What is asked before a cut-off change is put back, and the short name of exactly that. */
export interface CutOffQuestion {
  digest: string;
  question: string;
}

/** What is asked before an update that lets visitors read more, and the short name of exactly that. */
export interface UpdateQuestion {
  digest: string;
  question: string;
}

/** What a change did, filled in for a host to read instead of its printed words. */
export interface Outcome {
  /** The checked runtime commit, even if the user's change stopped afterwards. */
  runtime?: { commit: string; revision: string };
  runtimeFailed?: boolean;
  /** The app needs `smithable upgrade` before any change: the silent update may not make this one. */
  updateNeeded?: true;
  /** The silent update is ready and waits for a yes to this, which Studio's "Update the app" gives. */
  updateAsks?: UpdateQuestion;
  /** It stopped on Smithable's side (not a refusal of the input), whether or not a report is offered. */
  failed?: boolean;
  /** It failed partway and its files and database were put back as they were. */
  rolledBack?: boolean;
  /** It stopped to ask first: given again confirmed, it goes ahead. */
  needsConfirm?: boolean;
  /** What it did, or what it asks about, without the command to run next. */
  summary?: string;
  /** Why it was refused, for a person who does not read the spec; none when nobody wrote it. */
  plain?: string;
  /** An undo: how many who signed in to the preview since the change are signed out by it. */
  signInsGone?: number;
  /** A change cut off earlier went back first: that, in plain words, and the copy that is kept. */
  recovered?: string;
  /** It has not begun: an earlier change was cut off, and going back takes records with it. */
  cutOff?: CutOffQuestion;
  /** The change it made, by its id; none when there was nothing to change. */
  change?: string;
  /** Smith checks this saved revision before reporting completion. */
  testing?: string | undefined;
}

/** What a host needs whose caller may agree to a loss alone, or may not read the app's texts. */
export interface AskedApart {
  /** It lets visitors read records they did not. Always said, so that silence is never "no". */
  opens: boolean;
  /**
   * What is lost, in the design's names and in counts alone: no text of a person's (a kept rule, a
   * default, the operation's own description) and no value of a record. What it leaves out it
   * points at.
   */
  inNames: string;
  /** All that is asked for, in full sentences; "" where the change takes nothing away. */
  asks: string;
}

/** How the question about an interrupted change is answered, for what is no operation. */
export type GoBack = Partial<Pick<OpFlags, "yes" | "mcp" | "cutOffApart" | "outcome">> & {
  /** An agent's: the plan the question named. */
  plan?: string;
};

export interface OpFlags {
  /** Host-only identity guard, checked after acquiring the project mutation queue. */
  projectCheck?: () => boolean;
  /**
   * Host-only optimistic precondition for a queued redo or files plan, and for a theme Apply the
   * source revision the draft was opened on (the look editor's), checked again before it writes.
   */
  expectedRevision?: string;
  /**
   * Host-only id of a theme Apply request (the look editor's), recorded with the base revision in
   * the commit's Smithable-Apply trailer and never among the operation's arguments: a retry of
   * the same request after a lost answer is answered as already done.
   */
  requestId?: string;
  /** Confirms a destructive operation. */
  yes: boolean;
  /** Studio and MCP bind a confirmation to the operation, project revision and impact it showed. */
  confirmation?: {
    project: string;
    digest?: string;
    /** A direct media choice in Look already showed the affected slots at this revision. */
    mediaChoice: boolean;
    offer: (digest: string, impact: string, apart: AskedApart) => void;
    /** Only the question, or that there is none: offered in any case, and nothing is written. */
    only?: true;
  };
  /** Studio's formatting-only check runs on the same revision as a text save. */
  skipUnchanged?: (root: string) => boolean;
  /** The host puts the question about a cut-off change itself (Studio): `yes` never answers it. */
  cutOffApart?: boolean;
  /** Called through MCP: messages name the tools instead of CLI commands. */
  mcp?: boolean;
  /**
   * Who gave the arguments (refusedArgs in core): a person when unsaid; a model's proposal or an
   * MCP client may not name a stored file, and only the host fills what it reads from a record.
   */
  from?: "model" | "host";
  /** An extra commit trailer, e.g. what the model that proposed the change used. */
  trailer?: string;
  /**
   * A change that sets the project up for its owner (the hosted service making the person who
   * claimed a workspace its administrator), not one of the owner's own: the history does not
   * show it and undo passes over it.
   */
  setup?: boolean;
  /** Who imported records belong to (a user id or email); else the first admin who signed in. */
  owner?: string;
  /** The trace id of the request that asked for it (Studio's, from the front door), for a report. */
  trace?: string;
  /** The caller offers a report of a failure itself (Studio, with its log). */
  reportLater?: boolean;
  /**
   * Files the change brings with it, by their path in the project (a logo Studio was given):
   * written with the change and committed in it, so an undo takes them back too.
   */
  files?: { path: string; bytes: Uint8Array; fresh?: boolean }[];
  /**
   * Generated files edited by hand whose edit this change moves (customize): the update before it
   * leaves them as they are, and the change writes over them.
   */
  moves?: string[];
  /** How the image library is reached (setPictureStyle); the global fetch when unsaid. */
  fetch?: typeof fetch;
  /** Studio's prepared tint, accepted only with the offer's checked project revision. */
  preparedPictures?: PlacedStyle;
  /** How deep to verify the change (change-verified.md §3.3); `change` when unsaid. */
  verify?: Depth;
  /** Where the change is made, for its result; local (or hosted, in a workspace) when unsaid. */
  where?: Where;
  /** Given the change's result (`--json`), kept or not, whenever the change got as far as one. */
  onResult?: (result: OperationResult) => void;
  /** The revision after a successful operation, while it still holds the mutation lock. */
  onSuccessRevision?: (revision: string) => void;
  /** Filled in with what the change did. */
  outcome?: Outcome;
  /** Progress while the locked operation checks a candidate runtime. */
  runtimeChecking?: (checking: boolean) => void;
  /** Named runtime steps through the pending edit, then null when the operation stops. */
  runtimeProgress?: (stage: RuntimeStage | null) => void;
}

/**
 * An agent's answer over MCP. It answers for the user, so its `confirm: true` counts only with the
 * plan the user was shown: the short name the question gave of what the change does.
 */
export const agentAnswer = (
  confirm: unknown,
  plan: unknown,
): Pick<OpFlags, "yes" | "mcp"> & Required<Pick<OpFlags, "confirmation">> => ({
  yes: confirm === true,
  mcp: true,
  confirmation: {
    project: "mcp",
    mediaChoice: false,
    // The question itself names the plan (agentQuestion).
    offer: () => {},
    ...(typeof plan === "string" ? { digest: plan } : {}),
  },
});

/** The question an agent brings to the user, with how to give the answer to exactly this. */
export const agentQuestion = (shown: string, plan: string, seen: string | undefined, to: string) =>
  `${seen === undefined || seen === plan ? "" : `This is not what plan ${seen} was shown for; nothing was changed. It is now:\n`}${shown}\nRun again with confirm: true and plan: "${plan}" to ${to}, once the user has agreed to this.\n`;
