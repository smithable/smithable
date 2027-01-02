// Sample people must not be real ones. Whatever the model writes, every address in a sample
// record is at example.com, .org or .net (RFC 2606), and a telephone number is from a range its
// country's numbering authority keeps for fiction, where there is one:
// Sweden 070-174 06 05 to 06 99 (PTS, "Telefonnummer till böcker och filmer"), the United
// Kingdom 01632 960000 to 960999 (Ofcom, "Numbers for drama"), North America 555-0100 to 0199
// (NANPA, "555 line numbers"). Elsewhere a number stays as written.
import type { ModelIR } from "@smithable/core";

// Before the @, a quoted name, or everything one may hold unquoted (RFC 5322 atext): it is kept as
// written, so what is matched beyond the name does no harm, and what is missed would go through.
const ADDRESS =
  /(?:"(?:[^"\\\r\n]|\\.)*"|[\p{L}\p{N}.!#$%&'*+/=?^_`{|}~-]+)@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
const RESERVED = /@(?:[\p{L}\p{N}-]+\.)*example\.(?:com|net|org)$/iu;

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
 * written twice (a record and the reference to it) becomes the same both times and two values
 * never become one. `kept` are the names of the records there already, by model: a reference to
 * that model repeats one.
 */
export function safeContacts(
  currency: string | undefined,
  kept: Readonly<Record<string, readonly (string | number)[]>>,
) {
  const addresses = new Map<string, string>();
  const taken = new Set<string>();
  const numbers = new Map<string, string>();
  const address = (written: string) => {
    if (RESERVED.test(written)) return written;
    const key = written.toLowerCase();
    let made = addresses.get(key);
    if (made === undefined) {
      const local = written.slice(0, written.lastIndexOf("@"));
      made = `${local}@example.com`;
      for (let n = 2; taken.has(made.toLowerCase()); n++) made = `${local}.${n}@example.com`;
      taken.add(made.toLowerCase());
      addresses.set(key, made);
    }
    return made;
  };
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
    for (const row of rows)
      for (const value of Object.values(row))
        if (typeof value === "string")
          for (const [found] of value.matchAll(ADDRESS))
            if (RESERVED.test(found)) taken.add(found.toLowerCase());
    return rows.map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([key, value]) => {
          if (typeof value !== "string" || links.get(key)?.has(value)) return [key, value];
          return [key, phones.has(key) ? phone(value) : value.replace(ADDRESS, address)];
        }),
      ),
    );
  };
}
