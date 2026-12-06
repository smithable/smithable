import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { generateProject } from "./generate.js";
import { withProjectMutation } from "./project-mutation.js";

const deferred = () => {
  let resolve!: () => void;
  return {
    promise: new Promise<void>((done) => {
      resolve = done;
    }),
    resolve: () => resolve(),
  };
};

test("same-process writers queue without blocking the event loop; aliases share the lock", async () => {
  const root = mkdtempSync(join(tmpdir(), "smithable-mutex-"));
  const alias = `${root}-alias`;
  try {
    symlinkSync(root, alias);
    const entered = deferred();
    const release = deferred();
    const order: string[] = [];
    const first = withProjectMutation(root, async () => {
      order.push("first");
      entered.resolve();
      await release.promise;
      order.push("released");
    });
    await entered.promise;
    const second = withProjectMutation(alias, async () => {
      order.push("second");
    });
    await Promise.resolve();
    expect(order).toEqual(["first"]);
    release.resolve();
    await Promise.all([first, second]);
    expect(order).toEqual(["first", "released", "second"]);
    expect(readdirSync(root)).toEqual([]);
  } finally {
    rmSync(alias, { force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test("OS coordination locks release after a crashed process, without stale-lock deletion", async () => {
  const root = mkdtempSync(join(tmpdir(), "smithable-mutex-crash-"));
  const module = new URL("../dist/project-mutation.js", import.meta.url).href;
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import {withProjectMutation} from ${JSON.stringify(module)}; await withProjectMutation(${JSON.stringify(root)}, async () => { process.stdin.resume(); process.stdout.write('locked\\n'); await new Promise(() => {}); });`,
    ],
    { stdio: ["pipe", "pipe", "pipe"] },
  );
  try {
    await new Promise<void>((done, fail) => {
      child.stdout.once("data", () => done());
      child.once("exit", (code) => fail(new Error(`lock holder exited ${code}`)));
    });
    const exited = new Promise((done) => child.once("exit", done));
    child.kill("SIGKILL");
    await exited;
    expect(await withProjectMutation(root, async () => "recovered")).toBe("recovered");
    expect(readdirSync(root)).toEqual([]);
  } finally {
    child.kill();
    rmSync(root, { recursive: true, force: true });
  }
});

test("standalone generation reads the spec only after the current writer releases the lock", async () => {
  const dir = mkdtempSync(join(tmpdir(), "smithable-mutex-generate-"));
  const entered = deferred();
  const release = deferred();
  try {
    const writing = withProjectMutation(dir, async () => {
      entered.resolve();
      await release.promise;
      writeFileSync(
        join(dir, "smithable.yml"),
        "smithable: 0.1\napp: { name: Shared }\nmodels:\n  Item: { fields: { name: string! } }\npages:\n  items: { crud: Item }\n",
      );
      writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
    });
    await entered.promise;
    const errors: string[] = [];
    const generated = generateProject(
      dir,
      { out: () => {}, err: (error) => errors.push(error) },
      {
        tools: false,
        force: false,
      },
    );
    await Promise.resolve();
    expect(errors).toEqual([]);
    expect(existsSync(join(dir, "package.json"))).toBe(false);
    release.resolve();
    await writing;
    expect(await generated, errors.join("")).toBe(0);
    expect(existsSync(join(dir, "package.json"))).toBe(true);
  } finally {
    release.resolve();
    rmSync(dir, { recursive: true, force: true });
  }
});
