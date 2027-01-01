// Smithable app kit: what the component of a page or section of your own gives when it reads again,
// beside the page's address (`address: false` in smithable.yml). A value of the address that is not
// of its kind counts as not given, since a link may be old; a component's own is refused.
import type { Search } from "./params";

/** The checked values of both, or an error for a name that is neither's or a value not of its kind. */
export function givenInput<A extends object, B extends object>(
  sent: Search,
  address: A,
  own: B,
): A & B {
  const all = { ...address, ...own };
  for (const [name, value] of Object.entries(sent))
    if (
      value !== undefined &&
      value !== "" &&
      (!Object.hasOwn(all, name) || (all as Search)[name] === undefined)
    )
      throw new Error(`${name}: not what this page is asked, or not of its kind`);
  return all;
}
