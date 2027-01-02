import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import {
  type Assumption,
  besidesVisitors,
  clarifyProject,
  closestStarter,
  type DraftedSamples,
  describedWith,
  draftProject,
  draftProjectByOperations,
  draftSamples,
  type Edit,
  forDraft,
  LANGUAGE_NAMES,
  nameFrom,
  ownWords,
  type Paused,
  readDescription,
  readEdit,
  readingQuestions,
  STARTER_TEXTS,
  settledChoosing,
  visitorsMayLook,
  visitorsQuestion,
  websiteDraftProblem,
} from "@smithable/ai";
import {
  applyOperations,
  fitSamples,
  parseTheme,
  type ThemeArea,
  validateAuth,
  validateContent,
  validateSpec,
  YamlEditor,
} from "@smithable/core";
import { summarize } from "@smithable/index";
import { confirm, providersFor, unsaidLocations, usageLine } from "./ask.js";
import { type ContentDraft, readDraft, stashDraft, writeDraft } from "./content-draft.js";
import { askIn, PageError, siteNameOf } from "./from-page.js";
import {
  type GenerationBound,
  type GenerationBudget,
  generationBudget,
} from "./generation-budget.js";
import { type OneChange, oneChange } from "./hosted-change.js";
import { hostedLevel } from "./hosted-level.js";
import type { Io } from "./io.js";
import type { SourceRead } from "./look-sheet.js";
import { type ModelProgress, nextModelHint, withProgress } from "./model-progress.js";
import {
  type AccessChoice,
  accessChoice,
  accessQuestion,
  draftOffers,
  keptOwn,
  keptPrivate,
  noNoticeAssumption,
  noSignInAssumption,
  publicExports,
  publicHeaderButton,
  publicNote,
  publicRecords,
  starterFor,
  withOpenButtons,
} from "./new-access.js";
import { build, KEPT_THEME, STOPPED_AFTER_PASS, STOPPED_UNCHANGED } from "./new-build.js";
import {
  BUILDING,
  copyable,
  entriesIn,
  foundAside,
  MOVING,
  PREPARED,
  stamp,
} from "./new-build-files.js";
import {
  administered,
  defaultAssumptions,
  exampleRecords,
  gitEmail,
  inZone,
  knownZone,
  named,
  withArea,
  withoutSampleDomains,
  withTimeZone,
} from "./new-files.js";
import { previewPaths, readPreview, removePreviews, writePreview } from "./new-preview.js";
import { missingAssumption, photosAssumption, textOnlyAssumption } from "./new-promises.js";
import { askQuestions, starterSummaries, withLanguage } from "./new-questions.js";
import { publicReading, settledRoles } from "./new-roles.js";
import { sampleSpec } from "./new-site-samples.js";
import { withVisitorForm } from "./new-visitor-form.js";
import { keptDraftText, pausedText } from "./paused.js";
import { type LibraryVersion, libraryVersion } from "./picture-style.js";
import { addLibraryPictures, placePictures } from "./pictures.js";
import { withBuildSetup } from "./project-mutation.js";
import type { SiteReadPage } from "./site-bundle.js";
import { sampleSiteFocus } from "./site-facts.js";
import { readSite } from "./site-fetch.js";
import type { PageLook } from "./site-look.js";
import {
  isSitePersonNameShape,
  parseSitePersonalMap,
  projectSitePersonal,
  replaceSitePersonalText,
} from "./site-personal.js";
import { markBuild, recoverBuild } from "./stale-work.js";
import {
  OFFERED_STARTERS,
  STARTER_ASSETS,
  STARTER_CODE,
  STARTER_SAMPLES,
  STARTERS,
} from "./starters.gen.js";
import { changeTree } from "./tree-files.js";
import { loadSpec } from "./validate.js";
import { SavedAnswerMiss, type SavedAnswers, savedAnswers } from "./website-answers.js";
import { assetReview, type WebsiteAsset, writeAssetManifest } from "./website-assets.js";
import { repairWebsiteCopy } from "./website-copy.js";
import {
  draftedIdentityProblem,
  prepareWebsiteContext,
  replaceWebsitePersonalFiles,
  type WebsiteContext,
  websitePictures,
  websitePrivateProviders,
} from "./website-generation.js";
import {
  digest,
  installedFullContent,
  parseWebsiteInput,
  type WebsiteGenerationInput,
} from "./website-input.js";
import { sourceFontTheme, sourceLayout, sourceSectionLooks } from "./website-layout.js";
import { placeWebsitePages, websitePages } from "./website-sections.js";

export {
  type AccessChoice,
  accessChoice,
  accessQuestion,
  keptOwn,
  keptPrivate,
  noNoticeAssumption,
  noSignInAssumption,
  publicNote,
  publicRecords,
  starterFor,
} from "./new-access.js";
export { STOPPED_AFTER_PASS, STOPPED_UNCHANGED } from "./new-build.js";
export { BUILDING, filesIn } from "./new-build-files.js";
export {
  administered,
  defaultAssumptions,
  knownZone,
  named,
  sampleFiles,
  withArea,
  withoutSampleDomains,
  withTimeZone,
} from "./new-files.js";

/**
 * The starter a description is, or is a small edit of, where that can be read without a model
 * (the start page shows a starter's own description; packages/ai starter-descriptions.ts).
 */
function knownStart(
  description: string,
  mayLook = false,
): { name: string; edit: Exclude<Edit, { kind: "rewrite" }> } | undefined {
  for (const name of Object.keys(STARTER_TEXTS)) {
    const files = STARTERS[name];
    if (!files) continue;
    const own = {
      spec: files["smithable.yml"] ?? "",
      auth: files["smithable.auth.yml"],
      content: files["smithable.content.yml"],
      ux: files["smithable.ux.yml"],
    };
    const edit = readEdit(name, description, own, mayLook);
    if (edit.kind !== "rewrite") return { name, edit };
  }
  return undefined;
}

/**
 * `smithable new <dir>`: a new project from a starter spec, with sample data. With
 * `--describe "<sentence>"`, a model first adapts the closest starter to the description
 * (ARCHITECTURE §9.8), and the result is shown in plain language before it is used.
 */
/**
 * What a run from a site takes and the one question asked first (T2343): full content keeps the
 * site's own pictures as well as its texts, unless --no-pictures; sample content takes its
 * pictures only with --with-pictures. Nothing is asked for sample texts alone.
 */
export function siteConsent(options: {
  contentMode?: "sample" | "full";
  withPictures?: boolean;
  noPictures?: boolean;
}): { ownPictures: boolean; question?: string } {
  const full = options.contentMode === "full";
  const ownPictures = options.noPictures !== true && (options.withPictures === true || full);
  const right = "Use them only for a site you own or have the right to make from it. Continue?";
  if (full)
    return {
      ownPictures,
      question: `The ${ownPictures ? "texts and pictures" : "texts"} on that site belong to whoever made it. ${right}`,
    };
  return ownPictures
    ? { ownPictures, question: `These pictures belong to whoever made that site. ${right}` }
    : { ownPictures };
}

/**
 * Asks siteConsent's question before anything is read from the site. --yes answers it, and the
 * statement is still printed, so what was agreed to is on screen (T2343).
 */
export async function askSiteConsent(
  io: Io,
  options: Parameters<typeof siteConsent>[0] & { yes?: boolean },
): Promise<true | number> {
  const { question } = siteConsent(options);
  if (!question) return true;
  if (options.yes === true)
    io.out(`${question.replace(/ Continue\?$/, "")} (accepted with --yes)\n`);
  return confirm(io, question, options.yes === true);
}

export async function create(
  dir: string,
  io: Io,
  starter: string | undefined,
  options: GenerationBudget & {
    /** When staging a replacement, read the current project. */
    policyDir?: string;
    describe?: string;
    answers?: string;
    yes?: boolean;
    /** The local new command can apply a preview from its previous invocation. */
    keepPreview?: boolean;
    sampleData?: boolean;
    pictureData?: boolean;
    from?: string;
    withPictures?: boolean;
    /** With --content full: the site's texts only, not its pictures. */
    noPictures?: boolean;
    websiteInput?: WebsiteGenerationInput;
    contentMode?: "sample" | "full";
    instructions?: string;
    interpretSiteImages?: boolean;
    websiteOwnerDescription?: boolean;
    onWebsite?: (summary: {
      inputDigest?: string;
      contentMode?: "sample" | "full";
      personal?: { version: 1; counts: Record<string, number> };
      assetManifestDigest?: string;
      images?: {
        id: string;
        role: string;
        subject: string[];
        basis: string;
        needsVisualCheck: boolean;
      }[];
    }) => void;
    /** The app's name as someone typed it (the hosted form): it wins over a draft's own. */
    name?: string;
    /**
     * The name is the owner's own --name on this machine, so a website's app keeps it exactly. A
     * hosted project's name may come from its site or a draft: it is used, and checked like any text.
     */
    nameTyped?: boolean;
    /** The administrator's address; without it, the Git user's (email-sign-in.md §3). */
    admin?: string;
    /** The app's time zone (the hosted service's, from the account); without it, the machine's. */
    timezone?: string;
    /** The kind of app it is: its area's first look is used, and Studio suggests its looks first. */
    area?: ThemeArea;
    /** Which of an area's looks comes first (areaChoices); without it, the usual one. */
    seed?: number;
    /**
     * After a build from a site, measure the site's look and the made app's into a sheet outside
     * the project (from-website-looks.md §5 step 1). Only the local CLI asks for it: it opens a
     * browser and starts the app.
     */
    measureLook?: boolean;
    /** The packages are in place (a link to another project's): nothing is installed. */
    installed?: boolean;
    /**
     * Build the starter as it is for the description, with no draft, why given (T778): when a
     * model could not make it (the allowance used up, no working draft), the starter still comes
     * in as private as the description asks.
     */
    starterOnly?: string;
    unattended?: boolean;
    /** Who sends the forms the description names, where it was read before this (openQuestions). */
    teamSendsForm?: boolean | undefined;
    onStage?: (stage: "preparing" | "drafting" | "building") => void;
    /** Where a local model's call is, while one runs; nothing once it ends (T2913). */
    onModelProgress?: (progress?: ModelProgress) => void;
    onAssumptions?: (assumptions: Assumption[]) => void;
    onBudget?: (bound: GenerationBound) => void;
    /** Free building paused: before there was an app, or with its first draft kept (`draftKept`). */
    onPaused?: (paused: Paused, draftKept?: boolean) => void;
    onDiagnostic?: (message: string) => void;
    /** `smithable content`: stop once the files are drafted, with what was picked (T2340). */
    stopAt?: "content";
    /** Told the draft before the compiler/build tools run. */
    onDraft?: (files: Record<string, string>, assumptions?: Assumption[]) => void;
    /** Gives the first-look caller the same business label on preview and Apply. */
    onBusinessSubject?: (subject: string) => void;
    /** Build from the answers a stopped run saved, with no model call (--retry-saved). */
    retrySaved?: boolean;
    /** Save no model answers for a retry (--no-saved-answers). */
    noSavedAnswers?: boolean;
  } = {},
): Promise<number> {
  // A website job keeps a ledger of its own on the service: its calls are no change of the account's.
  const change = options.websiteInput ? undefined : oneChange("first build");
  const run: { saved?: SavedAnswers; change?: OneChange | undefined } = { change };
  let made = false;
  try {
    const code = await createApp(dir, io, starter, options, run);
    made = code === 0;
    return code;
  } catch (error) {
    if (!(error instanceof SavedAnswerMiss)) throw error;
    io.err(`${error.message}\n`);
    return 1;
  } finally {
    await change?.end();
    // A retry that missed has said why; what it has left is no use to say again.
    const kept = !made && !run.saved?.failure() && run.saved?.kept();
    if (kept)
      io.err(
        `The model's answers are kept for 24 hours in ${kept}; the first smithable command after that deletes them. Run the same command with --retry-saved to build from them without a model call, or remove the folder to delete them now.\n`,
      );
  }
}

const NO_RETRY =
  "--retry-saved cannot be used for this run: it needs --from <website>, sample content and a set up model, on your own machine. Nothing was asked of a model.\n";

async function createApp(
  dir: string,
  io: Io,
  starter: string | undefined,
  options: NonNullable<Parameters<typeof create>[3]>,
  run: { saved?: SavedAnswers; change?: OneChange | undefined },
): Promise<number> {
  if ((options.from || options.websiteInput) && options.describe) {
    io.err("Choose a website input or a description, not both.\n");
    return 1;
  }
  if (options.instructions !== undefined && options.instructions.length > 2000) {
    io.err("Owner instructions must be at most 2000 characters.\n");
    return 1;
  }
  if (options.timezone && !knownZone(options.timezone)) {
    io.err(`Unknown time zone "${options.timezone}". Use a name like Europe/Mariehamn.\n`);
    return 1;
  }
  // On the hosted service, full content comes only as the installed input of a full-content job
  // (T1884); never from a flag or from a website input that did not pass its installer permit.
  if (
    hostedLevel() &&
    (options.contentMode === "full" ||
      (options.websiteInput?.options?.contentMode === "full" &&
        !installedFullContent(options.websiteInput)))
  ) {
    io.err("Full website content requires the hosted owner's recorded instruction.\n");
    return 1;
  }
  const policyDir = options.policyDir ?? dir;
  const previewProviders =
    options.keepPreview &&
    options.describe &&
    !options.from &&
    !options.websiteInput &&
    !hostedLevel()
      ? providersFor(process.env, policyDir)
      : undefined;
  const hasPreviewModel = (previewProviders?.length ?? 0) > 0;
  const cache = previewProviders
    ? previewPaths(
        dir,
        {
          description: options.describe,
          starter,
          answers: options.answers,
          name: options.name,
          admin: options.admin,
          timezone: options.timezone,
          sampleData: options.sampleData,
          pictureData: options.pictureData,
        },
        {
          draftMode: process.env.SMITHABLE_DRAFT,
          repairs: process.env.SMITHABLE_REPAIRS,
          harness: process.env.SMITHABLE_HARNESS,
          samples: process.env.SMITHABLE_NO_SAMPLES,
          pictures: process.env.SMITHABLE_NO_PICTURES,
          today: process.env.SMITHABLE_TODAY,
        },
      )
    : undefined;
  const cached = cache && options.yes ? readPreview(cache, hasPreviewModel) : undefined;
  const saved = cached && Object.hasOwn(STARTERS, cached.name) ? cached : undefined;
  const preview = cache && !options.yes && !process.stdin.isTTY ? cache : undefined;
  // A page as the starting point: what it says is the description (first-build.md §2.8).
  let pictures: { file: string; alt: string; bytes: Uint8Array; model?: string }[] = [];
  let library: LibraryVersion | string | undefined;
  let fromPage = false;
  let draftedSamples: DraftedSamples = {};
  const contentDraft: ContentDraft = {
    version: 1,
    described: Boolean(options.describe),
    picks: [],
    misses: { hero: false, logo: false, models: [] },
    looked: false,
    sampleData: options.sampleData !== false,
  };
  let pages: ReturnType<typeof websitePages> = [];
  let layout: ReturnType<typeof sourceLayout> = [];
  let sourcePages: SiteReadPage[] | undefined;
  let leftOut: string[] = [];
  let madePages: { url: string; page: string }[] = [];
  if (options.from) {
    const { ownPictures } = siteConsent(options);
    const consent = await askSiteConsent(io, options);
    if (consent !== true) return consent;
    // Only a sample import on this machine keeps answers; elsewhere there is nothing to retry from.
    if (
      options.contentMode !== "full" &&
      !options.stopAt &&
      !hostedLevel() &&
      !options.noSavedAnswers &&
      URL.canParse(options.from)
    ) {
      const day = process.env.SMITHABLE_TODAY ?? "";
      run.saved = savedAnswers({
        site: options.from,
        dir,
        retry: options.retrySaved === true,
        day: /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : new Date().toISOString().slice(0, 10),
        tell: (line) => io.err(`${line}\n`),
      });
    }
    try {
      const site = await readSite(options.from, {
        allowAssets: ownPictures,
        ...(run.saved ? { personalKey: run.saved.personalKey } : {}),
      });
      pages = websitePages(site.bundle.pages, options.contentMode === "full");
      if (options.contentMode === "full") layout = sourceLayout(site.bundle.pages);
      sourcePages = site.bundle.pages;
      if (site.reading.tooLittle && options.contentMode !== "full")
        throw new PageError(
          "The site gave too little factual information. Describe what the app should do.",
        );
      const authorizationId = "local-owner-instruction";
      const input = parseWebsiteInput({
        version: 1,
        options: { contentMode: options.contentMode ?? "sample" },
        facts: site.reading.facts,
        personalMap: site.reading.personalMap,
        sourceCorpus: site.reading.sourceCorpus,
        images: site.reading.images,
        authorization: {
          id: authorizationId,
          site: options.from,
          images: ownPictures,
        },
        originals: site.originals.map((original) => ({
          id: original.id,
          mediaType: original.mediaType,
          sha256: digest(original.bytes),
          base64: Buffer.from(original.bytes).toString("base64"),
          authorizationId,
        })),
      });
      options = { ...options, websiteInput: input };
      io.out(`Read ${site.bundle.pages.length} pages from the site.\n`);
    } catch (error) {
      if (!(error instanceof PageError)) throw error;
      io.err(`${error.message}\n`);
      return 1;
    }
  }
  // Without its saved answers a retry would be an ordinary run, which pays for its calls.
  if (options.retrySaved && !run.saved) {
    io.err(NO_RETRY);
    return 1;
  }
  let website: WebsiteContext | undefined;
  let websiteAssets: WebsiteAsset[] = [];
  let websiteTheme: { path: string; text: string }[] = [];
  let sourceRead: SourceRead | undefined;
  let websiteAssumptions: Assumption[] | undefined;
  if (options.contentMode === "full" && !options.from) {
    io.err("Full website content requires the explicit local --from workflow.\n");
    return 1;
  }
  let privacy: ReturnType<typeof projectSitePersonal> | undefined;
  if (options.websiteInput) {
    const input = parseWebsiteInput(options.websiteInput);
    privacy = projectSitePersonal(input, {
      contentMode: input.options?.contentMode ?? "sample",
      personalMap: input.personalMap,
    });
    options = {
      ...options,
      websiteInput: { ...input, personalMap: privacy.personalMap, model: privacy.model },
      describe: options.websiteOwnerDescription
        ? privacy.model.contentMode === "full"
          ? options.instructions
          : replaceSitePersonalText(options.instructions ?? "", privacy.personalMap)
        : privacy.model.description,
    };
  }
  const asking = !options.unattended && !options.yes && !options.answers;
  // A starter's own description, or a small edit of it, needs no model: it is the starter, with
  // the edit's operations applied. From here on it is treated as that starter.
  // Also when that starter is named with it (the hosted form passes the one `clarify` picked,
  // which is this one). Another starter named, or answers to other questions, are for the model.
  let prepared: Record<string, string> | undefined;
  let edited: string | undefined;
  // Our own question's answer settles only what visitors see, below: it is still that starter.
  const told =
    options.describe && options.answers
      ? answeredWith(options.describe, options.answers)
      : options.describe;
  const besides = told && besidesVisitors(told);
  const read =
    !saved && told && !options.from && (besides || !options.answers)
      ? knownStart(besides || told, visitorsMayLook(told))
      : undefined;
  let known = read && (starter === undefined || starter === read.name) ? read : undefined;
  // An edit is asked what visitors see, as any description is; the starter's own is not.
  if (known?.edit.kind === "edit" && told) {
    edited = told;
    const questions = besides ? [] : withVisitors([], known.name);
    if (asking && !options.starterOnly && process.stdin.isTTY && questions.length) {
      const answers = await askQuestions(io, questions);
      if (answers === undefined) return 1;
      edited = describedWith(told, answers);
      known = knownStart(told, visitorsMayLook(edited)) ?? known;
    }
  }
  if (known) {
    starter = known.name;
    if (known.edit.kind === "same")
      io.out(`This is the ${known.name} starter's own description: no model is needed.\n`);
    else {
      const base = STARTERS[known.name] as Record<string, string>;
      prepared = {
        ...base,
        "smithable.yml": known.edit.files.spec,
        "smithable.auth.yml": known.edit.files.auth ?? "",
        "smithable.content.yml": known.edit.files.content ?? "",
        "smithable.ux.yml": known.edit.files.ux ?? "",
      };
      io.out(
        `The ${known.name} starter with what your description changes, read without a model:\n${known.edit.steps.length ? "" : "  nothing: as you answered, it stays open to visitors.\n"}${known.edit.steps
          .map(
            (s) =>
              `  ${s.op} ${Object.values(s.args)
                .map((v) => (typeof v === "string" ? v : JSON.stringify(v)))
                .join(" ")}\n`,
          )
          .join("")}${known.edit.notes.map((n) => `${n}\n`).join("")}`,
      );
    }
    if (besides) edited = told;
    options = { ...options, describe: undefined };
  }
  // The kind of app the no-model reader settled, as the questions step and Studio take it; else
  // the starter that shares the most words. A model, when there is one, still picks below.
  const siteModel = options.websiteOwnerDescription ? undefined : privacy?.model;
  const focus = siteModel?.contentMode === "sample" ? sampleSiteFocus(siteModel.facts) : undefined;
  const purpose = focus?.action
    ? {
        book: "Visitors can ask about booking the service.",
        quote: "Visitors can contact the business for a quote.",
        contact: "Visitors can contact the business about its services.",
        shop: "Visitors can browse products for sale.",
      }[focus.action.intent]
    : "";
  // A site is weighed by what it is for, never by its prompt text: that holds our own instructions.
  const selection = siteModel
    ? `A public website for a local business.${focus?.offering?.subject ? ` Main ${focus.offering.kind}: ${focus.offering.subject}.` : ""}${purpose ? ` ${purpose}` : ""}`
    : options.describe;
  let name = saved?.name ?? starter ?? (selection ? pickedStarter(selection) : "crm");
  if (starter === undefined && selection) name = starterFor(selection, name).name;
  if (starter !== undefined && STARTERS[starter] === undefined) {
    io.err(
      `Unknown starter "${starter}". Available: ${Object.keys(OFFERED_STARTERS).join(", ")}.\n`,
    );
    return 2;
  }
  let description = saved?.description ?? options.describe;
  const rawAvailable =
    description && !saved && !options.starterOnly
      ? withProgress(
          (run.change?.providers ?? ((all) => all))(
            previewProviders ?? providersFor(process.env, policyDir),
          ),
          io,
          { tell: options.onModelProgress },
        )
      : [];
  const available = privacy
    ? websitePrivateProviders(
        rawAvailable,
        privacy.personalMap,
        privacy.model.contentMode === "full",
        run.saved,
      )
    : rawAvailable;
  // With no model set up, nothing would ask for the answers and the run would go on without them.
  if (run.saved?.retry && !available.length) {
    io.err(NO_RETRY);
    return 1;
  }
  const budget = generationBudget(available, options);
  const { providers } = budget;
  const budgetFailed = () => {
    // A retry's missing answer stops like a spent budget, though a caller took it for a failure.
    const missed = run.saved?.failure();
    if (missed) {
      io.err(`${missed.message}\n`);
      return true;
    }
    const refused = budget.failure();
    if (!refused) return false;
    options.onBudget?.(refused.bound);
    io.err(`${refused.message}\n`);
    return true;
  };
  const buildingPaused = (paused: Paused) => {
    options.onPaused?.(paused);
    io.err(`${pausedText(paused, { firstBuild: true })}\n`);
    return 1;
  };
  options.onStage?.("preparing");
  if (options.websiteInput) {
    website = await prepareWebsiteContext(
      options.websiteInput,
      options.interpretSiteImages === true,
      providers,
      (message) => options.onDiagnostic?.(message),
      options.instructions,
      options.websiteOwnerDescription === true,
      layout,
    );
    if (budgetFailed()) return 1;
    description = website.description;
    if (website.language && website.languageReason)
      io.out(
        `Website draft language: ${LANGUAGE_NAMES[website.language]} (${website.languageReason}).\n`,
      );
    options.onWebsite?.({
      contentMode: website.contentMode,
      personal: website.personal,
      images: website.images.map((image) => ({
        id: image.id,
        role: image.role,
        subject: image.subject,
        basis: image.basis,
        needsVisualCheck:
          website?.interpretations.find((item) => item.imageId === image.id)?.needsVisualCheck ??
          image.role === "unknown",
      })),
    });
  }
  // Before the draft: the model may ask up to three questions and picks the starter to adapt
  // (docs/design/first-build.md). --yes asks nothing; --answers answers in order, unasked. Either
  // way the model still picks the starter when none was named: skipping the questions is not
  // skipping the choice (the word match knows only English).
  let accessAnswer: AccessChoice | undefined;
  // The starter as picked, before the description's reading weighed it: what an answer goes by.
  let picked = saved || starter ? name : selection ? pickedStarter(selection) : name;
  // The answers without the description: a site's own text is never read for one (T4951).
  let answeredAlone = options.answers ? answeredWith("", options.answers) : undefined;
  let teamSendsForm = options.teamSendsForm === true;
  if (
    description &&
    !saved &&
    !options.starterOnly &&
    (asking || starter === undefined || options.unattended)
  ) {
    const asked = await clarifyProject({
      description,
      starters: starterSummaries(),
      providers,
      askIn: askIn(description),
    });
    if (asked.paused) return buildingPaused(asked.paused);
    if (budgetFailed()) return 1;
    // A model that failed is said, so a slow local model is not mistaken for no questions.
    if (asked.failure) io.err(`No questions were asked: ${asked.failure}\n`);
    if (asked.starter && starter === undefined) name = picked = asked.starter;
    if (asked.teamSendsForm) teamSendsForm = true;
    // Who it is for weighed against a public starter, whoever picked it (T767).
    if (starter === undefined) name = starterFor(selection ?? description, name).name;
    let questions =
      website?.contentMode === "full"
        ? asked.questions
        : withLanguage(asked.questions, description);
    if (options.unattended && questions.length) {
      const assumptions = defaultAssumptions(name, questions);
      options.onAssumptions?.(assumptions);
      description = describedWith(
        description,
        assumptions.map((a) => ({ question: a.question, answer: a.chosen })),
      );
    }
    // Who sees whose records, asked here when the description names a team (T2505): never
    // guessed, and without a model. Only the choice made here opens them, never the words.
    const access = accessQuestion(description);
    // Only at a terminal: a list to answer with "a; b" has no questions, so could not answer it.
    if (asking && process.stdin.isTTY) questions = withVisitors(questions, picked);
    if (asking && access) questions.push(access);
    if (asking && questions.length) {
      const answers = await askQuestions(io, questions);
      if (answers === undefined) return 1;
      answeredAlone = describedWith("", answers);
      const chosen = answers.find((a) => a.question === access?.question);
      if (chosen) accessAnswer = accessChoice(chosen.answer);
      description = describedWith(description, answers);
    }
  }
  if (description && options.answers && !saved) {
    // Among --answers, one of the access question's choices, exactly (T2505, T3269).
    accessAnswer ??= answersGiven(options.answers)
      .map((given) => accessChoice(given.answer))
      .find((c) => c !== undefined);
    description = answeredWith(description, options.answers);
  }
  // What was answered counts in the choice of starter too: a public one is weighed again.
  if (description && !saved && !website && starter === undefined && (asking || options.answers))
    name =
      providers.length && !options.starterOnly
        ? starterFor(description, picked).name
        : describedStarter(description);
  if (website?.contentMode === "sample" && description)
    description = replaceSitePersonalText(description, website.personalMap, { context: "text" });
  let files = saved?.files ?? prepared ?? (STARTERS[name] as Record<string, string>);
  const fullWebsiteImport = website?.contentMode === "full" && !options.websiteOwnerDescription;
  const rejectInvalidWebsite = (draft: Record<string, string>): boolean => {
    if (!fullWebsiteImport) return false;
    const problem = websiteDraftProblem({
      spec: draft["smithable.yml"] ?? "",
      auth: draft["smithable.auth.yml"],
    });
    if (!problem) return false;
    io.err(`${problem} No app was created.\n`);
    return true;
  };
  // Prepared dependencies (node_modules, possibly a link, and the lockfile they were installed
  // from, as hosted workspaces provide) do not count: the install then has little to do.
  const previous = join(dir, BUILDING);
  if (
    lstatSync(previous, { throwIfNoEntry: false }) &&
    !withBuildSetup(dir, () => recoverBuild(previous))
  ) {
    io.err(foundAside(previous));
    return 1;
  }
  if (existsSync(dir) && readdirSync(dir).some((f) => !PREPARED.includes(f))) {
    io.err(`${dir} already exists and is not empty.\n`);
    return 1;
  }
  // No model set up (T778): the starter as it is, built here and kept as private as the
  // description below (keptPrivate), rather than a refusal that sends the person to build the
  // starter alone, public as it is.
  const starterOnly = saved
    ? saved.hasModel === false
    : (providers.length === 0 || Boolean(options.starterOnly)) && !website;
  // Whether a drafted app's missing example records are said: not when none were asked for.
  const writesSamples =
    !starterOnly && options.sampleData !== false && process.env.SMITHABLE_NO_SAMPLES !== "1";
  type Draft = Extract<Awaited<ReturnType<typeof draftProject>>, { kind: "draft" }>;
  let draft: Draft | undefined;
  if (description && !saved) {
    // Said as what the person got and what not (Fable M647): the starter unchanged, not an app made
    // from the description; in Studio too, as the first of the draft's assumptions.
    const unsaid = options.starterOnly ? undefined : unsaidLocations(process.env, policyDir);
    const unchanged = options.starterOnly
      ? `${options.starterOnly}, so this is the ${name} starter unchanged, not an app made from your description.`
      : `No model is set up, so this is the ${name} starter unchanged, not an app made from your description. To have it drafted, set up a model that fits ai.policy and SMITHABLE_AI_POLICY (docs.smithable.ai/ai.html).${unsaid ? ` ${unsaid}` : ""}`;
    io.out(starterOnly ? `${unchanged}\n` : `Starting from the ${name} starter.\n`);
    // What a public starter means, said before the draft; without one, what was done is said with
    // the assumptions below.
    if (starter === undefined && !starterOnly) {
      const note = publicNote(name, description);
      if (note) io.out(`${note}\n`);
    }
    // Drafting as operations (an empty app, one checked operation at a time; the default, see
    // docs/benchmarks/draft-modes-*.md) or as whole files adapted from the starter.
    options.onStage?.("drafting");
    const outcome: Awaited<ReturnType<typeof draftProject>> = starterOnly
      ? {
          kind: "draft",
          files,
          usage: [],
          assumptions: [
            {
              part: "app",
              question: "What was made?",
              chosen: unchanged,
              options: ["Set up a model and describe the app again"],
            },
          ],
        }
      : process.env.SMITHABLE_DRAFT === "files"
        ? await draftProject({
            description,
            starter: files,
            providers: providers.map(forDraft),
            language: website?.language,
            fromWebsite: Boolean(website),
            preserveSourceCopy: website?.contentMode === "full",
          })
        : await draftProjectByOperations({
            description,
            providers: providers.map(forDraft),
            language: website?.language,
            fromWebsite: Boolean(website),
            preserveSourceCopy: website?.contentMode === "full",
            fullWebsiteImport,
            requireHeroTarget: Boolean(focus?.action),
            starter: { name, files },
            teamSendsForm,
            // The bench's harness switches (backlog Experiments 7); unset, the draft is made as always.
            ...(/^\d+$/.test(process.env.SMITHABLE_REPAIRS ?? "")
              ? { repairs: Number(process.env.SMITHABLE_REPAIRS) }
              : {}),
            ...(process.env.SMITHABLE_HARNESS === "critique" ||
            process.env.SMITHABLE_HARNESS === "vote3"
              ? { harness: process.env.SMITHABLE_HARNESS }
              : {}),
          });
    // A draft no model answered says why below, not "No model was used".
    if (outcome.usage.length || outcome.kind !== "failed") io.out(`${usageLine(outcome.usage)}\n`);
    if (outcome.kind === "failed" && outcome.paused) return buildingPaused(outcome.paused);
    if (budgetFailed()) return 1;
    if (outcome.kind === "failed") {
      const next = nextModelHint(providers, process.env, policyDir);
      io.err(
        `${outcome.message}\n${next ? `${next}\n` : ""}Without a model, start from a starter: smithable new ${dir} --starter ${name}\n`,
      );
      return 1;
    }
    draft = outcome;
    if (outcome.paused) {
      options.onPaused?.(outcome.paused, true);
      io.out(`${keptDraftText(outcome.paused)}\n`);
    }
    if (
      website &&
      Object.keys(draft.files).some(
        (file) =>
          ![
            "smithable.yml",
            "smithable.auth.yml",
            "smithable.content.yml",
            "smithable.ux.yml",
          ].includes(file) && !/^smithable\.content\.[a-zA-Z0-9-]+\.ya?ml$/.test(file),
      )
    )
      throw new Error("Website drafting returned an unexpected source file.");
    files = website ? replaceWebsitePersonalFiles(draft.files, website) : draft.files;
    if (website?.language) {
      const language = applyOperations(
        {
          spec: files["smithable.yml"] ?? "",
          auth: files["smithable.auth.yml"],
          content: files["smithable.content.yml"],
          ux: files["smithable.ux.yml"],
        },
        [{ op: "setLanguage", args: { language: website.language } }],
      );
      if (!language.ok) {
        io.err(`Could not set the website's language: ${language.message}\n`);
        return 1;
      }
      if (language.files.content !== undefined)
        files = { ...files, "smithable.content.yml": language.files.content };
    }
  }
  // The one place that settles what visitors see (T767, T4951), passed once by every way in: a
  // draft, a starter, an edit of its description, a saved preview, a site brought in. Given no words
  // and no answer, a starter stays as it is. A site's pages stay public; its records are private
  // until the owner says otherwise, as some may be what its visitors sent in.
  const given = website ? (answeredAlone ?? "") : (description ?? edited ?? answeredAlone);
  const shown = publicReading(files);
  const kept = keptPrivate(files, given);
  files = kept.files;
  if (given !== undefined && !website) files = withOpenButtons(files);
  if (kept.assumption && draft) draft.assumptions = [...(draft.assumptions ?? []), kept.assumption];
  else if (kept.assumption) {
    // No draft to say it with: an edited starter's, told before the build all the same.
    io.out(`${kept.assumption.question} ${kept.assumption.chosen}\n`);
    options.onDraft?.(files, [kept.assumption]);
    options.onAssumptions?.([kept.assumption]);
  }
  const businessSubject = saved?.businessSubject ?? draft?.businessSubject;
  if (businessSubject) options.onBusinessSubject?.(businessSubject);
  if (draft && description) {
    if (!website) {
      // And each person's records their own, where the draft made everyone's shared (T857).
      const own = keptOwn(
        files,
        description,
        STARTERS[name] as Record<string, string>,
        accessAnswer,
      );
      // The person's per-role answer could not be kept: nothing is built (T3269).
      if (own.refused) {
        io.err(`${own.refused}\n`);
        return 1;
      }
      // And no role left to change records it cannot see (T7180).
      const roles = starterOnly
        ? { ...own, sharing: own.assumption, assumptions: [] }
        : settledRoles(own.files, shown, accessAnswer, own.assumption);
      if (roles.refused) {
        io.err(`${roles.refused}\n`);
        return 1;
      }
      files = "closed" in roles ? withOpenButtons(roles.files) : roles.files;
      // First among them, after the no-model notice where there is one: it is the one that
      // changes who sees what (T2505).
      if (roles.sharing) {
        const rest = draft.assumptions ?? [];
        const lead = starterOnly ? rest.slice(0, 1) : [];
        draft.assumptions = [...lead, roles.sharing, ...rest.slice(lead.length)];
      }
      draft.assumptions = [...(draft.assumptions ?? []), ...roles.assumptions];
      if (!starterOnly) {
        // No role adds a record it can never save, and who is given one is asked about (T7335).
        const choosing = settledChoosing(
          {
            spec: files["smithable.yml"] ?? "",
            auth: files["smithable.auth.yml"],
            content: files["smithable.content.yml"],
          },
          accessAnswer !== undefined,
        );
        if (choosing.refused) {
          io.err(`${choosing.refused}\n`);
          return 1;
        }
        files = { ...files, "smithable.auth.yml": choosing.files.auth ?? "" };
        draft.assumptions = [...(draft.assumptions ?? []), ...choosing.assumptions];
        const offers = draftOffers(files);
        if (offers.refused) {
          io.err(`${offers.refused}\n`);
          return 1;
        }
        files = offers.files;
        draft.assumptions = [...(draft.assumptions ?? []), ...offers.assumptions];
      }
      // Last of what settles who sees what (T7222): a form counts only on a page that visitors can
      // still open, so one that is missing is put in now, and the buttons may lead to it.
      const form = withVisitorForm(files, description, teamSendsForm);
      if (form.assumption) {
        files = withOpenButtons(form.files);
        draft.assumptions = [...(draft.assumptions ?? []), form.assumption];
      }
      const header = publicHeaderButton(files);
      if (header.refused) {
        io.err(`${header.refused}\n`);
        return 1;
      }
      files = header.files;
      if (header.dropped) draft.dropped = [...(draft.dropped ?? []), header.dropped];
      const closed = noSignInAssumption(files, description);
      if (closed) draft.assumptions = [...(draft.assumptions ?? []), closed];
      const unsent = starterOnly
        ? undefined
        : noNoticeAssumption(files, description, draft.dropped);
      if (unsent) draft.assumptions = [...(draft.assumptions ?? []), unsent];
    }
    // From a page: the site's own name, not the draft's reading of the page's title (which is
    // often a sentence); a name someone typed still wins below.
    // Without a model the starter keeps its own name, unless the description gives one by its
    // shape ("Northside FC: …", "an app called …"; T826): said as an assumption to change.
    const described = starterOnly ? nameFrom(description) : undefined;
    const site =
      (!options.websiteOwnerDescription ? website?.businessName : undefined) ??
      siteNameOf(description) ??
      described;
    if (site && !options.name?.trim()) {
      files = named(files, site);
      if (site === described)
        draft.assumptions = [
          ...(draft.assumptions ?? []),
          {
            part: "app",
            question: "What is the app called?",
            chosen: `${site}, as your description names it.`,
            options: ["Another name"],
          },
        ];
    }
    if (website && pages.length && !options.websiteOwnerDescription) {
      const draftSpec = validateSpec({
        path: "smithable.yml",
        text: files["smithable.yml"] ?? "",
      }).ir;
      if (draftSpec)
        files = replaceWebsitePersonalFiles(
          placeWebsitePages(files, draftSpec, pages, fullWebsiteImport, (left, made) => {
            leftOut = left.flatMap((index) => sourcePages?.[index]?.url ?? []);
            madePages = [...made].flatMap(([index, page]) => {
              const url = sourcePages?.[index]?.url;
              return url ? [{ url, page }] : [];
            });
            if (left.length)
              io.out(
                `Read ${pages.length} pages of the site; ${left.length} had only filler to show as samples, so no page was made of them.\n`,
              );
          }),
          website,
        );
    }
    // A draft takes Export CSV off its public lists and says so; the starter keeps it, and says so
    // with what was made, as nothing is asked (T3559).
    const exported = starterOnly ? publicExports(files) : undefined;
    if (exported) {
      io.out(`${exported.said} ${exported.undo}\n`);
      const [made, ...rest] = draft.assumptions ?? [];
      if (made)
        draft.assumptions = [{ ...made, chosen: `${made.chosen} ${exported.said}` }, ...rest];
    }
    // Last, on the files as they are now: closing the app above may have taken something away.
    const missing = website ? undefined : missingAssumption(files, description, teamSendsForm);
    if (missing) draft.assumptions = [...(draft.assumptions ?? []), missing];
    // And who sees everyone's records, where the person said it depends on the role (T3290).
    if (accessAnswer === "roles")
      draft.assumptions = [
        ...(draft.assumptions ?? []),
        ...readingQuestions({
          spec: files["smithable.yml"] ?? "",
          auth: files["smithable.auth.yml"],
        }),
      ];
    if (options.timezone && draft.assumptions)
      draft.assumptions = inZone(draft.assumptions, options.timezone, files);
    if (!website) options.onDraft?.(files, draft.assumptions);
    websiteAssumptions = draft.assumptions;
    if (draft.assumptions?.length) options.onAssumptions?.(draft.assumptions);
    // An action the model could not get right is left out and said, rather than failing the draft.
    for (const dropped of draft.dropped ?? [])
      options.onDiagnostic?.(`Left out because it could not be made valid: ${dropped}`);
    if (draft.dropped?.length)
      io.out(
        `Left out, since it could not be made valid:\n${draft.dropped.map((d) => `  ${d}\n`).join("")}`,
      );
    if (rejectInvalidWebsite(files)) return 1;
    // What the build's last check would stop for in the draft's own names, before paying for more.
    const stopped = website && draftedIdentityProblem(files, website);
    if (stopped) {
      io.err(`${stopped} No app was created.\n`);
      return 1;
    }
  }
  if (description) {
    const ir = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" }).ir;
    const content = files["smithable.content.yml"];
    const texts =
      ir && content
        ? validateContent({ path: "smithable.content.yml", text: content }, ir).content
        : undefined;
    if (saved) {
      io.out("Using the saved draft.\n");
      draftedSamples = saved.samples;
    } else {
      const auth = validateAuth({
        path: "smithable.auth.yml",
        text: files["smithable.auth.yml"] ?? "",
      }).auth;
      const showDraft = () => {
        if (ir) {
          for (const section of summarize(ir, auth, texts))
            io.out(`\n${section.title}\n${section.sentences.map((s) => `  ${s}\n`).join("")}`);
        }
        // Where the description left the shape open, what the draft went with (smith-first.md §4).
        const assumptions = websiteAssumptions;
        if (assumptions?.length)
          io.out(
            `\nAssumed:\n${assumptions.map((a) => `  ${a.question} ${a.chosen}${a.options.length ? ` (or: ${a.options.join(", ")})` : ""}\n`).join("")}`,
          );
      };
      if (!preview) {
        showDraft();
        const confirmed = await confirm(io, "\nCreate this app?", options.yes === true);
        if (confirmed !== true) return confirmed;
      }
      // A standalone preview also drafts its sample records, so confirmation needs no model.
      if (ir && options.sampleData !== false && process.env.SMITHABLE_NO_SAMPLES !== "1") {
        const drafted = await draftSamples({
          description: privacy ? privacy.model.description : description,
          // A site's own words may still be in the spec before the copy repair.
          ir: privacy ? sampleSpec(ir, privacy.personalMap) : ir,
          ...(texts && !privacy ? { content: texts } : {}),
          // A replay asks on the day it was recorded (SMITHABLE_TODAY, T784), a retry on its run's.
          ...(run.saved
            ? { today: run.saved.day }
            : /^\d{4}-\d{2}-\d{2}$/.test(process.env.SMITHABLE_TODAY ?? "")
              ? { today: process.env.SMITHABLE_TODAY }
              : {}),
          providers,
        });
        if (drafted.usage.length) io.out(`${usageLine(drafted.usage)}\n`);
        if (budgetFailed()) return 1;
        draftedSamples = drafted.samples;
      }
      if (preview) {
        if (ir && writesSamples) {
          // The pictures are picked when the app is made: any one stands for them here.
          const any = Object.keys(draftedSamples).map((model) => ({ file: "", alt: "any", model }));
          const { note } = exampleRecords(draftedSamples, ir, any);
          if (note) io.out(note);
        }
        try {
          writePreview(preview, {
            name,
            description,
            files,
            samples: draftedSamples,
            hasModel: hasPreviewModel,
            ...(businessSubject ? { businessSubject } : {}),
          });
        } catch {
          io.err(
            "Could not save this preview. Run the preview command again before using --yes.\n",
          );
          return 1;
        }
        showDraft();
        io.err("Draft saved. Run again with --yes to apply it.\n");
        return 1;
      }
    }
    // Pictures from the Smithable image library, unless the page's own came with --with-pictures.
    // From a site, only the records' pictures: its hero and mark are its own (T2340).
    if (
      ir &&
      (!website || Object.keys(draftedSamples).length) &&
      options.pictureData !== false &&
      !fromPage &&
      process.env.SMITHABLE_NO_PICTURES !== "1"
    ) {
      library = await libraryVersion(fetch);
      pictures = await addLibraryPictures({
        version: library,
        description: privacy ? privacy.model.description : description,
        ...(businessSubject ? { businessSubject } : {}),
        ...(website ? { samplesOnly: true } : {}),
        ir,
        ...(texts ? { content: texts } : {}),
        drafted: new Set(Object.keys(draftedSamples)),
        files,
        io,
        onPicked: (picked) => {
          contentDraft.misses = picked.misses;
          contentDraft.looked = true;
        },
      });
    }
  }
  // Photos that were asked for and none of the library's fitted: said once the choice is made.
  const noPhotos =
    description && !saved && !website && !starterOnly
      ? photosAssumption(files, description, pictures)
      : undefined;
  if (noPhotos) {
    io.out(`${noPhotos.chosen}\n`);
    websiteAssumptions = [...(websiteAssumptions ?? []), noPhotos];
    options.onDraft?.(files, websiteAssumptions);
    options.onAssumptions?.([noPhotos]);
  }
  const ownName = options.name?.trim();
  if (ownName) {
    files = named(files, ownName);
    const written = new YamlEditor(files["smithable.yml"] ?? "").get(["app", "name"]);
    if (website && options.nameTyped && written === ownName) website.authoritativeName = ownName;
  }
  // The app's first administrator is whoever makes it: a starter's sample address never
  // survives into a new project, where it would be someone else's way in.
  const admin = options.admin?.trim() || gitEmail();
  if (admin) {
    files = administered(files, admin);
    const actualAdmins = new YamlEditor(files["smithable.auth.yml"] ?? "").get(["admins"]);
    if (
      website &&
      Array.isArray(actualAdmins) &&
      actualAdmins.some(
        (value) => typeof value === "string" && value.toLowerCase() === admin.toLowerCase(),
      )
    )
      website.authoritativeAdmin = admin.toLowerCase();
    files = withoutSampleDomains(files, io);
    // What follows for the administrator and their colleagues, in the validator's words.
    const ir = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" }).ir;
    for (const d of validateAuth(
      { path: "smithable.auth.yml", text: files["smithable.auth.yml"] ?? "" },
      ir,
    ).diagnostics)
      if (d.code === "admin-outside-domains" || d.code === "example-domain")
        io.out(`${d.message}\n`);
  } else if (/^admins:/m.test(files["smithable.auth.yml"] ?? ""))
    io.out(
      "No administrator was set (no --admin and no Git user.email): the starter's sample address is still in smithable.auth.yml. Set yours with: smithable op setAdmins you@your-domain\n",
    );
  files = withTimeZone(files, options.timezone);
  files = withArea(files, options.area, options.seed, (line) => io.out(line));
  if (website) {
    const ir = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" }).ir;
    if (!ir) {
      io.err("The website app specification could not be checked.\n");
      return 1;
    }
    const placed = await websitePictures({
      context: website,
      files,
      ir,
      io,
      allowLibrary: options.pictureData !== false,
    });
    pictures = [...placed.pictures, ...pictures.filter((p) => p.model)];
    websiteAssets = placed.assets;
    files = replaceWebsitePersonalFiles(files, website);
    const home = layout.find((page) => page.page === 1);
    const sourceLooks = home ? sourceSectionLooks(home, files, ir) : [];
    if (sourceLooks.length) {
      const looks = applyOperations(
        {
          spec: files["smithable.yml"] ?? "",
          auth: files["smithable.auth.yml"],
          content: files["smithable.content.yml"],
          ux: files["smithable.ux.yml"],
        },
        sourceLooks,
      );
      if (looks.ok && looks.files.ux) files = { ...files, "smithable.ux.yml": looks.files.ux };
    }
    const fonts = home && sourceFontTheme(home, files, ir);
    if (fonts?.ok && fonts.files.ux) {
      files = { ...files, "smithable.ux.yml": fonts.files.ux };
      websiteTheme = fonts.added;
    } else if (fonts && !fonts.ok) {
      io.out("The source heading font could not be applied. Kept the draft theme.\n");
    }
    fromPage = false;
  }
  if (rejectInvalidWebsite(files)) return 1;
  // Its sample records; none at all with --no-sample-data, which also leaves the database empty.
  const sampleData = options.sampleData !== false;
  // A drafted app has only the records drafted for it; a model without any gets generated rows,
  // never the starter's, which are of another business (T3738).
  const starterSamples = Object.entries(STARTER_SAMPLES[name] ?? {}).map(([path, text]) => ({
    path,
    text,
  }));
  const drafted = options.describe
    ? validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" }).ir
    : undefined;
  let samples = options.describe ? [] : starterSamples;
  if (drafted && starterOnly) samples = fitSamples(starterSamples, drafted);
  else if (drafted) {
    const own = exampleRecords(draftedSamples, drafted, pictures, fromPage);
    samples = own.files;
    if (writesSamples && own.note) io.out(own.note);
  }
  let repaired: Record<string, string> | undefined;
  if (website) {
    const copyFiles = {
      ...files,
      ...(sampleData
        ? Object.fromEntries(samples.map((sample) => [sample.path, sample.text]))
        : {}),
    };
    const privacyFiles = replaceWebsitePersonalFiles(copyFiles, website);
    const rewritten =
      website.contentMode === "full"
        ? privacyFiles
        : await repairWebsiteCopy(
            privacyFiles,
            website.input.sourceCorpus,
            website.description,
            providers,
            (message) =>
              options.onDiagnostic?.(replaceSitePersonalText(message, website.personalMap)),
          );
    if (budgetFailed()) return 1;
    // A rewrite of what repeats the source never takes the owner's own name.
    repaired = replaceWebsitePersonalFiles(
      website.authoritativeName ? named(rewritten, website.authoritativeName) : rewritten,
      website,
    );
    // From the final texts: names are replaced in them, and a rewrite may have changed a title.
    const textOnly = starterOnly ? undefined : textOnlyAssumption(repaired);
    if (textOnly) {
      io.out(`${textOnly.chosen}\n`);
      websiteAssumptions = [...(websiteAssumptions ?? []), textOnly];
      options.onAssumptions?.([textOnly]);
    }
  }
  const site =
    options.measureLook && options.from && sourcePages
      ? {
          url: options.from,
          pages: sourcePages,
          leftOut,
          made: madePages,
          ...(options.contentMode === "full" ? {} : { sample: true as const }),
        }
      : undefined;
  // Made in a folder of its own and moved in only when built (T2561).
  const built = await buildAside(
    dir,
    io.err,
    async (at) => {
      for (const [file, text] of Object.entries(files)) writeFileSync(join(at, file), text);
      for (const { path, text } of websiteTheme) {
        mkdirSync(dirname(join(at, path)), { recursive: true });
        writeFileSync(join(at, path), text);
      }
      // The plain starter comes with its own custom code (e.g. the CRM's customer merge); an app
      // drafted from a description may have changed what that code relies on, so it gets stubs.
      if (!options.describe)
        for (const [file, text] of Object.entries(STARTER_CODE[name] ?? {})) {
          mkdirSync(dirname(join(at, file)), { recursive: true });
          writeFileSync(join(at, file), text);
        }
      if (sampleData)
        for (const { path, text } of samples) {
          mkdirSync(dirname(join(at, path)), { recursive: true });
          writeFileSync(join(at, path), text);
        }
      // The starter's own pictures (a drafted app's texts may still use them), then the page's as
      // sample pictures (never linked to the site) or the library's where its list says
      // (samples/<n>.webp, and hero.webp): the hero picked for this app replaces the starter's.
      // Its sample pictures are its records': generated rows would take them (T3738).
      const starterAssets =
        website || options.pictureData === false
          ? {}
          : Object.fromEntries(
              Object.entries(STARTER_ASSETS[name] ?? {}).filter(
                ([file]) =>
                  !options.describe ||
                  starterOnly ||
                  !file.startsWith("public/images/samples/") ||
                  files["smithable.content.yml"]?.includes(file.slice("public/".length)),
              ),
            );
      // The record of what was placed names the library's version (first-look.md §4.2).
      if (
        library === undefined &&
        Object.keys(starterAssets).length &&
        process.env.SMITHABLE_NO_PICTURES !== "1"
      )
        library = await libraryVersion(fetch);
      placePictures(
        at,
        starterAssets,
        pictures.map((p) => (fromPage ? { ...p, file: `samples/${p.file}` } : p)),
        typeof library === "object" ? library : undefined,
      );
      if (website && repaired) {
        for (const [file, text] of Object.entries(repaired)) {
          if (file.startsWith("samples/") && !sampleData) continue;
          writeFileSync(join(at, file), text);
        }
        writeAssetManifest(at, websiteAssets);
        const review = assetReview(at);
        if (review.diagnostics.length) {
          io.err(`${review.diagnostics.join("\n")}\n`);
          return 1;
        }
        options.onDraft?.(
          Object.fromEntries(
            Object.entries(repaired).filter(([file]) => !file.startsWith("samples/")),
          ),
          websiteAssumptions,
        );
      }
      if (options.stopAt === "content") {
        // Every picture the app gets, the site's own too (theirs have no library why).
        contentDraft.picks = pictures.map((p) => ({
          slot: p.file.startsWith("samples/")
            ? (p.model ?? "records")
            : p.file.replace(/\.\w+$/, ""),
          file: p.file,
          alt: p.alt,
          why: (p as { why?: string[] }).why ?? [],
        }));
        const preview = writeDraft(at, {
          ...contentDraft,
          described: Boolean(options.describe),
          // Not who chose the name or the administrator: anyone may change this file.
          ...(website
            ? {
                website: {
                  ...website,
                  authoritativeName: undefined,
                  authoritativeAdmin: undefined,
                  businessName: undefined,
                },
              }
            : {}),
        });
        io.out(
          `\nDrafted ${dir}; nothing is built yet. See ${preview.split(at).join(dir)}, then: smithable new --from-draft ${dir}${website?.authoritativeName ? " --name <the same name>" : ""}\n`,
        );
        return 0;
      }
      return build(at, saidOf(io, at, dir), {
        shown: dir,
        dropMissing: Boolean(options.describe && !website),
        sampleData,
        ...(website ? { website } : {}),
        ...(options.installed ? { installed: true } : {}),
        ...(options.onStage ? { onStage: options.onStage } : {}),
        ...(options.onWebsite ? { onWebsite: options.onWebsite } : {}),
        ...(site
          ? {
              dress: async () => {
                const { readSourceLook } = await import("./look-sheet.js");
                sourceRead = await readSourceLook(at, site);
                if (!sourceRead?.home) return undefined;
                // A look no theme can be made of never stops the app: the draft's theme stays.
                const undo = await themeFromSite(at, sourceRead.home).catch(() => undefined);
                if (!undo) io.out(KEPT_THEME);
                return undo;
              },
            }
          : {}),
      });
    },
    Boolean(options.installed),
  );
  if (built === 0) run.saved?.done();
  if (built === 0 && saved && cache) {
    try {
      removePreviews(cache);
    } catch {
      io.err("The saved preview could not be removed.\n");
    }
  }
  if (built === 0 && site)
    try {
      const { measureFromWebsite } = await import("./look-sheet.js");
      const sheet = await measureFromWebsite(dir, io, site, {}, sourceRead);
      if (sheet && !sheet.notMeasured) {
        const { MARKS, marksFile } = await import("./look-rules.js");
        const kept = marksFile(sheet);
        changeTree([{ path: join(dir, MARKS), data: kept }]);
        const { improvementLines, improvements } = await import("./improvements.js");
        const { auth } = loadSpec(dir, { out: () => {}, err: () => {} });
        const better = improvements(kept, auth);
        if (better) io.out(improvementLines(better));
      }
    } catch (error) {
      io.out(`The look was not measured (${(error as Error).message.split("\n")[0]}).\n`);
    }
  return built;
}

/**
 * Runs a build in a folder of its own inside `dir` (T2561): the project's files are copied in and
 * its prepared dependencies moved in, so nothing of the person's is written while it runs. Only
 * when the build succeeds are the entries it produced moved in, in one short pass at the end; a
 * stop before that removes its folder and moves the prepared dependencies back.
 */
export async function buildAside(
  dir: string,
  err: (message: string) => void,
  run: (at: string) => Promise<number>,
  /** The packages are in place and nothing is installed: linked ones are linked in as well. */
  installed = false,
): Promise<number> {
  const at = join(dir, BUILDING);
  mkdirSync(dir, { recursive: true });
  const ready = withBuildSetup(dir, () => {
    if (!recoverBuild(at)) {
      err(foundAside(at));
      return false;
    }
    mkdirSync(at);
    try {
      markBuild(at);
    } catch (error) {
      rmSync(at, { recursive: true, force: true });
      throw error;
    }
    return true;
  });
  if (!ready) return 1;
  // Each copied entry: what its copy was, and what the project's own was (never its contents).
  const copied = new Map<string, { copy: string; was: string }>();
  // Only the prepared entries this build moved go back, and never over something there now.
  const moved: string[] = [];
  // Whether the build links the project's linked packages in: that link never goes back.
  let linked = false;
  const putBack = () => {
    for (const name of moved)
      if (!lstatSync(join(dir, name), { throwIfNoEntry: false }))
        renameSync(join(at, name), join(dir, name));
    rmSync(at, { recursive: true, force: true });
  };
  // A stop (Ctrl-C, a stopped job) is honoured until the final pass and not inside it.
  let stage: "running" | "moved" = "running";
  const onStop = () => {
    if (stage === "running") {
      putBack();
      err(`\n${STOPPED_UNCHANGED}\n`);
    } else err(`\n${STOPPED_AFTER_PASS}\n`);
    process.exit(130);
  };
  process.on("SIGINT", onStop);
  process.on("SIGTERM", onStop);
  try {
    let code = 1;
    try {
      for (const name of readdirSync(dir).filter((f) => f !== BUILDING && f !== MOVING)) {
        // The prepared dependencies move as they are, only when they are what they seem (a
        // folder, a file): a link there is left alone, never installed into or through.
        if (PREPARED.includes(name)) {
          if (copyable(join(dir, name))) {
            renameSync(join(dir, name), join(at, name));
            moved.push(name);
          } else if (
            installed &&
            name === "node_modules" &&
            lstatSync(join(dir, name)).isSymbolicLink()
          ) {
            // Linked packages that are only read (Studio links the project's own beside a
            // replacement, T2657): the build links the same folder and installs nothing. The
            // target as written: an absolute one as it is, a relative one from one folder down
            // (never normalised, which would read `..` before a link on the way).
            const target = readlinkSync(join(dir, name));
            symlinkSync(isAbsolute(target) ? target : `../${target}`, join(at, name));
            linked = true;
          }
        } else
          cpSync(join(dir, name), join(at, name), {
            recursive: true,
            preserveTimestamps: true,
            // Only files and folders anyone may read are copied: a link (never followed or
            // written through), a pipe or device, or an unreadable file is left where it is.
            filter: (path) => copyable(path),
          });
      }
      for (const path of entriesIn(at, "", [...PREPARED, BUILDING]))
        copied.set(path, { copy: stamp(join(at, path)), was: stamp(join(dir, path)) });
      code = await run(at);
    } catch (error) {
      putBack();
      throw error;
    }
    if (code !== 0) {
      putBack();
      return code;
    }
    try {
      // Made new (never through what the build left there) so a crash in the pass is found.
      rmSync(join(at, MOVING), { recursive: true, force: true });
      writeFileSync(join(at, MOVING), "", { flag: "wx" });
    } catch (error) {
      putBack();
      throw error;
    }
    // Only the link itself goes, never what it points to.
    if (linked) rmSync(join(at, "node_modules"));
    moveIn(at, dir, copied, err);
    rmSync(at, { recursive: true, force: true });
    stage = "moved";
    // A stop that came during the pass is handled now, with the pass done.
    await new Promise((done) => setImmediate(done));
    return 0;
  } finally {
    process.off("SIGINT", onStop);
    process.off("SIGTERM", onStop);
  }
}

/**
 * The final pass (buildAside): an entry the build removed or replaced is removed, only as far as
 * it was copied (a folder keeps what was never copied) and only while it is still what was
 * copied; then each entry the build produced (new, or changed since it was copied) takes its
 * place as an entry, never written through. The prepared dependencies move back whole. Anything
 * else in the project is never read, moved or removed.
 */
function moveIn(
  from: string,
  to: string,
  copied: Map<string, { copy: string; was: string }>,
  err: (m: string) => void,
) {
  const kind = (path: string) => lstatSync(path, { throwIfNoEntry: false });
  // Every folder on the way to an entry is still a folder of the project, never a link out.
  const inside = (path: string) =>
    path
      .split("/")
      .slice(0, -1)
      .every((_, i, parts) => kind(join(to, ...parts.slice(0, i + 1)))?.isDirectory() === true);
  const changed = (path: string) => {
    err(`${join(to, path)} changed during the build, so it was left as it is.\n`);
  };
  for (const [path, { copy, was }] of [...copied].reverse()) {
    const now = kind(join(from, path));
    if (now && now.isDirectory() === copy.startsWith("dir ")) continue;
    const target = join(to, path);
    if (!inside(path)) {
      changed(path);
      continue;
    }
    if (!kind(target)) continue;
    if (stamp(target) !== was) changed(path);
    else if (!was.startsWith("dir ")) rmSync(target);
    else if (readdirSync(target).length === 0) rmdirSync(target);
  }
  const walk = (at: string) => {
    for (const name of readdirSync(join(from, at))) {
      const path = at ? `${at}/${name}` : name;
      if (path === MOVING || path === BUILDING) continue;
      const [source, target] = [join(from, path), join(to, path)];
      if (!inside(path)) {
        changed(path);
        continue;
      }
      const there = kind(target);
      const entry = copied.get(path);
      if (lstatSync(source).isDirectory() && there?.isDirectory() && entry) {
        walk(path);
        continue;
      }
      if (entry && entry.copy === stamp(source)) continue;
      // A link there (never copied) is replaced as an entry; anything else not copied stays.
      if (there && (entry ? stamp(target) !== entry.was : !there.isSymbolicLink())) {
        changed(path);
        continue;
      }
      if (there?.isDirectory()) {
        err(`${target} still holds files the build did not copy, so it was left as it was.\n`);
        continue;
      }
      if (there) rmSync(target);
      renameSync(source, target);
    }
  };
  walk("");
}

/** The names and addresses of a draft that its site's people may share: app.name and the admins. */
function draftIdentities(files: Record<string, string>) {
  const at = (file: string, path: string[]) => new YamlEditor(files[file] ?? "").get(path);
  const admins = at("smithable.auth.yml", ["admins"]);
  return {
    name: at("smithable.yml", ["app", "name"]),
    admins: Array.isArray(admins) ? admins : [],
  };
}

/**
 * What a resumed draft may keep although its site holds it. The draft is a file anyone may change,
 * so who chose its name or administrator is never read from it: an organization's ordinary name is
 * kept for what it is, and the rest is typed again by the owner. Returns why the draft cannot be
 * built yet, with nothing of the site in it.
 */
function confirmIdentities(
  files: Record<string, string>,
  website: WebsiteContext,
  typed: { name?: string | undefined; admin?: string | undefined },
): string[] {
  delete website.authoritativeName;
  delete website.authoritativeAdmin;
  delete website.businessName;
  website.personalMap = parseSitePersonalMap(website.personalMap);
  const { name, admins } = draftIdentities(files);
  if (typed.name) website.authoritativeName = typed.name;
  else if (typeof name === "string" && !isSitePersonNameShape(name)) {
    const others = website.personalMap.entries.filter(
      (entry) => !(entry.kind === "identity" && entry.original === name),
    );
    const map = { ...website.personalMap, entries: others };
    if (replaceSitePersonalText(name, map, { context: "text" }) === name)
      website.businessName = name;
  }
  if (typed.admin) website.authoritativeAdmin = typed.admin.toLowerCase();
  const kept = draftIdentities(replaceWebsitePersonalFiles(files, website));
  const asked: string[] = [];
  if (kept.name !== name)
    asked.push(
      "The app's name looks like a person of the site. If it is your own choice, add --name with that same name; else change app.name in smithable.yml.",
    );
  if (admins.some((address, i) => kept.admins[i] !== address))
    asked.push(
      typed.admin
        ? "Another administrator's address looks like one of the site's. Change or remove it in smithable.auth.yml."
        : "An administrator's address looks like one of the site's. If it is yours, add --admin with that same address; else change it in smithable.auth.yml.",
    );
  return asked;
}

/** `smithable new --from-draft <dir>`: build what `smithable content` drafted, as `new` would. */
export async function buildDraft(
  dir: string,
  io: Io,
  options: {
    installed?: boolean;
    /** The app's name and an administrator, typed again by the owner: each as the draft has it. */
    name?: string;
    admin?: string;
  } = {},
): Promise<number> {
  const draft = readDraft(dir);
  if (typeof draft === "string") {
    io.err(`${draft}\n`);
    return 1;
  }
  const files = Object.fromEntries(
    ["smithable.yml", "smithable.auth.yml"]
      .filter((file) => existsSync(join(dir, file)))
      .map((file) => [file, readFileSync(join(dir, file), "utf8")]),
  );
  const typed = { name: options.name?.trim(), admin: options.admin?.trim() };
  if (typed.name && draftIdentities(files).name !== typed.name) {
    io.err("--name with --from-draft confirms the draft's own name: type it as app.name has it.\n");
    return 2;
  }
  if (
    typed.admin &&
    !draftIdentities(files).admins.some(
      (address) => String(address).toLowerCase() === typed.admin?.toLowerCase(),
    )
  ) {
    io.err(
      "--admin with --from-draft confirms an administrator the draft has, and changes none: type one of admins in smithable.auth.yml.\n",
    );
    return 2;
  }
  if (draft.website && draft.website.contentMode !== "full") {
    let asked: string[];
    try {
      asked = confirmIdentities(files, draft.website, typed);
    } catch {
      asked = ["What the draft keeps of its site cannot be read. Make the draft again."];
    }
    if (asked.length) {
      io.err(`${asked.join("\n")}\nNothing was built; the draft is as it was.\n`);
      return 1;
    }
  }
  // The draft waits outside the project while it is built, so the first commit never holds it
  // (a site's people map is in it), and comes back when the build fails, to try again.
  const aside = stashDraft(dir);
  let built: number;
  try {
    built = await buildAside(
      dir,
      io.err,
      (at) =>
        build(at, saidOf(io, at, dir), {
          shown: dir,
          dropMissing: draft.described && !draft.website,
          ...(draft.website ? { website: draft.website } : {}),
          sampleData: draft.sampleData,
          ...(options.installed ? { installed: true } : {}),
        }),
      Boolean(options.installed),
    );
  } catch (error) {
    aside.restore();
    throw error;
  }
  if (built === 0) aside.drop();
  else aside.restore();
  return built;
}

/**
 * The site's own colours, fonts, type scale, spacing and section looks by rule
 * (from-website-looks.md §2.1 to §2.3, §2.7) in place of the draft's. Returns how to put the draft's back; undefined when nothing was changed.
 */
async function themeFromSite(dir: string, look: PageLook): Promise<(() => void) | undefined> {
  const { ir, themes } = loadSpec(dir, { out: () => {}, err: () => {} });
  if (!ir) return undefined;
  const read = (file: string) =>
    existsSync(join(dir, file)) ? readFileSync(join(dir, file), "utf8") : undefined;
  const files = Object.fromEntries(
    ["smithable.yml", "smithable.auth.yml", "smithable.content.yml", "smithable.ux.yml"].flatMap(
      (file) => {
        const text = read(file);
        return text === undefined ? [] : [[file, text]];
      },
    ),
  );
  const { siteSections, siteTheme } = await import("./look-rules.js");
  const made = siteTheme(look, files, ir, themes);
  if (!made?.ok || !made.files.ux) return undefined;
  const own = made.added.flatMap((file) => parseTheme(file).theme ?? []);
  const ux = siteSections(
    look,
    { ...made.files, ux: made.files.ux, themes: [...(themes ?? []), ...own] },
    ir,
  );
  const changes = [{ path: "smithable.ux.yml", text: ux }, ...made.added];
  const before = changes.map(({ path }) => ({ path: join(dir, path), data: read(path) ?? null }));
  changeTree(changes.map(({ path, text }) => ({ path: join(dir, path), data: text })));
  return () => changeTree(before);
}

/**
 * `smithable clarify "<description>"`: the questions before a draft and the starter chosen, for
 * a program (--json) or a person. A model that fails or is missing means no questions, so a
 * caller never has to tell a failure from a description that says enough.
 */
export async function clarify(
  io: Io,
  description: string,
  json: boolean,
  dir: string,
): Promise<number> {
  // A starter's own description asks nothing; a small edit of it only our own question. Neither
  // needs a model.
  const known = knownStart(description);
  const asked = known
    ? { starter: known.name, questions: [], usage: [] }
    : await clarifyProject({
        description,
        starters: starterSummaries(),
        providers: providersFor(process.env, dir),
        askIn: askIn(description),
      }).catch(() => ({ questions: [], usage: [] }) as Awaited<ReturnType<typeof clarifyProject>>);
  if (asked.paused) {
    if (json) io.out(`${JSON.stringify({ questions: [], paused: asked.paused })}\n`);
    else io.err(`${pausedText(asked.paused, { firstBuild: true })}\n`);
    return 1;
  }
  // Our own question too, as Studio and the terminal ask it: only its yes shows visitors records.
  const questions =
    known?.edit.kind === "same"
      ? []
      : withVisitors(
          known ? [] : withLanguage(asked.questions, description),
          asked.starter ?? pickedStarter(description),
        );
  const result = {
    ...(asked.starter ? { starter: asked.starter } : {}),
    questions,
  };
  if (json) io.out(`${JSON.stringify(result)}\n`);
  else {
    io.out(`Starter: ${asked.starter ?? `${pickedStarter(description)} (the closest by words)`}\n`);
    io.out(
      questions.length
        ? questions
            .map(
              (q, i) =>
                `${i + 1}. ${q.question}${q.options.length ? ` (${q.options.join(" / ")})` : ""}\n`,
            )
            .join("")
        : asked.failure
          ? `No questions: ${asked.failure}\n`
          : "No questions: the description says enough.\n",
    );
  }
  return 0;
}

/**
 * The questions with our own on what visitors see, the only one that lets them see records
 * (T4951): asked wherever the starter picked shows some, whatever the description says of it, as a
 * reading can be wrong and the answer wins over it (T4980).
 */
function withVisitors<Q extends { question: string; options: string[] }>(
  questions: Q[],
  picked: string,
) {
  const ours = visitorsQuestion();
  return !publicRecords(picked).length || questions.some((q) => q.question === ours.question)
    ? questions
    : [...questions, ours];
}

/**
 * What `--answers` holds: each question with its answer, as a JSON list of `{ question, answer }`
 * (T4967), or the answers alone, "a; b; c", numbered since their questions are not known here.
 */
function answersGiven(answers: string): { question: string; answer: string }[] {
  const pairs = answers.trimStart().startsWith("[") ? answerPairs(answers) : undefined;
  return (
    pairs ??
    answers.split(";").map((answer, i) => ({ question: `(${i + 1})`, answer: answer.trim() }))
  );
}

/** The JSON form; undefined for anything else, so that words that only look like it stay words. */
function answerPairs(text: string): { question: string; answer: string }[] | undefined {
  try {
    const list: unknown = JSON.parse(text);
    if (!Array.isArray(list)) return undefined;
    const pairs = list.flatMap((entry) =>
      typeof entry?.question === "string" && typeof entry?.answer === "string"
        ? [{ question: entry.question, answer: entry.answer.trim() }]
        : [],
    );
    return pairs.length === list.length ? pairs : undefined;
  } catch {
    return undefined;
  }
}

/** A description with `--answers` folded in, each answer with its question where that is given. */
export function answeredWith(description: string, answers = ""): string {
  return describedWith(description, answersGiven(answers));
}

/** What a build made aside says, naming its files where the person will find them. */
export const saidOf = (io: Io, at: string, dir: string): Io => ({
  out: (text) => io.out(text.split(at).join(dir)),
  err: (text) => io.err(text.split(at).join(dir)),
});

/** The kind of app the description says it is, else the closest starter. */
function pickedStarter(description: string): string {
  const reading = readDescription(description);
  return reading.read && reading.kind && OFFERED_STARTERS[reading.kind]
    ? reading.kind
    : closestStarter(ownWords(description), OFFERED_STARTERS);
}

/**
 * The starter a description is made from when none is named, and never one that makes public
 * what it does not say is public (starterFor).
 */
export function describedStarter(description: string): string {
  return starterFor(description, pickedStarter(description)).name;
}

/**
 * What a description leaves open before a draft, and the starter that is its example
 * (docs/design/while-it-is-made.md). Read without a model where that can be done: a starter's
 * own description asks nothing; when the reader is sure of the kind of app it asks only who
 * signs in and what visitors see, where the description does not say. Otherwise the model
 * picks the starter and asks, as `clarify` does.
 */
export async function openQuestions(
  description: string,
  /** Where a local model's call is, while it reads the description (T2913). */
  tell: ((progress?: ModelProgress) => void) | undefined,
  dir: string,
): Promise<{
  starter?: string;
  /** The starter before the description's reading weighed it: what the answers go by (T4980). */
  picked?: string;
  /** Said with the starter when anyone can read its records without signing in (T767). */
  note?: string;
  questions: { about?: string; question: string; options: string[] }[];
  /** The forms the description names are the team's own to send, as the model read it. */
  teamSendsForm?: true;
  paused?: Paused;
  /** Whether a model was asked: its call takes a few seconds. */
  asked: boolean;
}> {
  const known = knownStart(description);
  if (known) {
    // Its own description is the starter as it is; an edited one opens nothing by its words.
    const note = publicNote(known.name, known.edit.kind === "same" ? undefined : description);
    const questions = known.edit.kind === "same" ? [] : withVisitors([], known.name);
    return {
      starter: known.name,
      picked: known.name,
      ...(note ? { note } : {}),
      questions,
      asked: false,
    };
  }
  const reading = readDescription(description);
  if (reading.read && reading.kind && OFFERED_STARTERS[reading.kind]) {
    const chosen = starterFor(description, reading.kind);
    return {
      starter: chosen.name,
      picked: reading.kind,
      ...(chosen.note ? { note: chosen.note } : {}),
      questions: withVisitors(reading.questions, reading.kind),
      asked: false,
    };
  }
  const answer = await clarifyProject({
    description,
    starters: starterSummaries(),
    providers: withProgress(
      providersFor(process.env, dir),
      { out: () => {}, err: () => {} },
      { tell },
    ),
    askIn: askIn(description),
  }).catch(() => ({ questions: [], usage: [] }) as Awaited<ReturnType<typeof clarifyProject>>);
  if (answer.paused) return { asked: true, questions: [], paused: answer.paused };
  const chosen = answer.starter ? starterFor(description, answer.starter) : undefined;
  return {
    ...(chosen ? { starter: chosen.name, ...(chosen.note ? { note: chosen.note } : {}) } : {}),
    ...(answer.starter ? { picked: answer.starter } : {}),
    ...(answer.teamSendsForm ? { teamSendsForm: true as const } : {}),
    questions: withVisitors(
      withLanguage(answer.questions, description),
      answer.starter ?? pickedStarter(description),
    ),
    asked: true,
  };
}
