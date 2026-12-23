import { expect, test } from "vitest";
import { describedWith } from "./clarify.js";
import { nameFrom, ownWords, readDescription, stem } from "./read-description.js";

test("words settle the shape, who signs in and what anyone sees; nothing is asked when all three are said", () => {
  const read = readDescription(
    "A town flea market site where anyone can post things to sell, with photos and a price.",
  );
  expect(read).toMatchObject({ kind: "marketplace", audience: "members", visitors: "read" });
  expect(read.fields).toEqual(["photo", "price"]);
  expect(read.questions).toEqual([]);
});

test("people from outside who add something sign up; people who only look make it open", () => {
  // Residents check: they are visitors, and the team that writes the status signs in.
  expect(
    readDescription(
      "Service status for our municipality's online services, for residents to check outages.",
    ),
  ).toMatchObject({ kind: "status", audience: "team", visitors: "read" });
  // Neighbors lend: they sign up. Whether anyone may look is not said, so it is asked.
  const library = readDescription("A tool library where neighbors lend each other tools.");
  expect(library).toMatchObject({ kind: "marketplace", audience: "members" });
  expect(library.visitors).toBeUndefined();
  expect(library.questions.map((q) => q.about)).toEqual(["visitors"]);
});

test("what a word is about is not what the app is: a web agency's pipeline is not on the web", () => {
  expect(
    readDescription(
      "A sales pipeline for our six-person web agency: leads, deals and who follows up when.",
    ),
  ).toMatchObject({ kind: "crm", audience: "team", visitors: "nothing" });
  // A status page for an API reports on the API; it is not an app for programs.
  expect(
    readDescription("A status page for our API, with incidents and planned maintenance.").kind,
  ).toBe("status");
});

test("nothing said about being seen is closed for one person or a team, and asked for a status page", () => {
  expect(
    readDescription("My vinyl record collection: albums, artists, condition and what I paid."),
  ).toMatchObject({
    kind: "records",
    audience: "me",
    visitors: "nothing",
    questions: [],
  });
  const status = readDescription(
    "A status page for our API, with incidents and planned maintenance.",
  );
  expect(status.visitors).toBeUndefined();
  expect(status.questions.map((q) => q.about)).toEqual(["visitors"]);
});

test("an item of the list that no word list knows is noted, not built: it may be a thing or a wish", () => {
  const read = readDescription(
    "A recipe collection for a family, with ingredients and shopping lists.",
  );
  expect(read.things).toEqual(["recipe", "ingredient"]);
  expect(read.maybe).toEqual(["shopping list"]);
  expect(read.leftover).toEqual(["shopping"]);
  const wish = readDescription("Appointment booking for my clinic with SMS reminders.");
  expect(wish.things).toEqual(["appointment", "booking"]);
  expect(wish.maybe).toEqual(["sms reminder"]);
  expect(
    readDescription("An inventory app for a small bakery: ingredients and suppliers.").leftover,
  ).toEqual(["bakery"]);
});

test("no evidence for a shape and nothing to keep is asked, never guessed", () => {
  const vague = readDescription("I want something good for my shop that works.");
  expect(vague.kind).toBeUndefined();
  expect(vague.questions[0]?.about).toBe("kind");
});

test("another language is not read at all", () => {
  expect(
    readDescription("Bokning för min frisörsalong, kunderna ska kunna boka tid själva på nätet.")
      .read,
  ).toBe(false);
});

test("words are compared in the singular", () => {
  expect(["companies", "classes", "species", "club's", "status"].map(stem)).toEqual([
    "company",
    "class",
    "species",
    "club",
    "status",
  ]);
});

test("food truck schedules and takeaway orders share kiosk while restaurants stay distinct", () => {
  expect(
    readDescription(
      "A public food truck site for visitors to browse stops, with catering and staff we invite.",
    ),
  ).toMatchObject({ kind: "kiosk", things: ["stop"] });
  expect(
    readDescription("A food truck taking pre-orders for pickup, with catering and staff we invite.")
      .kind,
  ).toBe("kiosk");
  expect(
    readDescription("A public restaurant site with dinner menus and catering for parties.").kind,
  ).toBe("restaurant");
  expect(readDescription("A CRM app to stop losing leads for our team.").things).toEqual(["lead"]);
});

test("a language named, but not two together, asks which languages the app is in", () => {
  const asks = (text: string) =>
    readDescription(text).questions.some((q) => q.about === "languages");
  expect(asks("A booking app for my barbershop, for our Swedish customers.")).toBe(true);
  expect(asks("A booking app for my barbershop, in Swedish and English.")).toBe(false);
  expect(asks("A booking app for my barbershop.")).toBe(false);
});

test("people who see their own records sign in to see them; they are not visitors (T791)", () => {
  for (const text of [
    "A portal where our clients see their invoices and pay by card, and we track which are overdue.",
    "A club where our members can check their bookings and their invoices.",
    "A shop where customers view their own orders and track deliveries.",
    "A portal where our clients can see all of their invoices.",
    "A shop where customers view each of their orders.",
  ])
    expect(readDescription(text).visitors, text).not.toBe("read");
  // Looking without a possessive is still visitors looking, also with one past the clause.
  expect(
    readDescription("A gallery where visitors browse the pictures, and artists sell their work.")
      .visitors,
  ).toBe("read");
  // And with none at all.
  expect(
    readDescription("A tool library where neighbors browse the tools and borrow them.").visitors,
  ).toBe("read");
});

test("what the app must do is left over, never generic: mail out, other programs, a schedule, tracking (T846)", () => {
  const status = readDescription(
    "A status page that checks our servers every minute and posts outages to Slack.",
  );
  expect(status.leftover).toEqual(
    expect.arrayContaining(["checks", "every-minute", "post-to", "slack"]),
  );
  expect(
    readDescription("Keep track of who in the family owes whom after our trips.").leftover,
  ).toEqual(expect.arrayContaining(["track", "who-owes-whom"]));
  expect(
    readDescription("A lab register of our equipment that other programs can query.").leftover,
  ).toEqual(expect.arrayContaining(["other-programs", "query"]));
});

test("a kind word that is the record stays a thing; a word in capitals is never a stop word (T846)", () => {
  const club = readDescription(
    "Club members sign up for training sessions, at most twelve per session.",
  );
  expect(club.kind).toBe("booking");
  expect(club.things).toContain("session");
  expect(club.leftover).toContain("at-most-twelve-per");
  expect(
    readDescription("A public page of our cafe's menu that the staff can update.").things,
  ).toContain("menu");
  expect(
    readDescription("A help desk for an IT team: tickets, priorities and who handles them.")
      .leftover,
  ).toContain("it");
  // A word that only names the shape is not a record.
  expect(
    readDescription(
      "Let our support chatbot look up customers' orders and change the delivery address.",
    ).things,
  ).not.toContain("chatbot");
});

test("a check is the app's only when its schedule follows it (T846)", () => {
  const looked = readDescription("Members check their bookings online. We back the data up daily.");
  expect(looked.leftover).not.toContain("check");
});

test("the app's name when the description gives one, by its shape; none invented (T826)", () => {
  expect(nameFrom("Northside FC: a members app for the club, with fixtures and dues.")).toBe(
    "Northside FC",
  );
  expect(nameFrom("The Ledger: shared costs for our house.")).toBe("The Ledger");
  expect(nameFrom("An app called Pantry Pal to track what is in the fridge.")).toBe("Pantry Pal");
  expect(nameFrom("A booking app for Studio Nord, a yoga studio.")).toBe("Studio Nord");
  for (const none of [
    "A small app for a bicycle repair shop: customers, their bikes and repair jobs.",
    "My shop – orders and stock.",
    "A CRM for a small sales team: companies, contacts, deals and follow-ups.",
    "A help desk for an IT team: tickets, priorities and who handles them.",
    "Invoices for my photography work: clients, shoots and what is still unpaid.",
    "A chat app for Android, with groups and photos.",
    "Tools for HR: leave, contracts and reviews.",
  ])
    expect(nameFrom(none), none).toBeUndefined();
});

test("generic business words beside a trade never make it the business starter", () => {
  expect(readDescription("A plumber company website for our employees").kind).not.toBe("business");
  expect(readDescription("A florist's website with our employees").kind).toBe("business");
});

test("a look said not to happen keeps the app closed (T2452)", () => {
  for (const said of [
    "People outside the yard must not see the board.",
    "Customers can't view it.",
    "Nobody else should ever see the list.",
    "Anyone outside will never see it.",
    "Visitors must not be able to see the board.",
    "Customers cannot view it.",
  ]) {
    const read = readDescription(
      `A job board for the staff of a ferry repair yard: the foreman posts jobs, mechanics claim them. ${said}`,
    );
    expect(read.visitors).toBe("nothing");
  }
});

test("'not only see … but' is no denial (T2452)", () => {
  const read = readDescription(
    "A job board for the staff of a ferry repair yard: the foreman posts jobs. Mechanics not only see the board but claim jobs on it.",
  );
  expect(read.visitors).not.toBe("nothing");
});

const VISITORS = "Should people see anything without signing in?";
const answered = (description: string, question: string, answer: string) =>
  readDescription(describedWith(description, [{ question, answer }]));

test("a question's own words are not the person's: a no closes, a plain yes opens (T4951)", () => {
  const status = "A status page for our servers";
  for (const question of [VISITORS, "(1)"]) {
    expect(answered(status, question, "No, nothing").visitors, question).toBe("nothing");
    expect(answered(status, question, "Yes, they can look").visitors, question).toBe("read");
  }
  // The answer wins over the description's words.
  expect(answered("A site where people look at our recipes", VISITORS, "No").visitors).toBe(
    "nothing",
  );
  // Not a plain yes, or no yes at all: not open.
  for (const answer of ["Yes, but only members", "Only the menu", "Yes, once signed in"])
    expect(answered(status, VISITORS, answer).visitors, answer).not.toBe("read");
  // Said private in the description itself: a yes does not open that part.
  for (const text of [
    "A public calendar of our concerts, and rehearsal notes that stay private",
    "An internal log of our repairs",
  ])
    expect(answered(text, VISITORS, "Yes, they can look").visitors, text).not.toBe("read");
});

test("a model's question is read with its answer, in any shape (T4951)", () => {
  const shop = "A place to post things for sale";
  const browse = "Can anyone browse the ads without an account?";
  expect(answered(shop, browse, "No").visitors).toBe("nothing");
  expect(answered(shop, browse, "Yes").visitors).toBe("read");
  // More than one question mark, a line break, none at all: the words stay the question's.
  for (const question of [
    "Who is it for? Can anyone browse the ads?",
    "The ads:\ncan anyone browse them?",
    "Tell us whether anyone can browse the ads",
  ])
    expect(answered(shop, question, "No").visitors, question).toBe("nothing");
  // A yes to signing in is no yes to looking.
  expect(answered(shop, "Must people sign in to see the ads?", "Yes").visitors).not.toBe("read");
  // A question answered with something else is only its answer.
  expect(answered(shop, "Who can see it?", "My neighbours").visitors).not.toBe("read");
  // One no among the answers closes.
  const both = describedWith(shop, [
    { question: browse, answer: "Yes" },
    { question: VISITORS, answer: "No, nothing" },
  ]);
  expect(readDescription(both).visitors).toBe("nothing");
});

test("who signs in is settled by its answer, and its words are the person's own (T4951)", () => {
  const who = "Who will sign in to it?";
  const text = "A booking app where customers book a time";
  expect(answered(text, who, "Only me").audience).toBe("me");
  expect(answered(text, "(2)", "People I invite").audience).toBe("team");
  expect(ownWords(describedWith(text, [{ question: "Mostly for?", answer: "Bookings" }]))).toBe(
    `${text}\nBookings`,
  );
});

test("an answer's free text opens nothing; all but a plain yes closes (T4951)", () => {
  const place = "A place where neighbours post things to sell";
  const open = "A public site where people look at things to buy";
  const model = "Can anyone browse the ads without an account?";
  for (const answer of [
    "Only people I invite can see it",
    "Yes, but only signed-in people can see ads",
    "Yes, for members",
    "People who sign up can look",
    "Members can browse them",
    "Not sure",
    "It is private",
    "Maybe later",
    "Yes, with prices",
    "Anyone can see it",
  ])
    for (const question of [VISITORS, model])
      for (const text of [place, open])
        expect(answered(text, question, answer).visitors, `${question} ${answer}`).toBe("nothing");
  // Without its question, an answer still never opens, and a limit on who looks closes.
  for (const answer of [
    "Only people I invite can see it",
    "Yes, but only signed-in people can see",
  ])
    for (const text of [place, open])
      expect(answered(text, "(1)", answer).visitors, answer).toBe("nothing");
  for (const answer of [
    "Yes",
    "Yes, for members",
    "People can look at the ads",
    "Anyone can see it",
  ])
    expect(answered(place, "(1)", answer).visitors, answer).not.toBe("read");
  // Who signs in is not who may look: a public site stays as it is described.
  for (const question of ["Who will sign in to it?", "Who signs in?", "(1)"])
    expect(answered(open, question, "Only the team").visitors, question).toBe("read");
  // A yes that is about members, a team or signing in is no yes for anyone.
  for (const question of [
    "Should members see each other's phone numbers?",
    "Can anyone in the team see all of it?",
    "Can anyone who signs up browse the ads?",
    "Must visitors sign in to look?",
  ])
    expect(answered(place, question, "Yes").visitors, question).not.toBe("read");
  // The control: plain yes.
  expect(answered(place, VISITORS, "Yes").visitors).toBe("read");
  expect(answered(place, model, "Yes").visitors).toBe("read");
  expect(answered(place, "Is it public?", "Yes.").visitors).toBe("read");
});

test("a look said to be for some only is not open, in the description itself too (T4951)", () => {
  for (const text of [
    "A recipe site where only members can see the recipes",
    "A place to post things to sell. Only people I invite can see it",
  ])
    expect(readDescription(text).visitors, text).not.toBe("read");
  for (const text of [
    "A gallery where not only members but anyone can see the pictures",
    "A menu site where visitors can only look at the dishes",
  ])
    expect(readDescription(text).visitors, text).toBe("read");
});
