import { describe, expect, it } from "vitest";
import { openWhen } from "./open-when";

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
  /** An entry that says when it is opened or closed, as a details element does. */
  const watched = () => {
    const listeners: (() => void)[] = [];
    const node = {
      open: false,
      dataset: {} as Record<string, string | undefined>,
      addEventListener: (_: "toggle", listener: () => void) => listeners.push(listener),
      set(open: boolean) {
        node.open = open;
        for (const l of listeners) l();
      },
    };
    return node;
  };

  it("opens as the last one with its path was left, when the target is elsewhere", () => {
    const path = ["models", "Rebuilt"];
    const first = watched();
    openWhen(path, undefined)(first);
    first.set(true);
    const again = watched();
    openWhen(path, ["pages", "customers"])(again);
    expect(again.open).toBe(true);
  });

  it("stays closed when the maker had closed it", () => {
    const path = ["models", "Closed"];
    const first = watched();
    openWhen(path, path)(first);
    first.set(true);
    first.set(false);
    const again = watched();
    openWhen(path, ["pages", "customers"])(again);
    expect(again.open).toBe(false);
  });
});
