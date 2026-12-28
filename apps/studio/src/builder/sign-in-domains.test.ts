// "Only these email domains" follows the saved file, and keeps what the person typed (T5151).
import type { AuthIR } from "@smithable/core";
import { Children, type ComponentProps, isValidElement, type ReactNode } from "react";
import { expect, test, vi } from "vitest";
import { type BoxText, follow, type Same } from "./pending-edit";
import { SignIn } from "./WhoCan";

const kept: { box?: BoxText } = {};
// The box's own rule (follow), with its state kept here instead of in a drawn component.
vi.mock("./pending-edit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./pending-edit")>()),
  useBoxText: (shown: string, same: Same) => {
    kept.box = follow(kept.box ?? { seen: shown, text: shown }, shown, same);
    return [
      kept.box,
      (next: (box: BoxText) => BoxText) => {
        kept.box = next(kept.box as BoxText);
      },
    ];
  },
}));

type Box = ComponentProps<"input">;
function boxIn(node: ReactNode): Box | undefined {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<Box>(child)) continue;
    if (child.props["aria-label"] === "Only these email domains") return child.props;
    const found = boxIn(child.props.children);
    if (found) return found;
  }
}

/** The tab over a file whose domains change, with what it sent. */
function tab(...saved: string[]) {
  kept.box = undefined;
  const run = vi.fn(async () => true);
  let domains = saved;
  const box = () => {
    const signIn = {
      providers: ["email"],
      selfSignUp: true,
      ...(domains.length && { allowedDomains: domains }),
    };
    return boxIn(SignIn({ auth: { signIn, defaultAccess: "private" } as unknown as AuthIR, run }));
  };
  return {
    run,
    shows: () => box()?.value,
    type: (value: string) => box()?.onChange?.({ target: { value } } as never),
    leave: () => box()?.onBlur?.({} as never),
    file: (...next: string[]) => {
      domains = next;
    },
  };
}

test("domains saved and then undone are off the screen, and leaving the box sends nothing", () => {
  const t = tab();
  t.type("Example.com");
  t.leave();
  expect(t.run).toHaveBeenCalledExactlyOnceWith("setDomains", { domains: ["example.com"] });
  t.file("example.com");
  expect(t.shows()).toBe("example.com");
  t.file();
  expect(t.shows()).toBe("");
  t.leave();
  expect(t.run).toHaveBeenCalledTimes(1);
});

test("a domain added elsewhere is shown, and not taken away by leaving the box", () => {
  const t = tab("a.com");
  expect(t.shows()).toBe("a.com");
  t.file("a.com", "b.com");
  t.leave();
  expect(t.run).not.toHaveBeenCalled();
  expect(t.shows()).toBe("a.com, b.com");
});

test("what is typed is kept when the file changes, and sent when the box is left", () => {
  const t = tab("a.com");
  t.type("a.com, new.com");
  t.file("b.com");
  expect(t.shows()).toBe("a.com, new.com");
  t.leave();
  expect(t.run).toHaveBeenCalledExactlyOnceWith("setDomains", { domains: ["a.com", "new.com"] });
  // Refused: it stays to be corrected.
  expect(t.shows()).toBe("a.com, new.com");
});

test("the same domains typed another way are no change; an emptied box lifts the limit", () => {
  // As written in the file, capitals too: untouched, it is no edit.
  const written = tab("Acme.com");
  written.leave();
  expect(written.run).not.toHaveBeenCalled();
  const t = tab("a.com", "b.com");
  t.type("A.COM b.com a.com");
  t.leave();
  expect(t.run).not.toHaveBeenCalled();
  t.type(" ");
  t.leave();
  expect(t.run).toHaveBeenCalledExactlyOnceWith("setDomains", { domains: ["none"] });
});
