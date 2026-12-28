// Which browser a visitor has, for the line that says where the voice goes. Studio's speech words
// (./words.ts) and every generated app's Ask (src/kit/speech-words.ts, embedded by
// scripts/embed.mjs) share it, so this file names no product: a detached app mentions none.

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
