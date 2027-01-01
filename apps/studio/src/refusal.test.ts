import { expect, test } from "vitest";
import { plainAskFailure, plainFailure, plainRefusal } from "./refusal";

const refused = (output: string, asWritten?: boolean) => plainRefusal({ output }, asWritten);

test("a refusal loses the files' language in Builder", () => {
  expect(
    refused(
      [
        "removeField would make smithable.yml invalid.",
        'smithable.yml:39:18  error  The formula of shippingCost names "weight", which Order does not have.',
        "    hint: Change the formula first.",
      ].join("\n"),
    ),
  ).toBe(
    'The formula of shippingCost names "weight", which Order does not have.\nChange the formula first.',
  );
  expect(refused('addField: "type" is missing.')).toBe("Fill in “Type”.");
  expect(
    refused(
      'Model name "order line" must start with a capital letter and use only letters and digits.',
    ),
  ).toBe(
    "“order line” cannot be the name of a kind of record: use letters, digits and spaces, starting with a letter.",
  );
  // A new name written as the files have it (Rename in Code mode) takes no spaces: the rule itself.
  const rule =
    'Action name "plan calls" must start with a lowercase letter and use only letters and digits.';
  expect(refused(`${rule}\n`, true)).toBe(rule);
  // Already plain: as it is.
  expect(refused('Customer already has a field named "email".')).toBe(
    'Customer already has a field named "email".',
  );
});

test("a line of the changed text is no part of the reason", () => {
  expect(
    refused(
      [
        "addField would make smithable.yml invalid.",
        'smithable.yml:9:14 (in the changed text)  error  There is no model named "Projct".',
        '    hint: Did you mean "Project"?',
      ].join("\n"),
    ),
  ).toBe('There is no model named "Projct".\nDid you mean "Project"?');
});

test("a mistake from before the change is not said to be the change's", () => {
  const problem = 'smithable.content.yml:3:5  error  Unknown key "titel".';
  expect(
    refused(
      ["smithable.content.yml had errors before this change; fix them first.", problem].join("\n"),
    ),
  ).toBe(
    'The app\'s description had a mistake before this change. Mend it under Code first:\nUnknown key "titel".',
  );
  expect(refused(["The new smithable.yml still has errors.", problem].join("\n"))).toBe(
    'Unknown key "titel".',
  );
});

test("files changed outside Studio are named in plain words, never 'commit or discard' (T1697)", () => {
  const said = refused(
    "Commit or discard these changes first:\n  ?? public/media/\n   M src/custom/a.ts\n",
  );
  expect(said).toBe(
    "public/media/, src/custom/a.ts changed outside Studio. This would take those edits along, so it waits until they are saved as a change or put back.",
  );
  expect(said).not.toMatch(/commit|discard/i);
});

test("core's plain words are said instead of what the tool printed", () => {
  const plain = "There is no page called “Hom”. Did you mean “Home”?";
  expect(plainRefusal({ output: 'There is no page named "hom".\n', plain })).toBe(plain);
  expect(plainFailure({ message: "No model found a change that applies. x", plain })).toBe(
    `I could not make that change, so nothing was changed. ${plain}`,
  );
});

test("a missing reply gives one plain explanation without exposing the diagnostic", () => {
  const failure = {
    reason: "no-answer" as const,
    message: 'local answered 503: {"error":"Unavailable"}',
  };
  expect(plainAskFailure(failure, true)).toBe(
    "I could not get an answer just now. Nothing changed. Your words are still in the box. You can try again.",
  );
  expect(plainAskFailure(failure, false)).toBe(
    "I could not get an answer just now. Nothing changed.",
  );
});

test("an unusable proposed change keeps its plain reason and omits the diagnostic", () => {
  const failure = {
    reason: "not-applied" as const,
    message: 'addField: the provider returned {"error":"x"}',
  };
  expect(plainAskFailure(failure, true)).toBe(
    "I could not make that change, so nothing was changed. Your words are still in the box.",
  );
  expect(plainAskFailure({ ...failure, plain: "There is no page called Jobs." }, true)).toBe(
    "I could not make that change, so nothing was changed. There is no page called Jobs. Your words are still in the box.",
  );
});

test("configuration errors and an unsuccessful build retain their own explanation", () => {
  expect(plainAskFailure({ reason: "no-model", message: "Set up an AI model first." }, true)).toBe(
    "Set up an AI model first. Your words are still in the box.",
  );
  expect(plainAskFailure({ reason: "spec-errors", message: "The spec has errors." }, true)).toBe(
    "The spec has errors. Your words are still in the box.",
  );
  expect(plainFailure({ message: "The build failed its check. Open the report to see why." })).toBe(
    "The build failed its check. Open the report to see why.",
  );
});
