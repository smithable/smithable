// A refusal is said in Builder's words at every door, and an applied style rule in a notice (T5157).
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, type StyleProposal } from "./api";
import { OwnCode } from "./builder/EntryTools";
import { StyleBar, styleApplied } from "./builder/StyleBar";
import { PeoplePanel } from "./People";

// The hooks of one component called by hand, its state kept here: there is no DOM in these tests.
const hooks = vi.hoisted(() => ({ at: 0, kept: [] as unknown[] }));
vi.mock("react", async (importOriginal) => {
  const slot = (first: () => unknown) => {
    const at = hooks.at++;
    if (!(at in hooks.kept)) hooks.kept[at] = first();
    return at;
  };
  return {
    ...(await importOriginal<typeof import("react")>()),
    useEffect: () => {},
    useRef: (first: unknown) => hooks.kept[slot(() => ({ current: first }))],
    useState: (first: unknown) => {
      const at = slot(() => (typeof first === "function" ? first() : first));
      const set = (next: unknown) => {
        hooks.kept[at] = typeof next === "function" ? next(hooks.kept[at]) : next;
      };
      return [hooks.kept[at], set];
    },
  };
});
vi.mock("./code-jump", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./code-jump")>()),
  useCodeModeOn: () => true,
}));

type Props = Record<string, unknown> & { children?: ReactNode; onClick?: () => unknown };
const text = (node: ReactNode): string =>
  Children.toArray(node)
    .map((c) => (isValidElement<Props>(c) ? text(c.props.children) : String(c)))
    .join("");
function button(node: ReactNode, label: string): Props | undefined {
  for (const c of Children.toArray(node)) {
    if (!isValidElement<Props>(c)) continue;
    if (c.props.onClick && text(c.props.children) === label) return c.props;
    const found = button(c.props.children, label);
    if (found) return found;
  }
}
/** Presses a component's button and gives what it shows once that is answered. */
async function pressed(draw: () => ReactElement, label: string): Promise<string> {
  const drawn = () => {
    hooks.at = 0;
    return draw();
  };
  button(drawn(), label)?.onClick?.();
  await new Promise((r) => setTimeout(r));
  return text(drawn());
}

beforeEach(() => {
  hooks.kept = [];
});
afterEach(() => void vi.restoreAllMocks());

const RAW = [
  "addSampleUser would make smithable.yml invalid.",
  "smithable.yml:39:18  error  The page has no title.",
  "    hint: Give it one.",
].join("\n");
const PLAIN = "The page has no title.\nGive it one.";
const refused = async () => ({ ok: false, output: RAW });

const style: StyleProposal = {
  kind: "style",
  id: "p1",
  css: "",
  selector: "",
  hash: "h",
  where: { kind: "page", page: "shop" },
  revision: "r",
  warnings: [],
};

test("a style rule refused is said in plain words; one applied is handed on", async () => {
  const onClose = vi.fn();
  const bar = () => StyleBar({ style, request: "", pages: ["shop"], onClose });
  vi.spyOn(api, "styleApply").mockImplementation(refused);
  const shown = await pressed(bar, "Apply");
  expect(shown).toContain(PLAIN);
  expect(shown).not.toContain("smithable.yml");
  expect(onClose).not.toHaveBeenCalled();
  const applied = { ok: true, output: "Style rule ab on page shop", change: "c1" };
  vi.spyOn(api, "styleApply").mockResolvedValue(applied);
  await pressed(bar, "Apply");
  expect(onClose).toHaveBeenCalledExactlyOnceWith(applied);
  expect(styleApplied(style, applied)).toEqual({
    ok: true,
    text: "Applied the style rule on the page shop.",
    change: "c1",
  });
});

test("a page whose code cannot be made one's own says why in plain words", async () => {
  vi.spyOn(api, "customize").mockImplementation(refused);
  const own = () => OwnCode({ page: "shop", own: false }) as ReactElement;
  const shown = await pressed(own, "Make this page's code your own");
  expect(shown).toContain(PLAIN);
  expect(shown).not.toContain("smithable.yml");
});

test("a sample user who cannot be taken away says why in plain words", async () => {
  vi.spyOn(api, "operation").mockImplementation(refused);
  const state = {
    running: false,
    people: [{ id: "ada", name: "Ada", role: "visitor" }],
    feed: [],
  } as never;
  const panel = () =>
    PeoplePanel({ state, onState: () => {}, onFollow: () => {}, onClose: () => {} });
  const shown = await pressed(panel, "Remove");
  expect(shown).toContain(PLAIN);
  expect(shown).not.toContain("smithable.yml");
});
