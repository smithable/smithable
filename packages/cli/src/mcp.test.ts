import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { checkOf, type Verification } from "@smithable/core";
import { expect, test } from "vitest";
import { git } from "./git.js";
import { mcpServer } from "./mcp.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { validate } from "./validate.js";

/** A project with a spec, an auth file and one commit, and a client connected to its server. */
async function connected() {
  const dir = tempDir("smithable-mcp-");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Item: { fields: { name: string! } }\npages:\n  items: { crud: Item }\n",
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, ".gitignore"), "data\n");
  git(dir, ["init", "-q"]);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "smithable: start of history"]);
  const [client, server] = InMemoryTransport.createLinkedPair();
  await mcpServer(dir).connect(server);
  const mcp = new Client({ name: "test", version: "0" });
  await mcp.connect(client);
  return { dir, mcp };
}

test("the instructions say what the result's states mean", async () => {
  const { mcp } = await connected();
  const instructions = mcp.getInstructions() ?? "";
  expect(instructions).toContain("never treat a check that was not run as passed");
  expect(instructions).toContain("not a test of the app");
  const { tools } = await mcp.listTools();
  const verify = tools.find((t) => t.name === "smithable_verify");
  expect(Object.keys(verify?.inputSchema.properties ?? {}).sort()).toEqual(["depth", "record"]);
});

test("an operation's tool takes only the operation's arguments (T1247)", async () => {
  const { mcp } = await connected();
  const { tools } = await mcp.listTools();
  const move = tools.find((t) => t.name === "smithable_move_section");
  expect(move?.inputSchema.additionalProperties).toBe(false);
  expect(Object.keys(move?.inputSchema.properties ?? {}).sort()).toEqual([
    "after",
    "before",
    "confirm",
    "page",
    "plan",
    "section",
  ]);
  const operations = tools.filter((t) => t.inputSchema.properties?.confirm);
  expect(operations.length).toBeGreaterThan(50);
  expect(operations.filter((t) => t.inputSchema.additionalProperties !== false)).toEqual([]);
  const below = await mcp.callTool({
    name: "smithable_move_section",
    arguments: { page: "items", section: "a", below: "b" },
  });
  expect(below.isError).toBe(true);
  expect((below.content as { text: string }[])[0]?.text).toContain('Unknown argument "below"');
});

test("an operation's result carries its verification as structured content", async () => {
  const { mcp } = await connected();
  const refused = await mcp.callTool({
    name: "smithable_remove_field",
    arguments: { model: "Item", field: "nope" },
  });
  expect(refused.isError).toBe(true);
  const v = refused.structuredContent as unknown as Verification;
  expect(v.revision).toBe("");
  expect(checkOf(v, "spec").state).toBe("failed");
  expect(checkOf(v, "tests").state).toBe("not-run");
  expect((refused.content as { text: string }[])[0]?.text).toContain("nope");
});

test("smithable_verify gives the current revision's result, as text and structured content", async () => {
  const { dir, mcp } = await connected();
  const result = await mcp.callTool({ name: "smithable_verify", arguments: {} });
  expect(result.isError).toBe(false);
  const v = result.structuredContent as unknown as Verification;
  expect(v.revision).toBe(git(dir, ["rev-parse", "HEAD"]).out.trim());
  expect(checkOf(v, "spec").state).toBe("passed");
  expect((result.content as { text: string }[])[0]?.text).toContain("depth change");
  const bad = await mcp.callTool({ name: "smithable_verify", arguments: { depth: "deep" } });
  expect(bad.isError).toBe(true);
  expect(bad.structuredContent).toBeUndefined();
  // Uncommitted edits: refused, and the result says nothing was verified.
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\napp: { name: Changed }\n");
  const dirty = await mcp.callTool({ name: "smithable_verify", arguments: {} });
  expect(dirty.isError).toBe(true);
  expect(checkOf(dirty.structuredContent as unknown as Verification, "spec").reason).toBe(
    "uncommitted edits: nothing was verified",
  );
});

test("smithable_validate finds what smithable validate finds, with the same verdict", async () => {
  const { dir, mcp } = await connected();
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  /** The tool's answer, once it is seen to be the command's own. */
  const both = async () => {
    const io = captureIo();
    const code = validate(dir, io);
    const result = await mcp.callTool({ name: "smithable_validate", arguments: {} });
    const text = (result.content as { text: string }[])[0]?.text ?? "";
    // The command writes its findings (stderr) before its verdict and advice (stdout).
    expect(text).toBe(`${io.stderr}${io.stdout}`.trim());
    expect(result.isError).toBe(code !== 0);
    return { text, code };
  };
  expect(await both()).toMatchObject({ code: 0, text: expect.stringContaining("is valid") });

  // Custom code outside the surface: a warning, though the next operation is refused.
  put(".smithable/custom-code.json", '{ "outside": {} }\n');
  put("src/custom/plan.ts", 'import { db } from "#/db";\nvoid db;\n');
  const custom = await both();
  expect(custom.code).toBe(0);
  expect(custom.text).toMatch(/plan\.ts:1:1.*uses #\/db/);

  // People sign in, and no page says what happens with their details.
  put(
    "smithable.auth.yml",
    "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nroles:\n  admin: { description: The owner. }\n",
  );
  const privacy = await both();
  expect(privacy.code).toBe(0);
  expect(privacy.text).toContain("The app has no privacy page");

  // A film placed by hand that breaks a rule fails both.
  put(
    "smithable.yml",
    "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Item: { fields: { name: string! } }\npages:\n  items: { crud: Item }\n  home: { route: /, landing: { hero: {} } }\n",
  );
  put(
    "smithable.content.yml",
    "smithableContent: 0.1\npages:\n  home:\n    hero:\n      title: Shop\n      image: { src: images/a.webp, alt: A shop, film: { src: images/a.mp4 } }\n",
  );
  put("public/images/a.webp", "a picture");
  put("public/images/a.mp4", "not a film");
  const film = await both();
  expect(film.code).toBe(1);
  expect(film.text).toContain("The film images/a.mp4 of home hero: Format: it is not an MP4 file");
  expect(film.text).toContain("The app has no privacy page");
  expect(film.text).toContain("uses #/db");
  expect(film.text).not.toContain("is valid");
});
