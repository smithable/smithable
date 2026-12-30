// Shell completion (`smithable completion bash|zsh|fish`): the scripts ask
// `smithable __complete -- <words>` for candidates, so every shell shares one source: the
// command table (help.ts), the project's operations and the names in its spec.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { STARTER_TEXTS } from "@smithable/ai";
import {
  type AnyOperation,
  type ArgRef,
  type JsonSchema,
  namesFor,
  operationsFor,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { COMMANDS, OPTIONS } from "./help.js";
import { loadPlugins } from "./plugins.js";

type OptionTypes = Record<string, { type: "boolean" | "string" }>;

const parsed = (args: string[], options: OptionTypes) =>
  parseArgs({ args, options, allowPositionals: true, allowNegative: true, strict: false });

const propertiesOf = (op: AnyOperation) =>
  (op.schema.properties ?? {}) as Record<string, JsonSchema>;

function operationsIn(dir: string): AnyOperation[] {
  try {
    return operationsFor(loadPlugins(dir));
  } catch {
    return operationsFor();
  }
}

/** Candidates for the word being typed, given the words before it. */
export function complete(words: string[], current: string, folder = "."): string[] {
  const from = (candidates: string[]) => candidates.filter((c) => c.startsWith(current));
  let options: OptionTypes = OPTIONS;
  const first = parsed(words, options);
  const command = first.positionals[0];
  const dir = typeof first.values.dir === "string" ? resolve(folder, first.values.dir) : folder;
  const operations = command === "op" ? operationsIn(dir) : [];
  const op = operations.find((o) => o.name === first.positionals[1]);
  // An operation takes its arguments as options too, and a value is no word of its own.
  if (op)
    options = {
      ...options,
      ...Object.fromEntries(
        Object.entries(propertiesOf(op)).map(([key, { type }]) => [
          key,
          { type: type === "boolean" ? "boolean" : "string" } as const,
        ]),
      ),
    };
  const args = parsed(words, options).positionals.slice(1);
  const last = words.at(-1);
  if (last?.startsWith("--") && options[last.slice(2)]?.type === "string") {
    if (command === "new" && last === "--starter") return from(Object.keys(STARTER_TEXTS));
    if (command === "security" && last === "--level") return from(["fast", "normal", "release"]);
    if (command === "deploy" && last === "--target") return from(["docker", "compose"]);
    return [];
  }
  if (current.startsWith("-")) {
    const own = COMMANDS.find((c) => c.name === command)?.options;
    const positional = op?.positional.map((p) => p.replace("...", ""));
    const more = op ? Object.keys(propertiesOf(op)).filter((k) => !positional?.includes(k)) : [];
    const all = command ? [...(own ?? []), ...more] : ["version", "dir"];
    return from([...new Set(["help", ...all])].map((o) => `--${o}`));
  }
  if (!command) return from(COMMANDS.map((c) => c.name));
  if (command === "completion") return from(["bash", "zsh", "fish"]);
  if (command === "op" && args.length === 0) return from(operations.map((o) => o.name));
  const project = readProject(dir);
  if (command === "op") {
    if (!op) return [];
    const index = args.length - 1;
    const spec = op.positional[Math.min(index, op.positional.length - 1)] ?? "";
    const rest = spec.startsWith("...");
    if (index >= op.positional.length && !rest) return [];
    const key = spec.replace(/^\.\.\./, "");
    return named(propertiesOf(op)[key], args.slice(1), op, project, current);
  }
  if (command === "inspect" || command === "code" || command === "customize") {
    const kinds =
      command === "customize" ? ["page"] : ["model", "field", "action", "query", "page"];
    return from([
      ...(command === "code" ? ["hooks"] : []),
      ...project.concepts.filter((c) => kinds.includes(c.split(":")[0] ?? "")),
    ]);
  }
  return [];
}

interface Names {
  /** The spec, for what an argument names (namesFor); absent outside a project. */
  ir?: SpecIR;
  models: string[];
  fields: Record<string, string[]>;
  pages: string[];
  roles: string[];
  concepts: string[];
}

/** The names in the project's spec, for completing an operation's arguments; empty outside one. */
function readProject(dir: string): Names {
  const none: Names = { models: [], fields: {}, pages: [], roles: [], concepts: [] };
  const specPath = join(dir, "smithable.yml");
  if (!existsSync(specPath)) return none;
  const authPath = join(dir, "smithable.auth.yml");
  const roles = existsSync(authPath)
    ? (validateAuth({ path: authPath, text: readFileSync(authPath, "utf8") }).auth?.roles.map(
        (r) => r.name,
      ) ?? [])
    : [];
  let plugins: ReturnType<typeof loadPlugins> = [];
  try {
    plugins = loadPlugins(dir);
  } catch {}
  const ir = validateSpec(
    { path: specPath, text: readFileSync(specPath, "utf8") },
    { roles, plugins },
  ).ir;
  if (!ir) return none;
  return {
    ir,
    models: ir.models.map((m) => m.name),
    fields: Object.fromEntries(ir.models.map((m) => [m.name, m.fields.map((f) => f.name)])),
    pages: ir.pages.map((p) => p.id),
    roles,
    concepts: [
      ...ir.models.flatMap((m) => [
        `model:${m.name}`,
        ...m.fields.map((f) => `field:${m.name}.${f.name}`),
      ]),
      ...ir.actions.map((a) => `action:${a.name}`),
      ...ir.queries.map((q) => `query:${q.name}`),
      ...ir.pages.map((p) => `page:${p.id}`),
    ],
  };
}

/** What an argument names in the spec (its x-smithable ref), as candidates. */
function named(
  property: JsonSchema | undefined,
  given: string[],
  op: AnyOperation,
  project: Names,
  current: string,
): string[] {
  const ref = property?.["x-smithable"] as ArgRef | undefined;
  // The arguments given so far, by name, for a field's model or a value's field.
  const args = Object.fromEntries(op.positional.map((p, i) => [p.replace("...", ""), given[i]]));
  const candidates = property?.enum
    ? (property.enum as unknown[]).map(String)
    : ref && project.ir
      ? namesFor(ref, args, project.ir, project.roles).map(([value]) => value)
      : [];
  return [...new Set(candidates)].filter((c) => c.startsWith(current));
}

/** The completion script for a shell. */
export function script(shell: string): string | undefined {
  if (shell === "bash")
    return `_smithable() {
  # Bash splits a word at ":" and "=" (model:Customer): the pieces are put together again.
  local typed="\${COMP_WORDS[COMP_CWORD]}" words=() n=-1 glue="" word i
  for ((i = 1; i <= COMP_CWORD; i++)); do
    word="\${COMP_WORDS[i]}"
    if [[ n -ge 0 && ( -n $glue || $word == [:=]* ) ]]; then words[n]+="$word"; else words[++n]="$word"; fi
    if [[ $word == *[:=] ]]; then glue=1; else glue=""; fi
  done
  local cur="\${words[n]}"
  COMPREPLY=( $(smithable __complete -- "\${words[@]:0:n}" -- "$cur" 2>/dev/null) )
  # And it replaces the last piece only.
  if [[ $cur != "$typed" ]]; then
    local last="\${cur##*[:=]}"
    local head="\${cur%"$last"}"
    COMPREPLY=( "\${COMPREPLY[@]#"$head"}" )
  fi
}
complete -F _smithable smithable
`;
  if (shell === "zsh")
    return `#compdef smithable
_smithable() {
  local -a candidates
  candidates=("\${(@f)$(smithable __complete -- "\${words[@]:1:CURRENT-2}" -- "\${words[CURRENT]}" 2>/dev/null)}")
  compadd -a candidates
}
compdef _smithable smithable
`;
  if (shell === "fish")
    return `complete -c smithable -f -a '(smithable __complete -- (commandline -opc)[2..] -- (commandline -ct))'
`;
  return undefined;
}
