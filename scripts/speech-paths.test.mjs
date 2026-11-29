import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { speechChanged } from "./speech-paths.mjs";

// The change that started a call another way and reached main with the speech checks not run.
const CALL_CHANGE = [
  "apps/studio/src/App.tsx",
  "apps/studio/src/speech/SpeechControls.tsx",
  "apps/studio/src/speech/call-audio.test.ts",
  "apps/studio/src/speech/call-audio.ts",
  "apps/studio/src/speech/useSpeech.ts",
  "apps/studio/src/speech/vad.ts",
  "docs/design/smith-speech.md",
];

test("a change to calls, speech or the voice detector asks for the speech checks", () => {
  assert.equal(speechChanged(CALL_CHANGE), true);
  for (const path of [
    "studio-speech-checks",
    "studio-guide-speech-checks",
    "studio-question-checks",
  ])
    assert.equal(speechChanged([`scripts/${path}.mjs`]), true, path);
});

test("other Studio files and documents do not", () => {
  assert.equal(
    speechChanged(["apps/studio/src/App.tsx", "scripts/studio-form-checks.mjs", ""]),
    false,
  );
  assert.equal(speechChanged(["docs/design/smith-speech.md"]), false);
});

test("the scope step's pipe answers, and the smoke job runs the checks on it", () => {
  const script = fileURLToPath(new URL("speech-paths.mjs", import.meta.url));
  const asked = spawnSync(process.execPath, [script], {
    input: `${CALL_CHANGE.join("\n")}\n`,
    encoding: "utf8",
  });
  assert.equal(asked.stdout, "true\n");
  const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  assert.match(ci, /speech=\$\(node scripts\/speech-paths\.mjs <<< "\$changed"\)/);
  assert.match(
    ci,
    /if: needs\.scope\.outputs\.speech == 'true'\n\s+run: node scripts\/first-look-browser\.mjs --speech/,
  );
});
