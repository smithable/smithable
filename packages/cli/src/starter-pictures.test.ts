import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { STARTER_ASSETS } from "./starters.gen.js";

// Pictures the library has withdrawn, by the SHA-256 of every file it has served them as (T3489). The
// library goes on serving them to apps that have them; a starter must not give one to a new app.
// Refresh when smithable-images adds an id under `withdrawn:` in its manifest.yml: add the sha256 of
// that id from every index version it has been in, as one picture can have had several files.
const WITHDRAWN: Record<string, string> = {
  af092daa5343fdf0948cb925fe733ab9dac2736bf31610d2f53b9f55b544d29f: "market-table-chairs-p",
  "07cbed8bc0235141cd6dbcd97cf8b732165cbd1f19e695f73d4ec9da9c7e8eb5": "market-laptop-p",
  bd480a372c806779ce000318bc461c19f148564486f136f231b14d4f1be88fa3: "market-headphones-p",
  "818587605170d54181186930214fe6e4887857e6611900d1d51a48f83ca1de41": "market-rowboat-p",
  "33eaeab7cc6bf46213ec11d9df5d4eaaf4a348bd2e8bf650c1d4c6d51729f0f0": "pottery-p1",
  "1f9d669efff438b8419bd94ea73dab49a04a23e9112a346cc85728beb737cdbd": "vintage-camera-p3",
  ae5ce62feb9ba55cf994a1907f4edbb3ccb9a86cdcf960f991bb4b87e91b490d: "vintage-camera-p4",
};

test("no starter ships a picture the library has withdrawn", () => {
  const found = Object.entries(STARTER_ASSETS).flatMap(([starter, files]) =>
    Object.entries(files).flatMap(([path, base64]) => {
      const id =
        WITHDRAWN[createHash("sha256").update(Buffer.from(base64, "base64")).digest("hex")];
      return id ? [`${starter}/${path} is ${id}`] : [];
    }),
  );
  expect(found).toEqual([]);
  expect(Object.values(STARTER_ASSETS).flatMap((files) => Object.keys(files))).not.toHaveLength(0);
});
