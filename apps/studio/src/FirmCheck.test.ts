import { expect, test } from "vitest";
import { sampleFirmOf } from "./FirmCheck";

const files = import.meta.glob<string>("../../../examples/*/smithable.content.yml", {
  query: "?raw",
  import: "default",
  eager: true,
});

test("the starters' made-up firms are asked about", () => {
  const of = (name: string) =>
    sampleFirmOf(files[`../../../examples/${name}/smithable.content.yml`]);
  expect(of("business")).toBe("Northbay Accounting Ab");
  expect(of("painter")).toBe("Fairweather Painters Ab");
  expect(of("crm")).toBeUndefined();
});

test("an owner's own details, none, or a file that does not read ask nothing", () => {
  expect(sampleFirmOf("business: { name: My Firm, email: me@firm.test }")).toBeUndefined();
  expect(sampleFirmOf("business: { name: My Firm }")).toBeUndefined();
  expect(sampleFirmOf("pages: {}")).toBeUndefined();
  expect(sampleFirmOf(": not yaml: [")).toBeUndefined();
  expect(sampleFirmOf(undefined)).toBeUndefined();
});
