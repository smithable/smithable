// A printed document's lines can be wider than a phone: they scroll in their own box (T6570).
import { expect, test, vi } from "vitest";

type Props = Record<string, unknown>;
type Element = { type: unknown; props: Props };

const element = (type: unknown, props: Props) => ({ type, props });
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("@tanstack/react-router", () => ({ Link: "a" }));
vi.mock("#/components/ui/button", () => ({ Button: "button" }));
vi.mock("#/lib/utils", () => ({ cn: () => "" }));

/** The class of each element that holds a table directly. */
const boxes = (node: unknown): unknown[] => {
  if (Array.isArray(node)) return node.flatMap(boxes);
  if (!node || typeof node !== "object") return [];
  const { type, props } = node as Element;
  if (typeof type === "function") return boxes(type(props));
  const children = [props.children].flat() as Element[];
  const holds = children.some((child) => child?.type === "table");
  const own = holds ? [[props.className, props.tabIndex, props["aria-label"]]] : [];
  return [...own, ...boxes(props.children)];
};

test("a document's lines table stands in a box that scrolls on screen, by keyboard too", async () => {
  const path: string = "../templates/src/kit/Document.tsx";
  const { RecordDocument } = (await import(path)) as {
    RecordDocument: (props: Props) => unknown;
  };
  const ui = { model: "Line", fields: [{ name: "text", label: "Text", kind: "string" }] };
  const drawn = RecordDocument({
    app: { name: "App" },
    title: "Invoice",
    record: { ui: { ...ui, fields: [] }, row: {}, show: [] },
    lines: { ui, rows: [], show: ["text"] },
  });
  expect(boxes(drawn)).toEqual([["overflow-x-auto print:overflow-visible", 0, "Invoice"]]);
});
