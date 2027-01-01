import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { STARTER_TEXTS } from "@smithable/ai";
import {
  DEPTHS,
  type Depth,
  findOperation,
  type OperationResult,
  operationsFor,
  SPEC_VERSION,
  THEME_AREAS,
  type ThemeArea,
} from "@smithable/core";
import { android } from "./android.js";
import { ask, goBackAtStart, goBackFirst } from "./ask.js";
import { backup, restore } from "./backup.js";
import { backupMisuse, namesIn, restoreMisuse } from "./backup-options.js";
import { build } from "./build.js";
import { card } from "./card.js";
import { writeCode } from "./code.js";
import { complete, script } from "./completion.js";
import { restyleDraft } from "./content-draft.js";
import { context } from "./context.js";
import { customize } from "./customize.js";
import { deploy } from "./deploy.js";
import { detach } from "./detach.js";
import { runDev } from "./dev.js";
import { affectedCommand, fixesCommand } from "./fixes.js";
import { generateProject } from "./generate.js";
import { gitUnusable, uncommittedRefusal } from "./git.js";
import {
  COMMANDS,
  commandHelp,
  folderWord,
  help,
  OPTIONS,
  operationHelp,
  optionNotTaken,
  seeHelp,
  strayThemeWord,
  unknownCommand,
  unknownOperation,
  unknownOption,
  unknownThemeCommand,
} from "./help.js";
import { hostedLevel } from "./hosted-level.js";
import { inspect, test } from "./inspect.js";
import { type Io, keepStdoutForProtocol, processIo } from "./io.js";
import { checkKept } from "./kept-run.js";
import { mediaInUseCommand } from "./media-cache.js";
import { noProject } from "./needs-project.js";
import { op } from "./op.js";
import { own } from "./own.js";
import { ownCode, ownCodeText } from "./own-code.js";
import { backupContinuous, restoreAt } from "./pitr.js";
import { loadPlugins } from "./plugins.js";
import { preview } from "./preview.js";
import { PolicyError } from "./project-policy.js";
import { projectRevision } from "./project-revision.js";
import { redo } from "./redo.js";
import { releaseDeletes } from "./release-review.js";
import { report } from "./report.js";
import { restore as applyVersion } from "./restore.js";
import { capabilityFault, holdSecrets, holdSecretsFromJson, projectUser } from "./secrets.js";
import { type Level, security, updateSecurity } from "./security.js";
import { sweepSavedAnswers } from "./stale-work.js";
import { staticPages } from "./static.js";
import { styleRules } from "./style-rules.js";
import { teach } from "./teach.js";
import { themes } from "./themes.js";
import { timers } from "./timers.js";
import { translate } from "./translate.js";
import { undoChange, undoLatest, undoNumbers } from "./undo.js";
import { upgrade } from "./upgrade.js";
import { validate } from "./validate.js";
import { notPassedLines, verify, type Where } from "./verify.js";
import { VERSION } from "./version.js";
import { approveAssetReviewCommand, readWebsiteAssetReviewCommand } from "./website-assets.js";
import { installWebsiteInputCommand } from "./website-input.js";

export { type ScenarioControls, sampleRunner } from "./sample-run.js";
export {
  captureScenario,
  projectScenarioContext,
  readScenario,
  type SampleScenario,
  type ScenarioContext,
  writeScenario,
} from "./sample-scenario.js";
export { VERSION } from "./version.js";

export async function run(argv: string[], io: Io = processIo): Promise<number> {
  try {
    return await commandLine(argv, io);
  } catch (error) {
    if (!(error instanceof PolicyError)) throw error;
    io.err(`${error.message}\n`);
    return 1;
  }
}

async function commandLine(argv: string[], io: Io): Promise<number> {
  // Studio's token and the model key leave the environment before anything runs (secrets.ts).
  holdSecrets();
  // Or they come on standard input, never in the environment (a hosted workspace's start).
  // Not while a shell completes a line that holds the option: nothing comes, and it would wait.
  const fromStdin = argv[0] === "__complete" ? -1 : argv.indexOf("--secrets-stdin");
  if (fromStdin >= 0) argv = argv.filter((_, i) => i !== fromStdin);
  // Children may run under a configured uid (secrets.ts childOptions). A process given one must
  // hold exactly what starts and stops them as that user and pass nothing on, or it does not run:
  // a capability left inheritable or ambient would outlive a child's exec.
  try {
    if (projectUser()) {
      let status = "";
      try {
        status = readFileSync("/proc/self/status", "utf8");
      } catch {}
      const fault = capabilityFault(status);
      if (fault) {
        io.err(
          `Given a project uid, this process must hold exactly KILL, SETGID and SETUID and pass none on: ${fault}.\n`,
        );
        return 1;
      }
    }
  } catch (error) {
    io.err(`${(error as Error).message}\n`);
    return 2;
  }
  // The shells' completion asks here; the words may hold options this parser does not know.
  if (argv[0] === "__complete") {
    // `__complete -- <words> -- <current>`: the current word is the last, and may be "--" itself.
    // A shell that leaves an empty one out ends with the separator.
    const at = argv.length > 3 && argv.at(-2) === "--" ? argv.length - 2 : argv.lastIndexOf("--");
    const words = argv.slice(2, at);
    io.out(
      complete(words, argv[at + 1] ?? "", process.cwd())
        .map((c) => `${c}\n`)
        .join(""),
    );
    return 0;
  }
  // `help` and `help <command>` are --help, asked as a word.
  // In front, where no "--" after it can turn it into a word and run the command.
  if (argv[0] === "help") argv = ["--help", ...argv.slice(argv[1] === "help" ? 2 : 1)];
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch (error) {
    const command = parseArgs({ ...CONFIG, args: argv, strict: false }).positionals[0];
    const message = (error as Error).message;
    const option = /^Unknown option '(-[^']+)'/.exec(message)?.[1];
    io.err(
      command !== undefined && !COMMANDS.some((c) => c.name === command)
        ? unknownCommand(command)
        : option
          ? unknownOption(option, command)
          : `${message}\n${seeHelp(command)}`,
    );
    return 2;
  }
  const { values, positionals } = parsed;
  // Expired saved answers of a stopped website build go at any command. A retry sweeps itself,
  // after telling its own expired run apart from none.
  if (values["retry-saved"] !== true) sweepSavedAnswers();
  if (values.version) {
    io.out(`smithable ${VERSION} (spec ${SPEC_VERSION})\n`);
    return 0;
  }
  const [command, ...args] = positionals;
  if (command === undefined) {
    io.out(help());
    return 0;
  }
  const about = commandHelp(command);
  if (about === undefined) {
    io.err(unknownCommand(command));
    return 2;
  }
  const folder = folderWord(command, args, values);
  const dir = values.dir ?? folder ?? (command === "clarify" ? process.cwd() : ".");
  if (values.help) {
    // An operation's help comes from its schema; a command's from the command table.
    if (command === "op" && args[0]) {
      let plugins: ReturnType<typeof loadPlugins> = [];
      try {
        plugins = loadPlugins(dir);
      } catch {}
      const operation = findOperation(args[0], plugins);
      if (!operation) {
        io.err(unknownOperation(args[0], operationsFor(plugins)));
        return 2;
      }
      io.out(operationHelp(operation));
      return 0;
    }
    io.out(about);
    return 0;
  }
  // Before anything is read or written: an option the command would drop stops it.
  const stray =
    optionNotTaken(command, args, {
      ...values,
      ...(fromStdin >= 0 ? { "secrets-stdin": true } : {}),
    }) ??
    (values.dir === undefined || folder === undefined
      ? undefined
      : `${command} takes one folder: ${folder} or --dir ${values.dir}.\n${seeHelp(command)}`);
  if (stray) {
    io.err(stray);
    return 2;
  }
  if (fromStdin >= 0)
    try {
      holdSecretsFromJson(readFileSync(0, "utf8"));
    } catch (error) {
      io.err(`${(error as Error).message}\n`);
      return 2;
    }
  // Before anything is read or written: a folder that is no project is left as it is.
  const missing = noProject(command, args, values, dir);
  if (missing) {
    io.err(missing);
    return 1;
  }
  if (command === "completion") {
    const text = script(args[0] ?? "");
    if (text === undefined) {
      io.err("completion takes the shell: smithable completion bash|zsh|fish\n");
      return 2;
    }
    io.out(text);
    return 0;
  }
  // Records from a CSV file (A 238): the importRecords operation, as one would say it.
  if (command === "import") {
    const { model, file, rest } = importWords(argv);
    if (!model || !file) {
      io.err(
        "import takes the kind of record and the file: smithable import Customer data/customers.csv\n",
      );
      return 2;
    }
    return op(dir, io, "importRecords", [model, "--from", file, ...rest], {
      yes: values.yes === true,
      verify: "change",
    });
  }
  if (command === "op") {
    const depth = values.verify ?? "change";
    if (!(DEPTHS as readonly string[]).includes(depth)) {
      io.err("--verify is change, tests or browser.\n");
      return 2;
    }
    // With --json, stdout carries the result alone; what the change says goes to stderr.
    const json = values.json === true;
    if (json) keepStdoutForProtocol();
    let applied: OperationResult | undefined;
    // What a change said before it had a result (an unknown operation, uncommitted edits).
    const said: string[] = [];
    const code = await op(
      dir,
      json
        ? {
            out: io.err,
            err: (text) => {
              said.push(text);
              io.err(text);
            },
          }
        : io,
      args[0],
      operationWords(argv).slice(1),
      {
        yes: values.yes === true,
        ...(values.setup ? { setup: true } : {}),
        verify: depth as Depth,
        onResult: (r) => {
          applied = r;
        },
      },
    );
    const v = applied?.ok ? applied.verification : undefined;
    const status = v?.checks.some((c) => c.id === "tests" && c.state === "failed") ? 1 : code;
    // The operation's result without the project's files, its verification on it (§3).
    if (json) {
      const {
        files: _files,
        added: _added,
        removed: _removed,
        ...shown
      } = (applied ?? {
        ok: false,
        message: said.join("").trim(),
        diagnostics: [],
      }) as Partial<Extract<OperationResult, { ok: true }>>;
      io.out(`${JSON.stringify(shown, null, 2)}\n`);
      return status;
    }
    // Without --json, a line per check that did not pass (change-verified.md §5.1), also when
    // the change was rolled back (a refusal has said its diagnostics already).
    if (v && (v.revision || v.checks.some((c) => c.state === "failed"))) io.out(notPassedLines(v));
    if (v?.revision) for (const consequence of v.consequences) io.out(`${consequence.says}\n`);
    return status;
  }
  if (command === "verify") {
    if (values.json === true) keepStdoutForProtocol();
    if (values.kept) {
      if (values.where && !["local", "studio", "hosted"].includes(values.where)) {
        io.err("--where is local, studio or hosted.\n");
        return 2;
      }
      // Asked for by a person with edits not committed, nothing runs: verify says why.
      if (values.revision || !uncommittedRefusal(dir, ""))
        await checkKept(dir, values.where as Where | undefined, { revision: values.revision });
      // Asked for one revision (after a change): its result is kept, and nothing is printed.
      if (values.revision) {
        const why = gitUnusable(dir);
        if (why) io.err(why);
        return why ? 1 : 0;
      }
      return verify(dir, io, {
        json: values.json === true,
        ...(values.where ? { where: values.where as Where } : {}),
      });
    }
    return verify(dir, io, {
      ...(values.depth ? { depth: values.depth } : {}),
      ...(values.record ? { record: values.record } : {}),
      ...(values.out ? { out: values.out } : {}),
      json: values.json === true,
    });
  }
  if (command === "affected") return affectedCommand(dir, io, args[0], values.json === true);
  if (command === "release-deletes")
    return releaseDeletes(dir, io, values.from, values.json === true);
  if (command === "fixes") return fixesCommand(io, values.json === true);
  if (command === "undo") {
    if (args[0] && values.change) {
      io.err("undo takes a change's number or --change <id>, not both.\n");
      return 2;
    }
    return args[0]
      ? undoNumbers(dir, io, args[0], {
          check: values.check === true,
          yes: values.yes === true,
        })
      : values.change
        ? undoChange(dir, io, values.change, {
            check: values.check === true,
            yes: values.yes === true,
          })
        : undoLatest(dir, io, {
            check: values.check === true,
            yes: values.yes === true,
          });
  }
  if (command === "redo")
    return redo(dir, io, {
      yes: values.yes === true,
      ...(values.plan !== undefined ? { plan: values.plan } : {}),
    });
  if (command === "apply-version") {
    if (!args[0]) {
      io.err(
        "Name the version to apply: smithable apply-version <change> (a number or an id from the history).\n",
      );
      return 1;
    }
    return applyVersion(dir, io, args[0], {
      check: values.check === true,
      yes: values.yes === true,
      ...(values.plan !== undefined ? { plan: values.plan } : {}),
    });
  }
  if (command === "report")
    return report(dir, io, {
      send: values.send === true,
      never: values.never === true,
      ask: values.ask === true,
    });
  if (command === "teach") {
    const back = await goBackFirst(dir, io, { yes: values.yes === true });
    return back === true ? teach(dir, io, args[0]) : back;
  }
  if (command === "code") {
    const back = await goBackFirst(dir, io, { yes: values.yes === true });
    if (back !== true) return back;
    return writeCode(dir, io, args[0] ?? "", args.slice(1).join(" "));
  }
  if (command === "ask")
    return ask(dir, io, args.join(" ") || undefined, {
      yes: values.yes === true,
      part: values.part === true,
      build: values.build === true,
    });
  if (command === "translate") return translate(dir, io, args[0], { yes: values.yes === true });
  if (command === "timers") return timers(dir, io, args, values.at);
  if (command === "inspect") return inspect(dir, io, args[0], values.json === true);
  if (command === "own" && values.list === true) {
    io.out(ownCodeText(ownCode(dir)));
    return 0;
  }
  if (command === "own")
    return own(dir, io, args[0], {
      back: values.back === true,
      yes: values.yes === true,
    });
  if (command === "customize")
    return customize(dir, io, args[0], undefined, undefined, {
      yes: values.yes === true,
    });
  if (command === "style")
    return styleRules(dir, io, args, {
      ...(values.yes ? { yes: true } : {}),
      ...(values.hash !== undefined ? { hash: values.hash } : {}),
      ...(values.revision !== undefined ? { revision: values.revision } : {}),
      ...(values.words !== undefined ? { words: values.words } : {}),
      ...(values.ai !== undefined ? { ai: values.ai } : {}),
    });
  if (command === "media") {
    if (args[0] === "in-use") return mediaInUseCommand(dir, io);
    io.err("media takes in-use: smithable media in-use --json [<dir>]\n");
    return 2;
  }
  if (command === "themes") return themes(dir, io);
  if (command === "theme" && args[0] === "revision") {
    io.out(`${projectRevision(dir)}\n`);
    return 0;
  }
  if (command === "theme" && args[0] === "lab") {
    // The app it shows runs on the port after its own.
    const port = portOf(values.port, 4330, io, 65534);
    if (port === undefined) return 2;
    return (await import("./theme-lab.js")).themeLab(io, port, {
      ...(values.project ? { project: values.project } : {}),
      ...(values.app ? { app: values.app } : {}),
      ...(values.starter ? { starter: values.starter } : {}),
    });
  }
  if (command === "theme") {
    if (args[0] && strayThemeWord(args[0], values.from)) {
      io.err(unknownThemeCommand(args[0]));
      return 2;
    }
    if (!values.from) {
      io.err(
        "theme needs a site to read, like: smithable theme --from https://example.com (or smithable theme lab, to try themes).\n",
      );
      return 2;
    }
    return (await import("./theme-from.js")).themeFrom(dir, io, values.from, {
      ...(values.name ? { name: values.name } : {}),
      use: values.use === true,
    });
  }
  if (command === "context")
    return context(dir, io, args.join(" ") || undefined, {
      implementation: values.implementation === true,
      json: values.json === true,
    });
  // content alone takes two: the description, then the directory.
  if (args.length > (command === "content" ? 2 : 1)) {
    io.err(
      `${command === "content" ? "content takes a description and a directory" : `${command} takes at most one path`}.\n${seeHelp(command)}`,
    );
    return 2;
  }
  switch (command) {
    case "validate":
      return validate(
        dir,
        io,
        values.plugin ? [values.plugin] : [],
        values.json === true,
        values.explain === true,
        values.write === true,
      );
    case "generate": {
      const back = await goBackAtStart(dir, io, { yes: values.yes === true });
      if (back !== true) return back;
      return generateProject(dir, io, { tools: true, force: values.force === true });
    }
    case "card":
      return card(dir, io, {
        ...(values.format ? { format: values.format } : {}),
        ...(values.language ? { language: values.language } : {}),
        ...(values.out ? { out: values.out } : {}),
      });
    case "read-page":
      return (await import("./from-page.js")).readPageCommand(
        args[0],
        values.url,
        io,
        false,
        values.facts === true,
        values.bundle === true,
      );
    case "website-input":
      // The service passes the job's mode, which it set after its admission checks (T1884).
      if (
        values.content !== undefined &&
        values.content !== "sample" &&
        values.content !== "full"
      ) {
        io.err('--content must be "sample" or "full".\n');
        return 1;
      }
      return installWebsiteInputCommand(
        dir,
        values.generation ?? "",
        values.sha256 ?? "",
        io,
        process.stdin,
        {
          contentMode: (values.content as "sample" | "full" | undefined) ?? "sample",
        },
      );
    case "record-kinds":
      return (await import("./record-kinds.js")).recordKinds(dir, io);
    case "custom-code":
      return (await import("./security.js")).customCodeCommand(dir, io, {
        noPlugins: values.plugins === false,
        refusesOwn: values.own === false,
      });
    case "review-assets":
      return values.approve
        ? approveAssetReviewCommand(dir, values.approve, io)
        : readWebsiteAssetReviewCommand(dir, io);
    case "content": {
      if (values.restyle) return restyleDraft(dir, values.restyle, io);
      const { create } = await import("./new.js");
      if (values.from) {
        if (!args[0]) {
          io.err(
            "content --from <website> needs a directory, like: smithable content --from https://example.org my-app\n",
          );
          return 2;
        }
        const code = await create(dir, io, undefined, {
          from: values.from,
          stopAt: "content",
          sampleData: values["sample-data"] !== false,
          ...(values.admin ? { admin: values.admin } : {}),
          ...(values.name ? { name: values.name, nameTyped: true } : {}),
          ...(values.timezone ? { timezone: values.timezone } : {}),
          yes: values.yes === true,
        });
        return code === 0 && values.style ? restyleDraft(dir, values.style, io) : code;
      }
      if (!args[0] || !args[1]) {
        io.err(
          'content needs a description and a directory, like: smithable content "a tool library" my-app\n',
        );
        return 2;
      }
      const code = await create(dir, io, undefined, {
        describe: args[0],
        stopAt: "content",
        sampleData: values["sample-data"] !== false,
        ...(values.admin ? { admin: values.admin } : {}),
        ...(values.name ? { name: values.name, nameTyped: true } : {}),
        ...(values.timezone ? { timezone: values.timezone } : {}),
        yes: values.yes === true,
      });
      return code === 0 && values.style ? restyleDraft(dir, values.style, io) : code;
    }
    case "new": {
      if (values.content === "full" && hostedLevel()) {
        io.err(
          "Full website content on the hosted service needs the owner's recorded instruction. Use the service form when available.\n",
        );
        return 2;
      }
      if (
        values.content !== undefined &&
        (!["sample", "full"].includes(values.content) || !values.from)
      ) {
        io.err("--content needs sample or full and --from <website>.\n");
        return 2;
      }
      for (const flag of ["max-calls", "max-tokens"] as const) {
        const value = values[flag];
        if (
          value !== undefined &&
          (!values.from ||
            !/^\d+$/.test(value) ||
            !Number.isSafeInteger(Number(value)) ||
            Number(value) < 1)
        ) {
          io.err(`--${flag} needs a positive integer and --from <website>.\n`);
          return 2;
        }
      }
      if (args[0] === undefined) {
        io.err(`new needs a directory, like: smithable new my-app\n`);
        return 2;
      }
      const area = values.area as ThemeArea | undefined;
      if (area !== undefined && !(THEME_AREAS as readonly string[]).includes(area)) {
        io.err(`--area is one of ${THEME_AREAS.join(", ")}.\n`);
        return 2;
      }
      if (values.seed !== undefined && !/^\d{1,9}$/.test(values.seed)) {
        io.err("--seed needs a whole number.\n");
        return 2;
      }
      if (values["from-draft"]) {
        if (
          Object.keys(values).some((option) => !["from-draft", "name", "admin"].includes(option))
        ) {
          io.err(
            "--from-draft takes no other option than --name and --admin: the draft holds what it was made with.\n",
          );
          return 2;
        }
        return (await import("./new.js")).buildDraft(dir, io, {
          ...(values.name ? { name: values.name } : {}),
          ...(values.admin ? { admin: values.admin } : {}),
        });
      }
      const retrySaved = values["retry-saved"] === true;
      const noSavedAnswers = values["saved-answers"] === false;
      if (
        (retrySaved || noSavedAnswers) &&
        (!values.from || values.content === "full" || (retrySaved && noSavedAnswers))
      ) {
        io.err(
          "--retry-saved and --no-saved-answers go with --from <website> and sample content, one of them at a time.\n",
        );
        return 2;
      }
      if (retrySaved && hostedLevel()) {
        io.err("--retry-saved works on your own machine only.\n");
        return 2;
      }
      return (await import("./new.js")).create(dir, io, values.starter, {
        ...(retrySaved ? { retrySaved } : {}),
        ...(noSavedAnswers ? { noSavedAnswers } : {}),
        ...(values.describe ? { describe: values.describe } : {}),
        keepPreview: true,
        ...(values.answers ? { answers: values.answers } : {}),
        ...(values.from ? { from: values.from } : {}),
        ...(values.content ? { contentMode: values.content as "sample" | "full" } : {}),
        ...(values["max-calls"] ? { maxCalls: Number(values["max-calls"]) } : {}),
        ...(values["max-tokens"] ? { maxTokens: Number(values["max-tokens"]) } : {}),
        ...(values.name ? { name: values.name, nameTyped: true } : {}),
        ...(values.admin ? { admin: values.admin } : {}),
        ...(values.timezone ? { timezone: values.timezone } : {}),
        ...(area ? { area } : {}),
        ...(values.seed !== undefined ? { seed: Number(values.seed) } : {}),
        withPictures: values["with-pictures"] === true,
        noPictures: values.pictures === false,
        interpretSiteImages: values["interpret-site-images"] === true,
        yes: values.yes === true,
        sampleData: values["sample-data"] !== false,
        measureLook: true,
      });
    }
    case "clarify":
      if (!args.length) {
        io.err(
          'clarify needs a description, like: smithable clarify "a booking site for a yoga studio"\n',
        );
        return 2;
      }
      return (await import("./new.js")).clarify(io, args.join(" "), values.json === true, dir);
    case "starters": {
      // Each starter with its own description (packages/ai starter-descriptions.ts): the text a
      // start page shows for it, and that builds it without a model.
      const starters = Object.entries(STARTER_TEXTS).map(([name, { text }]) => ({
        name,
        description: text,
      }));
      io.out(
        values.json === true
          ? `${JSON.stringify(starters)}\n`
          : starters.map((s) => `${s.name}\n  ${s.description}\n`).join(""),
      );
      return 0;
    }
    case "run":
      return runDev(dir, io, values.open !== false, values.yes === true);
    case "preview": {
      const minutes = Number(values.for ?? 60);
      if (!(minutes > 0 && minutes <= 24 * 60)) {
        io.err("--for is a number of minutes (at most a day).\n");
        return 2;
      }
      const port = portOf(values.port, 3000, io);
      if (port === undefined) return 2;
      return preview(dir, io, {
        live: values.live === true,
        fast: values.fast === true,
        everything: values.everything === true,
        minutes,
        port,
        yes: values.yes === true,
      });
    }
    case "build":
      return build(dir, io);
    case "test":
      return test(dir);
    case "security": {
      const level = values.level ?? "normal";
      if (!["fast", "normal", "release"].includes(level)) {
        io.err(`--level is fast, normal or release.\n`);
        return 2;
      }
      return security(dir, io, level as Level);
    }
    case "deploy": {
      const port = portOf(values.port, 3000, io);
      if (port === undefined) return 2;
      return deploy(dir, io, {
        target: values.target ?? "docker",
        port,
        ...(values.url ? { url: values.url } : {}),
      });
    }
    case "android":
      return android(dir, io, {
        ...(values.url ? { url: values.url } : {}),
        ...(values.package ? { id: values.package } : {}),
        ...(values.fingerprint ? { fingerprints: values.fingerprint } : {}),
      });
    case "backup":
      if (refused(backupMisuse(values), io)) return 2;
      if (values.continuous && values.to)
        return backupContinuous(dir, io, {
          to: values.to,
          ...(values.data ? { data: values.data } : {}),
        });
      if (!values.to) {
        io.err("backup needs --to <folder or s3://bucket/prefix>\n");
        return 2;
      }
      return backup(dir, io, {
        to: values.to,
        ...(values.container ? { container: values.container } : {}),
        ...(values.data ? { data: values.data } : {}),
      });
    case "restore":
      if (refused(restoreMisuse(values), io)) return 2;
      if (!values.from) {
        io.err("restore needs --from <folder or s3://bucket/prefix>\n");
        return 2;
      }
      if (values.at) {
        const bringBack = namesIn(values["bring-back"]);
        const undoChanges = namesIn(values["undo-changes"]);
        return restoreAt(dir, io, {
          at: values.at,
          from: values.from,
          ...(values.data ? { data: values.data } : {}),
          ...(bringBack ? { bringBack } : {}),
          ...(undoChanges ? { undoChanges } : {}),
          ...(values.yes ? { yes: true } : {}),
        });
      }
      return restore(dir, io, {
        from: values.from,
        ...(values.backup ? { backup: values.backup } : {}),
        ...(values.container ? { container: values.container } : {}),
      });
    case "upgrade":
      return upgrade(dir, io, { yes: values.yes === true });
    case "update":
      if (values.security !== true) {
        io.err("update takes --security: smithable update --security [dir]\n");
        return 2;
      }
      return updateSecurity(dir, io, { yes: values.yes === true });
    case "detach":
      return detach(dir, io);
    case "mcp":
      return (await import("./mcp.js")).mcp(dir);
    case "static":
      return staticPages(dir, io, {
        ...(values.out ? { out: values.out } : {}),
        ...(values.as ? { as: values.as } : {}),
        ...(values.states ? { states: true } : {}),
      });
    case "studio": {
      // The app's preview runs on the port after Studio's.
      const port = portOf(values.port, 4321, io, 65534);
      if (port === undefined) return 2;
      return (await import("./studio.js")).studio(dir, io, port, {
        ...(values.host ? { host: values.host } : {}),
        ...(values["preview-url"] ? { previewUrl: values["preview-url"] } : {}),
        ...(values.home ? { home: values.home } : {}),
        ...(values.insecure ? { insecure: true } : {}),
        ...(values.replaceable ? { replaceable: true } : {}),
      });
    }
    default:
      io.err(unknownCommand(command));
      return 2;
  }
}

const CONFIG = {
  allowPositionals: true,
  // parseArgs returns the positive key with false for a negated boolean.
  allowNegative: true,
  options: OPTIONS,
} as const;

/** The port `--port` names, or the command's own without it; says so when it names none. */
function portOf(
  said: string | undefined,
  own: number,
  io: Io,
  highest = 65535,
): number | undefined {
  if (said === undefined) return own;
  const port = /^\d+$/.test(said) ? Number(said) : 0;
  if (port >= 1 && port <= highest) return port;
  io.err(`--port is a port number from 1 to ${highest}, not "${said}".\n`);
  return undefined;
}

/** Says why a command is not run as written, if it is not. */
function refused(why: string | undefined, io: Io): boolean {
  if (why) io.err(`${why}\n`);
  return why !== undefined;
}

function parse(argv: string[]) {
  // An operation's own arguments may be given by name (--output, --intent): `op` (and `import`,
  // importRecords said shortly) takes them as words, so its options are not refused here
  // (operationWords picks them out).
  const loose = parseArgs({ ...CONFIG, args: argv, strict: false });
  return (
    ["op", "import"].includes(String(loose.positionals[0]))
      ? loose
      : parseArgs({ ...CONFIG, args: argv })
  ) as ReturnType<typeof parseArgs<typeof CONFIG>>;
}

/** The words after `op`, without the options every command has. */
function operationWords(argv: string[]): string[] {
  return withoutCommon(argv.slice(argv.indexOf("op") + 1));
}

/**
 * What `import` was given: the kind of record, the file, and everything else as the operation
 * takes it. Its options may stand anywhere, also before the names (`import --dry-run Customer
 * c.csv`), so they are told from the names here, and none is dropped: the operation refuses one it
 * does not know. They go last, where one without a value cannot take a name for its value.
 */
function importWords(argv: string[]): { model?: string; file?: string; rest: string[] } {
  const words = withoutCommon(argv);
  const names: string[] = [];
  const options: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i] as string;
    if (word === "--") {
      names.push(...words.slice(i + 1));
      break;
    }
    if (!word.startsWith("--")) {
      names.push(word);
      continue;
    }
    options.push(word);
    const next = words[i + 1];
    if (next === undefined || next.startsWith("--")) continue;
    if (
      ["--map", "--from", "--text"].includes(word) ||
      (word === "--dry-run" && ["true", "false"].includes(next))
    ) {
      options.push(next);
      i++;
    }
  }
  // The first name is the command itself.
  const [, model, file, ...more] = names;
  return { model, file, rest: [...more, ...options] };
}

/** Words without the options every command has (--yes, --setup, --dir, --help); after "--" all are words. */
function withoutCommon(argv: string[]): string[] {
  const words: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i] as string;
    if (word === "--") return [...words, ...argv.slice(i)];
    if (word === "--dir" || word === "--verify") i++;
    else if (!/^(--yes|--setup|--json|--help|-h|--dir=.*|--verify=.*)$/.test(word))
      words.push(word);
  }
  return words;
}
