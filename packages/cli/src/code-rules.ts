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

const secrets = [
  "token",
  "secret",
  "password",
  "passcode",
  "otp",
  "nonce",
  "api_key",
  "session_id",
  "invite_code",
];
const camel = (name: string) => name.replace(/_(.)/g, (_, letter: string) => letter.toUpperCase());
const capital = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);
/** Both ways to start a program through a shell, with what comes before the settings. */
const inShell = (values: string) =>
  ["spawn", "spawnSync"].map((run) => `${run}(${values}, { ..., shell: true, ... })`);
const text = "(\"[^\"]*\"|'[^']*'|`[^`$]*`)";
/** A list with nothing in it but texts that stand in the code. */
const FIXED_LIST = `\\[\\s*(${text}\\s*(,\\s*${text}\\s*)*,?\\s*)?\\]`;
/** A name whose last word is a secret's, written as inviteToken, invite_token or INVITE_TOKEN. */
const SECRET_NAME = `^["']?(${[
  `(.*_)?(${secrets.join("|")})`,
  `(.*_)?(${secrets.map((name) => name.toUpperCase()).join("|")})`,
  secrets.map(camel).join("|"),
  `.*[a-z0-9](${secrets.map((name) => capital(camel(name))).join("|")})`,
].join("|")})["']?$`;

export const CODE_RULES: Rule[] = [
  rule(
    "raw-html",
    "This puts text on the page as HTML. If a person can write any of it, they can run code in everyone else's browser. Draw it as text, or with the kit's Markdown.",
    any(
      "<$TAG dangerouslySetInnerHTML={$HTML} />",
      "<$TAG dangerouslySetInnerHTML={$HTML}>...</$TAG>",
      "$EL.innerHTML = $HTML",
      "$EL.outerHTML = $HTML",
      // What a constant object holds can be changed after it was made.
      "$EL.__html = $HTML",
      "$EL.insertAdjacentHTML($WHERE, $HTML)",
      "document.write($HTML)",
    ),
    // A text that stands in the code, or one that DOMPurify has cleaned; another cleaner is not known here.
    ...['"..."', "DOMPurify.sanitize(...)"].flatMap((safe) =>
      not(
        `<$TAG dangerouslySetInnerHTML={{ __html: ${safe} }} />`,
        `<$TAG dangerouslySetInnerHTML={{ __html: ${safe} }}>...</$TAG>`,
        `$EL.innerHTML = ${safe}`,
        `$EL.outerHTML = ${safe}`,
        `$EL.__html = ${safe}`,
        `$EL.insertAdjacentHTML($WHERE, ${safe})`,
        `document.write(${safe})`,
      ),
    ),
    { "pattern-not-inside": 'const $HTML = { __html: "..." };\n...' },
  ),
  rule(
    "text-as-code",
    "This runs text as code. Whoever can change the text decides what the app does. Write the steps as code, or choose between functions by name.",
    any("eval($CODE)", "new Function(..., $CODE)", "Function(..., $CODE)"),
    ...not('eval("...")', 'new Function("...")', 'Function("...")'),
  ),
  rule(
    "sql-from-text",
    "This puts text that is made while the app runs into a database question, so a value in it can change what is asked. Give the value to sql`…` as ${value}, which sends it apart.",
    any("sql.raw($QUERY)"),
    ...not('sql.raw("...")', 'sql.raw("..." + "...")'),
  ),
  rule(
    "command-from-text",
    "This runs a command line made while the app runs, so a value in it can add commands of its own. Use execFile with the values in a list.",
    {
      "pattern-either": [
        {
          patterns: [
            any("exec($COMMAND, ...)", "execSync($COMMAND, ...)", ...inShell("$COMMAND, ...")),
            ...["exec", "execSync", "spawn", "spawnSync"].flatMap((run) =>
              not(`${run}("...", ...)`, `${run}("..." + "...", ...)`),
            ),
          ],
        },
        {
          // The command stands in the code: then what it is given has to as well.
          patterns: [
            any(...inShell("$COMMAND, $VALUES")),
            { "metavariable-regex": { metavariable: "$VALUES", regex: `^(?!${FIXED_LIST}$)` } },
          ],
        },
      ],
    },
  ),
  rule(
    "address-from-text",
    "This calls an address whose host comes from a value, so whoever sets the value can send the app's own calls, and what is in them, elsewhere. Keep the host fixed and put only the rest in.",
    any(
      "fetch(`http://${$HOST}...`, ...)",
      "fetch(`https://${$HOST}...`, ...)",
      'fetch("http://" + $HOST + ..., ...)',
      'fetch("https://" + $HOST + ..., ...)',
      'fetch("http://" + $HOST, ...)',
      'fetch("https://" + $HOST, ...)',
    ),
    // A host that this file names is a fixed one. Where an imported one comes from cannot be seen here, so it is let be.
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
        // The name's last word says what it is: inviteToken, API_KEY; not hotspot or sessionDelay.
        regex: SECRET_NAME,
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
    "This names whichever website asks as one that may read the answer with the person's own sign-in, so every site may. Name the sites that may.",
    any(
      // The header itself, or with something in its place where there is none; not one that only decides.
      ...["", " ?? $ELSE", " || $ELSE", "!"].flatMap((rest) => {
        const origin = `$ORIGIN: $REQUEST.headers.get($NAME)${rest}`;
        return [
          `{ ..., ${origin}, ..., $SIGNED: "true", ... }`,
          `{ ..., $SIGNED: "true", ..., ${origin}, ... }`,
        ];
      }),
    ),
    {
      "metavariable-regex": {
        metavariable: "$ORIGIN",
        regex: "(?i)[\"']?access-control-allow-origin[\"']?$",
      },
    },
    {
      "metavariable-regex": {
        metavariable: "$SIGNED",
        regex: "(?i)[\"']?access-control-allow-credentials[\"']?$",
      },
    },
    { "metavariable-regex": { metavariable: "$NAME", regex: "(?i)[\"']?origin[\"']?$" } },
    // The same header of the same request, given back only where a list has it.
    ...["includes", "has"]
      .flatMap((has) =>
        ["", " ?? $OTHER", " || $OTHER", "!"].map(
          (rest) => `$LIST.${has}($REQUEST.headers.get($NAME)${rest})`,
        ),
      )
      .flatMap((listed) => [
        `if (${listed}) { ... }`,
        `if (${listed}) return ...;`,
        ...[`!${listed}`, `$FIRST || !${listed}`].flatMap((refused) => [
          `if (${refused}) return ...;\n...`,
          `if (${refused}) { ... return ...; }\n...`,
          `if (${refused}) throw ...;\n...`,
          `if (${refused}) { ... throw ...; }\n...`,
        ]),
      ])
      .map((pattern) => ({ "pattern-not-inside": pattern })),
  ),
];
