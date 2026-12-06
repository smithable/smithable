import { describe, expect, it } from "vitest";
import { openWhen, settleOpen } from "./open-when";

const entry = () => ({ open: false, dataset: {} as Record<string, string | undefined> });

describe("openWhen", () => {
  it("opens the entries on the way to the target, and no other", () => {
    const models = entry();
    const customer = entry();
    const pages = entry();
    const target = ["models", "Customer", "fields", "homepage"];
    openWhen(["models"], target)(models);
    openWhen(["models", "Customer"], target)(customer);
    openWhen(["pages"], target)(pages);
    expect([models.open, customer.open, pages.open]).toEqual([true, true, false]);
  });

  it("leaves an entry opened by hand open when the target moves elsewhere", () => {
    const models = entry();
    openWhen(["models"], ["models", "Customer"])(models);
    openWhen(["models"], ["pages", "customers"])(models);
    expect(models.open).toBe(true);
    const byHand = entry();
    byHand.open = true;
    openWhen(["models"], undefined)(byHand);
    expect(byHand.open).toBe(true);
  });

  it("opens once for each target: a later render does not undo the maker closing it", () => {
    const models = entry();
    const target = ["models", "Customer"];
    openWhen(["models"], target)(models);
    models.open = false;
    openWhen(["models"], [...target])(models);
    expect(models.open).toBe(false);
    openWhen(["models"], ["models", "Vendor"])(models);
    expect(models.open).toBe(true);
  });

  it("opens again when the target comes back after going elsewhere", () => {
    const models = entry();
    const target = ["models", "Customer"];
    openWhen(["models"], target)(models);
    models.open = false;
    openWhen(["models"], ["pages", "customers"])(models);
    expect(models.open).toBe(false);
    openWhen(["models"], target)(models);
    expect(models.open).toBe(true);
  });
});

describe("openWhen, an entry built again", () => {
  const rebuilt = async () => await Promise.resolve();

  it("starts as the one with its path was left, in the same commit", async () => {
    const path = ["models", "Rebuilt"];
    const first = entry();
    const off = openWhen(path, undefined, "p:spec")(first);
    first.open = true;
    off?.();
    const again = entry();
    openWhen(path, ["pages", "customers"], "p:spec")(again);
    expect(again.open).toBe(true);
    await rebuilt();
  });

  it("keeps a close by hand, even while the target still leads to it", async () => {
    const path = ["models", "Closed"];
    const first = entry();
    const off = openWhen(path, path, "p:spec")(first);
    expect(first.open).toBe(true);
    first.open = false;
    off?.();
    const again = entry();
    openWhen(path, [...path], "p:spec")(again);
    expect(again.open).toBe(false);
    await rebuilt();
  });

  it("carries nothing to another project or file, or past the rebuild", async () => {
    const path = ["models", "Customer"];
    const first = entry();
    const off = openWhen(path, undefined, "one:spec")(first);
    first.open = true;
    off?.();
    const other = entry();
    openWhen(path, undefined, "two:spec")(other);
    expect(other.open).toBe(false);
    await rebuilt();
    const later = entry();
    openWhen(path, undefined, "one:spec")(later);
    expect(later.open).toBe(false);
  });

  it("gives nothing to an entry made in a later commit", () => {
    const path = ["models", "Gone"];
    const first = entry();
    const off = openWhen(path, undefined, "p:spec")(first);
    first.open = true;
    off?.();
    settleOpen();
    const later = entry();
    openWhen(path, undefined, "p:spec")(later);
    expect(later.open).toBe(false);
  });

  it("starts afresh when React keeps the entry while the project changes", () => {
    const path = ["models", "Customer"];
    const node = entry();
    openWhen(path, path, "one:spec")(node);
    node.open = false;
    openWhen(path, [...path], "one:spec")(node);
    expect(node.open).toBe(false);
    openWhen(path, [...path], "two:spec")(node);
    expect(node.open).toBe(true);
    node.open = true;
    openWhen(path, undefined, "three:spec")(node);
    expect(node.open).toBe(false);
  });

  it("settles one form's records without touching a sibling's", () => {
    const path = ["models", "Customer"];
    const a = entry();
    const b = entry();
    const offA = openWhen(path, undefined, "p/behavior:spec")(a);
    const offB = openWhen(path, undefined, "p/who:auth")(b);
    a.open = true;
    b.open = true;
    offA?.();
    offB?.();
    const a2 = entry();
    openWhen(path, undefined, "p/behavior:spec")(a2);
    settleOpen("p/behavior:");
    const b2 = entry();
    openWhen(path, undefined, "p/who:auth")(b2);
    expect([a2.open, b2.open]).toEqual([true, true]);
  });
});
