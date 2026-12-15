import type { Io } from "./io.js";
import { recoverRuntime } from "./op-recovery.js";
import { ProjectBusyError, ProjectLockError, withProjectMutation } from "./project-mutation.js";

/** Runs a CLI or Studio writer and reports a refusal to take its turn as a command result. */
export async function projectCommand(
  dir: string,
  io: Io,
  work: (root: string) => Promise<number>,
): Promise<number> {
  try {
    return await withProjectMutation(dir, (root) =>
      recoverRuntime(root, io) ? work(root) : Promise.resolve(1),
    );
  } catch (error) {
    if (!(error instanceof ProjectBusyError || error instanceof ProjectLockError)) throw error;
    io.err(`${error.message}\n`);
    return 1;
  }
}
