import { spawnSync } from "node:child_process";
// The low-level Server takes tools as JSON Schema, which the operations already are: one
// definition for the CLI, MCP and AI (ARCHITECTURE §9.6). McpServer would need zod copies.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { surfaceText } from "@smithable/adapter-tanstack";
import { plainSchema } from "@smithable/ai";
import {
  DEPTHS,
  forModels,
  type JsonSchema,
  type OperationArgs,
  operationsFor,
  type Verification,
} from "@smithable/core";
import { buildContext, estimateTokens } from "@smithable/index";
import { logTokens } from "./context.js";
import { customNew, outsideLines, ownAgain } from "./custom-code.js";
import { customize } from "./customize.js";
import { describe, TEST_ARGS } from "./inspect.js";
import { type Io, keepStdoutForProtocol } from "./io.js";
import { runOperation } from "./op.js";
import { agentAnswer } from "./op-flags.js";
import { loadPlugins } from "./plugins.js";
import { restore } from "./restore.js";
import { projectIndex } from "./rules.js";
import { childOptions } from "./secrets.js";
import { undoLatest } from "./undo.js";
import { loadSpec, validate } from "./validate.js";
import { verify } from "./verify.js";
import { VERSION } from "./version.js";

const INSTRUCTIONS = `This is a Smithable app. What it does is described in smithable.yml, sign-in and access in smithable.auth.yml, and visible text in smithable.content.yml; the code is generated from them.

- Change the app with the smithable_* operation tools, not by editing files. Each one checks the change, regenerates the code, migrates the database and makes a checkpoint that smithable_undo reverts.
- An operation's result says what was verified. Its structured content is the change's verification: each check (spec, generate, migrate, data, surface, dependencies, typecheck, tests, browser, outside) is passed, failed, not-run, inconclusive or not-configured, with the reason. Only passed means it ran and found what it looked for: never treat a check that was not run as passed. A successful operation has validated the spec, regenerated the code, migrated the database and counted the stored values; those are deterministic checks, not a test of the app, and an operation is never an end-to-end test. The consequences say what the change does to records, access, custom code and anything outside the app. Do not read files or run commands to check what the result already says.
- A change or an undo that would lose something is refused first: the refusal says what goes, and names a plan. Show the user what it says. Only when they agree, call it again with confirm: true and that plan. Without the plan, or when the app has changed since, it asks again.
- To go deeper, call smithable_verify with depth "tests" (the app's type check and the tests that name what changed, on the current revision). Browser checks come from a sampleusers report: when the user hands one over, record it with smithable_verify's record.
- Find what to change with smithable_context (give it the request) or smithable_inspect; you rarely need to open source files.
- When no operation fits how a page should look or behave, call smithable_customize_page and edit the file it creates in src/custom/pages/. Custom actions already in the spec are implemented in src/custom/actions/. Never edit src/generated/, src/kit/ or the generated routes: they are overwritten, and a hand edit blocks every later operation.
- Code in src/custom/ may import only what is listed here, and the other files in src/custom/. Records are read and changed through #/generated/use/, which keeps the access rules; never through #/db or drizzle-orm. A page you customized may also use what its file started with. smithable_verify with depth "tests" checks it (the check "surface"), and no operation is made while a file of yours uses anything else. A file that the check surface names as outside by the owner's choice is the owner's own: leave it as it is, and do not start to use it from another file.

What custom code may use:

${surfaceText()}`;

const OPERATION_NOTE =
  "Changes smithable.yml, regenerates the app, migrates the database and makes a checkpoint (undo with smithable_undo).";

interface Tool {
  name: string;
  description: string;
  inputSchema: JsonSchema;
  /** `result.verification`: the change's result (change-verified.md §5.3), the tool's structured content. */
  run(
    args: OperationArgs,
    io: Io,
    result: { verification?: Verification },
  ): number | Promise<number>;
}

/** What binds an agent's yes to what the user was shown. */
const AGREED_PLAN = {
  type: "string",
  description:
    "The plan the user agreed to, as the first call named it: it counts only while the call still does what was shown.",
};

const noInput = { type: "object", properties: {}, additionalProperties: false };

/**
 * No change through MCP while the app's own code has a new use that is not on the approved surface
 * (custom-code-surface.md §4). Undo is not held to it: it is a way back. The file stays as it is: the agent wrote it, and puts it right.
 */
function refusedForSurface(dir: string, io: Io): boolean {
  const { ir, auth, content, ux } = loadSpec(dir, { out: () => {}, err: () => {} });
  // A spec with errors is the operation's own to refuse.
  const found = ir && auth ? customNew(dir, { ir, auth, content, ux }) : undefined;
  if (!found?.length) return false;
  io.err(
    `Nothing was changed: code in src/custom/ uses what it may not. Put it right first, commit it, and call this again.\n${outsideLines(
      found,
    )
      .map((l) => `  ${l}\n`)
      .join("")}`,
  );
  return true;
}

/** No undo through MCP makes a file the owner's own again: only a person does (§5). */
function refusedForOwn(dir: string, change: string): string | undefined {
  const files = ownAgain(dir, change);
  return files.length
    ? `Nothing was undone: after the last change ${files.join(", ")} is no longer the owner's own, and only the owner undoes that, with smithable undo.\n`
    : undefined;
}

/** "addField" → "smithable_add_field". */
const toolName = (name: string) =>
  `smithable_${name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}`;

function tools(dir: string): Tool[] {
  // Replacing the whole spec is for people in Studio's editor; agents use the specific operations,
  // but those only a person or a host may call (forModels).
  const operations: Tool[] = operationsFor(loadPlugins(dir))
    .filter((op) => op.name !== "editSpec" && forModels(op))
    .map((op) => ({
      name: toolName(op.name),
      description: `${op.summary} ${OPERATION_NOTE}`,
      // Without Smithable's own annotations (x-smithable), which strict clients may refuse. Closed:
      // the operation refuses an argument it does not take, so the schema says so first.
      inputSchema: {
        ...(plainSchema(op.schema) as JsonSchema),
        additionalProperties: false,
        properties: {
          ...(plainSchema(op.schema.properties) as JsonSchema),
          confirm: {
            type: "boolean",
            description:
              "Only after the user agreed, and with plan: confirms a change that loses data, when a first call said so.",
          },
          plan: AGREED_PLAN,
        },
      },
      run: async ({ confirm, plan, ...args }, io, result) => {
        if (refusedForSurface(dir, io)) return 1;
        // Looked up before the change: after a rename, custom code still uses the old name.
        const users = customUsers(dir, op.name, args);
        const code = await runOperation(dir, io, op.name, args, {
          ...agentAnswer(confirm, plan),
          from: "model",
          onResult: (r) => {
            if (r.verification) result.verification = r.verification;
          },
        });
        // Said only when it was looked for: silence is not "none".
        if (code === 0 && users) {
          io.out(
            users.length
              ? `Custom code that uses the changed field may need updating: ${users.join(", ")}. Run smithable_test.\n`
              : "No custom code is affected.\n",
          );
        }
        return code;
      },
    }));
  return [
    ...operations,
    {
      name: "smithable_customize_page",
      description:
        "When no operation can make a page look or behave as asked (a different layout, extra buttons, charts): gives the page its own component in src/custom/pages/<page>.tsx, starting as a copy of the generated one. Then edit that file; never edit generated routes. The route keeps loading data and checking access.",
      inputSchema: {
        type: "object",
        required: ["page"],
        additionalProperties: false,
        properties: {
          page: { type: "string", description: 'The page\'s name, e.g. "customers".' },
          confirm: {
            type: "boolean",
            description: "Only after the user agreed to what a first call asked.",
          },
          plan: {
            type: "string",
            description: "The plan the user agreed to, as that call named it.",
          },
        },
      },
      run: ({ page, confirm, plan }, io) =>
        refusedForSurface(dir, io)
          ? 1
          : customize(dir, io, `page:${page}`, "mcp", undefined, {
              yes: confirm === true,
              mcp: true,
              ...(typeof plan === "string" ? { plan } : {}),
            }),
    },
    {
      name: "smithable_context",
      description:
        "The parts of the app a request is about (models, fields, pages, actions with their meaning and rules) and the operations that can change them. Start here.",
      inputSchema: {
        type: "object",
        required: ["request"],
        additionalProperties: false,
        properties: {
          request: { type: "string", description: "What the user wants, in their words." },
        },
      },
      run: ({ request }, io) => {
        const { ir, auth } = loadSpec(dir, io);
        if (!ir || !auth) return 1;
        const slice = buildContext(projectIndex(dir, ir, auth), String(request));
        io.out(slice.text);
        return 0;
      },
    },
    {
      name: "smithable_inspect",
      description:
        "One concept of the app: its meaning, rules and their status, and the files, symbols, routes, tables and tests that implement it. Without a concept: every concept, one line each.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          concept: {
            type: "string",
            description:
              'e.g. "model:Customer", "field:Order.total", "action:mergeCustomers", "page:customers" or "app".',
          },
        },
      },
      run: ({ concept }, io) => {
        const { ir, auth } = loadSpec(dir, io);
        if (!ir || !auth) return 1;
        const index = projectIndex(dir, ir, auth);
        if (concept === undefined) {
          io.out(index.concepts.map((c) => `${c.concept}: ${c.summary}`).join("\n"));
          return 0;
        }
        const info = index.concepts.find((c) => c.concept === concept);
        if (!info) {
          io.err(
            `There is no concept "${concept}". Call smithable_inspect without a concept for the list.`,
          );
          return 1;
        }
        io.out(describe(info));
        return 0;
      },
    },
    {
      name: "smithable_validate",
      description:
        "Checks what smithable validate checks: smithable.yml and its companion files, the code in src/custom/, the privacy page, and stored pictures and films, with the file and line of every problem. A valid app may still have warnings; while one says that code in src/custom/ uses what it may not, no operation is made.",
      inputSchema: noInput,
      run: (_, io) => validate(dir, io),
    },
    {
      name: "smithable_test",
      description:
        "Runs the app's tests (formula examples, access for every role, custom tests) and remembers the results for rule status.",
      inputSchema: noInput,
      run: (_, io) => {
        const result = spawnSync("pnpm", ["exec", "vitest", "run", ...TEST_ARGS], {
          cwd: dir,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          ...childOptions({ ...process.env, NO_COLOR: "1" }),
        });
        // The summary and any failures; the full log would waste the agent's context.
        const lines = `${result.stdout}${result.stderr}`.split("\n");
        const failures = lines.filter((l) => /FAIL|×|AssertionError|Error:/.test(l)).slice(0, 40);
        const summary = lines.filter((l) => /Test Files|Tests\s/.test(l));
        io.out([...failures, ...summary].join("\n"));
        return result.status ?? 1;
      },
    },
    {
      name: "smithable_verify",
      description:
        "What was verified on the current revision (the app's last change), deepened to the depth asked: change (what the change itself checked), tests (adds the app's type check and the tests that name what changed). With record, a sampleusers report for this revision becomes the browser check. Refused while files have uncommitted edits.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          depth: { type: "string", enum: [...DEPTHS], description: "change when unsaid." },
          record: {
            type: "string",
            description: "The path of a sampleusers report to record, a file in the project.",
          },
        },
      },
      run: ({ depth, record }, io, result) =>
        verify(dir, io, {
          ...(typeof depth === "string" ? { depth } : {}),
          ...(typeof record === "string" ? { record, inProject: true } : {}),
          onResult: (v) => {
            result.verification = v;
          },
        }),
    },
    {
      name: "smithable_undo",
      description:
        "Undoes the last operation: the spec, the code and the development database. An undo that would lose records or values is refused until confirmed.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          confirm: {
            type: "boolean",
            description:
              "Only after the user agreed, and with plan: confirms an undo that loses records or values, when a first call said so.",
          },
          plan: AGREED_PLAN,
        },
      },
      run: ({ confirm, plan }, io) =>
        undoLatest(dir, io, {
          yes: confirm === true,
          mcp: true,
          ...(typeof plan === "string" ? { confirmation: plan } : {}),
          refuses: refusedForOwn,
        }),
    },
    {
      name: "smithable_apply_version",
      description:
        "Applies an earlier version of the app's definition (a change number or id from the history) as a new change; sign-in, admins and the API stay as today. With check, only says what it would do. Values with no place in the version, or a role people hold, are refused until confirmed.",
      inputSchema: {
        type: "object",
        properties: {
          change: { type: "string", description: "The version: a change number or a commit id." },
          check: { type: "boolean", description: "Only say what applying it would do." },
          confirm: {
            type: "boolean",
            description:
              "Only after the user agreed: confirms deleting values or taking a role from people, when a first call said so.",
          },
          plan: {
            type: "string",
            description:
              "The plan the user agreed to, as a first call or check named it: applied only if it is still what applying the version does.",
          },
        },
        required: ["change"],
        additionalProperties: false,
      },
      run: ({ change, check, confirm, plan }, io) =>
        check !== true && refusedForSurface(dir, io)
          ? 1
          : restore(dir, io, String(change), {
              check: check === true,
              yes: confirm === true,
              mcp: true,
              ...(typeof plan === "string" ? { plan } : {}),
            }),
    },
  ];
}

/** Operations that can break custom code, and the field each one changes. */
const BREAKING: Record<string, (args: OperationArgs) => string> = {
  renameField: (a) => `field:${a.model}.${a.from}`,
  removeField: (a) => `field:${a.model}.${a.field}`,
  changeField: (a) => `field:${a.model}.${a.field}`,
};

/** Custom files that use what a breaking operation changes; undefined when it was not looked for. */
function customUsers(dir: string, operation: string, args: OperationArgs): string[] | undefined {
  const concept = BREAKING[operation]?.(args);
  if (!concept) return undefined;
  const { ir, auth } = loadSpec(dir, { out: () => {}, err: () => {} });
  if (!ir || !auth) return undefined;
  const info = projectIndex(dir, ir, auth).concepts.find((c) => c.concept === concept);
  return info?.files.filter((f) => f.role === "uses" || f.role === "implements").map((f) => f.path);
}

/** `smithable mcp`: an MCP server on stdin/stdout for the project in `dir` (ARCHITECTURE §9.6). */
/**
 * The MCP server for a project. `onChange` is told after a tool that may have changed it
 * (Studio refreshes).
 */
export function mcpServer(dir: string, onChange: () => void = () => {}): Server {
  const available = tools(dir);
  const server = new Server(
    { name: "smithable", version: VERSION },
    { capabilities: { tools: {} }, instructions: INSTRUCTIONS },
  );
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: available.map(({ name, description, inputSchema }) => ({
      name,
      description,
      inputSchema: inputSchema as { type: "object" },
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const tool = available.find((t) => t.name === request.params.name);
    if (!tool) {
      return {
        content: [{ type: "text", text: `Unknown tool ${request.params.name}.` }],
        isError: true,
      };
    }
    let text = "";
    const io: Io = { out: (t) => (text += t), err: (t) => (text += t) };
    const args = (request.params.arguments ?? {}) as OperationArgs;
    const result: { verification?: Verification } = {};
    const code = await tool.run(args, io, result);
    const output = text.trim() || (code === 0 ? "Done." : "Failed.");
    logTokens(dir, {
      source: "mcp",
      tool: tool.name,
      tokens: { input: estimateTokens(JSON.stringify(args)), output: estimateTokens(output) },
    });
    onChange();
    return {
      content: [{ type: "text", text: output }],
      ...(result.verification
        ? { structuredContent: result.verification as unknown as Record<string, unknown> }
        : {}),
      isError: code !== 0,
    };
  });
  return server;
}

/** `smithable mcp [dir]`: the MCP server on stdin/stdout. */
export async function mcp(dir: string): Promise<number> {
  keepStdoutForProtocol();
  await mcpServer(dir).connect(new StdioServerTransport());
  // Serve until the client closes stdin.
  await new Promise<void>((resolve) => process.stdin.on("close", resolve));
  return 0;
}
