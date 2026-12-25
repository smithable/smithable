// Records from a file: Import stands open only for the file whose own check is in.
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { api } from "../api";
import { ImportRecords } from "./EntryTools";

/** What the component keeps between two drawings, in the order it asks for it. */
const kept: unknown[] = [];
let next = 0;
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (first: unknown) => {
    const at = next++;
    if (!(at in kept)) kept[at] = first;
    return [
      kept[at],
      (value: unknown) => {
        kept[at] = value;
      },
    ];
  },
  useRef: (first: unknown) => {
    const at = next++;
    kept[at] ??= { current: first };
    return kept[at];
  },
}));
vi.mock("./pending-edit", () => ({ usePendingEdit: () => {} }));
vi.mock("../api", () => ({ api: { operation: vi.fn() } }));

const run = vi.fn(async () => true);
type Props = Record<string, unknown> & { children?: ReactNode };
const all = (node: ReactNode): ReactElement<Props>[] =>
  Children.toArray(node).flatMap((child) =>
    isValidElement<Props>(child) ? [child, ...all(child.props.children)] : [],
  );
const drawn = () => {
  next = 0;
  return all(ImportRecords({ model: "Customer", run }));
};
const named = (text: string) => {
  const found = drawn().find((e) => e.props.children === text);
  if (!found) throw new Error(`no ${text}`);
  return found.props as Props & { disabled?: boolean; onClick: () => Promise<void> };
};
const preview = () =>
  drawn().find((e) => e.props["aria-label"] === "Import preview")?.props.children;
const choose = (text: string) => {
  const input = drawn().find((e) => e.type === "input")?.props as {
    onChange: (e: unknown) => Promise<void>;
  };
  return input.onChange({ currentTarget: { files: [{ text: async () => text }], value: "x" } });
};
/** The checks asked for, each answered when the test says so. */
const checks: ((answer: { ok: boolean; output: string }) => void)[] = [];

beforeEach(async () => {
  kept.length = 0;
  checks.length = 0;
  run.mockClear();
  vi.mocked(api.operation).mockImplementation(
    () => new Promise((resolve) => checks.push(resolve as (typeof checks)[number])),
  );
  await named("Import records from a file…").onClick();
});

test("Import is shut from the moment another file is chosen until its own check is in", async () => {
  expect(named("Import").disabled).toBe(true);
  const first = choose("first");
  await vi.waitFor(() => expect(checks).toHaveLength(1));
  expect(named("Import").disabled).toBe(true);
  checks[0]?.({ ok: true, output: "1 row" });
  await first;
  expect(preview()).toBe("1 row");
  expect(named("Import").disabled).toBe(false);

  const second = choose("second");
  expect(preview()).toBeUndefined();
  expect(named("Import").disabled).toBe(true);
  await vi.waitFor(() => expect(checks).toHaveLength(2));
  expect(named("Import").disabled).toBe(true);
  checks[1]?.({ ok: true, output: "2 rows" });
  await second;
  await named("Import").onClick();
  expect(run).toHaveBeenCalledWith("importRecords", { model: "Customer", text: "second" });
});

test("a check that answers late, of a file chosen before, neither shows nor opens Import", async () => {
  const first = choose("first");
  await vi.waitFor(() => expect(checks).toHaveLength(1));
  const second = choose("second");
  await vi.waitFor(() => expect(checks).toHaveLength(2));
  checks[1]?.({ ok: false, output: "a column is missing" });
  await second;
  checks[0]?.({ ok: true, output: "1 row" });
  await first;
  expect(preview()).toBe("a column is missing");
  expect(named("Import").disabled).toBe(true);
});
