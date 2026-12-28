// The guide's question about the firm: a starter comes with a made-up one, and its name, address and
// number stand on the site until the owner writes their own. Asked once per project in this browser.
import { parse } from "yaml";

/**
 * The made-up firm a content file's `business` still names: a starter's, told by its address at
 * a domain kept for examples (.example), as adminsOf tells a starter's people.
 */
export function sampleFirmOf(content: string | undefined): string | undefined {
  let read: unknown;
  try {
    read = parse(content ?? "");
  } catch {
    return undefined;
  }
  const firm = (read as { business?: { name?: unknown; email?: unknown } } | null)?.business;
  return typeof firm?.name === "string" &&
    typeof firm.email === "string" &&
    firm.email.trim().endsWith(".example")
    ? firm.name
    : undefined;
}
