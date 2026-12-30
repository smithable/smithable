// Opt-in field number formats, in the reader's region where the browser names one.
import { numberText } from "./formats";

type NumberFormat = "plain" | "percent" | number;

export const FALLBACK_NUMBER_LOCALE = "en-US";
export const NUMBER_LOCALE_HEADER = "accept-language";
let localeFrom: () => string | undefined = () => undefined;

/** The page uses the server's chosen locale again when the browser takes over. */
export function numberLocaleFrom(source: () => string | undefined): void {
  localeFrom = source;
}

export function numberLocale(): string {
  return localeFrom() ?? FALLBACK_NUMBER_LOCALE;
}

/** An Accept-Language preference with a known region, highest quality first. */
export function numberLocaleOf(header: string): string {
  const preferences = header
    .split(",")
    .map((part) => {
      const [tag = "", weight] = part.trim().split(/\s*;\s*/, 2);
      const q = weight === undefined ? 1 : Number(/^q=(\d(?:\.\d{0,3})?)$/i.exec(weight)?.[1]);
      return { tag, q };
    })
    .filter(({ q }) => q > 0 && q <= 1)
    .sort((a, b) => b.q - a.q);
  for (const { tag } of preferences) {
    try {
      const { baseName, region } = new Intl.Locale(tag);
      if (region && region !== "ZZ" && Intl.NumberFormat.supportedLocalesOf(baseName).length)
        return baseName;
    } catch {
      // A wildcard or a malformed preference supplies no region.
    }
  }
  return FALLBACK_NUMBER_LOCALE;
}

const requestLocales = new WeakMap<Headers, string>();

export function requestNumberLocale(headers: Headers): string {
  const found = requestLocales.get(headers);
  if (found) return found;
  const locale = numberLocaleOf(headers.get(NUMBER_LOCALE_HEADER) ?? "");
  requestLocales.set(headers, locale);
  return locale;
}

// Keep formatters for the current locale. There are only as many as the spec's formats.
let lastLocale: string | undefined;
const formats = new Map<NumberFormat, Intl.NumberFormat>();

export function fieldNumberText(value: number, format?: NumberFormat, inLocale?: string): string {
  if (format === undefined) return numberText(value);
  const locale = inLocale ?? numberLocale();
  if (locale !== lastLocale) {
    formats.clear();
    lastLocale = locale;
  }
  let formatter = formats.get(format);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      useGrouping: format !== "plain",
      minimumFractionDigits: typeof format === "number" ? format : 0,
      maximumFractionDigits: typeof format === "number" ? format : 3,
    });
    formats.set(format, formatter);
  }
  const shown = formatter.format(value);
  // The number already holds percentage points. Keep its scale and add the unit.
  return format === "percent" ? `${shown}\u00a0%` : shown;
}
