import { expect, test } from "vitest";
import { plainFailure, plainRefusal } from "./refusal";

test("a refusal loses the files' language in Builder", () => {
  expect(
    plainRefusal(
      [
        "removeField would make smithable.yml invalid.",
        'smithable.yml:39:18  error  The formula of shippingCost names "weight", which Order does not have.',
        "    hint: Change the formula first.",
      ].join("\n"),
    ),
  ).toBe(
    'The formula of shippingCost names "weight", which Order does not have.\nChange the formula first.',
  );
  expect(plainRefusal('addField: "type" is missing.')).toBe("Fill in “Type”.");
  expect(
    plainRefusal(
      'Model name "order line" must start with a capital letter and use only letters and digits.',
    ),
  ).toBe(
    "“order line” cannot be the name of a kind of record: use letters, digits and spaces, starting with a letter.",
  );
  // A new name written as the files have it (Rename in Code mode) takes no spaces: the rule itself.
  const rule =
    'Action name "plan calls" must start with a lowercase letter and use only letters and digits.';
  expect(plainRefusal(`${rule}\n`, true)).toBe(rule);
  // Already plain: as it is.
  expect(plainRefusal('Customer already has a field named "email".')).toBe(
    'Customer already has a field named "email".',
  );
});

test("a line of the changed text is no part of the reason", () => {
  expect(
    plainRefusal(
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
    plainRefusal(
      ["smithable.content.yml had errors before this change; fix them first.", problem].join("\n"),
    ),
  ).toBe(
    'The app\'s files had a mistake before this change. Mend it under Code first:\nUnknown key "titel".',
  );
  expect(plainRefusal(["The new smithable.yml still has errors.", problem].join("\n"))).toBe(
    'Unknown key "titel".',
  );
});

test("files changed outside Studio are named in plain words, never 'commit or discard' (T1697)", () => {
  const said = plainRefusal(
    "Commit or discard these changes first:\n  ?? public/media/\n   M src/custom/a.ts\n",
  );
  expect(said).toBe(
    "public/media/, src/custom/a.ts changed outside Studio. This would take those edits along, so it waits until they are saved as a change or put back.",
  );
  expect(said).not.toMatch(/commit|discard/i);
});

const FORM =
  "A contact form's model cannot link to other records (Enquiry has job): visitors would have to choose among them.";

test("a contact form linked to other records is refused with the reason and a next step", () => {
  const said = plainRefusal(
    [
      "editSpec would make smithable.yml invalid.",
      `smithable.yml:39:18  error  ${FORM}`,
      "    hint: Use a model of its own for messages, e.g. Message with name, email and message.",
    ].join("\n"),
  );
  expect(said).toBe(
    "The contact form cannot use “Enquiry”: its field “Job” links to another record, which a visitor would have to choose. Give the form its own kind of record, such as “Message” with a name, an email and a message.",
  );
});

test("Smith's failed request says in the owner's words what to ask instead", () => {
  const section = plainFailure(
    "No model found a change that applies. addSection: A section shows records, or is text, a calculator or custom, or of a kind: one of them.",
  );
  expect(section).toContain("nothing was changed");
  expect(section).toContain("a section of its own");
  const key = plainFailure(
    'No model found a change that applies. setText: setText would make smithable.content.yml invalid. Unknown key "paragraph" in "hero".',
  );
  expect(key).toContain("The “Hero” section has no “paragraph” text.");
  expect(key).not.toMatch(/setText|smithable|Unknown key/);
  // With a second problem beside it both are said, so neither is hidden.
  const two =
    'No model found a change that applies. setText: setText would make smithable.content.yml invalid. Unknown key "paragraph" in "hero". "title" is missing.';
  expect(plainFailure(two)).toBe(
    'I could not make that change, so nothing was changed. Unknown key "paragraph" in "hero". "title" is missing.',
  );
  // A reason not known here is said as it is, without the operation's and the file's name.
  const other = plainFailure(
    'No model found a change that applies. addField: addField would make smithable.yml invalid. Unknown type "strng".\nUse one of the types.',
  );
  expect(other).toBe(
    'I could not make that change, so nothing was changed. Unknown type "strng".\nUse one of the types.',
  );
  expect(plainFailure("No model found a change that applies. Customer: two are the same.")).toBe(
    "I could not make that change, so nothing was changed. Customer: two are the same.",
  );
  // Another message is left as it is.
  expect(plainFailure("No model answered.")).toBe("No model answered.");
});

test("a text missing at a nested content path names the whole path, not its last part as a section", () => {
  const nested =
    "“Hero › Settings” has no “accent color” text. Quote the words you want changed, or change them under Content.";
  expect(
    plainRefusal(
      'smithable.content.yml:6:7  error  Unknown key "accentColor" in "hero.settings".\n    hint: Did you mean "accent"?',
    ),
  ).toBe(nested);
  expect(
    plainFailure(
      'No model found a change that applies. setText: setText would make smithable.content.yml invalid. Unknown key "accentColor" in "hero.settings".',
    ),
  ).toBe(`I could not make that change, so nothing was changed. ${nested}`);
  // A section alone is still called one.
  expect(
    plainRefusal('smithable.content.yml:5:5  error  Unknown key "paragraph" in "hero".'),
  ).toContain("The “Hero” section has no “paragraph” text.");
});
