import {
  emptyContent,
  LOOK_PLUGINS,
  validateAuth,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { expect, test } from "vitest";
import productAuth from "../../../examples/product/smithable.auth.yml?raw";
import productUx from "../../../examples/product/smithable.ux.yml?raw";
import productSpec from "../../../examples/product/smithable.yml?raw";
import { generateApp } from "./generate.js";
import { LOOK_FILES } from "./looks.js";
import { TEMPLATES } from "./templates.gen.js";

const generate = (uxText?: string) => {
  const ir = validateSpec({ path: "smithable.yml", text: productSpec }).ir;
  if (!ir) throw new Error("no ir");
  const auth = validateAuth({ path: "smithable.auth.yml", text: productAuth }, ir).auth;
  if (!auth) throw new Error("no auth");
  const ux = uxText ? validateUx({ path: "smithable.ux.yml", text: uxText }, ir).ux : undefined;
  return generateApp(ir, {
    smithableVersion: "0.0.0",
    auth,
    content: emptyContent(),
    ...(ux ? { ux } : {}),
  });
};

test("a look plugin's stylesheet comes only with a look the app uses, imported by src/looks.css", () => {
  // The product starter: rays-soft on its hero by its theme's defaults, aurora on two sections.
  const files = generate(productUx);
  const paths = files.map((f) => f.path);
  expect(paths).toEqual(expect.arrayContaining(Object.values(LOOK_FILES)));
  expect(files.find((f) => f.path === "src/looks.css")?.content).toContain(
    '@import "./kit/looks/aurora.css";\n@import "./kit/looks/rays.css";\n',
  );
  expect(files.find((f) => f.path === "src/routes/index.tsx")?.content).toContain(
    'field="rays-soft"',
  );
  // No ux file, no field: no plugin file, and src/looks.css imports nothing.
  const plain = generate();
  for (const file of Object.values(LOOK_FILES))
    expect(plain.map((f) => f.path)).not.toContain(file);
  expect(plain.find((f) => f.path === "src/looks.css")?.content).not.toContain("@import");
});

test("every look plugin of the registry has its stylesheet in the kit", () => {
  for (const plugin of LOOK_PLUGINS) {
    const file = LOOK_FILES[plugin.name];
    expect(file, plugin.name).toBeDefined();
    expect(Object.keys(TEMPLATES)).toContain(file);
  }
});
