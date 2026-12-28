import { expect, test } from "vitest";
import { TEMPLATES } from "./templates.gen.js";

/**
 * The size budget of the app kit (docs/ARCHITECTURE.md §6.3): the most lines each file of src/kit/
 * may have. Fixed caps leave room for ordinary edits. A part that outgrows its cap gets a higher
 * number here, and that change says why. Not counted: the kit's own tests, and the words
 * (src/kit/words/), which grow with what the app can say.
 */
const LINES: Record<string, number> = {
  "announce.ts": 63, // Texts told close together are told together.
  "ActionButton.tsx": 250,
  "ActivityLog.tsx": 300,
  "AiMark.tsx": 250,
  "AppCard.tsx": 450,
  "AppLink.tsx": 50,
  "AppShell.tsx": 726, // The skip link, and groups and counts told in words.
  "AppearancePicker.tsx": 100,
  "Articles.tsx": 200,
  "Ask.tsx": 700,
  "Calculator.tsx": 100,
  "Calendar.tsx": 800, // Arrow keys among a day's hours, today and a block's value said (accessibility).
  "Chart.tsx": 500, // Closed pie and donut sectors meet without overlapping strokes.
  "Chat.tsx": 400,
  "Combobox.tsx": 300,
  "ConfirmDialog.tsx": 100,
  "Consent.tsx": 100,
  "ContactOwner.tsx": 150,
  "Dashboard.tsx": 400, // Signed bars, the values table and the time chart's overflow cue.
  "Document.tsx": 250,
  "FakeCheckout.tsx": 100,
  "FieldInput.tsx": 350,
  "FileInput.tsx": 400,
  "Film.tsx": 200,
  "Filters.tsx": 972, // one line: the chosen chip says so to a contrast theme (T5573); a tip is hovered and closed with Escape.
  "ImportDialog.tsx": 300,
  "InlineRows.tsx": 450, // A control reads the parent the save names, and holds only what the row saves.
  "Inspector.tsx": 400,
  "Keys.tsx": 300,
  "Landing.tsx": 3600,
  "Languages.tsx": 100,
  "LegalPage.tsx": 300,
  "Live.tsx": 200,
  "Markdown.tsx": 100,
  "MarkdownFormatted.tsx": 50,
  "MergeDialog.tsx": 450,
  "ModelForm.tsx": 1300,
  "ModelTable.tsx": 1200,
  "MoreOnScroll.tsx": 100,
  "Onboarding.tsx": 100,
  "OrderPage.tsx": 350,
  "Overflow.tsx": 100,
  "PayLink.tsx": 100,
  "PaymentBack.tsx": 100,
  "PaymentsPage.tsx": 150,
  "PictureDialog.tsx": 150,
  "PictureInput.tsx": 600,
  "PushChoices.tsx": 150,
  "Reading.tsx": 950,
  "RecordPayments.tsx": 150,
  "RecordSummary.tsx": 100,
  "Reserve.tsx": 252, // Tells that the place is booked, or how many are left.
  "Review.tsx": 250,
  "SearchBox.tsx": 100,
  "SelectionBar.tsx": 200,
  "SentDocuments.tsx": 100,
  "ShowWindow.tsx": 200,
  "SignIn.tsx": 250, // What a sign-in is refused for, through refusal.ts.
  "Slots.tsx": 400, // The strip scrolls to its chosen day on a phone, again when it narrows.
  "SkipLink.tsx": 18,
  "SmsChoices.tsx": 150,
  "SoundControls.tsx": 200,
  "SoundInput.tsx": 100,
  "SplitDialog.tsx": 200,
  "Thread.tsx": 200, // On your own message the quieter text takes the accent's own colour, or it was too faint.
  "Together.tsx": 100,
  "Trash.tsx": 400,
  "Users.tsx": 500,
  "access.ts": 200,
  "address.server.ts": 100,
  "aggregate.ts": 350,
  "api.server.ts": 200,
  "app-name.ts": 50,
  "appearance.ts": 100,
  "ask.ts": 450,
  "asked.ts": 150,
  "assistant.server.ts": 400,
  "audit.server.ts": 200,
  "bounded-body.ts": 100,
  "call.server.ts": 150,
  "caller.server.ts": 200,
  "chat.css": 250,
  "clock.ts": 115, // Find missed times across the recovery window and measure the actual interval.
  "condition.ts": 100,
  "consent.ts": 150,
  "contact-href.ts": 150,
  "contact.server.ts": 100,
  "csv-read.ts": 100,
  "csv.ts": 100,
  "date-range.ts": 100,
  "dev-door.server.ts": 150,
  "dictation.ts": 200,
  "drawn-path.ts": 50,
  "file-address.ts": 50,
  "filter.ts": 100,
  "focus.ts": 100, // Focus after step changes and disappearing buttons.
  "format.ts": 400,
  "formats.ts": 50,
  "formula.ts": 200,
  "grounded.ts": 150,
  "hours.ts": 100,
  "import.server.ts": 508, // Preview checks unique values, and undo reports the records it keeps.
  "import.ts": 250,
  "language.server.ts": 100,
  "language.ts": 50,
  "limit.ts": 200,
  "live.server.ts": 250,
  "log.server.ts": 100,
  "looks/aurora.css": 100,
  "looks/bar.css": 200,
  "looks/foot.css": 50,
  "looks/glass.css": 50,
  "looks/hero-shapes.css": 200,
  "looks/rays.css": 100,
  "looks/soft-pools.css": 100,
  "mail.ts": 250,
  "mcp.server.ts": 150,
  "measure.ts": 50,
  "model.ts": 250,
  "now.ts": 50,
  "origin.ts": 50,
  "once.server.ts": 100,
  "once.ts": 50,
  "outgoing.server.ts": 950,
  "outgoing.ts": 300,
  "page-guard.ts": 50,
  "params.ts": 150,
  "pay-link.server.ts": 100,
  "payments-providers.server.ts": 600,
  "payments.server.ts": 1100,
  "people-match.ts": 50,
  "person-time.server.ts": 100,
  "push-browser.ts": 100,
  "push-crypto.server.ts": 150,
  "push.server.ts": 400,
  "receipts.server.ts": 350,
  "refusal.ts": 350, // The sign-in library's refusals by their codes, in the app's words.
  "reply-to.ts": 50,
  "review-mail.server.ts": 100,
  "search.ts": 50,
  "security.ts": 50,
  "sequence.server.ts": 100,
  "show-window.ts": 150,
  "slots.ts": 100,
  "sms.server.ts": 451, // Timer texts share the same receipt boundary as mail and calls.
  "speech-words.ts": 50,
  "speech.ts": 150,
  "tell.server.ts": 100,
  "testing.ts": 50,
  "text-zone.ts": 50,
  "time-text.ts": 200,
  "timer-work.server.ts": 33,
  "together.server.ts": 150,
  "tools.ts": 100,
  "trace.server.ts": 200,
  "trash.server.ts": 150, // The emptying goes on past a record it cannot take, and names what holds it.
  "turning.ts": 300,
  "unused-samples.ts": 100,
  "uploads.ts": 850,
  "view.server.ts": 300,
  "visitor.ts": 50,
  "voice-options.ts": 50,
  "where.ts": 300,
  "WordShade.tsx": 150, // The shade under white words on a picture, measured in the browser.
  "words.ts": 50,
  "zoned.ts": 150,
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
