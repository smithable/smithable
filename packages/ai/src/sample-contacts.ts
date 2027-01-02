// Sample people must not be real ones. Whatever the model writes, the address in an email field of
// a sample record is at example.com, .org or .net (RFC 2606), and a phone field's number is from a range its
// country's numbering authority keeps for fiction, where there is one:
// Sweden 070-174 06 05 to 06 99 (PTS, "Telefonnummer till böcker och filmer"), the United
// Kingdom 01632 960000 to 960999 (Ofcom, "Numbers for drama"), North America 555-0100 to 0199
// (NANPA, "555 line numbers"). Elsewhere a number stays as written. Free text is not searched: the
// drafting model is told to write no address or number there.
import type { ModelIR } from "@smithable/core";

// One whole address: the name before the @ stays, only the domain makes it real.
const ADDRESS = /^((?:"(?:[^"\\]|\\.)*"|[^\s@"<>,;:]+)@)([^\s@"<>,;:]+\.[^\s@"<>,;:]+)$/u;
const RESERVED = /^(?:[^.]+\.)*example\.(?:com|net|org)$/iu;
const WRITTEN = /@((?:[\p{L}\p{M}\p{N}-]+\.)*example\.(?:com|net|org))/giu;

/** The n-th domain that is nobody's: the three reserved ones, then names under the first. */
function nobodys(n: number): string {
  const own = ["example.com", "example.org", "example.net"][n];
  if (own) return own;
  let label = "";
  for (let k = n - 3; k >= 0; k = Math.floor(k / 26) - 1)
    label = String.fromCharCode(97 + (k % 26)) + label;
  return `${label}.example.com`;
}

type Row = Record<string, string | number | boolean>;

/**
 * The number of one country's fiction range that stands for a written one. `nth` counts what that
 * range has given out; past its end a range begins again, as a repeat harms nobody and a number
 * left as written could be a person's.
 */
function fictional(
  number: string,
  nth: (range: "se" | "uk" | "us") => number,
  currency: string | undefined,
): string | undefined {
  const plain = number.replace(/[^\d+]/g, "").replace(/^00/, "+");
  const se = () => String(5 + (nth("se") % 95)).padStart(2, "0");
  const uk = () => `960${String(nth("uk") % 1000).padStart(3, "0")}`;
  const us = () => `555-01${String(nth("us") % 100).padStart(2, "0")}`;
  if (plain.startsWith("+46")) return `+46 70 174 06 ${se()}`;
  if (plain.startsWith("+44")) return `+44 1632 ${uk()}`;
  if (plain.startsWith("+1")) return `+1 202 ${us()}`;
  if (plain.startsWith("+")) return undefined;
  // Without a country code the app's currency says whose national form it is.
  if (currency === "SEK" && plain.startsWith("0")) return `070-174 06 ${se()}`;
  if (currency === "GBP" && plain.startsWith("0")) return `01632 ${uk()}`;
  if (currency === "USD" && plain.length >= 10) return `202-${us()}`;
  return undefined;
}

/**
 * A function that makes one model's drafted rows safe. One for a whole drafting, so a value
 * written twice becomes the same both times. Each domain gets one of its own, passing over those
 * `written` (the model's whole answer) already uses, so two addresses never become one. No record
 * is named by an address or a number (`namedBy` takes neither), so no reference follows one.
 */
export function safeContacts(currency: string | undefined, written: unknown) {
  const fold = (domain: string) => domain.normalize("NFC").toLowerCase();
  const domains = new Map<string, string>();
  const used = new Set(
    Array.from(JSON.stringify(written ?? null).matchAll(WRITTEN), ([, d = ""]) => fold(d)),
  );
  let next = 0;
  const address = (value: string) => {
    const [, name, domain = ""] = ADDRESS.exec(value.trim()) ?? [];
    if (name === undefined || RESERVED.test(domain)) return value;
    let made = domains.get(fold(domain));
    if (made === undefined) {
      do made = nobodys(next++);
      while (used.has(made));
      domains.set(fold(domain), made);
    }
    return `${name}${made}`;
  };
  const numbers = new Map<string, string>();
  const given = { se: 0, uk: 0, us: 0 };
  const phone = (written: string) => {
    let made = numbers.get(written);
    if (made === undefined) {
      made = fictional(written, (range) => given[range]++, currency) ?? written;
      numbers.set(written, made);
    }
    return made;
  };
  return (model: ModelIR, rows: Row[]): Row[] => {
    const safe = new Map(
      model.fields.flatMap((f) => {
        const type = f.type.kind === "scalar" ? f.type.name : undefined;
        const make = type === "email" ? address : type === "phone" ? phone : undefined;
        return make ? [[f.name, make] as const] : [];
      }),
    );
    return rows.map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([key, value]) => [
          key,
          typeof value === "string" ? (safe.get(key)?.(value) ?? value) : value,
        ]),
      ),
    );
  };
}
