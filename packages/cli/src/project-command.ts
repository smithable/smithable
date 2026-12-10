import type { Io } from "./io.js";
import { ProjectBusyError, ProjectLockError, withProjectMutation } from "./project-mutation.js";

/** Runs a CLI or Studio writer and reports a refusal to take its turn as a command result. */
export async function projectCommand(
  dir: string,
  io: Io,
  work: (root: string) => Promise<number>,
): Promise<number> {
  try {
    return await withProjectMutation(dir, work);
  } catch (error) {
    if (!(error instanceof ProjectBusyError || error instanceof ProjectLockError)) throw error;
    io.err(`${error.message}\n`);
    return 1;
  }
}
