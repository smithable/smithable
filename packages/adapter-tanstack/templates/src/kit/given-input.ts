// Smithable app kit: what the component of a page or section of your own gives when it reads again,
// beside the page's address (`address: false` in smithable.yml). A value of the address that is not
// of its kind counts as not given, since a link may be old; a component's own is refused.
import type { Search } from "./params";

/**
 * The checked values of both. An error for a name that is neither's, and for a component's own value
 * that is not of its kind as it was sent: an address's "true" is a yes, a component's is a text.
 */
export function givenInput<A extends object, B extends object>(
  sent: Search,
  address: A,
  own: B,
): A & B {
  for (const [name, value] of Object.entries(sent)) {
    const known = Object.hasOwn(own, name)
      ? value === undefined || (own as Search)[name] === value
      : Object.hasOwn(address, name);
    if (!known) throw new Error(`${name}: not what this page is asked, or not of its kind`);
  }
  return { ...address, ...own };
}
