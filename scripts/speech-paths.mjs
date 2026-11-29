// Whether a change asks for test-studio's speech checks on its own pull request: ci.yml's scope
// step pipes the changed paths in and reads "true" or "false". The full check does not run on a
// pull request unless asked for, and Studio's smoke test starts no call.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Studio's speech code (calls and the voice detector), the checks of it, and what runs them. */
const SPEECH =
  /^(apps\/studio\/src\/speech\/|scripts\/(studio-speech-checks|studio-guide-speech-checks|studio-question-checks|first-look-browser|speech-paths)\.mjs$)/;

export const speechChanged = (paths) => paths.some((path) => SPEECH.test(path));

if (process.argv[1] === fileURLToPath(import.meta.url))
  console.log(speechChanged(readFileSync(0, "utf8").split("\n")));
