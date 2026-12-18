// Speech for Smith, the rules that need no browser (docs/design/smith-speech.md §3, §5): what of
// a line is read and in which pieces, which voices the policy allows, and the line that says where
// the voice goes. The browser provider and the controls build on these.

/** What a line says aloud: no code, links or tables; a list read to five items and "and N more". */
export function spoken(text: string): string {
  const lines = text
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`[^`]*`/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .split("\n")
    .filter((l) => !/^\s*\|/.test(l));
  const out: string[] = [];
  let items = 0;
  let skipped = 0;
  for (const line of lines) {
    const item = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line);
    if (!item) {
      if (skipped) out.push(`and ${skipped} more.`);
      items = 0;
      skipped = 0;
      out.push(line);
      continue;
    }
    if (++items <= 5) out.push(item[1] ?? "");
    else skipped++;
  }
  if (skipped) out.push(`and ${skipped} more.`);
  return out
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The pieces a text is spoken in, so speech starts at once and no utterance runs long enough for
 * a browser to cut it off: sentence by sentence, a long one split at a comma.
 */
export function sentences(text: string, longest = 180): string[] {
  const out: string[] = [];
  // Without lookbehind, which Safari before 16.4 cannot parse.
  for (const sentence of (spoken(text).match(/[^.!?]+(?:[.!?]+|$)/g) ?? []).map((t) => t.trim())) {
    if (sentence.length <= longest) {
      if (sentence) out.push(sentence);
      continue;
    }
    let piece = "";
    for (const part of (sentence.match(/[^,]+(?:,|$)/g) ?? []).map((t) => t.trim())) {
      if (piece && piece.length + part.length + 1 > longest) {
        out.push(piece);
        piece = part;
      } else piece = piece ? `${piece} ${part}` : part;
    }
    if (piece) out.push(piece);
  }
  return out;
}

/** A voice as the browser describes it. */
export interface VoiceInfo {
  name: string;
  lang: string;
  localService: boolean;
}

/**
 * The voices Smith may speak with: Studio's language (English now), and under a policy that keeps
 * everything on the device only the ones the browser says run there.
 */
export function usableVoices<V extends VoiceInfo>(voices: V[], onDeviceOnly: boolean): V[] {
  const allowed = voices.filter((v) => /^en\b/i.test(v.lang) && (!onDeviceOnly || v.localService));
  const male = allowed.some((v) => MALE_VOICES.has(v.name));
  return allowed
    .filter((v) => !male || !FEMALE_VOICES.has(v.name))
    .sort(
      (a, b) =>
        Number(b.name === "Google UK English Male") - Number(a.name === "Google UK English Male"),
    );
}

// Exact browser voice identities only. An unfamiliar name says nothing about its voice.
const MALE_VOICES = new Set([
  "Google UK English Male",
  "Daniel",
  "Alex",
  "Fred",
  "Microsoft David - English (United States)",
  "Microsoft Mark - English (United States)",
]);
const FEMALE_VOICES = new Set([
  "Google UK English Female",
  "Google US English",
  "Samantha",
  "Victoria",
  "Karen",
  "Moira",
  "Tessa",
  "Microsoft Zira - English (United States)",
]);

/** Which browser, for the line that says where the voice goes. */
export type Browser = "chrome" | "edge" | "safari" | "firefox" | "other";

/** What the browser says about itself beyond its user agent (navigator.userAgentData.brands, navigator.brave). */
export interface BrowserHints {
  brands?: string[];
  brave?: boolean;
}

/**
 * A company is named only for a browser known for certain. Many browsers carry Chrome's own user
 * agent (Opera, Samsung Internet, Vivaldi, Brave), so "Chrome" needs the "Google Chrome" brand and
 * no other maker's mark; without the brand it is "other". Edge and Safari are known by their own
 * marks; Chrome and Edge on iOS are WebKit and are "other" too (Firefox on iOS stays "firefox", whose line names no company).
 */
export function browserOf(userAgent: string, hints: BrowserHints = {}): Browser {
  if (/Firefox\/|FxiOS\//.test(userAgent)) return "firefox";
  if (
    /EdgiOS\/|CriOS\/|OPiOS\/|OPR\/|Opera|OPT\/|SamsungBrowser\/|Vivaldi\/|YaBrowser\/|DuckDuckGo\/|Brave/i.test(
      userAgent,
    )
  )
    return "other";
  const brands = hints.brands ?? [];
  if (hints.brave || brands.some((b) => /brave|opera|vivaldi|samsung|yandex/i.test(b)))
    return "other";
  if (/Edg(?:A)?\//.test(userAgent)) return "edge";
  // Chrome only when the brands are Chrome's own: "Google Chrome", "Chromium" and the random filler
  // brand. Any other maker named beside them makes it unknown.
  const own = (b: string) => b === "Google Chrome" || b === "Chromium" || /not.?a.?brand/i.test(b);
  if (/Chrome\//.test(userAgent))
    return brands.includes("Google Chrome") && brands.every(own) ? "chrome" : "other";
  if (/Version\/[\d.]+.*Safari\//.test(userAgent)) return "safari";
  return "other";
}

/** Where the voice goes, in one line, shown when the mic is first turned on and in the voice menu. */
export function whereLine(
  provider: "browser" | "service",
  browser: Browser,
  onDevice: boolean,
): string {
  if (provider === "service")
    return "Your voice is sent to Smithable's service, which uses Amazon's speech service in Frankfurt. Nothing is kept but the words.";
  if (onDevice) return "Your voice is written out on this computer.";
  const maker =
    browser === "chrome"
      ? "Google"
      : browser === "edge"
        ? "Microsoft"
        : browser === "safari"
          ? "Apple"
          : "your browser's maker";
  return `Your voice is sent to ${maker} to be written out, and kept under ${maker === "your browser's maker" ? "its" : `${maker}'s`} terms.`;
}
