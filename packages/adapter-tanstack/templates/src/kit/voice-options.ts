interface Voice {
  name: string;
  lang: string;
}

const compare = (a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1);
const languageTag = (lang: string) => lang.replaceAll("_", "-").toLowerCase();

/** Display order follows the app's fallback voice, then the provider identities. */
export function voiceOptions(
  voices: readonly Voice[],
  defaultVoice: string | undefined,
  locale: string,
  numberLabel = (index: number) => `Voice ${index}`,
) {
  const ordered = [...voices].sort(
    (a, b) =>
      Number(b.name === defaultVoice) - Number(a.name === defaultVoice) ||
      compare(a.name, b.name) ||
      compare(languageTag(a.lang), languageTag(b.lang)),
  );
  const mixed = new Set(ordered.map((voice) => languageTag(voice.lang))).size > 1;
  const names =
    mixed && typeof Intl.DisplayNames === "function"
      ? new Intl.DisplayNames([locale], { type: "language" })
      : undefined;
  return ordered.map((voice, index) => {
    const tag = languageTag(voice.lang);
    let region = mixed ? tag : "";
    if (region && names) {
      try {
        region = names.of(tag) ?? region;
      } catch {
        // Some system voices expose a tag that Intl does not recognise.
      }
    }
    const label = numberLabel(index + 1);
    return { value: voice.name, label: region ? `${label} (${region})` : label };
  });
}
