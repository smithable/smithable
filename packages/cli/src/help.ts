// The CLI's commands, in one table: the global help, each command's own help (`smithable
// <command> --help`), an operation's help (`smithable op <name> --help`) and the shell
// completion (completion.ts) are all rendered from it, so they cannot drift apart.
import { type AnyOperation, didYouMean, type JsonSchema } from "@smithable/core";

export interface Command {
  name: string;
  /** How it is called, after "smithable ". */
  usage: string;
  /** What it does, one or more lines. */
  text: string[];
  /** Its options, without the leading dashes, for completion and the command's help. */
  options?: string[];
  /** Options it takes and does not show: only Smithable's own programs pass them. */
  unlisted?: string[];
}

export const COMMANDS: Command[] = [
  {
    name: "new",
    usage: "new <dir>",
    text: [
      "Create a project from a starter (--starter crm|booking|invoicing|marketplace|product|records|status|api|support|kiosk|barbers|restaurant|builder|painter|business, default crm),",
      'or --describe "a booking site for a yoga studio": a model may ask up to three questions,',
      'picks the starter to adapt, drafts the app, and you confirm the result. --answers "a; b"',
      'answers the questions in order, or as a JSON list of { "question", "answer" }; --yes asks nothing and creates the app directly;',
      "if a preview asks you to run again, repeat the same command with --yes to build its saved draft.",
      "--no-sample-data starts with an empty database (no samples/ folder, nothing seeded).",
      "--from <url> reads bounded pages on one site and drafts from their facts (needs a model);",
      "--content sample uses rewritten sample copy (default); --content full keeps the site's own copy and requires --from;",
      "--max-calls N and --max-tokens N limit model attempts and measured tokens with --from;",
      "a --from build of sample content that stops keeps the model's answers for 24 hours, in your cache:",
      "--retry-saved runs the same command again from them, with no model call, and stops where one is",
      "missing; --no-saved-answers keeps none;",
      "with --from and a browser (Playwright, when installed), the site's colours, fonts and heading scale",
      "are measured and make the app's theme, and the new app is measured after the build: the sheet is in",
      "your cache, what improved or not in the project's data/.smithable/from-website.json;",
      "an answer served from the cache counts as an attempt and adds no measured tokens;",
      "--with-pictures imports authorized originals after asking; --content full keeps the site's own",
      "pictures too, under the same question, unless --no-pictures;",
      "--interpret-site-images optionally interprets image descriptions with a text model, without pixels;",
      "--name \"Pulse API Status\" names the app, over the starter's or the draft's own name",
      "--admin you@your-domain makes that address the app's administrator (default: the Git user's),",
      "--timezone Europe/Mariehamn sets its time zone (default: the starter's, else this machine's),",
      "--area trades says what kind of app it is and takes its first look (--seed 1 its other),",
      "--from-draft builds a folder smithable content drafted.",
    ],
    options: [
      "from-draft",
      "starter",
      "describe",
      "answers",
      "yes",
      "no-sample-data",
      "from",
      "content",
      "max-calls",
      "max-tokens",
      "retry-saved",
      "no-saved-answers",
      "with-pictures",
      "no-pictures",
      "interpret-site-images",
      "admin",
      "name",
      "timezone",
      "area",
      "seed",
    ],
    // The model key for a hosted workspace's first project, never in its environment.
    unlisted: ["secrets-stdin"],
  },
  {
    name: "starters",
    usage: "starters",
    text: [
      "The starters, each with the description that makes it: `smithable new --describe` with",
      "that text, or a small edit of it, builds with no model (--json for programs)",
    ],
    options: ["json"],
  },
  {
    name: "clarify",
    usage: 'clarify "<description>"',
    text: [
      "The questions a model would ask about a description before drafting an app, and the",
      "starter it picks (--json for programs; with no model, or a failed answer, only the questions that need none)",
    ],
    options: ["json", "dir"],
  },
  {
    name: "content",
    usage: 'content "<description>" <dir> | content --from <url> <dir>',
    text: [
      "From a site (--from), its own hero and mark stay; the records are drafted from its description with its people replaced.",
      "Draft an app's files, sample records and library pictures, and stop before anything is built:",
      "<dir>/.smithable/content/preview.html shows each picture, why it was picked, and what nothing fitted.",
      "--style S (or later content --restyle S <dir>) puts the pictures in an image style, with no model;",
      "then smithable new --from-draft <dir> builds it, the same as smithable new would have.",
      "--yes asks nothing on the way. --name, --admin and --timezone set the app's name, its",
      "administrator and its time zone, and --no-sample-data drafts no records, as for smithable new.",
    ],
    options: ["style", "restyle", "from", "yes", "admin", "name", "timezone", "no-sample-data"],
  },
  {
    name: "studio",
    usage: "studio [dir]",
    text: [
      "Open Smithable Studio for the project: No code and Code, with the",
      "app's preview (--port, default 4321). Behind a proxy (the hosted service):",
      "--host 0.0.0.0, --preview-url (the preview's public address) and --home",
      "(a link back to the service's page for the project); with --host it needs",
      "SMITHABLE_STUDIO_TOKEN, or --insecure to run open to the network.",
      "--secrets-stdin: the token and the model key come as JSON on standard input",
      '({ "studioToken": …, "modelKey": … }) instead of the environment.',
      "--replaceable: the project may be replaced by another app, once (a hosted",
      "workspace that waits for whoever claims it); never for your own project",
    ],
    options: [
      "port",
      "host",
      "preview-url",
      "home",
      "insecure",
      "secrets-stdin",
      "replaceable",
      "dir",
    ],
  },
  {
    name: "run",
    usage: "run [dir]",
    text: [
      "Generate if needed, start the app and open it in the browser (--no-open)",
      "(--yes: an interrupted change goes back first, with records entered since)",
    ],
    options: ["no-open", "yes", "dir"],
  },
  {
    name: "preview",
    usage: "preview [dir]",
    text: [
      "Start the app with its development door open to this command; --live lets the project's",
      "sample users (samples/people.yml) use it, their moves printed (--fast: without a model;",
      "--everything: every move with the values the rules allow and forbid, to find faults;",
      "--for <minutes>, an hour unless said; --port, 3000 unless said)",
      "(--yes: an interrupted change goes back first, with records entered since)",
    ],
    options: ["live", "fast", "everything", "for", "port", "yes", "dir"],
  },
  {
    name: "op",
    usage: "op <name> …",
    text: [
      "Change the app with an operation, e.g. op addField Customer phone phone",
      '(run "smithable op" for the list, "smithable op <name> --help" for its arguments;',
      "a list is written with commas, --pages home,items, or the option given again;",
      "a word @path gives a file's text, e.g. op addTheme forest --text @forest.yml;",
      "--yes confirms changes that lose data or let visitors read more records; --setup marks a",
      "change made for the owner when a project is set up, which the history does not show and undo",
      "passes over;",
      "--verify tests also runs the app's type check and tests; --json prints the result:",
      "what the change did and which checks passed, failed or did not run)",
    ],
    options: ["yes", "setup", "verify", "json", "dir"],
  },
  {
    name: "undo",
    usage: "undo [<number> | <from>..<to> | --change <id>] [--check] [--yes]",
    text: [
      "Undo the last operation, including the dev database",
      "<number> undoes change #12 by the same rule (the newest with its records, an earlier one",
      "as a new change); 12..14 undoes each in place, newest first, stopping at a refusal",
      "--change <id> undoes that change (an id from the history) as a new change, unless a later",
      "change depends on it or edited the same part; --check previews without changing anything",
      "Undo of a change that touched no records leaves them as they are; any other stops before it",
      "loses records added since the change; --yes accepts the loss",
    ],
    options: ["change", "check", "yes", "dir"],
  },
  {
    name: "redo",
    usage: "redo [--yes --plan <digest>]",
    text: [
      "Make again the last change undone, until another change is made; one that would lose",
      "values asks again (--yes), and a version applied is planned again, asking also when it",
      "would leave people without a role; --plan <digest>, named when it asks, goes ahead only",
      "if the plan is still that one",
    ],
    options: ["yes", "plan", "dir"],
  },
  {
    name: "apply-version",
    usage: "apply-version <change> [--check] [--yes --plan <digest>]",
    text: [
      "Apply an earlier version: the app's definition as it was after that change (a number or",
      "an id from the history), as a new change; sign-in, admins and the API stay as today.",
      "--check says what it would do (access first) and changes nothing; --yes accepts values",
      "deleted or a role taken from people; --plan <digest> (named by --check) applies it only",
      "if it is still the plan that was seen",
    ],
    options: ["check", "yes", "plan", "dir"],
  },
  {
    name: "import",
    usage: "import <model> <file.csv>",
    text: [
      "Add records from a CSV file to the app's own data: the first line names the columns, matched",
      "to fields by name or label; --dry-run shows what would go in and every problem first. Keep",
      "the file in data/ or outside the project's folder, so that it never enters its history",
      '(the importRecords operation; "smithable op importRecords --help" for --map).',
      "An import only adds records and asks nothing; --yes is accepted, for scripts.",
    ],
    options: ["dry-run", "map", "yes", "dir"],
  },
  {
    name: "ask",
    usage: 'ask "<request>"',
    text: [
      "A model proposes the change in plain language; it is applied after you",
      "confirm (--yes applies it directly). When only a part of it can be done it says so;",
      "--part does that part, and --build has the coder build the rest where one is set up.",
      "Setting up models and a coder: docs/ai.md",
    ],
    options: ["yes", "part", "build", "dir"],
  },
  {
    name: "code",
    usage: 'code <concept> "<what>"',
    text: [
      "Have a model write the custom code of a query, action, custom page or the hooks,",
      'e.g. code query:churnRisk "rank by days since the last order" or code hooks',
      '"email the customer when an order ships"; only src/custom/ may change, and the',
      "type check and tests must pass",
      "(--yes: also when an interrupted change first goes back, with records entered since)",
    ],
    options: ["yes", "dir"],
  },
  {
    name: "teach",
    usage: "teach <section>",
    text: [
      "Have a model write a project plugin for a section of smithable.yml Smithable",
      "does not know (e.g. newsletter:); afterwards it is generated without AI",
      "(--yes: also when an interrupted change first goes back, with records entered since)",
    ],
    options: ["yes", "dir"],
  },
  {
    name: "customize",
    usage: "customize page:<p>",
    text: [
      "Give a page its own component in src/custom/pages/, starting from the generated",
      "one (or moving a hand edit of its route there); the route stays generated",
      "(--yes: also when an interrupted change first goes back, with records entered since)",
    ],
    options: ["yes", "dir"],
  },
  {
    name: "translate",
    usage: "translate <language>",
    text: [
      "Have a model draft the texts still empty in one of the app's other languages,",
      "e.g. translate sv after op addLanguage sv; one change, which undo takes back",
      "(--yes: also when an interrupted change first goes back, with records entered since)",
    ],
    options: ["yes", "dir"],
  },
  {
    name: "theme",
    usage: "theme --from <url> | theme lab | theme revision",
    text: [
      "A theme from a site (--from <url>): its colors, corners and font, read in a browser",
      "(needs Playwright), made readable and added as themes/<name>.yml; --name names it, --use makes it the app's.",
      "theme lab: make a theme on a real app's pages in the browser, one page at a time at the",
      "width chosen; --starter (booking) makes a preview, or --app <dir> previews an existing app.",
      "--project <dir> chooses the save destination independently; --project alone previews a starter.",
      "Save adds it through addTheme to --project, or to the current folder when it is a",
      "project; elsewhere it writes themes/<name>.yml, never over a file there; --port (4330).",
      "Save adds a new theme without selecting it; setTheme selects it. Low contrast warns; invalid data blocks saving.",
      "theme revision --dir <app> prints the working-source revision for an atomic applyTheme request.",
    ],
    options: ["from", "name", "use", "app", "project", "port", "starter", "dir"],
  },
  {
    name: "themes",
    usage: "themes [dir]",
    text: [
      "List the themes the ux file may name: the built-in ones and the project's themes/*.yml",
    ],
    options: ["dir"],
  },
  {
    name: "style",
    usage: "style add '<rule>' | style remove <id>",
    text: [
      "Write a checked style rule into the marked block of src/custom/styles.css, or take one",
      "out: the kit's hooks only, looks only, each value within its bounds; one undo each",
      "(--hash and --revision refuse a rule or an app changed since it was previewed;",
      '--words "<request>" keeps what was asked with the change, and --ai <json> records which',
      "model wrote it, for Smithable's own programs)",
      "(--yes: also when an interrupted change first goes back, with records entered since)",
    ],
    options: ["hash", "revision", "words", "ai", "yes", "dir"],
  },
  {
    name: "card",
    usage: "card [dir] [--format md|html|json] [--language <code>] [--out <file>]",
    text: [
      "Print the app card: one page that says what the app is, written from its spec files by",
      "fixed rules (what it stores, about people too, who may see or change what, what it talks",
      "to outside, what is custom, what whoever runs it is responsible for), with the project's",
      "commit and custom files; Markdown by default, --format html for one printable file,",
      "--format json for its facts; --language <code> for another of the app's languages;",
      "--out <file> writes it there",
    ],
    options: ["format", "language", "out", "dir"],
  },
  {
    name: "validate",
    usage: "validate [path]",
    text: [
      "Check smithable.yml in a directory (default: current) or a given file",
      "(--plugin <name> also loads a plugin that is not declared yet;",
      "--json prints every finding with its code, file and place, for programs;",
      "--explain says what the spec leaves to the rules: each model's title field, where its",
      "unique values are unique, what a conversation reads, and who may run each action;",
      "--write writes what the rules settled into smithable.yml, so it says it all)",
    ],
    options: ["plugin", "json", "explain", "write", "dir"],
  },
  {
    name: "affected",
    usage: "affected <fix-id> [--json] [--dir <dir>]",
    text: [
      "Say whether a fix this engine carries (fixes/<id>.yml) affects the project: yes, no,",
      "unknown, or already in when the app was generated with it, with a one-line reason, from",
      "its spec files, package.json and smithable.lock alone (--json for programs)",
    ],
    options: ["json", "dir"],
  },
  {
    name: "release-deletes",
    usage: "release-deletes --from <commit> [--json] [--dir <dir>]",
    text: [
      "Say which tables, columns and values this version deletes in an app that runs the version",
      "of the commit after --from, where it has any: the new one asks for MIGRATION_DELETES when it",
      "starts. It fails when the project does not go on from that version (--json for programs)",
    ],
    options: ["from", "json", "dir"],
  },
  {
    name: "inspect",
    usage: "inspect [c]",
    text: [
      "Show rules and their status, or one concept: its meaning, rules, files,",
      "symbols, routes, tables and tests, e.g. inspect action:mergeCustomers (--json)",
    ],
    options: ["json", "dir"],
  },
  {
    name: "context",
    usage: 'context "<req>"',
    text: [
      "The smallest context an AI model needs for a request, with its size in tokens",
      "(--implementation adds the custom code involved; --json)",
    ],
    options: ["implementation", "json", "dir"],
  },
  {
    name: "verify",
    usage:
      "verify [--depth change|tests|browser] [--json] [--record <report>] [--kept] [--out <dir>]",
    text: [
      "Say what was verified for the current revision: the checks its last change ran, and,",
      "with --depth tests, the app's type check and tests (--json for programs);",
      "--record takes a sampleusers report for this revision as the browser check; --kept tries the rules in smithable.kept.yml now,",
      "as every change does by itself; nothing is verified with uncommitted edits;",
      "--out writes the result and the test report to another folder;",
      "--where and --revision are how Smithable itself runs --kept after a change",
    ],
    options: ["depth", "json", "record", "kept", "where", "revision", "out", "dir"],
  },
  {
    name: "test",
    usage: "test [dir]",
    text: ["Run the app's tests and remember the results for rule status"],
    options: ["dir"],
  },
  {
    name: "security",
    usage: "security [dir]",
    text: [
      "Check the app: --level fast (type check, tests), normal (+ dependencies,",
      "secrets, code; the default) or release (+ the image and the running app).",
      "Uses installed scanners, or their pinned images in Docker",
    ],
    options: ["level", "dir"],
  },
  {
    name: "generate",
    usage: "generate [dir]",
    text: [
      "Regenerate the app from smithable.yml (--force overwrites hand-edited files)",
      "(--yes: an interrupted change goes back first, with records entered since)",
    ],
    options: ["force", "yes", "dir"],
  },
  {
    name: "build",
    usage: "build [dir]",
    text: ["Build the app's container image with Docker"],
    options: ["dir"],
  },
  {
    name: "static",
    usage: "static [dir]",
    text: [
      "Save the app's pages as static files, for a look at them with nothing running: each page",
      "without its scripts, the kit's CSS, its pictures and fonts, and an index page that shows",
      "them in light and dark at common widths; signed in --as a role (admin; visitor for the",
      "public pages); --states adds a list with nothing found, a form with its errors and a delete",
      "dialog; --out names the folder (data/static): a new or an empty one, or an earlier export,",
      "which is replaced. Needs Playwright, as the app's smoke test does.",
    ],
    options: ["out", "as", "states", "dir"],
  },
  {
    name: "deploy",
    usage: "deploy [dir]",
    text: [
      "Run release checks and start the app with --target docker (default) or ssh://user@host.",
      "--target compose prepares compose.yaml without running release checks and keeps an existing file.",
      "--port sets the published port when deploying or writing a new compose.yaml.",
      "--url sets the public address; with compose it goes in .env.compose.local.",
      "A version that deletes values in the app deployed before stops and says how to agree.",
    ],
    options: ["target", "port", "url", "dir"],
  },
  {
    name: "android",
    usage: "android [dir] --url <https address>",
    text: [
      "Write an Android project (android/) that opens the published app full screen in the",
      "phone's browser, at --url; --package <id> names it (else from the address). Then --fingerprint",
      "<SHA-256>[,…] writes the proof that the app and the site belong together",
    ],
    options: ["url", "package", "fingerprint", "dir"],
  },
  {
    name: "backup",
    usage: "backup [dir]",
    text: [
      "Back up the database and uploads --to a folder or s3://bucket/prefix, into <app>/<time>/ there (S3",
      "credentials in AWS_* variables); --container <name> for a deployed app,",
      "--data <dir> for a data folder other than the project's own.",
      "--continuous streams every change with Litestream (installed separately),",
      "so restore --at can reach any second of the last 30 days",
    ],
    options: ["to", "container", "continuous", "data", "dir"],
  },
  {
    name: "restore",
    usage: "restore [dir]",
    text: [
      "Restore the newest backup (or --backup <time>) --from a folder or s3://…,",
      "into the project or --container <name>: all data is replaced, and the",
      "database from before is kept beside it. With --at <time> and a continuous",
      "backup: what is new, changed and removed since; --bring-back and",
      "--undo-changes <Model,…> --yes write those records alone back (stop the app",
      "first), into the project's data or --data <dir>",
    ],
    options: [
      "from",
      "backup",
      "container",
      "at",
      "data",
      "bring-back",
      "undo-changes",
      "yes",
      "dir",
    ],
  },
  {
    name: "upgrade",
    usage: "upgrade [dir]",
    text: [
      "Move the app to this Smithable's spec version and stack profile; kept only",
      "when the type check and tests pass, and reported where custom code breaks",
      "(--yes: also when an interrupted change first goes back, with records entered since, and",
      "when a fix in it lets visitors read more records)",
    ],
    options: ["yes", "dir"],
  },
  {
    name: "update",
    usage: "update --security [dir]",
    text: [
      "Bring in this Smithable's security fixes (--security, required); kept only when the",
      "tests pass and the scans find nothing that was not there before",
      "(--yes: also when an interrupted change first goes back, with records entered since, and",
      "when a fix in it lets visitors read more records)",
    ],
    options: ["security", "yes", "dir"],
  },
  {
    name: "fixes",
    usage: "fixes [--json]",
    text: [
      "List the fixes this engine carries, each with its severity and what it affects",
      "(--json for programs)",
    ],
    options: ["json"],
  },
  {
    name: "timers",
    usage: "timers [run <name>]",
    text: [
      "List the app's timers, each in a sentence; run <name> runs one as if its time had come",
      "(--at <time> for another time than now), in the app's own code",
    ],
    options: ["at", "dir"],
  },
  {
    name: "media",
    usage: "media in-use --json [<dir>]",
    text: [
      "The stored pictures <dir>'s smithable.content.yml uses (no other file is read), with the",
      "renditions each needs,",
      'as JSON, with or without --json: [{"asset": "m_…", "variants": ["w480.webp", …]}], sorted',
    ],
    options: ["json", "dir"],
  },
  {
    name: "own",
    usage: "own <file> [--back] [--yes]  |  own --list",
    text: [
      "Take one file in src/custom/ as your own, outside what custom code may use: it may use the",
      "database directly, its access rules are yours to keep, and Smith no longer writes in it",
      "--back holds it to the list again; either is one change that undo takes back.",
      "--yes does it without asking first",
      "--list takes no file: it lists the app's own code, each file with what it is",
    ],
    options: ["back", "yes", "list", "dir"],
  },
  {
    name: "detach",
    usage: "detach [dir]",
    text: [
      "Turn the project into an ordinary one that no longer uses Smithable",
      "Local undo history and the deployment key are kept in case you take the detach back.",
    ],
    options: ["dir"],
  },
  {
    name: "mcp",
    usage: "mcp [dir]",
    text: ["Serve the project to AI agents (Claude Code, Cursor, …) over MCP on stdin/stdout"],
    options: ["dir"],
  },
  {
    name: "report",
    usage: "report [--send] [--never | --ask]",
    text: [
      "Show the report of the last failure: the operation, the error, the log and the spec",
      "files (never records, uploads or custom code); --send sends it, --never is",
      "remembered for you, --ask asks again",
    ],
    options: ["send", "never", "ask", "dir"],
  },
  {
    name: "completion",
    usage: "completion bash|zsh|fish",
    text: [
      "Print the shell's completion script for smithable: commands, options, operations",
      "and their arguments (model, field and page names from the project). E.g.",
      'eval "$(smithable completion bash)" in .bashrc',
    ],
  },
  {
    name: "read-page",
    usage: "read-page [file.html] --url <address>",
    text: [
      "Print the description new --from would draft from: the page at --url, fetched or saved",
      "elsewhere;",
      "fails when the page shows too little without JavaScript; --facts prints structured facts",
      "and a facts-only description as JSON, including a tooLittle result for pages needing input;",
      "--bundle reads a bounded JSON bundle of pages fetched by a host",
    ],
    options: ["url", "facts", "bundle"],
  },
  {
    name: "website-input",
    usage: "website-input [dir] --generation <id> --sha256 <digest> [--content sample|full]",
    text: [
      "Install a private, validated website input from stdin for one generation.",
      "--generation <id> names that generation and --sha256 <digest> is the input's own, checked",
      "before anything is written.",
      "--content is the job's mode as the hosted service set it; the input must carry the same mode.",
    ],
    options: ["generation", "sha256", "content", "dir"],
  },
  {
    name: "record-kinds",
    usage: "record-kinds [dir]",
    text: ["The kinds of records the project's database holds, by their plural names, as JSON."],
    options: ["dir"],
  },
  {
    name: "custom-code",
    usage: "custom-code [dir]",
    text: [
      "Say what the app's own code (src/custom/) newly uses that it may not, a line each, with what",
      "to use instead. Fails when there is any; nothing is installed, so a commit hook can call it.",
      "--no-plugins runs none of the project's code: it fails when the project declares a plugin.",
      "--no-own holds the owner's own files (smithable own) to it too, for a host that allows none.",
    ],
    options: ["no-plugins", "no-own", "dir"],
  },
  {
    name: "review-assets",
    usage: "review-assets [dir] [--approve <digest>]",
    text: [
      "Show the current image review as JSON; --approve records your review of that exact digest.",
    ],
    options: ["approve", "dir"],
    // Its answer is JSON either way; the hosted service says so.
    unlisted: ["json"],
  },
];

/** Every option the command line parses, and whether it takes a value; each command's own are in its list above. */
export const OPTIONS = {
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
  force: { type: "boolean" },
  "sample-data": { type: "boolean" },
  name: { type: "string" },
  admin: { type: "string" },
  timezone: { type: "string" },
  use: { type: "boolean" },
  "with-pictures": { type: "boolean" },
  pictures: { type: "boolean" },
  plugins: { type: "boolean" },
  own: { type: "boolean" },
  back: { type: "boolean" },
  list: { type: "boolean" },
  "from-draft": { type: "boolean" },
  restyle: { type: "string" },
  style: { type: "string" },
  open: { type: "boolean" },
  starter: { type: "string" },
  area: { type: "string" },
  seed: { type: "string" },
  describe: { type: "string" },
  answers: { type: "string" },
  plugin: { type: "string" },
  level: { type: "string" },
  security: { type: "boolean" },
  target: { type: "string" },
  to: { type: "string" },
  from: { type: "string" },
  content: { type: "string" },
  "max-calls": { type: "string" },
  "max-tokens": { type: "string" },
  "retry-saved": { type: "boolean" },
  "saved-answers": { type: "boolean" },
  backup: { type: "string" },
  continuous: { type: "boolean" },
  at: { type: "string" },
  data: { type: "string" },
  "bring-back": { type: "string" },
  "undo-changes": { type: "string" },
  container: { type: "string" },
  url: { type: "string" },
  package: { type: "string" },
  fingerprint: { type: "string" },
  yes: { type: "boolean" },
  part: { type: "boolean" },
  build: { type: "boolean" },
  setup: { type: "boolean" },
  change: { type: "string" },
  plan: { type: "string" },
  check: { type: "boolean" },
  dir: { type: "string" },
  json: { type: "boolean" },
  facts: { type: "boolean" },
  bundle: { type: "boolean" },
  generation: { type: "string" },
  sha256: { type: "string" },
  approve: { type: "string" },
  "interpret-site-images": { type: "boolean" },
  explain: { type: "boolean" },
  write: { type: "boolean" },
  implementation: { type: "boolean" },
  port: { type: "string" },
  project: { type: "string" },
  out: { type: "string" },
  format: { type: "string" },
  language: { type: "string" },
  as: { type: "string" },
  states: { type: "boolean" },
  /** The app the theme lab shows instead of making its own (the tests' app). */
  app: { type: "string" },
  host: { type: "string" },
  "preview-url": { type: "string" },
  insecure: { type: "boolean" },
  replaceable: { type: "boolean" },
  home: { type: "string" },
  send: { type: "boolean" },
  never: { type: "boolean" },
  ask: { type: "boolean" },
  live: { type: "boolean" },
  fast: { type: "boolean" },
  everything: { type: "boolean" },
  for: { type: "string" },
  verify: { type: "string" },
  depth: { type: "string" },
  kept: { type: "boolean" },
  where: { type: "string" },
  record: { type: "string" },
  hash: { type: "string" },
  revision: { type: "string" },
  words: { type: "string" },
  ai: { type: "string" },
} as const;

export const GLOBAL_OPTIONS = [
  "-h, --help       Show this help (after a command: that command's help)",
  "-v, --version    Show the Smithable version",
  "--dir <path>     The project's folder, for a command with --dir among its options (default: current)",
];

/** The global help: every command in the table, the ones a person starts with first. */
export function help(): string {
  const rows = COMMANDS.map(({ usage, text }) => {
    const [first = "", ...rest] = text;
    const head = usage.length > 16 ? `  ${usage}  ${first}` : `  ${usage.padEnd(16)} ${first}`;
    return [head, ...rest.map((line) => `${" ".repeat(19)}${line}`)].join("\n");
  });
  return `Usage: smithable <command> [options]\n\nCommands:\n${rows.join("\n")}\n\nOptions:\n${GLOBAL_OPTIONS.map((o) => `  ${o}`).join("\n")}\n\n"smithable help <command>" shows one command's help.\n`;
}

/** One command's help, or undefined for an unknown one. */
export function commandHelp(name: string): string | undefined {
  const command = COMMANDS.find((c) => c.name === name);
  if (!command) return undefined;
  const options = (command.options ?? []).map((o) => `--${o}`).join(", ");
  // --dir means the same wherever it is listed: said here once, unless the command's text has it.
  const dir =
    command.options?.includes("dir") && !command.text.join("\n").includes("--dir")
      ? "\n--dir <path> is the project's folder (default: the current one)."
      : "";
  return `Usage: smithable ${command.usage}\n\n${command.text.join("\n")}${dir}\n${options ? `\nOptions: ${options}, --help\n` : ""}`;
}

/** Where the help is, for whoever wrote something wrong: the command's own, or the list of them. */
export const seeHelp = (command?: string) =>
  command === undefined
    ? 'Run "smithable --help" for the commands.\n'
    : `Run "smithable ${command} --help" for its use and options.\n`;

/** What was wrong, the nearest name, and where the names are: never the whole list. */
const wrong = (what: string, name: string, names: string[], where: string) =>
  `${[what, didYouMean(name, names)].filter(Boolean).join(" ")}\n${where}`;

export const unknownCommand = (name: string) =>
  wrong(
    `Unknown command: ${name}.`,
    name,
    COMMANDS.map((c) => c.name),
    seeHelp(),
  );

/** A word after theme that is none of its own (lab, revision), nor an address meant for --from. */
export const strayThemeWord = (word: string | undefined, from: unknown) =>
  !from && word !== undefined && word !== "lab" && word !== "revision" && !/[./:]/.test(word);

export const unknownThemeCommand = (word: string) =>
  wrong(`Unknown theme command: ${word}.`, word, ["lab", "revision"], seeHelp("theme"));

export function unknownOption(option: string, command?: string): string {
  const own = COMMANDS.find((c) => c.name === command)?.options ?? ["version", "dir"];
  return wrong(
    `Unknown option${command ? ` for ${command}` : ""}: ${option}.`,
    option,
    ["help", ...own].map((o) => `--${o}`),
    seeHelp(command),
  );
}

/** The options of a command that is narrower for a word or an option it was given. */
function modeOf(command: string, args: string[], values: Record<string, unknown>) {
  if (command === "theme" && args[0] === "lab")
    return { name: "theme lab", options: ["app", "project", "port", "starter"] };
  if (command === "theme" && args[0] === "revision")
    return { name: "theme revision", options: ["dir"] };
  if (command === "theme") return { name: "theme --from", options: ["from", "name", "use", "dir"] };
  if (command === "content" && values.restyle !== undefined)
    return { name: "content --restyle", options: ["restyle"] };
  if (command === "verify")
    return values.kept
      ? { name: "verify --kept", options: ["kept", "where", "revision", "json", "dir"] }
      : { name: "verify", options: ["depth", "json", "record", "out", "dir"] };
  return undefined;
}

/**
 * What to say of an option the command does not take, or undefined: one dropped without a word
 * could be the very one that was to keep it from changing anything (`redo --check`).
 */
export function optionNotTaken(
  command: string,
  args: string[],
  values: Record<string, unknown>,
): string | undefined {
  const given = Object.keys(values);
  const typed = (key: string) => `--${values[key] === false ? "no-" : ""}${key}`;
  // An operation refuses what it does not know itself; these are kept from it (withoutCommon).
  if (command === "op" || command === "import") {
    const never = ["secrets-stdin", ...(command === "op" ? [] : ["json", "setup", "verify"])];
    const kept = given.find((key) => never.includes(key));
    return kept && unknownOption(typed(kept), command);
  }
  const about = COMMANDS.find((c) => c.name === command);
  const all = [...(about?.options ?? []), ...(about?.unlisted ?? [])];
  const takes = (options: string[]) => (key: string) =>
    options.includes(key) || options.includes(`no-${key}`);
  const foreign = given.find((key) => !takes(all)(key));
  if (foreign) return unknownOption(typed(foreign), command);
  const mode = modeOf(command, args, values);
  const other = mode && given.find((key) => !takes(mode.options)(key));
  return other && `${mode.name} does not take ${typed(other)}.\n${seeHelp(command)}`;
}

/** Which word, if any, names the project or the folder to create. */
export function folderWord(
  command: string,
  args: string[],
  values: { from?: string; restyle?: string },
): string | undefined {
  if (command === "content") return args[values.from || values.restyle ? 0 : 1];
  if (command === "media") return args[0] === "in-use" ? args[1] : undefined;
  const usage = COMMANDS.find((c) => c.name === command)?.usage ?? "";
  return command === "verify" || command === "new" || /\[(dir|path)\]/.test(usage)
    ? args[0]
    : undefined;
}

export const unknownOperation = (name: string, operations: AnyOperation[]) =>
  wrong(
    `Unknown operation "${name}".`,
    name,
    operations.map((o) => o.name),
    'Run "smithable op" for the list.\n',
  );

/** An operation's arguments, from its schema: name, whether required, type and what it names. */
export function operationHelp(op: AnyOperation): string {
  const properties = (op.schema.properties ?? {}) as Record<string, JsonSchema>;
  const required = (op.schema.required as string[] | undefined) ?? [];
  const positional = op.positional.map((spec) => spec.replace(/^\.\.\./, ""));
  const options = Object.keys(properties).filter((key) => !positional.includes(key));
  // Each argument as the operations page words it: its kind, whether it is optional, what it is.
  const line = (key: string, name: string, rest = false) => {
    const p = properties[key] ?? {};
    const ref = (p["x-smithable"] as { ref?: string } | undefined)?.ref ?? "";
    const kind =
      {
        model: "a model's name",
        field: "a field's name",
        page: "a page's name",
        role: "a role",
        choiceValue: "a choice value",
        section: "a landing section",
        outgoing: "an outgoing entry's name",
      }[ref] ??
      (p.enum
        ? (p.enum as unknown[]).map(String).join(" or ")
        : p.type === "array"
          ? "a list"
          : p.type === "object"
            ? "key=value pairs"
            : p.type === "boolean"
              ? "true or false"
              : p.type === "integer" || p.type === "number"
                ? "a number"
                : "text");
    const notes = [
      kind,
      required.includes(key) ? undefined : "optional",
      rest ? "the rest of the line" : undefined,
    ].filter(Boolean);
    return `  ${name} (${notes.join(", ")})${p.description ? `: ${String(p.description)}` : ""}`;
  };
  const usage = [
    `smithable op ${op.name}`,
    ...positional.map((key) => (required.includes(key) ? `<${key}>` : `[${key}]`)),
    ...options.map((key) => `[--${key} …]`),
  ].join(" ");
  return [
    `Usage: ${usage}\n\n${op.summary}\n`,
    positional.length
      ? `Arguments:\n${positional.map((key, i) => line(key, `<${key}>`, op.positional[i]?.startsWith("..."))).join("\n")}\n`
      : "",
    options.length ? `Options:\n${options.map((key) => line(key, `--${key}`)).join("\n")}\n` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
