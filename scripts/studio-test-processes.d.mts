import type { ChildProcess } from "node:child_process";

export function fixturePids(directory: string): number[];
export function stopStudioFixture(
  studio: ChildProcess | undefined,
  directory: string,
): Promise<boolean>;
export function studioPort(pick?: () => number): Promise<number>;
export function startStudioFixture(
  args: string[],
  options?: { env?: NodeJS.ProcessEnv; cwd?: string; input?: string },
): ChildProcess;
export function studioReady(
  studio: ChildProcess,
  ready: () => boolean | Promise<boolean>,
  milliseconds?: number,
): Promise<void>;
