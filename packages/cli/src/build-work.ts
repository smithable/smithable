// "Build the rest" of an honest plan (docs/design/honest-plan.md §3): the steps that add its places
// and the code of each, written in one copy and made one change, or none.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { type BuildSteps, buildOf, type Work } from "@smithable/ai";
import { builtText, type Estimate, estimateFor, estimateText } from "./build-estimate.js";
import {
  type Built,
  type Coder,
  codePart,
  coderFromEnv,
  coderRefusal,
  runCoderLocked,
} from "./code.js";
import { generate } from "./generate.js";
import type { Io } from "./io.js";
import { SPEC_FILES } from "./managed.js";
import { projectFiles } from "./op-files.js";
import { loadPlugins } from "./plugins.js";
import { projectCommand } from "./project-command.js";
import { projectRevision } from "./project-revision.js";
import { runtimeContinues, type UpdateFirst } from "./runtime-preflight.js";
import { changeTree, type TreeChange } from "./tree-files.js";

/** Whether custom code can be written here: a coder is set up, and the AI policy lets it run. */
export const canBuild = (coder = coderFromEnv(), dir: string) =>
  coderRefusal(coder, dir) === undefined;

/** What building a plan's work would do in the app as it is now; undefined when it cannot be offered. */
function stepsOf(dir: string, work: readonly Work[], request: string): BuildSteps | undefined {
  return buildOf(projectFiles(dir, loadPlugins(dir)), work, request);
}

/** What a plan says beside its Build button. */
export interface BuildOffer {
  /** The steps that add the places, in words; the code itself is in the plan's work. */
  adds: string[];
  note?: string;
  estimate: string;
}

export function buildOffer(
  dir: string,
  work: readonly Work[],
  request: string,
  coder = coderFromEnv(),
): BuildOffer | undefined {
  const build = work.length && canBuild(coder, dir) ? stepsOf(dir, work, request) : undefined;
  if (!build) return undefined;
  return {
    adds: build.operations.map(({ description }) => description),
    ...(build.note ? { note: build.note } : {}),
    estimate: estimateText(
      estimateFor(
        dir,
        build.places.map(({ at }) => at),
      ),
    ),
  };
}

/** The files the steps change, as writes in `dir`. */
const specChanges = (
  dir: string,
  before: ReturnType<typeof projectFiles>,
  after: BuildSteps["files"],
): TreeChange[] =>
  (Object.keys(SPEC_FILES) as (keyof typeof SPEC_FILES)[]).flatMap((key) => {
    const data = after[key];
    return data === undefined || data === before[key]
      ? []
      : [{ path: join(dir, SPEC_FILES[key]), data }];
  });

/**
 * Builds a plan's work: the steps and the code of every place in the coder's one copy, then, when
 * all of it is written, in the app, where the type check and the tests decide. One commit, which one
 * undo takes back; anything that fails leaves the app as it was.
 */
export function buildRest(
  dir: string,
  io: Io,
  request: string,
  work: readonly Work[],
  /** The app the person said yes to: one that has changed since is not built on. */
  base: string,
  {
    coder = coderFromEnv(),
    onBuilt,
    update = {},
  }: {
    coder?: Coder | undefined;
    /** Told in words what it took, beside what was said before it. */
    onBuilt?: (took: string) => void;
    update?: UpdateFirst;
  } = {},
): Promise<number> {
  return projectCommand(dir, io, async (root) => {
    // The update a build made before it stopped leaves the app the plan was made for.
    if (projectRevision(root) !== base && !runtimeContinues(root, base)) {
      io.err(
        "The app changed since this plan was made. Ask again, for a plan of the app as it is.\n",
      );
      return 1;
    }
    const build = stepsOf(root, work, request);
    if (!build) {
      io.err("I don't know a way to build that in this app as it is.\n");
      return 1;
    }
    const before = projectFiles(root, loadPlugins(root));
    const places = build.places.map(({ at }) => at);
    const estimate: Estimate | undefined = estimateFor(root, places);
    let built: Built | undefined;
    // Only a failure is said: what generating prints is about files the person has not seen.
    let said = "";
    const quiet = {
      out: () => {},
      err: (line: string) => {
        said += line;
      },
    };
    const generated = (at: string, writes?: Parameters<typeof generate>[2]["writes"]) =>
      generate(at, quiet, {
        // An app whose packages are not installed has no tools to run.
        tools: existsSync(join(at, "node_modules")),
        onlyChanged: true,
        force: false,
        ...(writes ? { writes } : {}),
      });
    const steps = build.operations.length > 0;
    const code = await runCoderLocked(root, io, coder, {
      parts: build.places.map(({ at, does }) => (draft) => {
        said = "";
        const part = codePart(draft, quiet, at, `${does} It is a part of this request: ${request}`);
        if (!part?.file)
          throw new Error(said.trim() || `there is nowhere to write the code of ${at}`);
        return part;
      }),
      area: "src/custom",
      request,
      subject: `Build ${places.map((at) => at.replace(":", " ")).join(" and ")} as custom code`,
      places,
      ...(steps
        ? {
            update,
            prepare: async (draft: string) => {
              changeTree(specChanges(draft, before, build.files));
              if ((await generated(draft)) !== 0)
                throw new Error(`the app could not be generated with the new places.\n${said}`);
            },
            after: async (at, writes, io) => {
              writes.change(specChanges(at, before, build.files));
              said = "";
              const status = await generated(at, writes);
              if (status !== 0) io.err(said);
              return status;
            },
          }
        : {}),
      onBuilt: (took) => {
        built = took;
      },
    });
    if (built) {
      const took = builtText(built, estimate);
      io.out(`${took}\n`);
      onBuilt?.(took);
    }
    return code;
  });
}
