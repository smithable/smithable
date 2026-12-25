// The check that the app kit writes out no word of its own (scripts/kit-words.mjs).
import assert from "node:assert/strict";
import test from "node:test";
import { readsErrors, writtenOut } from "./kit-words.mjs";

const inside = (jsx) => writtenOut(`const A = () => ${jsx};`);

test("text between tags and in a named attribute is found, as before", () => {
  assert.deepEqual(inside("<p>Save it.</p>"), ['1: "Save it"']);
  assert.deepEqual(inside('<b title="the way back" />'), ['1: "the way back"']);
  assert.deepEqual(inside("<p>{w.save}</p>"), []);
});

test("a string an expression comes to is found, in each branch of a choice", () => {
  assert.deepEqual(inside('<p>{label ?? (settled ? "Back" : "go on")}</p>'), [
    '1: "Back"',
    '1: "go on"',
  ]);
  assert.deepEqual(inside(`<b aria-label={\`remove \${name}\`} />`), ['1: "remove"']);
  assert.deepEqual(inside('<b className={wide ? "sm:col-span-2" : "grow"} />'), []);
});

test("a label a function returns or keeps is found", () => {
  assert.deepEqual(writtenOut('function said(v) { if (!v) return "Required"; return w.no; }'), [
    '1: "Required"',
  ]);
  assert.deepEqual(writtenOut('const words = { late: "Too late" };'), ['1: "Too late"']);
});

test("what no one reads is not: a key pressed, a module, a type, a name", () => {
  assert.deepEqual(
    writtenOut(
      'import { X } from "Xyz"; type T = "Some" | "None"; const f = (e: T) => e.key === "Enter" && "Google";',
    ),
    [],
  );
});

test("a component that reads what an error says is found, however it is written", () => {
  const caught = (expression) => readsErrors(`try {} catch (e) { say(${expression}); }`);
  assert.deepEqual(caught("e.message"), [1]);
  assert.deepEqual(caught("(e as Error).message"), [1]);
  assert.deepEqual(caught("e instanceof Error ? e.message : w.no"), [1]);
  assert.deepEqual(caught("String(e)"), [1]);
  assert.deepEqual(readsErrors("load().catch((error) => say(error?.message));"), [1]);
});

test("a message that is not an error's is not", () => {
  assert.deepEqual(readsErrors("try {} catch (error) { say(refusalText(error, w.no)); }"), []);
  assert.deepEqual(readsErrors("say(values.message, issue.message, w.message);"), []);
});
