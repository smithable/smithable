// Sample people must not be real ones. Whatever the model writes, every address in a sample
// record is at example.com, .org or .net (RFC 2606), and a telephone number is from a range its
// country's numbering authority keeps for fiction, where there is one:
// Sweden 070-174 06 05 to 06 99 (PTS, "Telefonnummer till böcker och filmer"), the United
// Kingdom 01632 960000 to 960999 (Ofcom, "Numbers for drama"), North America 555-0100 to 0199
// (NANPA, "555 line numbers"). Elsewhere a number stays as written.
import type { ModelIR } from "@smithable/core";

// Only the domain makes an address real, so that alone is read and rewritten: an @ and the labels
// after it, the last starting with two letters ("2 pcs @2.50" is a price). Whatever stands before
// the @, quoted or accented, stays as written. Not a domain: what follows an @ right after a slash
// (a profile's link), and what another @ follows. A quoted name before an @ is passed over whole (the
// first group), so a domain inside it stays too.
const DOMAIN =
  /((?<![\p{L}\p{N}])"(?:[^"\\\r\n]|\\.)*"(?=@))|(?<!\/)@((?:[\p{L}\p{M}\p{N}-]+\.)+\p{L}[\p{L}\p{M}][\p{L}\p{M}\p{N}-]*)(?![\p{L}\p{M}\p{N}-]|\.[\p{L}\p{N}]|@)/gu;
const RESERVED = /^(?:[\p{L}\p{M}\p{N}-]+\.)*example\.(?:com|net|org)$/iu;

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

/** The number of one country's fiction range that stands for the n-th number written. */
function fictional(number: string, n: number, currency: string | undefined): string | undefined {
  const plain = number.replace(/[^\d+]/g, "").replace(/^00/, "+");
  const two = String(5 + (n % 95)).padStart(2, "0");
  if (plain.startsWith("+46")) return `+46 70 174 06 ${two}`;
  if (plain.startsWith("+44")) return `+44 1632 960${String(n % 1000).padStart(3, "0")}`;
  const us = `555-01${String(n % 100).padStart(2, "0")}`;
  if (plain.startsWith("+1")) return `+1 202 ${us}`;
  if (plain.startsWith("+")) return undefined;
  // Without a country code the app's currency says whose national form it is.
  if (currency === "SEK" && plain.startsWith("0")) return `070-174 06 ${two}`;
  if (currency === "GBP" && plain.startsWith("0"))
    return `01632 960${String(n % 1000).padStart(3, "0")}`;
  if (currency === "USD" && plain.length >= 10) return `202-${us}`;
  return undefined;
}

/**
 * A function that makes one model's drafted rows safe. One for a whole drafting, so a value
 * written twice (a record and the reference to it) becomes the same both times. Each domain gets
 * one of its own, passing over those `written` (the model's whole answer) already uses, so two
 * addresses never become one. `kept` are the names of the records there already, by model: a
 * reference to that model repeats one.
 */
export function safeContacts(
  currency: string | undefined,
  kept: Readonly<Record<string, readonly (string | number)[]>>,
  written: unknown,
) {
  const fold = (domain: string) => domain.normalize("NFC").toLowerCase();
  const domains = new Map<string, string>();
  const used = new Set<string>();
  for (const [, , domain = ""] of JSON.stringify(written ?? null).matchAll(DOMAIN))
    if (RESERVED.test(domain)) used.add(fold(domain));
  let next = 0;
  const address = (found: string, quoted: string | undefined, domain: string) => {
    if (quoted !== undefined || RESERVED.test(domain)) return found;
    let made = domains.get(fold(domain));
    if (made === undefined) {
      do made = nobodys(next++);
      while (used.has(made));
      domains.set(fold(domain), made);
    }
    return `@${made}`;
  };
  const numbers = new Map<string, string>();
  const phone = (written: string) => {
    let made = numbers.get(written);
    if (made === undefined) {
      made = fictional(written, numbers.size, currency) ?? written;
      numbers.set(written, made);
    }
    return made;
  };
  return (model: ModelIR, rows: Row[]): Row[] => {
    const links = new Map(
      model.fields.flatMap((f) =>
        f.type.kind === "relation"
          ? [[f.name, new Set(kept[f.type.model]?.map(String))] as const]
          : [],
      ),
    );
    const phones = new Set(
      model.fields
        .filter((f) => f.type.kind === "scalar" && f.type.name === "phone")
        .map((f) => f.name),
    );
    return rows.map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([key, value]) => {
          if (typeof value !== "string" || links.get(key)?.has(value)) return [key, value];
          return [key, phones.has(key) ? phone(value) : value.replace(DOMAIN, address)];
        }),
      ),
    );
  };
}
