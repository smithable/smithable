// `smithable translate <language>`: a language file's first draft by the configured model
// (docs/design/languages.md §1). The texts still empty in that language are put into it a
// part at a time and saved with setTexts as one change, which undo takes back.

import { costOf, draftTranslation, type TranslationDraft, type Untranslated } from "@smithable/ai";
import { LANGUAGES, type Language, textPaths, textsToTranslate } from "@smithable/core";
import { aiProviders, goBackFirst, providersFor, unsaidLocations } from "./ask.js";
import { answered, oneChange } from "./hosted-change.js";
import type { Io } from "./io.js";
import { type OpFlags, withOperationMutation } from "./op.js";
import { pausedText } from "./paused.js";
import { askSpec } from "./validate.js";

const WHY: Record<Untranslated, string> = {
  "cut-off": "the model's answer was cut off",
  unreadable: "the model's answer could not be read",
  unreachable: "the model could not be reached or did not answer in time",
  paused: "free building is paused",
  placeholders: "the model changed a placeholder like {name}",
  "left-out": "the model left them out",
};

/** What a draft left empty and why, on one line: Studio shows only the last line said. */
function leftEmpty({ missing, paused }: TranslationDraft): string {
  const parts = Object.entries(missing).map(
    ([why, paths]) => `${paths.length} (${WHY[why as Untranslated]})`,
  );
  return `${parts.length ? ` Still empty: ${parts.join(", ")}.` : ""}${paused ? ` ${pausedText(paused)}` : ""}`;
}

export async function translate(
  dir: string,
  io: Io,
  language: string | undefined,
  flags: Partial<Pick<OpFlags, "yes" | "cutOffApart" | "outcome">> = {},
): Promise<number> {
  if (!language || !LANGUAGES.includes(language as Language)) {
    io.err(`translate needs one of the app's other languages, like: smithable translate sv\n`);
    return 2;
  }
  const back = await goBackFirst(dir, io, flags);
  if (back !== true) return back;
  const { ir, content } = askSpec(dir, io);
  if (!ir || !content) return 1;
  const translation = content.translations?.[language as Language];
  if (!content.languages?.includes(language as Language) || !translation) {
    io.err(
      `The app is not in "${language}": add it first (smithable op addLanguage ${language}).\n`,
    );
    return 1;
  }
  const said = textPaths(translation);
  const empty = Object.fromEntries(
    [...textsToTranslate(content, ir)].filter(([path]) => !said.get(path)?.trim()),
  );
  const count = Object.keys(empty).length;
  if (!count) {
    io.out(`Every text already has its words in ${language}.\n`);
    return 0;
  }
  const one = oneChange("change");
  const providers = one.providers(providersFor(process.env, dir));
  if (!providers.length) {
    if (!aiProviders().length) {
      io.err(
        "No model is configured to draft the texts (docs/ai.md). Use setText or Studio's Languages tab.\n",
      );
      return 1;
    }
    const unsaid = unsaidLocations(process.env, dir);
    io.err(
      `${unsaid ? `${unsaid} ` : ""}No model is available to draft the texts. Check ai.policy and SMITHABLE_AI_POLICY (docs/ai.md), or use Studio's Languages tab.\n`,
    );
    return 1;
  }
  const draft = await answered(
    one,
    draftTranslation({
      texts: empty,
      from: content.language,
      to: language,
      providers,
    }),
    (answer) => Object.keys(answer.texts).length > 0,
  );
  if (one.refunded) {
    io.err(`${pausedText({ reason: "change", fault: true, until: new Date().toISOString() })}\n`);
    return 1;
  }
  const drafted = Object.keys(draft.texts).length;
  if (!drafted) {
    io.err(
      `${draft.paused ? pausedText(draft.paused) : `No texts were drafted; nothing was changed.${leftEmpty(draft)}`}\n`,
    );
    return 1;
  }
  const left = leftEmpty(draft);
  for (const [why, paths] of Object.entries(draft.missing))
    io.out(`Left empty, ${WHY[why as Untranslated]}: ${paths.join(", ")}\n`);
  const last = draft.usage.at(-1);
  const cost = costOf(draft.usage);
  const trailer = `Smithable-AI: ${JSON.stringify({
    request: `translate ${language}`,
    tier: last?.tier,
    model: last?.model,
    tokens: draft.usage.reduce((n, u) => n + u.inputTokens + u.outputTokens, 0),
    cost: cost && Number(cost.toFixed(6)),
    currency: last?.currency,
  })}`;
  return withOperationMutation(dir, io, async (root, run) => {
    const now = askSpec(root, io);
    if (!now.ir || !now.content) return 1;
    const target = now.content.translations?.[language as Language];
    if (
      now.content.language !== content.language ||
      !now.content.languages?.includes(language as Language) ||
      !target
    ) {
      io.err("The app's languages changed while these texts were being drafted. Draft again.\n");
      return 1;
    }
    const source = textsToTranslate(now.content, now.ir);
    const translated = textPaths(target);
    const texts = Object.fromEntries(
      Object.entries(draft.texts).filter(
        ([path]) =>
          Object.hasOwn(empty, path) &&
          source.get(path) === empty[path] &&
          !translated.get(path)?.trim(),
      ),
    );
    const saved = Object.keys(texts).length;
    if (!saved) {
      io.out(
        `The drafted texts changed or already have translations. Nothing was written.${left}\n`,
      );
      return 0;
    }
    // One interrupted while the texts were drafted was asked about by nobody: this yes is none to it.
    const code = await run(
      "setTexts",
      { texts, language },
      { yes: true, cutOffApart: true, outcome: flags.outcome, trailer },
    );
    if (code === 0)
      io.out(
        `${saved} of ${count} texts drafted in ${language} by ${draft.models.join(" and ") || "the model"}: read them in Studio's Languages tab or smithable.content.${language}.yml.${left}\n`,
      );
    return code;
  });
}
