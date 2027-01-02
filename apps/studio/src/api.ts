import type { Check, PictureKind, ThemeIR, Verification } from "@smithable/core";
import type { ConceptInfo, Idea, IdeaId, RuleStatus } from "@smithable/index";
import type { Start } from "@smithable/look-editor";
import { showCosts } from "./receipt";

/** The change trace (ARCHITECTURE §9.7), as `smithable studio` reports it. */
export interface TraceEntry {
  /** The change's commit. */
  id: string;
  description: string;
  at: string;
  engine: "generator" | "local model" | "Smithable model" | "frontier model";
  model?: string;
  tokens: number;
  cost?: number;
  currency?: "EUR" | "USD";
  ms?: number;
  undone: boolean;
  isUndo: boolean;
  /** The operation, for the Builder to word it like its summary. */
  operation?: { op: string; args: Record<string, unknown> };
  /** The files it changed that a person edits (the spec files, src/custom/**). */
  files: string[];
  /** The generated files under src/ it rewrote. */
  rewritten: string[];
  /** What the person asked a model, for a change it made. */
  request?: string;
  /** Its undo, while it is the newest, puts the dev database back as it was before it. */
  snapshot: boolean;
  /** The name a person gave this point, to find it again. */
  milestone?: string;
  /** Its number, #12, in the order made (ask-flows.md §8); none for one made before numbers. */
  number?: number;
  /** The number of the undo that took it back; for an undo, the number of what it undid. */
  undoneBy?: number;
  undoes?: number;
}

/** One change opened: its patch, how many generated files it changed, the files before and after. */
export interface ChangeDetail {
  patch: string;
  generated: number;
  before: Project["files"];
  after: Project["files"];
}

/** One of the draft's assumptions (smith-first.md §4): asked with its answer already chosen. */
export interface Assumption {
  part: "app" | "pages" | "roles" | "visitors" | "signedIn";
  question: string;
  chosen: string;
  options: string[];
  /** Shown on the first screen and never folded away (T3269): who reads everyone's records. */
  pinned?: true;
}

/** A described app being made (docs/design/while-it-is-made.md). */
export interface Making {
  description: string;
  stage: "reading" | "asking" | "drafting" | "building" | "arriving" | "failed";
  /** While "asking": what the description leaves open, at most three. */
  questions?: { about?: string; question: string; options: string[] }[];
  /** When it started (ISO time). */
  since: string;
  /** How long a draft usually takes, in ms. */
  usual?: number;
  /** The drafted app, once the model has answered. */
  files?: Project["files"];
  /** What the draft assumed, to be asked at the part of Smith's presentation it concerns. */
  assumptions?: Assumption[];
  /** While a local model reads or drafts: which, how long so far, how much it wrote. */
  model?: { model: string; seconds: number; characters: number };
  /** A starter is being made instead of the description's app, and why. */
  instead?: string;
  /** What went wrong, when it failed. */
  error?: string;
}

/** An old version opened as a copy, or why not. */
export type OldVersionResult =
  | {
      ok: true;
      commit: string;
      url: string;
      data: "then" | "samples";
      pictures: "today" | "none";
      closeKey?: string;
    }
  | { ok: false; message: string };

export type ApplyVersionResult =
  | { ok: true; output: string }
  | { ok: false; output: string; plan?: string; changed?: boolean };

export interface ReleaseReview {
  /** Local evidence only: absence is not proof that a hosted app was never published. */
  baselineState?: "none" | "available" | "unavailable";
  accessUnchanged?: boolean;
  /** What visitors may read more of after this publish, the app's own rules changed or not. */
  opens?: string;
  currentAccess?: string[];
  /** What an owner may not expect: powerful roles, data shown more widely than usual (T879). */
  warnings?: string[];
  /** What the app's own code uses that it may not, a line each: it stops a release. */
  ownCode?: string[];
  /** The files the owner has taken as their own (`smithable own`): named, and never an open item. */
  ownFiles?: string[];
  /** Names an upgrade could not carry what is kept beside the records to: "Client (once Customer)". */
  leftNames?: string[];
  maintenance: {
    generatedEngine?: string;
    generatedProfile?: string;
    generatedPins?: string;
    generatedKit?: string;
    currentEngine: string;
    currentProfile: string;
    currentPins?: string;
    pinsNotice?: string;
    currentKit: string;
    status: string;
    dependencies: Record<string, string>;
    upgrade?: { commit: string; from: string; to: string; engine: string };
  };
  baseline?: string;
  comparison: string;
  comparisonReason?: string;
  /** Current page IDs with changes we can compare against the deployed version. */
  previewChangedPages?: string[];
  /** An app with no sign-in: what anyone can use, and that nothing else works until it has sign-in (T769). */
  noSignIn?: string;
  access: string[];
  migrations: string[];
  checks?: {
    at: string;
    level: string;
    current: boolean;
    results: { what: string; ok: boolean; checked: boolean }[];
  };
  verifiedRestore?: string;
  /** The rules the owner asked to keep checked, for the app as it is now (keep-checking.md §5). */
  kept?: Check;
  /**
   * Pictures an image model made where they would present the owner's work: the hero's, and those
   * of sections with "pictures: work" (picture-kinds.md §6). A suggestion; never holds a release.
   */
  pictures?: { page: string; section: string; item?: number; src: string; alt: string }[];
  /** The source revision the review was read at, which its pictures' Keep and Remove send. */
  revision?: string;
  /** Each privacy page's review (legal-page.md §6.4). */
  privacy?: {
    page: string;
    state: "reviewed" | "changed" | "never";
    facts: string;
    on?: string;
    changed?: string[];
  }[];
}

export interface ModelUsage {
  window: { used: number; allowed: number; remaining: number; resetsAt: string; currency: "EUR" };
  paused: { is: boolean; reason: "day" | "month" | "shared" | null };
  recent: {
    at: string;
    kind: "change" | "question" | "first build" | "assistant" | "other";
    cost: number;
    /** The part the service paid, when the credit ran out in the middle of the change. */
    ours?: number;
  }[];
}

/** An idea for the app, or why there is none. */
export interface IdeaAnswer {
  idea?: Idea;
  /** It was put away before. */
  passed?: true;
  none?: "guest" | "errors" | "no more" | "not now" | "has it";
}

export interface Project {
  name: string;
  /** Source fingerprint, including Git HEAD, for conditional changes. */
  revision?: string;
  files: {
    spec?: string;
    auth?: string;
    content?: string;
    ux?: string;
    context?: string;
    /** The rules the owner asked to keep checked (keep-checking.md). */
    kept?: string;
    /** The app's other languages' files (smithable.content.<language>.yml), by language. */
    translations?: Record<string, string>;
  };
  /** Each model's sample records file (samples/<Model>.yml) as written, for previews. */
  samples?: Record<string, string>;
  /** The themes the ux file may name: built in or the project's, each with its picture (an SVG). */
  themes: { name: string; source: "built-in" | "project"; font: string; thumbnail: string }[];
  /** The project's own themes (themes/<name>.yml), parsed: `theme.preset` may name them. */
  ownThemes: ThemeIR[];
  /** The project's plugins, which the engine imports from /api/plugins/<name>.mjs, or why not. */
  plugins: ({ name: string; path: string; version: number } | { refused: string })[];
  concepts: ConceptInfo[];
  /** The words for a rule's status, as `smithable inspect` has them. */
  ruleStatusText: Record<RuleStatus, string>;
  trace: TraceEntry[];
  /** The app is as it was made, with no change since (first-look.md §1): the look picker opens by itself. */
  asMade?: true;
  /** Made from a website: what was measured to be better than it, and what the app can do. */
  improvements?: { title: string; lines: string[]; more?: string[] }[];
  /** Redo would make again the last change undone (none made since). */
  canRedo?: boolean;
  preview: string;
  /** Ephemeral identity of this editor project, supplied by its authenticated host. */
  lookProject?: string;
  /**
   * The project's folder on this machine, for "Open in your editor" links to its custom code; only
   * when Studio runs on the person's own machine (never on a host, whose paths mean nothing there).
   */
  localDir?: string;
  /** Changes offers "See this version": on the person's own machine, not when hosted. */
  oldVersions?: true;
  /** An administrator: the content lab is offered (T2471). Whoever runs Studio locally. */
  admin?: boolean;
  /** Where the project's publishing and settings live, when Studio is hosted. */
  home?: string;
  /** What Studio's server had told its pages when this was read; its event stream opens with the same. */
  at?: string;
  /** A message for the first to open Studio, e.g. why a description could not be used. */
  notice?: string;
  /** The description a starter came instead of, until something is sent to Smith. */
  described?: string;
  /** This notice's own id, which Builder acknowledges (T1602). */
  noticeId?: string;
  /** The hosted beta's facts (smith-first.md §8): a sandbox's end, the invite page, the tester guide. */
  beta?: {
    until?: string;
    invite?: string;
    guide?: string;
    /** The service's state (legal-1.0 item 1.11): test-only, or live within the AUP at `aup`. */
    data?: "test" | "live";
    aup?: string;
    /**
     * The hosted service's saved release flow (T879 S2): display only, the release page decides.
     * `changed`: the app changed since the person reviewed it.
     */
    release?: {
      url: string;
      reviewed: string | null;
      staging: "locked" | "todo" | "building" | "failed" | "ready" | "confirmed" | "replaced";
      production: "locked" | "todo" | "live";
      changed: boolean;
    };
    /** The account at a limit of its level (T762), in the service's own words. */
    limit?: {
      limit: "projects" | "published";
      message: string;
      blocking: { id: string; name: string }[];
      apps: string;
    };
  };
  /** Where Smith's requests may go, in words, one per model the AI policy allows (U6). */
  ai?: string[];
  /** Why the AI policy cannot be read, as the server says it: no model is asked until it can. */
  aiUnread?: string;
  /** Every model Smith may use runs in the EU, as the service says (ASSISTANT_EU). */
  aiEu?: true;
  /** The privacy page that covers Smith's model: the hosted service's; none self-hosted. */
  aiPrivacy?: string;
  /** The hosted service pays for the model (its workspaces): change lines show no amounts (T750). */
  servicePays?: true;
  /** On the hosted service, where no kept rule is tried yet (keep-checking.md §8). */
  hosted?: true;
  /** Where Smith may hear and speak (smith-speech.md §3); empty: speech is off. */
  speech?: { name: "browser" | "service"; onDeviceOnly?: true }[];
  /** A described app being made: until it is gone, `files` and `name` are a placeholder's. */
  making?: Making;
  /** Requests typed while the app was made, made in order once it is in place. */
  waiting?: string[];
}

export interface InkWashOffer {
  id: string;
  binding: string;
  project: string;
  revision: string;
  samples: { before: string; after: string; asDrawn: boolean }[];
}

/** A style rule placed where the person said, shown in the preview, not yet applied (T3060). */
export type StyleProposal = {
  kind: "style";
  id: string;
  css: string;
  /** Its first rule set's selector, for the preview to count what it reaches. */
  selector: string;
  hash: string;
  where:
    | { kind: "everywhere" }
    | { kind: "page"; page: string }
    | { kind: "section"; page: string; section: string };
  /** The source revision it was placed on: Apply is refused when the app moved since. */
  revision: string;
  /** What the host found before Apply: contrast in each mode. */
  warnings: string[];
  note?: string;
};

/** A model's proposal for a request; nothing is applied until it is confirmed. */
/** `id` names the proposal for applying it: only the one shown can be applied. */
export type Proposal = {
  usage: string;
  id: string;
  /** A plan or a failure whose report may be offered (docs/design/honest-plan.md §5). */
  report?: "offer";
} & (
  | {
      kind: "change";
      operations: {
        op: string;
        args: Record<string, unknown>;
        description: string;
        destructive: boolean;
      }[];
      /** The question this answers, once it was asked again. */
      again?: string;
      /** What it leaves wrong for visitors: said again once it is applied. */
      warnings?: string[];
      /** What it will do, before Apply: its consequences, every check not run (change-verified.md). */
      verification?: Verification;
      /** What to know about the plan, e.g. that only administrators open a new page (T760). */
      note?: string;
    }
  /** `style`: where a proposed style rule applies, asked each time (T3060); answered by stylePlace. */
  | { kind: "question"; question: string; options: string[]; style?: true }
  /** A question about the app, answered (docs/design/studio-v2.md §4). */
  | { kind: "answer"; text: string; concepts: string[] }
  | { kind: "none"; reason: string }
  /** A part of the request that cannot be done, named (docs/design/honest-plan.md §3). */
  | {
      kind: "plan";
      can?: {
        operations: { op: string; args: Record<string, unknown>; description: string }[];
        note?: string;
      };
      cannot: { wants: string; why: string }[];
      work: { does: string; place: "query" | "action" | "page" | "hooks" }[];
      risks: string[];
      /** What building the rest does to the app, where a coder can: what it adds, and the estimate. */
      build?: { adds: string[]; note?: string; estimate: string };
      unsettled?: true;
      note?: string;
    }
  | {
      kind: "failed";
      reason?: "no-model" | "no-answer" | "not-sent" | "not-applied" | "spec-errors";
      message: string;
      plain?: string;
    }
  /** Free building paused on the hosted service (B's T745): why, until when, where to invite. */
  | {
      kind: "paused";
      paused: {
        /** "change": it was stopped at the most one change may use. */
        reason: "day" | "month" | "shared" | "change";
        until: string;
        invite?: string;
        /** In euros, for a change that was not started. */
        expected?: number;
        left?: number;
      };
    }
);

export interface Result {
  ok: boolean;
  output: string;
  /** Why it was refused, in core's plain words when it has them. */
  plain?: string;
  runtime?: { commit: string; revision: string };
  retry?: boolean;
  /** Structured validation refusals, including a plain sentence and editor target when known. */
  diagnostics?: import("@smithable/core").Diagnostic[];
  /** A change that loses data: ask, then send it again confirmed. */
  needsConfirm?: boolean;
  /** What the change did, or what it asks about, without the command to run next. */
  summary?: string;
  /** An undo: how many who signed in to the preview since the change are signed out by it. */
  signInsGone?: number;
  /** The undo finished. The app still needs attention before its preview runs. */
  undoWarning?: string;
  /** It has not begun: an interrupted change goes back first, and this is asked before. */
  cutOff?: { digest: string; question: string };
  /** A change cut off earlier went back first: said beside what this one did. */
  recovered?: string;
  /** It failed partway and was put back as it was. */
  rolledBack?: boolean;
  confirmation?: { digest: string; impact: string };
  /** An undo that drops data added since its snapshot: what it drops, and the token to confirm it. */
  undoPreview?: {
    change: string;
    subject: string;
    tables: { table: string; added: number; changed: number }[];
    unknown: string[];
    reshaped: string[];
    added: number;
    changed: number;
    confirmation: string;
    warning: string;
  };
  /** It stopped on Smithable's side: the notice says so, whether or not a report is offered. */
  failed?: boolean;
  /** The app has to be updated to this Smithable before it can be changed. */
  updateNeeded?: true;
  /** The update is ready and waits for a yes to this (a hosted Studio). */
  updateAsks?: { digest: string; question: string };
  /** A failure whose report can be offered (not when reports are set to never). */
  report?: "offer";
  /** The change it made, by its id; for an editSpec the newest after it, for the editor to grow. */
  change?: string;
  /** The files were so already: no change was made. */
  unchanged?: boolean;
  /** Source fingerprint captured under the mutation lock after a picker change. */
  revision?: string;
  /** A proposal whose base moved: not applied, its consequences worked out again (§4.1). */
  stale?: boolean;
  verification?: Verification;
}

export interface OperationEnvelope {
  expectedRevision?: string;
  lookProject?: string;
  confirmationDigest?: string;
}

export interface PictureStyles {
  offer?: string;
  /** Realistic AI pictures are placed in the app: switching the AI badge off asks first. */
  realistic?: boolean;
  project?: string;
  current?: string;
  error?: string;
  /** The section pictures a licensed style would replace (picture-providers.md §5.1). */
  slots?: import("./builder/picture-suggestions").LibrarySlot[];
  styles: {
    id: string;
    name: string;
    line: string;
    kept: number;
    total: number;
    generated: number;
    /** The library's kind of the style, once it says one (T1172); else told by `generated`. */
    kind?: PictureKind;
    previews: { src: string; alt: string }[];
  }[];
}

/**
 * What suits the app, as whoever runs Studio worked it out. Studio only
 * shows it: without it the picker has every theme and asks nothing about pictures.
 */
export interface LookChoices {
  /** The themes that suit it, the best first: at most three. */
  themes?: string[];
  /** What the app is for, as the picker says it: "a bakery". */
  subject?: string;
  /** Real photographs fit every place, or Studio asks which kind may stand in. */
  photographs?: "fit" | "missing";
  /** The pictures of the chosen kind are made after Keep, in the background: the question says so. */
  made?: "after";
  /** One subject in each AI kind, shown beside the question. */
  examples?: { kind: PictureKind; src: string; alt: string }[];
}

/** A hosted workspace waking: starting, preparing its packages first, or every one busy. */
export type Waking = "starting" | "preparing" | "busy" | undefined;
let wakingNow: Waking;
const wakingListeners = new Set<() => void>();
export const waking = {
  set(next: Waking) {
    if (next === wakingNow) return;
    wakingNow = next;
    for (const listener of wakingListeners) listener();
  },
  get: () => wakingNow,
  subscribe(listener: () => void) {
    wakingListeners.add(listener);
    return () => {
      wakingListeners.delete(listener);
    };
  },
};

/** No answer, or one that is no answer of Studio's: the browser's and a proxy's own words are no help. */
export const LOST = "Studio could not be reached. Check your connection and try again.";
/** Studio answered that it failed, and not why. */
const NOT_SAID = "Studio could not answer this. Reload Studio and try again.";
const LOST_CHANGE =
  "No clear answer came from Studio, so the change may have been made. Look under Changes before you try again.";

/**
 * Studio's own API. An answer that is not OK (a refusal, the workspace restarting, a proxy's
 * page) throws an Error with a readable message; callers show it.
 */
export class StudioRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The project cannot be read until this is answered: a change was cut off half way. */
    readonly cutOff?: { digest: string; question: string },
  ) {
    super(message);
  }
}

/** A readable connection or service refusal from Studio's API client. */
export class StudioSendError extends Error {}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const send = () =>
    fetch(path, {
      method: body === undefined ? "GET" : "POST",
      ...(body === undefined
        ? {}
        : {
            // Studio's own header: the daemon takes changes only with it (a form elsewhere can't send it).
            headers: { "Content-Type": "application/json", "X-Smithable": "1" },
            body: JSON.stringify(body),
          }),
    });
  // A hosted workspace that is waking answers 503 with x-smithable-workspace (the service, B 58):
  // the same request again after retry-after, with the bar at the top, never a reload; ten
  // minutes at most.
  let response: Response;
  let text: string;
  try {
    response = await send();
    for (let tries = 0; response.status === 503 && tries < 300; tries++) {
      const state = response.headers.get("x-smithable-workspace");
      if (state !== "starting" && state !== "busy") break;
      const answer = (await response.json().catch(() => ({}))) as { preparing?: boolean };
      waking.set(state === "busy" ? "busy" : answer.preparing ? "preparing" : "starting");
      const after = Number(response.headers.get("retry-after")) || 2;
      await new Promise((r) => setTimeout(r, after * 1000));
      response = await send();
    }
    text = await response.text();
  } catch {
    throw new StudioSendError(LOST);
  } finally {
    // A send that failed outright ends the wait too: the bar never stays.
    waking.set(undefined);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    console.warn(`${path} answered ${response.status}, not as Studio does.`);
    // The service refuses some requests in a plain sentence before they reach Studio (one too large).
    const refused =
      response.status >= 400 &&
      response.status < 500 &&
      response.headers.get("content-type")?.startsWith("text/plain");
    throw new StudioSendError((refused && text.trim()) || LOST);
  }
  if (!response.ok) {
    const answer = parsed as {
      output?: string;
      message?: string;
      cutOff?: { digest: string; question: string };
    };
    const said = answer.output || answer.message;
    if (!said) console.warn(`${path} answered ${response.status} without a reason.`);
    throw new StudioRequestError(said || NOT_SAID, response.status, answer.cutOff);
  }
  return parsed as T;
}

/** A change whose answer was lost may have been made: that is said, never just "try again". */
const change = <R>(result: Promise<R>): Promise<R> =>
  result.catch((error: unknown) => {
    if (error instanceof Error && (error.message === LOST || error.message === NOT_SAID))
      error.message = LOST_CHANGE;
    throw error;
  });

let askCutOff: ((question: string) => Promise<boolean>) | undefined;
/** Who puts the question about an interrupted change to the person (CutOffQuestion). */
export const onCutOff = (ask: (question: string) => Promise<boolean>) => {
  askCutOff = ask;
  return () => {
    if (askCutOff === ask) askCutOff = undefined;
  };
};

/**
 * Sends a change. Where an earlier one was interrupted and going back takes records with it, nothing
 * has begun: the person is asked, and on a yes it goes back and the same change is sent again.
 */
async function sendChange<R extends Result = Result>(
  path:
    | "/api/op"
    | "/api/undo"
    | "/api/redo"
    | "/api/update"
    | "/api/ask/apply"
    | "/api/ask/build"
    | "/api/apply-version"
    | "/api/lab/texts"
    | "/api/translate"
    | "/api/customize"
    | "/api/proposal/picture"
    | "/api/proposal/samples"
    | "/api/style",
  body: object,
): Promise<R> {
  let result = await call<R>(path, body);
  while (result.cutOff && askCutOff) {
    if (!(await askCutOff(result.cutOff.question)))
      return {
        ...result,
        output: "Nothing was changed. An earlier change was interrupted: your next one asks again.",
      };
    const back = await call<Result>("/api/recover", { digest: result.cutOff.digest });
    if (back.cutOff) result = { ...result, cutOff: back.cutOff };
    else if (!back.ok) return { ...result, cutOff: undefined, output: back.output };
    else result = { recovered: back.recovered, ...(await call<R>(path, body)) };
  }
  return result;
}

/**
 * A change that went through will reload the preview, once the daemon says the app took it in
 * ("changed", a few seconds later): until then the preview is updating (see Preview).
 */
export const EXPECT_RELOAD = "smithable:expect-reload";
const changing = async <R extends Result>(result: Promise<R>): Promise<R> => {
  const r = await change(result);
  if (r.ok || r.runtime) window.dispatchEvent(new Event(EXPECT_RELOAD));
  return r;
};

/** A mail the preview kept instead of sending (cli/src/outbox.ts). */
export interface KeptMail {
  file: string;
  at: string;
  to: string;
  subject: string;
  text: string;
}

/** A sample user's move as the People panel shows it (sample-users.md §6). */
export interface FeedLine {
  /** Its place in the feed, counted from the first. */
  n: number;
  at: string;
  id: string;
  who: string;
  text: string;
  why?: string;
  outcome: "done" | "refused" | "finding" | "miss";
  message?: string;
  seed?: number;
  /** Trying everything: the variant tried and what the app had to do with it. */
  variant?: { id: string; expect: "done" | "refused"; why: string };
}

/** The sample users and their runner: who they are, whether they run, what they did. */
export interface PeopleState {
  running: boolean;
  fast: boolean;
  /** Sensible: each does what makes sense next; everything: every move's variants, for faults. */
  mode: "sensible" | "everything";
  coverage?: { tried: number; of: number; passes: number; findings: number };
  people: {
    id: string;
    name: string;
    role: string;
    persona: string;
    pace: number;
    last?: string;
  }[];
  feed: FeedLine[];
  moves: number;
  cost: number;
  currency: string;
  stopped?: string;
}

/** What goes to Smith with a request. */
export interface AskAround {
  conversation?: { request: string; reply: string }[];
  docs?: { title: string; url: string; text: string }[];
  scope?: "reference-help";
  /** The page and section the preview shows, for a style rule's question (T3060). */
  place?: { page?: string; section?: string };
  /** The request holds words heard by dictation, so sound-alike words may be wrong (T4186). */
  dictated?: boolean;
  /** Names this request in the "closer" event. */
  turn?: string;
  /** The question it answers and the option chosen: an answer about access counts only so (T3291). */
  answer?: { id: string; option: string };
}

/** The owner's own code, as `smithable own --list` writes it. */
export interface OwnCodeList {
  groups: {
    kind: "yours" | "starter" | "added" | "outside" | "edited" | "link";
    title: string;
    note?: string;
    files: { path: string; with: string[] }[];
  }[];
  packages: string[];
  unknown: string[];
  none?: string;
}

export const api = {
  /** The answer to the question about an interrupted change: it goes back. */
  goBack: (digest: string) => call<Result>("/api/recover", { digest }),
  modelUsage: () => call<ModelUsage | Record<string, never>>("/api/model-usage"),
  project: () =>
    call<Project>("/api/project").then((p) => {
      showCosts(!p.servicePays);
      return p;
    }),
  releaseReview: () => call<ReleaseReview>("/api/release-review"),
  /** An old version as a copy (old-version-preview.md): open it, close it. */
  openOldVersion: (commit: string) => call<OldVersionResult>("/api/old-version", { commit }),
  checkVersion: (commit: string, revision: string) =>
    call<ApplyVersionResult>("/api/apply-version", { commit, revision, confirm: false }),
  applyVersion: (commit: string, revision: string, plan: string) =>
    changing(
      sendChange<Result & { plan?: string; changed?: boolean }>("/api/apply-version", {
        commit,
        revision,
        confirm: true,
        plan,
      }),
    ),
  closeOldVersion: () =>
    // A change like any other: Studio's header and JSON, or the daemon refuses it (refusal()).
    fetch("/api/old-version", {
      method: "DELETE",
      headers: { "Content-Type": "application/json", "X-Smithable": "1" },
      body: "{}",
    }).then((response) => {
      if (!response.ok) throw new Error("Studio could not close the old version.");
    }),
  /** The app card as Markdown and HTML (app-card.md), or what stops it. */
  card: () => call<{ md: string; html: string } | { error: string }>("/api/card"),
  ownCode: () => call<OwnCodeList>("/api/own-code"),
  logs: () => call<string[]>("/api/logs"),
  outbox: () => call<KeptMail[]>("/api/outbox"),
  people: () => call<PeopleState>("/api/people"),
  /** Lets the sample users run (with the model, or `fast`: the random walk), pauses them, or one move. */
  peopleDo: (
    what: "run" | "fast" | "everything" | "pause" | "step" | "clear",
    mode?: "sensible" | "everything",
  ) => call<PeopleState>("/api/people", { do: what, ...(mode ? { mode } : {}) }),
  change: (id: string, all = false) => call<ChangeDetail>(`/api/change/${id}${all ? "?all" : ""}`),
  /**
   * `file`: a picture the change brings, written under its path in the project (base64).
   * `expectedRevision`: the source revision the caller read; refused when the project changed since.
   */
  operation: (
    name: string,
    args: Record<string, unknown>,
    confirm = false,
    file?: { path: string; data: string },
    envelope: OperationEnvelope = {},
  ) =>
    changing(
      sendChange("/api/op", {
        name,
        args,
        confirm,
        file,
        ...envelope,
      }),
    ),
  /**
   * The look editor's Apply or Save: `lookProject` is the project it opened, and for Apply the
   * envelope carries the source revision the draft was opened on and the request's id, beside
   * the operation's arguments (never among them).
   */
  applyLook: (
    name: "applyTheme" | "addTheme",
    args: Record<string, unknown>,
    lookProject: string,
    envelope: { expectedRevision?: string; requestId?: string } = {},
  ) => changing(sendChange("/api/op", { name, args, confirm: true, lookProject, ...envelope })),
  /** The look editor's start for a preview path, with the project it is of. */
  look: (path: string) =>
    call<Start & { lookProject?: string }>(`/api/look?path=${encodeURIComponent(path)}`),
  /** The preview's look generation, which the editor shows after an Apply. */
  lookGeneration: () => call<{ generation?: unknown }>("/api/look-generation"),
  pictureStyles: (project: string) =>
    call<PictureStyles>(`/api/picture-styles?project=${encodeURIComponent(project)}&language=en`),
  lookChoices: (project: string) =>
    call<LookChoices>(`/api/look-choices?project=${encodeURIComponent(project)}`),
  inkWashOffer: (project: string, revision: string) =>
    call<{ offer?: InkWashOffer; pending?: true }>(
      `/api/ink-wash?${new URLSearchParams({ project, revision })}`,
    ),
  applyInkWash: ({ id, project, revision }: InkWashOffer) =>
    changing(
      sendChange("/api/op", {
        name: "setPictureStyle",
        args: { style: "ink-wash", recolour: true },
        expectedRevision: revision,
        lookProject: project,
        inkWashOffer: id,
      }),
    ),
  choosePictureStyle: (
    style: string,
    revision: string,
    lookProject: string,
    pictureOffer: string,
    { quiet = false } = {},
  ) => {
    const result = sendChange("/api/op", {
      name: "setPictureStyle",
      args: { style },
      expectedRevision: revision,
      lookProject,
      pictureOffer,
    });
    return quiet ? change(result) : changing(result);
  },
  // The first-look picker coordinates its own preview wait.
  /** A theme: one setTheme, one step to undo. */
  chooseTheme: (preset: string, revision: string, lookProject: string) =>
    change(
      sendChange("/api/op", {
        name: "setTheme",
        args: { preset },
        expectedRevision: revision,
        lookProject,
      }),
    ),
  /**
   * One change of the Look panel, made against the exact revision it was chosen on. `confirm`
   * when the person's own click on what they see is the confirmation (a stored picture replaced).
   */
  lookChange: (
    name: string,
    args: Record<string, unknown>,
    revision: string,
    lookProject: string,
    file?: { path: string; data: string },
    confirm?: true,
  ) =>
    changing(
      sendChange("/api/op", {
        name,
        args,
        expectedRevision: revision,
        lookProject,
        file,
        ...(confirm ? { confirm } : {}),
      }).catch(
        // /api/op answers 400 only before it runs anything (a file that breaks a rule): nothing changed, so
        // a try-on goes on, where a thrown error would stop it as an uncertain write.
        (error: unknown) => {
          if (error instanceof StudioRequestError && error.status === 400)
            return { ok: false, output: error.message } as Result;
          throw error;
        },
      ),
    ),
  undoThemeChoice: (change: string, revision: string, lookProject: string, keepNewerLook?: true) =>
    changing(
      sendChange("/api/undo", {
        expectedChange: change,
        expectedRevision: revision,
        lookProject,
        keepNewerLook,
      }),
    ),
  customize: (page: string) => changing(sendChange("/api/customize", { page })),
  /** What the proposal placed: each library picture and why, the models with sample records (T2344). */
  proposal: () =>
    call<{
      draft: boolean;
      pictures: { file: string; alt?: string; why: string[]; entry?: string; seed?: number }[];
      samples: string[];
      misses: string[];
    }>("/api/proposal"),
  /** A slot's next picture from the library, as one change undo takes back. */
  reloadPicture: (file: string) => changing(sendChange("/api/proposal/picture", { file })),
  /** New sample records for one model, written by the configured model. */
  reloadSamples: (model: string) => changing(sendChange("/api/proposal/samples", { model })),
  /** The content lab (T2471): what the content command proposes, for an administrator. */
  lab: () =>
    call<{
      pictures: {
        file: string;
        place: string;
        alt?: string;
        why: string[];
        entry?: string;
        seed?: number;
      }[];
      texts: { page: string; section?: string; texts: Record<string, string> }[];
      samples: { model: string; records: string[] }[];
      misses: string[];
    }>("/api/lab"),
  /** A page's or section's texts drafted again by the model, as one change undo takes back. */
  reloadTexts: (page: string, section?: string) =>
    changing(sendChange("/api/lab/texts", { page, ...(section ? { section } : {}) })),
  /** The language's empty texts drafted by the configured model (smithable translate). */
  translate: (language: string) => changing(sendChange("/api/translate", { language })),
  /** The newest change undone: `newest` is the one shown as that, and another is refused. */
  undo: (newest?: string, undoConfirmation?: string) =>
    changing(sendChange("/api/undo", { newest, undoConfirmation })),
  /** Opens a held fix's version on its own branch (A 245). */
  openFix: (id: string) =>
    call<{ ok: boolean; branch?: string; newer?: true; replaced?: true; message?: string }>(
      "/api/fix/open",
      { id },
    ),
  /** One change undone by its id (studio-v3.md §3): an earlier one as a new change, or refused. */
  undoChange: (change: string, confirm = false, undoConfirmation?: string) =>
    changing(sendChange("/api/undo", { change, confirm, undoConfirmation })),
  /** Whether undoing it is safe, in the check's words; nothing is changed (ask-flows.md §8). */
  undoCheck: (change: string) => sendChange("/api/undo", { change, check: true }),
  /** The change undone last, made again; one that takes values away asks, and its digest is the yes. */
  redo: (confirmationDigest?: string) => changing(sendChange("/api/redo", { confirmationDigest })),
  /** Updates the app to this Smithable, a change of its own; what it deletes is asked first. */
  update: (confirmationDigest?: string) =>
    changing(sendChange("/api/update", { confirmationDigest })),
  /** Names a change as a milestone, renames it, or (an empty name) unnames it (A 232). */
  milestone: (change: string, name: string) =>
    call<{ ok: boolean; output: string }>("/api/milestone", { change, name }),
  /** Feedback (A 242): what the things a person may add would send, in full. */
  feedback: () =>
    call<{
      hosted: boolean;
      /** The service takes no reports. */
      closed?: true;
      specFiles: Record<string, string>;
      failure?: string;
    }>("/api/feedback"),
  /** What a report of Smith's plan or failure would send, each part in full; nothing is sent. */
  smithReport: (id: string, scope?: "reference-help") =>
    call<
      | {
          ok: true;
          hosted: boolean;
          closed?: true;
          always: string;
          asked: string;
          plan?: string;
          error?: string;
          specFiles: Record<string, string>;
        }
      | { ok: false; message: string }
    >(`/api/smith-report?${new URLSearchParams({ id, ...(scope ? { scope } : {}) })}`),
  sendSmithReport: (report: {
    id: string;
    scope?: "reference-help";
    about: "broken" | "missing";
    comment: string;
    asked?: boolean;
    plan?: boolean;
    error?: boolean;
    specFiles?: boolean;
    via: "issue" | "mail";
    shown: { specFiles: Record<string, string> };
  }) =>
    call<{ ok: boolean; sent?: true; url?: string; message?: string }>("/api/smith-report", report),
  sendFeedback: (
    comment: string,
    add: { changes?: string[]; specFiles?: boolean; failure?: boolean },
    via: "issue" | "mail",
    shown: { specFiles: Record<string, string>; failure?: string },
  ) =>
    call<{ ok: boolean; sent?: true; url?: string; message?: string }>("/api/feedback", {
      comment,
      ...add,
      via,
      shown,
    }),
  /**
   * The whole report of the last failure, the person's choice, and whether it opens as an issue on
   * GitHub (a checkout; its link holds as much of the report as fits) in place of going to a service.
   */
  report: () => call<{ text?: string; choice: "never" | "ask"; github?: boolean }>("/api/report"),
  sendReport: (request: { send: true; shown: string } | { send: false; choice: "never" | "ask" }) =>
    call<{ ok: boolean; sent?: true; url?: string; message?: string }>("/api/report", request),
  /** Builder showed Studio's one-time notice: it is not given again (T1599). */
  noticeSeen: (id: string) => call<{ ok: boolean }>("/api/notice/seen", { id }),
  /** The preview did not answer: its last log lines, and whether a report is offered or sent. */
  previewStuck: () => call<{ log: string[]; report?: "offer" }>("/api/preview/stuck", {}),
  previewAnswers: () => call<{ ok: boolean }>("/api/preview/answers"),
  /** Starts the preview's server again; `why` goes to the log. */
  /** Where a proposed style rule applies: the rule placed there, or why it cannot be (T3060). */
  stylePlace: (id: string, answer: string) =>
    call<
      | StyleProposal
      | { kind: "none"; reason: string }
      | (Pick<Extract<Proposal, { kind: "failed" }>, "kind" | "reason" | "message" | "plain"> & {
          stale?: true;
        })
    >("/api/style/place", { id, answer }),
  /** Applies a shown style rule: refused when it is not the one shown or the app moved since. */
  styleApply: (style: StyleProposal, words: string) =>
    changing(
      sendChange("/api/style", {
        id: style.id,
        hash: style.hash,
        revision: style.revision,
        words,
      }),
    ),
  /** The applied style rules, in order (smithable style). */
  styles: () => call<{ rules: { id: string; css: string }[]; problem?: string }>("/api/style"),
  styleRemove: (id: string) => changing(sendChange("/api/style", { remove: id })),
  previewRestart: (why?: string) => call<{ ok: boolean }>("/api/preview/restart", { why }),
  /** Search phrases for a question (T755): none when no model is set up. */
  docsPhrases: (text: string) =>
    call<{ phrases: string[] } | Extract<Proposal, { kind: "paused" }>>("/api/docs-phrases", {
      text,
    }).catch(() => ({ phrases: [] as string[] })),
  /** A request, with the conversation so far and the docs' parts found for it (A 152). */
  ask: (request: string, around: AskAround = {}) =>
    call<Proposal>("/api/ask", { request, ...around }),
  /** What the rules make of a request, with no model: undefined when a model has to read it. */
  askRules: (request: string, around: AskAround = {}) =>
    call<Proposal | { kind: "unsettled" }>("/api/ask", {
      request,
      ...around,
      rulesOnly: true,
    }).then((answer) => (answer.kind === "unsettled" ? undefined : answer)),
  openQuestion: () =>
    call<{ question?: Extract<Proposal, { kind: "question" }>; request?: string }>(
      "/api/ask/question",
    ),
  dismissQuestion: (id: string) => call<{ ok: boolean }>("/api/ask/question", { id }),
  /** Smith's thread lines that left no change, kept by Studio while it runs; one more with `line`. */
  said: (line?: { request: string; reply: string }) =>
    call<{ said: { at: string; request: string; reply: string }[] }>("/api/said", line),
  /** The part of a plan that can be done, as an ordinary proposal with its own Apply. */
  partOfPlan: (id: string, scope?: "reference-help") =>
    call<Proposal>("/api/ask/part", { id, scope }),
  /** `rest`: what is left of the plan this was a part of, when it can be built now. */
  applyProposal: (id: string, scope?: "reference-help", again?: string) =>
    changing(
      sendChange<
        Result & {
          rest?: Proposal;
          testing?: string;
          again?: string;
          /** Of a question asked again: the reason, in a sentence of its own. */
          why?: string;
        }
      >("/api/ask/apply", { id, scope, again }),
    ),
  /** Builds the custom work of a plan as one change; it answers when it is done, minutes later. */
  buildPlan: (id: string, scope?: "reference-help") =>
    changing(sendChange<Result & { report?: "offer" }>("/api/ask/build", { id, scope })),
  /** Each change's verification kept for its revision, by id; one with none is left out. */
  verified: (ids: string[]) => call<Record<string, Verification>>("/api/verified", { ids }),
  /** Test it: the next depth on the newest revision (change-verified.md §5.2). */
  verify: (depth: "tests" | "browser") =>
    call<{ ok: boolean; verification?: Verification; output?: string }>("/api/verify", { depth }),
  /** Calls `onEvent` for every change and log line the daemon reports. */
  /** Tries again to make the described app, as it was asked. */
  retryMaking: () => call<{ ok: boolean }>("/api/making/retry", {}),
  /** The answers to the making's questions, in their order ("" for one skipped). */
  answerMaking: (answers: string[]) => call<{ ok: boolean }>("/api/making/answer", { answers }),
  /** Keeps a request for when the app is in place, or takes one back. */
  /** Smith's ideas: one asked for, one unasked when its time has come, one as the app is now. */
  idea: (ask: { do: "ask"; seen: IdeaId[] } | { do: "offer" } | { do: "show"; id: IdeaId }) =>
    call<IdeaAnswer>("/api/ideas", ask),
  /** What became of an idea, kept with the project and sent nowhere. */
  ideaDid: (did: "offered" | "added" | "passed", id: IdeaId) =>
    call<{ ok: boolean }>("/api/ideas", { do: did, id }),
  waiting: (change: { add: string } | { remove: number }) =>
    call<{ ok: boolean; waiting: string[] }>("/api/waiting", change),
  events(
    onEvent: (
      event:
        | "changed"
        | "log"
        | "open"
        | "at"
        | "disconnect"
        | "making"
        | "waiting"
        | "beta"
        | "people"
        | "runtime"
        | "runtime-progress"
        | "closer",
      data: unknown,
    ) => void,
  ): () => void {
    let source: EventSource;
    let closed = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      closed = false;
      source = new EventSource("/api/events");
      // Also after a reconnect: whatever changed meanwhile is fetched again.
      source.addEventListener("open", () => {
        tries = 0;
        onEvent("open", null);
      });
      // The browser makes a lost connection again itself. One answered with an error (a hosted
      // workspace that is waking) it closes for good: that one is opened again here.
      source.addEventListener("error", () => {
        onEvent("disconnect", null);
        if (source.readyState !== 2) return;
        closed = true;
        timer = setTimeout(reopen, Math.min(2_000 * 2 ** tries++, 30_000));
      });
      source.addEventListener("at", (e) => onEvent("at", (e as MessageEvent).data));
      source.addEventListener("changed", (e) =>
        onEvent("changed", JSON.parse((e as MessageEvent).data)),
      );
      source.addEventListener("runtime", (e) =>
        onEvent("runtime", (e as MessageEvent).data === "true"),
      );
      source.addEventListener("runtime-progress", (e) =>
        onEvent("runtime-progress", JSON.parse((e as MessageEvent).data)),
      );
      source.addEventListener("closer", (e) =>
        onEvent("closer", JSON.parse((e as MessageEvent).data)),
      );
      source.addEventListener("log", (e) => onEvent("log", JSON.parse((e as MessageEvent).data)));
      source.addEventListener("making", (e) =>
        onEvent("making", JSON.parse((e as MessageEvent).data)),
      );
      source.addEventListener("waiting", (e) =>
        onEvent("waiting", JSON.parse((e as MessageEvent).data)),
      );
      source.addEventListener("beta", (e) => onEvent("beta", JSON.parse((e as MessageEvent).data)));
      source.addEventListener("people", (e) =>
        onEvent("people", JSON.parse((e as MessageEvent).data)),
      );
    };
    // Only for a tab in view: asking starts a hosted workspace, which nobody is there to use.
    const reopen = () => {
      if (closed && !document.hidden) connect();
    };
    const seen = () => {
      if (!closed || document.hidden) return;
      clearTimeout(timer);
      tries = 0;
      connect();
    };
    connect();
    document.addEventListener("visibilitychange", seen);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", seen);
      source.close();
    };
  },
};
