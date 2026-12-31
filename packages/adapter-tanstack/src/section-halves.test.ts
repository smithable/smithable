import { validateAuth, validateContent, validateSpec, validateUx } from "@smithable/core";
import { expect, test, vi } from "vitest";
import { generateApp } from "./generate.js";

// What stands beside a landing section's words: a call to action's picture or contact details, a
// text's heading, an FAQ's answers (docs/spec/v0.1.md, sections).

type Props = Record<string, unknown>;
type Element = { type: unknown; props: Props };
const element = (type: unknown, props: Props) => ({ type, props });
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("@tanstack/react-router", () => ({ Link: "a" }));
vi.mock("lucide-react", () => ({
  ChevronDown: "i",
  Clock: "i",
  Mail: "i",
  MapPin: "i",
  Phone: "i",
}));
vi.mock("#/lib/utils", () => ({
  cn: (...names: unknown[]) => names.flat(9).filter(Boolean).join(" "),
}));
vi.mock("#/components/ui/button", () => ({
  buttonVariants: ({ variant }: { variant: string }) => `button-${variant}`,
}));

const kit = async (part: string, name: string) => {
  const path: string = `../templates/src/kit/Landing${part}.tsx`;
  return ((await import(path)) as Record<string, (props: Props) => Element>)[name] as (
    props: Props,
  ) => Element;
};
/** Every element drawn, in reading order, the kit's own components opened. */
const all = (node: unknown): Element[] => {
  if (Array.isArray(node)) return node.flatMap(all);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const e = node as Element;
  if (typeof e.type === "function") return all((e.type as (props: Props) => unknown)(e.props));
  return [e, ...all(e.props.children)];
};
const words = (node: unknown): string[] =>
  typeof node === "string"
    ? [node]
    : Array.isArray(node)
      ? node.flatMap(words)
      : node && typeof node === "object" && "props" in node
        ? typeof (node as Element).type === "function"
          ? words(((node as Element).type as (props: Props) => unknown)((node as Element).props))
          : words((node as Element).props.children)
        : [];
const classOf = (e: Element | undefined) => String(e?.props.className ?? "");
const image = { src: "/images/quay.webp", alt: "The quay" };
const contact = { address: "Storagatan 1", phone: "+358 18 1", hours: "Mon 9-16" };
const link = { to: "/book", label: "Book a time" };

test("a call to action has its picture beside its words, whole, and never behind them", async () => {
  const CallToAction = await kit("CallToAction", "CallToAction");
  const drawn = CallToAction({ title: "Ready?", text: "Come by.", link, layout: "picture", image });
  const parts = all(drawn);
  expect(parts[0]?.props["data-layout"]).toBe("picture");
  expect(parts.filter((e) => e.type === "img").map((e) => e.props.src)).toEqual([image.src]);
  expect(classOf(parts.find((e) => e.type === "img"))).not.toContain("object-cover");
  // The words and the button first, whatever stands beside them.
  expect(
    parts.map((e) => e.type).filter((type) => ["h2", "a", "img"].includes(String(type))),
  ).toEqual(["h2", "a", "img"]);
  // One column up to lg.
  const box = parts.find((e) => e.props["data-part"] === "call-to-action");
  for (const [, at] of classOf(box).matchAll(/(\S*)grid-cols/g)) expect(at).toBe("lg:");
});

test("a call to action has its button over the site's contact details, in the words' own color", async () => {
  const CallToAction = await kit("CallToAction", "CallToAction");
  const drawn = CallToAction({ title: "Ready?", link, layout: "contact", contact });
  const parts = all(drawn);
  expect(parts[0]?.props["data-layout"]).toBe("contact");
  expect(parts.filter((e) => e.type === "a").map((e) => e.props.href ?? e.props.to)).toEqual([
    "/book",
    expect.stringContaining("google.com/maps"),
    "tel:+358181",
  ]);
  expect(words(drawn)).toEqual(
    expect.arrayContaining(["Ready?", "Book a time", "Storagatan 1", "Mon 9-16"]),
  );
  const half = parts.find((e) => classOf(e).includes("[&_.text-primary-text]:text-current"));
  expect(all(half).filter((e) => e.type === "dl")).toHaveLength(1);
});

test("a call to action with nothing to put beside its words is drawn as it always was", async () => {
  const CallToAction = await kit("CallToAction", "CallToAction");
  const plain = JSON.stringify(CallToAction({ title: "Ready?", link }));
  expect(JSON.stringify(CallToAction({ title: "Ready?", link, layout: "picture" }))).toBe(plain);
  expect(
    JSON.stringify(CallToAction({ title: "Ready?", link, layout: "contact", contact: {} })),
  ).toBe(plain);
});

test("a text's heading stands beside its paragraphs from lg, and only where it has both", async () => {
  const TextSection = await kit("Text", "TextSection");
  const drawn = (props: Props) => all(TextSection({ id: "story", ...props }));
  const beside = drawn({ title: "Our story", text: "One.\n\nTwo.", heading: "aside" });
  const grid = beside.find((e) => e.props["data-heading"] === "aside");
  for (const [, at] of classOf(grid).matchAll(/(\S*)grid-cols/g)) expect(at).toBe("lg:");
  expect(all(grid).map((e) => e.type)).toEqual([
    "div",
    "div",
    "fragment",
    "h2",
    "div",
    "div",
    "p",
    "p",
  ]);
  for (const props of [
    { title: "Our story" },
    { text: "One." },
    { title: "Our story", text: "One." },
  ])
    expect(
      drawn({ ...props, ...(props.title && props.text ? {} : { heading: "aside" }) }).some(
        (e) => e.props["data-heading"],
      ),
    ).toBe(false);
});

test("an FAQ's answers stand beside their questions, or four across, with a rule from a wide screen", async () => {
  const Faq = await kit("Faq", "Faq");
  const items = ["a", "b", "c", "d", "e"].map((x) => ({ question: `${x}?`, answer: `${x}.` }));
  const drawn = (props: Props) => all(Faq({ title: "Questions", items, ...props }));
  for (const props of [{ layout: "rows" }, { layout: "list", columns: 4 }]) {
    const parts = drawn(props);
    // Every question is followed by its own answer, for a screen reader and a phone alike.
    expect(
      parts.filter((e) => e.type === "dt" || e.type === "dd").map((e) => e.props.children),
    ).toEqual(items.flatMap((item) => [item.question, item.answer]));
    expect(parts.filter((e) => /\bborder-s\b/.test(classOf(e)))).toHaveLength(5);
  }
  const answer = drawn({ layout: "rows" }).find((e) => e.type === "dd");
  expect(classOf(answer)).toContain("md:border-s");
  const four = (props: Props) =>
    classOf(drawn({ layout: "list", columns: 4, ...props }).find((e) => e.type === "dl"));
  expect(four({})).toContain("lg:grid-cols-4");
  // Two thirds of the width beside a heading hold two.
  expect(four({ heading: "aside" })).not.toContain("lg:grid-cols-4");
  const before = drawn({ layout: "list", columns: 2 });
  expect(before.some((e) => /\bborder-s\b/.test(classOf(e)))).toBe(false);
});

const spec = `smithable: 0.1
app: { name: Workshop }
pages:
  home:
    route: /
    landing:
      hero: {}
      story: { text: }
      contact: {}
      callToAction: {}
`;
const texts = (contactText: string, pictured: boolean) => `smithableContent: 0.1
pages:
  home:
    story: { title: Our story, text: Since 1990. }
    contact: { ${contactText} }
    callToAction: { title: Visit us${pictured ? ", image: { src: images/quay.webp, alt: The quay }" : ""} }
`;

function generated(
  look: string | undefined,
  contactText = "address: Storagatan 1",
  pictured = false,
) {
  const { ir } = validateSpec({ path: "smithable.yml", text: spec });
  if (!ir) throw new Error("Invalid spec fixture");
  const { auth } = validateAuth(
    { path: "smithable.auth.yml", text: "smithableAuth: 0.1\nsignIn: none\n" },
    ir,
  );
  const { content } = validateContent(
    { path: "smithable.content.yml", text: texts(contactText, pictured) },
    ir,
  );
  const { ux } = validateUx(
    {
      path: "smithable.ux.yml",
      text: `smithableUx: 0.1\n${look ? `pages:\n  home:\n    sections:\n      ${look}\n` : ""}`,
    },
    ir,
  );
  if (!auth || !content || !ux) throw new Error("Invalid fixture");
  return generateApp(ir, { smithableVersion: "0.0.0", auth, content, ux });
}
const page = (files: ReturnType<typeof generated>) =>
  files.find(({ path }) => path === "src/routes/index.tsx")?.content ?? "";

test("the page gives a call to action the site's contact details or its picture, and says neither without one", () => {
  const contacts = page(generated("callToAction: { layout: contact }"));
  expect(contacts).toContain('layout="contact"');
  // The site's own details, never written out a second time.
  expect(contacts).toContain("contact={site.contact}");
  const pictured = page(generated("callToAction: { layout: picture }", undefined, true));
  expect(pictured).toContain('layout="picture"');
  expect(pictured).toContain("image={");
  expect(pictured).not.toContain("background={");
  expect(page(generated(undefined, undefined, true))).toContain("background={");
  // Contact details beside words that stand on the picture.
  const both = page(generated("callToAction: { layout: contact }", undefined, true));
  expect(both).toContain("background={");
  expect(both).toContain("contact={site.contact}");
  // Nothing to put there: the app is the same, byte for byte, as one that says no layout.
  const bare = "title: Write to us";
  expect(generated("callToAction: { layout: contact }", bare)).toEqual(generated(undefined, bare));
  expect(generated("callToAction: { layout: picture }")).toEqual(generated(undefined));
  expect(generated("callToAction: { layout: standard }")).toEqual(generated(undefined));
});

test("a text's heading look reaches its page", () => {
  expect(page(generated("story: { heading: aside }"))).toContain('heading="aside"');
  expect(page(generated(undefined))).not.toContain("heading=");
});
