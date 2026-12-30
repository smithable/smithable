import { expect, test } from "vitest";
import studioChat from "../../../apps/studio/src/chat/Chat.tsx?raw";
import studioChatCss from "../../../apps/studio/src/chat/chat.css?raw";
import studioSpeechWords from "../../../apps/studio/src/speech/browser.ts?raw";
import coreCsv from "../../core/src/csv.ts?raw";
import { TEMPLATES } from "./templates.gen.js";

const files: Record<string, string> = {
  ...import.meta.glob("../templates/**", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
  ...import.meta.glob("../templates/.*", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
};

test("templates.gen.ts is in sync with packages/adapter-tanstack/templates/", () => {
  const expectedTemplates: Record<string, string> = {};
  for (const [fullPath, content] of Object.entries(files)) {
    const relPath = fullPath.replace("../templates/", "");
    // Finder leaves it; .gitignore names it, so scripts/embed.mjs embeds none.
    if (relPath === ".DS_Store") continue;
    const key = relPath === "gitignore" ? ".gitignore" : relPath;
    expectedTemplates[key] = content;
  }
  // The one CSV reader is core's, copied in by scripts/embed.mjs (A 238).
  expectedTemplates["src/kit/csv-read.ts"] = coreCsv;
  // The chat's presentation is Studio's (T2775).
  expectedTemplates["src/kit/Chat.tsx"] = studioChat;
  expectedTemplates["src/kit/chat.css"] = studioChatCss;
  // Which browser a company is named for: Studio's Smith and an app's Ask say it alike (T4065).
  expectedTemplates["src/kit/speech-words.ts"] = studioSpeechWords;

  expect(Object.keys(TEMPLATES).sort()).toEqual(Object.keys(expectedTemplates).sort());

  for (const [key, content] of Object.entries(expectedTemplates)) {
    if (key.endsWith(".css") && content === "") {
      expect(TEMPLATES[key]?.length).toBeGreaterThan(0);
      continue;
    }
    expect(TEMPLATES[key], `File ${key} mismatch. Run pnpm embed to sync.`).toBe(content);
  }
});
