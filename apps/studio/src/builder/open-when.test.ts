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
