import { expect, test } from "vitest";

test("empty values stay last when sorting records in either direction", async () => {
  const path: string = "../templates/src/kit/model.ts";
  const { sortRows } = (await import(path)) as {
    sortRows<R extends Record<string, unknown>>(
      rows: R[],
      field: string,
      descending?: boolean,
    ): R[];
  };
  const rows = [
    { id: 1, name: "" },
    { id: 2, name: "Alpha" },
    { id: 3, name: null },
    { id: 4, name: "Zulu" },
  ];
  expect(sortRows(rows, "name").map((row) => row.id)).toEqual([2, 4, 1, 3]);
  expect(sortRows(rows, "name", true).map((row) => row.id)).toEqual([4, 2, 1, 3]);
  expect(rows.map((row) => row.id)).toEqual([1, 2, 3, 4]);
});
