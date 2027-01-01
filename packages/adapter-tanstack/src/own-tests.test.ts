import { expect, test, vi } from "vitest";
import { TEMPLATES } from "./templates.gen.js";

const join = (...parts: string[]) => parts.join("/");

test("the build runs just the owner's tests unless the publisher already ran them", () => {
  const config = TEMPLATES["vite.config.ts"] ?? "";
  expect(config).toMatch(/buildApp: \{\s+order: "pre",\s+async handler\(\) \{\s+testOwnCode\(\)/);
  expect(config.indexOf('name: "own-tests"')).toBeLessThan(config.indexOf("tanstackStart({"));
  const hook = config.slice(
    config.indexOf("function testOwnCode"),
    config.indexOf("let functions:"),
  );
  const exec = vi.fn();
  const files = ["src/kit/contact.test.ts", "src/generated/access.test.ts"];
  const env = {
    PATH: "/bin",
    SystemRoot: "C:\\Windows",
    SMTP_URL: "unused",
    PAYMENTS_SECRET_KEY: "unused",
    SMITHABLE_TESTED_FOR_BUILD: "",
    VITEST: "",
    VITEST_POOL_ID: "",
  };
  const build = new Function(
    "process",
    "globSync",
    "execFileSync",
    "join",
    `${hook.replaceAll("import.meta.dirname", '"/app"')}\nreturn testOwnCode;`,
  )({ env, execPath: "node" }, () => files, exec, join);
  build();
  expect(exec).not.toHaveBeenCalled();
  const own = [
    "src/custom/price.test.ts",
    "src/added.test.ts",
    "src/generated/actions/send.test.ts",
  ];
  files.push(...own.map((name) => name.replaceAll("/", "\\")), "src\\kit\\other.test.ts");
  env.SMITHABLE_TESTED_FOR_BUILD = "1";
  build();
  expect(exec).not.toHaveBeenCalled();
  env.SMITHABLE_TESTED_FOR_BUILD = "0";
  env.VITEST = "true";
  env.VITEST_POOL_ID = "1";
  build();
  expect(exec).not.toHaveBeenCalled();
  env.VITEST_POOL_ID = "";
  exec.mockImplementation(() => {
    throw new Error("failed test");
  });
  expect(build).toThrow("failed test");
  expect(exec).toHaveBeenCalledExactlyOnceWith(
    "node",
    [join("/app", "node_modules/vitest/vitest.mjs"), "run", "--passWithNoTests=false", ...own],
    expect.objectContaining({
      stdio: "inherit",
      env: { PATH: "/bin", SystemRoot: "C:\\Windows", NODE_ENV: "test", CI: "1" },
    }),
  );
});
