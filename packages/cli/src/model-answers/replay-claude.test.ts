import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { FailedAnswerError } from "@smithable/ai";
import { expect, test, vi } from "vitest";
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
    let request: string | undefined;
    spawnClaude.mockImplementationOnce((command, args) => {
      const child = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
      });
      const chunks: Buffer[] = [];
      child.stdin.on("data", (chunk: Buffer) => chunks.push(chunk));
      child.stdin.on("end", () => {
        request = createHash("sha256")
          .update(JSON.stringify([command, args, Buffer.concat(chunks).toString()]))
          .digest("hex");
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
      expect(
        request,
        "Claude Code arguments or prompt changed. Re-record after reviewing the change.",
      ).toBe(answer.request);
    } finally {
      spawnClaude.mockReset();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
