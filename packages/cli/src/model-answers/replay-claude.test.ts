import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { PassThrough } from "node:stream";
import { FailedAnswerError } from "@smithable/ai";
import { expect, test, vi } from "vitest";
import { model } from "./cases.js";
import { claudeCases, type ProcessAnswer } from "./claude-cases.js";

vi.mock("node:child_process", async (actual) => ({
  ...(await actual<typeof import("node:child_process")>()),
  spawn: vi.fn(),
}));

const fixtures = JSON.parse(
  readFileSync(new URL("./claude-answers.json", import.meta.url), "utf8"),
) as Record<keyof typeof claudeCases, { good: ProcessAnswer; bad: ProcessAnswer }>;

for (const name of ["assistant", "coder"] as const) {
  test.each(["good", "bad"] as const)(`%s Claude Code ${name}`, async (outcome) => {
    const answer = fixtures[name][outcome];
    const spawnClaude = vi.mocked(spawn);
    let assistantFiles: string[] | undefined;
    spawnClaude.mockImplementationOnce((_command, _args, options) => {
      if (name === "assistant" && typeof options?.cwd === "string")
        assistantFiles = readdirSync(options.cwd);
      const child = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
      });
      child.stdin.resume();
      child.stdin.on("end", () => {
        child.stdout.end(JSON.stringify(answer.result));
        child.stderr.end();
        child.emit("close", answer.code, null);
      });
      return child as unknown as ReturnType<typeof spawn>;
    });
    const dir = mkdtempSync(join(tmpdir(), "smithable-replay-"));
    try {
      const result = claudeCases[name](dir);
      if (outcome === "bad") await expect(result).rejects.toBeInstanceOf(FailedAnswerError);
      else if (name === "coder")
        await expect(result).resolves.toMatchObject({ provider: "claude-code" });
      else await expect(result).resolves.toMatchObject({ text: '{"status":"ready"}' });
      expect(spawnClaude).toHaveBeenCalledTimes(1);
      const [command, args, options] = spawnClaude.mock.calls[0] ?? [];
      expect(command).toBe("claude");
      expect(args).toContain("--strict-mcp-config");
      expect(args).toContain("--no-session-persistence");
      expect(args?.[args.indexOf("--model") + 1]).toBe(model);
      if (name === "assistant") {
        expect(args?.[args.indexOf("--tools") + 1]).toBe("");
        expect(basename(String(options?.cwd))).toMatch(/^smithable-claude-/);
        expect(assistantFiles).toEqual([]);
      } else {
        expect(options?.cwd).toBe(dir);
        expect(args?.[args.indexOf("--permission-mode") + 1]).toBe("dontAsk");
        const start = args?.indexOf("--allowedTools") ?? -1;
        expect(start).toBeGreaterThanOrEqual(0);
        const tools = [];
        for (const arg of args?.slice(start + 1) ?? []) {
          if (arg.startsWith("--")) break;
          tools.push(arg);
        }
        expect(tools).toEqual([
          "Read(./**)",
          "Glob(./**)",
          "Grep(./**)",
          "Edit(src/custom/**)",
          "Write(src/custom/**)",
          "Bash(pnpm typecheck)",
        ]);
      }
    } finally {
      spawnClaude.mockReset();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
