// Smithable's own rules for the code scan (docs/ARCHITECTURE.md §12): what an app's code can get
// wrong that the type check, the approved surface (surface-check.ts) and the scan for keys do not
// see. Written for these apps, as data for Semgrep's engine, which reads JSON as it reads YAML.
// Each names a way the code can do harm; test files are left out, since they only run on a
// developer's machine.

type Pattern =
  | { pattern: string }
  | { "pattern-not": string }
  | { "pattern-either": Pattern[] }
  | { "pattern-inside": string }
  | { "pattern-not-inside": string }
  | { "metavariable-regex": { metavariable: string; regex: string } }
  | { patterns: Pattern[] };

interface Rule {
  id: string;
  message: string;
  severity: "ERROR" | "WARNING";
  languages: ["typescript"];
  patterns: Pattern[];
  paths?: { exclude: string[] };
}

/** What every one of our rules' names starts with, however the scanner writes the file before it. */
export const OWN_RULE = "smithable-";

const any = (...patterns: string[]): Pattern => ({
  "pattern-either": patterns.map((pattern) => ({ pattern })),
});
const not = (...patterns: string[]): Pattern[] =>
  patterns.map((pattern) => ({ "pattern-not": pattern }));

const rule = (id: string, message: string, ...patterns: Pattern[]): Rule => ({
  id: `${OWN_RULE}${id}`,
  message,
  severity: "ERROR",
  languages: ["typescript"],
  patterns,
  paths: { exclude: ["*.test.ts", "*.test.tsx"] },
});

export const CODE_RULES: Rule[] = [
  rule(
    "raw-html",
    "This puts text on the page as HTML. If a person can write any of it, they can run code in everyone else's browser. Draw it as text, or with the kit's Markdown.",
    any(
      "<$TAG dangerouslySetInnerHTML={{ __html: $HTML }} />",
      "<$TAG dangerouslySetInnerHTML={{ __html: $HTML }}>...</$TAG>",
      "$EL.innerHTML = $HTML",
      "$EL.outerHTML = $HTML",
      "$EL.insertAdjacentHTML($WHERE, $HTML)",
      "document.write($HTML)",
    ),
    ...not(
      '<$TAG dangerouslySetInnerHTML={{ __html: "..." }} />',
      '<$TAG dangerouslySetInnerHTML={{ __html: "..." }}>...</$TAG>',
      '$EL.innerHTML = "..."',
      '$EL.outerHTML = "..."',
      '$EL.insertAdjacentHTML($WHERE, "...")',
      'document.write("...")',
    ),
  ),
  rule(
    "text-as-code",
    "This runs text as code. Whoever can change the text decides what the app does. Write the steps as code, or choose between functions by name.",
    any("eval($CODE)", "new Function(..., $CODE)", "Function(..., $CODE)"),
  ),
  rule(
    "sql-from-text",
    "This puts a value into a database question as part of its text, so the value can change what is asked. Give it to sql`…` as ${value}, which sends it apart.",
    any("sql.raw(`...${$VALUE}...`)", "sql.raw($A + $B)"),
    ...not('sql.raw("..." + "...")'),
  ),
  rule(
    "command-from-text",
    "This builds a command line from a value, so the value can add commands of its own. Use execFile with the values in a list.",
    any(
      "exec(`...${$VALUE}...`, ...)",
      "execSync(`...${$VALUE}...`, ...)",
      "exec($A + $B, ...)",
      "execSync($A + $B, ...)",
      "spawn($COMMAND, $ARGS, { ..., shell: true, ... })",
      "spawnSync($COMMAND, $ARGS, { ..., shell: true, ... })",
    ),
    ...not(
      'exec("..." + "...", ...)',
      'execSync("..." + "...", ...)',
      'spawn("...", [], { ..., shell: true, ... })',
      'spawnSync("...", [], { ..., shell: true, ... })',
    ),
  ),
  rule(
    "address-from-text",
    "This calls an address whose host comes from a value, so whoever sets the value can send the app's own calls, and what is in them, elsewhere. Keep the host fixed and put only the rest in.",
    any(
      "fetch(`${$HOST}...`, ...)",
      "fetch(`http://${$HOST}...`, ...)",
      "fetch(`https://${$HOST}...`, ...)",
    ),
    // A host that is written in the code, by a name, is a fixed one.
    ...['const $HOST = "...";\n...', 'import { ..., $HOST, ... } from "...";\n...'].map(
      (pattern) => ({
        "pattern-not-inside": pattern,
      }),
    ),
  ),
  rule(
    "open-certificate",
    "This accepts any certificate, so anyone between the app and the other side can read and change what is sent. Leave the check on.",
    any(
      "{ ..., rejectUnauthorized: false, ... }",
      'process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"',
    ),
  ),
  rule(
    "guessable-secret",
    "Math.random can be guessed, so a code, token or password made with it can be too. Use crypto.randomUUID() or crypto.getRandomValues().",
    any(
      "const $NAME = <... Math.random() ...>",
      "let $NAME = <... Math.random() ...>",
      "{ ..., $NAME: <... Math.random() ...>, ... }",
    ),
    {
      "metavariable-regex": {
        metavariable: "$NAME",
        regex: "(?i).*(token|secret|password|passcode|otp|nonce|session|apikey|invite).*",
      },
    },
  ),
  rule(
    "message-to-anyone",
    "This sends a message to whatever page happens to be in the other window. Name the address it is meant for.",
    any(
      '$WINDOW.postMessage($DATA, "*", ...)',
      '$WINDOW.postMessage($DATA, { ..., targetOrigin: "*", ... })',
    ),
  ),
  rule(
    "open-to-every-site",
    "This lets any website read the answer with the person's own sign-in. Name the sites that may.",
    any(
      '{ ..., "Access-Control-Allow-Origin": $ORIGIN, ..., "Access-Control-Allow-Credentials": "true", ... }',
      '{ ..., "Access-Control-Allow-Credentials": "true", ..., "Access-Control-Allow-Origin": $ORIGIN, ... }',
    ),
    ...not('{ ..., "Access-Control-Allow-Origin": "=~/^https?:/", ... }'),
  ),
];
