import { expect, test } from "vitest";
import { dropUnused, dropUnusedImports, withoutComments } from "./shared.js";

test("comments go, code stays, and odd text is read once from start to end", () => {
  expect(withoutComments("a /* b */ c\n  // d\ne // f\n/** g\n * h */i\n")).toBe(
    "a  c\ne // f\ni\n",
  );
  // One that never ends is no comment.
  expect(withoutComments("a /* b */ c /* d")).toBe("a  c /* d");
  // Each start looked for its end through all the rest, over and over.
  const odd = `/*${"a/*".repeat(200_000)}`;
  const since = performance.now();
  expect(withoutComments(odd)).toBe(odd);
  expect(performance.now() - since).toBeLessThan(1000);
});

test("an import only a comment names is dropped", () => {
  const text = 'import { and, eq } from "drizzle-orm";\n// and so on\n/* and more */\neq(1, 1);\n';
  expect(dropUnused(text, ["and", "eq"])).toBe(
    'import { eq } from "drizzle-orm";\n// and so on\n/* and more */\neq(1, 1);\n',
  );
});

test("every import the code never names is dropped, and one in doubt stays", () => {
  const text = `import { asc, eq, isNull, max } from "drizzle-orm";
import {
  type Viewer,
  allows as may,
  viewer,
} from "#/kit/access";
import type { Row } from "#/kit/model";
import * as schema from "#/db/schema";
import { w } from "#/kit/words";
// isNull and Row
const sort = { max: 3, by: "asc", ...w };
eq(sort.max, may(\`\${viewer}\`));
`;
  expect(dropUnusedImports(text)).toBe(`import { eq } from "drizzle-orm";
import { allows as may, viewer } from "#/kit/access";
import * as schema from "#/db/schema";
import { w } from "#/kit/words";
// isNull and Row
const sort = { max: 3, by: "asc", ...w };
eq(sort.max, may(\`\${viewer}\`));
`);
});

test("what a string, a pattern or a comment holds is no use, and hides none after it", () => {
  const rest = `const labels = ["image/*", "Name and \\"max\\"", 'say "asc"'];
const at = /["/*]/.test(eq(1));
/* gt "lt */
// lt
eq(2); // lt, or image/*
const url = \`
// \${host}/*/"\${path}"
\`;
`;
  expect(
    dropUnusedImports(
      `import { and, asc, eq, gt, lt, max } from "drizzle-orm";\nimport { host, path } from "#/kit/words";\n${rest}`,
    ),
  ).toBe(`import { eq } from "drizzle-orm";\nimport { host, path } from "#/kit/words";\n${rest}`);
  // Read once from start to end, however long.
  const odd = `const a = "${"/*".repeat(200_000)}";\n`;
  const since = performance.now();
  expect(dropUnusedImports(odd)).toBe(odd);
  expect(performance.now() - since).toBeLessThan(1000);
});
