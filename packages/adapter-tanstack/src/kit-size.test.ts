import { expect, test } from "vitest";
import { TEMPLATES } from "./templates.gen.js";

/**
 * The size budget of the app kit (docs/ARCHITECTURE.md §6.3): the most lines each file of src/kit/
 * may have. A part that needs more gets a higher number here, in the change that makes it grow, and
 * that change says why. Not counted: the kit's own tests, and the words (src/kit/words/), which grow
 * with what the app can say.
 */
const LINES: Record<string, number> = {
  "announce.ts": 40, // Texts told close together are told together.
  "ActionButton.tsx": 214,
  "ActivityLog.tsx": 282,
  "AiMark.tsx": 204,
  "AppCard.tsx": 440,
  "AppLink.tsx": 22,
  "AppShell.tsx": 721, // The skip link, and groups and counts told in words.
  "AppearancePicker.tsx": 69,
  "Articles.tsx": 174,
  "Ask.tsx": 669,
  "Calculator.tsx": 96,
  "Calendar.tsx": 737,
  "Chart.tsx": 472, // Closed pie and donut sectors meet without overlapping strokes.
  "Chat.tsx": 352,
  "Combobox.tsx": 253,
  "ConfirmDialog.tsx": 61,
  "Consent.tsx": 70,
  "ContactOwner.tsx": 144,
  "Dashboard.tsx": 357, // Signed bars, the values table and the time chart's overflow cue.
  "Document.tsx": 224,
  "FakeCheckout.tsx": 57,
  "FieldInput.tsx": 345,
  "FileInput.tsx": 386,
  "Film.tsx": 150,
  "Filters.tsx": 963, // A tip is hovered and closed with Escape.
  "ImportDialog.tsx": 285,
  "InlineRows.tsx": 376, // A row another record closes: read only, with why under it.
  "Inspector.tsx": 389,
  "Keys.tsx": 298,
  "Landing.tsx": 3554, // The skip link, and card headings that skip no level.
  "Languages.tsx": 68,
  "LegalPage.tsx": 256,
  "Live.tsx": 181,
  "Markdown.tsx": 68,
  "MarkdownFormatted.tsx": 40,
  "MergeDialog.tsx": 433,
  "ModelForm.tsx": 1267, // Tells a field's error that shows as it is left.
  "ModelTable.tsx": 1162, // Tells which rows the new page holds.
  "MoreOnScroll.tsx": 63, // Says how many are shown once more have come.
  "Onboarding.tsx": 55,
  "OrderPage.tsx": 308,
  "Overflow.tsx": 59,
  "PayLink.tsx": 56,
  "PaymentBack.tsx": 96,
  "PaymentsPage.tsx": 115,
  "PictureDialog.tsx": 111,
  "PictureInput.tsx": 575,
  "PushChoices.tsx": 132,
  "Reading.tsx": 924,
  "RecordPayments.tsx": 125,
  "RecordSummary.tsx": 96,
  "Reserve.tsx": 252, // Tells that the place is booked, or how many are left.
  "Review.tsx": 211,
  "SearchBox.tsx": 78,
  "SelectionBar.tsx": 192,
  "SentDocuments.tsx": 65,
  "ShowWindow.tsx": 175,
  "SignIn.tsx": 233, // What a sign-in is refused for, through refusal.ts.
  "Slots.tsx": 361, // Tells each look and what it finds.
  "SkipLink.tsx": 18,
  "SmsChoices.tsx": 144,
  "SoundControls.tsx": 151,
  "SoundInput.tsx": 83,
  "SplitDialog.tsx": 196,
  "Thread.tsx": 168, // Says whose a message is, and that one was sent.
  "Together.tsx": 90,
  "Trash.tsx": 363,
  "Users.tsx": 465,
  "access.ts": 150,
  "address.server.ts": 86,
  "aggregate.ts": 300,
  "api.server.ts": 176,
  "app-name.ts": 47,
  "appearance.ts": 50,
  "ask.ts": 421,
  "asked.ts": 121,
  "assistant.server.ts": 373,
  "audit.server.ts": 191,
  "bounded-body.ts": 59,
  "call.server.ts": 137,
  "caller.server.ts": 157,
  "chat.css": 231,
  "clock.ts": 89,
  "condition.ts": 97,
  "consent.ts": 120,
  "contact-href.ts": 132,
  "contact.server.ts": 94,
  "csv-read.ts": 96,
  "csv.ts": 71,
  "date-range.ts": 86,
  "dev-door.server.ts": 106,
  "dictation.ts": 173,
  "drawn-path.ts": 21,
  "file-address.ts": 27,
  "filter.ts": 69,
  "focus.ts": 52, // Focus after step changes and disappearing buttons.
  "format.ts": 369,
  "formats.ts": 32,
  "formula.ts": 194,
  "grounded.ts": 126,
  "hours.ts": 73,
  "import.server.ts": 412,
  "import.ts": 240,
  "language.server.ts": 52,
  "language.ts": 43,
  "limit.ts": 150,
  "live.server.ts": 202,
  "log.server.ts": 62,
  "looks/aurora.css": 93,
  "looks/bar.css": 152,
  "looks/foot.css": 24,
  "looks/glass.css": 39,
  "looks/hero-shapes.css": 157,
  "looks/rays.css": 74,
  "looks/soft-pools.css": 55,
  "mail.ts": 227,
  "mcp.server.ts": 122,
  "measure.ts": 38,
  "model.ts": 227,
  "now.ts": 26,
  "origin.ts": 39,
  "once.server.ts": 69,
  "once.ts": 13,
  "outgoing.server.ts": 906,
  "outgoing.ts": 259,
  "page-guard.ts": 31,
  "params.ts": 116,
  "pay-link.server.ts": 83,
  "payments-providers.server.ts": 569,
  "payments.server.ts": 1096,
  "people-match.ts": 19,
  "person-time.server.ts": 62,
  "push-browser.ts": 75,
  "push-crypto.server.ts": 104,
  "push.server.ts": 363,
  "receipts.server.ts": 348,
  "refusal.ts": 327, // The sign-in library's refusals by their codes, in the app's words.
  "reply-to.ts": 14,
  "review-mail.server.ts": 50,
  "search.ts": 26,
  "security.ts": 34,
  "sequence.server.ts": 54,
  "show-window.ts": 116,
  "slots.ts": 95,
  "sms.server.ts": 437,
  "speech-words.ts": 39,
  "speech.ts": 117,
  "tell.server.ts": 65,
  "testing.ts": 22,
  "text-zone.ts": 34,
  "time-text.ts": 163,
  "together.server.ts": 130,
  "tools.ts": 94,
  "trace.server.ts": 166,
  "trash.server.ts": 139, // The emptying goes on past a record it cannot take, and names what holds it.
  "turning.ts": 279,
  "unused-samples.ts": 95,
  "uploads.ts": 834,
  "view.server.ts": 290,
  "visitor.ts": 24,
  "voice-options.ts": 40,
  "where.ts": 268,
  "words.ts": 44,
  "zoned.ts": 129,
};

const KIT = "src/kit/";
const HERE = "LINES in packages/adapter-tanstack/src/kit-size.test.ts";

/** What does not fit the budget, each with the number to change. */
function overBudget(templates: Record<string, string>, budget: Record<string, number>): string[] {
  const sizes = new Map(
    Object.entries(templates)
      .filter(([path]) => path.startsWith(KIT))
      .map(([path, source]) => [path.slice(KIT.length), source.split("\n").length - 1] as const)
      .filter(([part]) => !part.startsWith("words/") && !part.endsWith(".test.ts")),
  );
  const grown = [...sizes].flatMap(([part, lines]) => {
    const most = budget[part];
    if (most === undefined) return [`${part} has no number: add "${part}": ${lines} to ${HERE}`];
    if (lines <= most) return [];
    return [
      `${part} has ${lines} lines, over its ${most}: make it smaller, or change "${part}" to ${lines} in ${HERE} and say why`,
    ];
  });
  const gone = Object.keys(budget)
    .filter((part) => !sizes.has(part))
    .map((part) => `${part} is not in the kit: remove "${part}" from ${HERE}`);
  return [...grown, ...gone];
}

test("no part of the kit is larger than its number", () => {
  expect(overBudget(TEMPLATES, LINES)).toEqual([]);
});

test("a part past its number fails and names the number to change", () => {
  const kit = { "src/kit/Card.tsx": "one\ntwo\nthree\n" };
  expect(overBudget(kit, { "Card.tsx": 3 })).toEqual([]);
  expect(overBudget(kit, { "Card.tsx": 4 })).toEqual([]);
  expect(overBudget(kit, { "Card.tsx": 2 })).toEqual([
    `Card.tsx has 3 lines, over its 2: make it smaller, or change "Card.tsx" to 3 in ${HERE} and say why`,
  ]);
});

test("a new part needs a number, and a removed one leaves none behind", () => {
  expect(overBudget({ "src/kit/New.tsx": "one\n" }, { "Old.tsx": 5 })).toEqual([
    `New.tsx has no number: add "New.tsx": 1 to ${HERE}`,
    `Old.tsx is not in the kit: remove "Old.tsx" from ${HERE}`,
  ]);
});

test("the words, the kit's tests and files outside the kit are not counted", () => {
  const others = {
    "src/kit/words/en.ts": "a\n",
    "src/kit/speech.test.ts": "a\n",
    "src/start.ts": "a\n",
  };
  expect(overBudget(others, {})).toEqual([]);
});
