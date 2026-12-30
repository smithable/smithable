import { generate } from "./generate.js";
import { ensureRepository } from "./git.js";
import { exec, type Io, tool } from "./io.js";
import { dropMissingPictures } from "./pictures.js";
import { assetReview } from "./website-assets.js";
import {
  replaceWebsitePersonalArtifacts,
  type WebsiteContext,
  WebsiteStop,
} from "./website-generation.js";

/** Said when a build stops: nothing of the person's was touched. */
export const STOPPED_UNCHANGED =
  "The folder is as it was before the build: it worked in a folder of its own, now removed.";
/** Said when a stop came during the final pass, which is short and always runs to its end. */
export const STOPPED_AFTER_PASS =
  "The stop came while the build moved its files in; that step ran to its end, so the app is complete.";

export const KEPT_THEME =
  "The site's colours and type could not be applied. Kept the draft theme.\n";

export async function build(
  dir: string,
  io: Io,
  options: {
    /** The project folder as the person knows it; `dir` is where the build works (buildAside). */
    shown: string;
    dropMissing: boolean;
    sampleData: boolean;
    website?: WebsiteContext;
    installed?: boolean;
    onStage?: (stage: "preparing" | "drafting" | "building") => void;
    onWebsite?: (summary: { assetManifestDigest?: string }) => void;
    /** Changes the theme once the app's packages (its Playwright) are in; returns its undo. */
    dress?: () => Promise<(() => void) | undefined>;
  },
): Promise<number> {
  const { website, sampleData } = options;
  if (options.dropMissing) dropMissingPictures(dir, io);
  options.onStage?.("building");
  const code = await generate(dir, io, {
    tools: true,
    force: false,
    ...(options.installed ? { installed: true } : {}),
  });
  if (code !== 0) return code;
  const undress = await options.dress?.();
  if (undress) {
    const again = () => generate(dir, io, { tools: true, force: false, onlyChanged: true });
    if ((await again()) !== 0) {
      undress();
      io.out(KEPT_THEME);
      const kept = await again();
      if (kept !== 0) return kept;
    }
  }
  if (website) {
    try {
      replaceWebsitePersonalArtifacts(dir, website, true);
    } catch (error) {
      // Stopped on the source's details (T2561): buildAside removes everything it made.
      // Any other failure may quote a file or a path: only the check's own words are said.
      const why =
        error instanceof WebsiteStop
          ? error.message
          : "The final check of the website's files could not run; generation stopped.";
      io.err(`${why}\n${STOPPED_UNCHANGED}\n`);
      return 1;
    }
    const review = assetReview(dir);
    if (review.diagnostics.length) {
      io.err(`${review.diagnostics.join("\n")}\n`);
      return 1;
    }
    options.onWebsite?.({ assetManifestDigest: review.manifestDigest });
  }
  if (sampleData && exec(...tool(dir, "tsx", ["src/db/seed.ts"]), dir) !== 0)
    io.err("Could not add sample data; the app works without it.\n");
  // History from the moment the project is made (B 79, cloud #348): a project published before
  // any change has a commit to check out and to name its engine by. Changes, undo and the change
  // numbers read this commit as the start, not a change.
  // The folder is new and the app's own, so a history that cannot start takes nothing else's.
  if (ensureRepository(dir)) io.err("The app is made, but Git could not start its history.\n");
  io.out(
    `\nCreated ${options.shown}. Open it in Studio, to see it and change it:\n\n  cd ${options.shown}\n  smithable studio\n\nor only run the app with smithable run.\n`,
  );
  return 0;
}
