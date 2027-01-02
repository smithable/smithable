// Smithable app kit: every word the app says by itself, in English. An app carries one language:
// the generator writes the file of the content file's `language` as src/kit/words.ts, so
// `w.save` is a plain import everywhere. A phrase that takes a name is a function, since each
// language builds its sentence its own way. Another language is a file beside this one with the
// same keys (`satisfies Words` keeps them complete). The maker's own texts (labels, titles,
// help) are not here: they live in the content file.

import { numberText } from "../formats";
import { cellWords } from "./cells";

const legalLogs = (days: number, lines: number, access: number | null, annual: boolean) =>
  `${access === null ? "A log of requests is kept, with your address, your browser and, when you are signed in, which user you are. Whoever runs the app decides for how long." : `A log of requests is kept for ${access} ${access === 1 ? "day" : "days"}, with your address, your browser and, when you are signed in, which user you are.`} Changes to records, and signing in where the app has it, are kept in the activity log for ${annual ? "12 months" : `${lines} ${lines === 1 ? "day" : "days"}`}, with who did it, their address and their browser. Addresses, browsers and the names of deleted records are removed from it after ${days} ${days === 1 ? "day" : "days"}.`;

export const w = {
  callExpired: "The address was not set before the call expired.",
  accept: "Accept",
  addFiles: "Add files",
  addOne: (label: string) => `Add ${label}`,
  afternoon: "Afternoon",
  /** A 12-hour clock's halves of the day, after the time: "9:00 AM". */
  am: "AM",
  pm: "PM",
  /** A chart's large numbers, short: "12K", "1.2M", "3B". */
  thousandShort: "K",
  millionShort: "M",
  billionShort: "B",
  /** Month and weekday names, as dates write them (formats.md §2); weekdays from Monday. */
  months: cellWords.en.months,
  monthsShort: cellWords.en.monthsShort,
  weekdays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
  weekdaysShort: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  agenda: "Agenda",
  anyTime: "Any time",
  days: "Days",
  evening: "Evening",
  morning: "Morning",
  nothingInTheseDays: "Nothing in these days.",
  timeOfDay: "Time of day",
  addYourName: "Add your name",
  admin: "Admin",
  adminGivesThemOver: "An administrator gives these to someone first; then they can be removed.",
  aFirstCall: "A first call:",
  actAs: "Act as",
  actions: "Actions",
  active: "Active",
  sampleUser: "Sample user",
  addressUnconfirmed: "Address not confirmed",
  activity: "Activity",
  // A dashboard's list of what is due and its latest changes (look-gap §4).
  overdue: "Overdue",
  previewOf: (list: string) => `A preview of ${list}`,
  nothingDue: "Nothing is due.",
  nothingYet: "Nothing has happened yet.",
  activityLead: "Who did what, and when. Kept 12 months; the client's details 90 days.",
  addPictures: "Add pictures",
  adding: "Adding…",
  address: "Address",
  ai: "AI",
  // Said at the assistant's first interaction (legal-1.0 U6, the AI Act's Article 50).
  aiNotice: (eu: boolean) =>
    `AI assistant — answers may be wrong. Your question and relevant records you are allowed to access may be sent to an AI service${eu ? " and processed in the EU" : ""}. Do not include prohibited sensitive information.`,
  aiWhich: "Which AI?",
  aiSentTo: (to: string) => `Sent to ${to}.`,
  aiWhat:
    "What is sent: your question, this conversation, and the records the answer needs that you are allowed to read.",
  aiIn: (provider: string, region: string) => `${provider} in ${region}`,
  aiConfigured: "the AI service this app is set up with",
  aiGenerated: "AI-generated",
  aiMayBeWrong: "Answers may come from an AI and can be wrong. Check what matters.",
  all: "All",
  any: "Any",
  anything: "Anything",
  apiIsAt: "The API is at",
  appearance: "Appearance",
  /** The footer's button: what is chosen, and what a click chooses. */
  appearanceDark: "Dark",
  appearanceLight: "Light",
  appearanceSystem: "System",
  approve: "Approve",
  approved: "Approved",
  areRequired: "are required.",
  as: "As",
  ask: "Ask",
  askPlaceholder: "",
  /** The administrators' page that asks as each role's key would. */
  askAsRoleLead:
    "What an assistant gets with a key of each role: ask as that role, and see the answer and every tool it took. Changes are only shown, never made here.",
  visitorNoKey: "A visitor, without a key",
  askTheApp: "Ask the app",
  asking: "Asking…",
  awaitingReview: "Awaiting review",
  belongTo: (count: number, noun: string, name: string) =>
    `${count} ${noun} ${count === 1 ? "belongs" : "belong"} to ${name}.`,
  bookAPlace: "Book a place",
  booking: "Booking…",
  bookingClosed: "Booking for this has closed.",
  bookUntil: (when: string) => `Book until ${when}.`,
  bookingClosedAt: (when: string) => `Booking closed at ${when}.`,
  builtWith: (name: string) => `Built with ${name}`,
  cancelUntil: (when: string) => `Cancel until ${when}.`,
  cancellingClosedAt: (when: string) => `Cancelling closed at ${when}: contact us to change it.`,
  cancel: "Cancel",
  back: "Back",
  doThisLater: "Do this later",
  finish: "Finish",
  goOn: "Continue",
  /** What the activity log says was done, by the name an event is written down under; an app's
   * own actions go by their labels. */
  did: {
    "failure seen": "failure marked as seen",
    "account created": "account created",
    called: "called",
    "call not made": "call not made",
    "call not made yet": "call not made yet",
    "call sent again": "call sent again",
    "calls waiting": "has calls waiting: no address and secret are set for them",
    cancelled: "cancelled",
    changed: "changed",
    copied: "copied",
    created: "created",
    deleted: "deleted",
    "file approved": "file approved",
    "file rejected": "file rejected",
    "forgotten in the log": "forgotten in the log",
    imported: "imported",
    "import undone": "import undone",
    "invitation accepted": "invitation accepted",
    "invitation sent again": "invitation sent again",
    "invitation withdrawn": "invitation withdrawn",
    invited: "invited",
    "kept in the outbox": "kept in the outbox",
    "kept in the preview": "kept a mail in the preview (published, it would have been sent)",
    "key made": "key made",
    "key revoked": "key revoked",
    "link made": "link made",
    "links withdrawn": "links withdrawn",
    "mail not sent": "mail not sent",
    "mail not sent yet": "mail not sent yet",
    "mail sent again": "mail sent again",
    "mail to nobody": "mail not sent: nobody has the role it is for",
    "message without a value": "message not sent: a value it depends on could not be worked out",
    mailed: "mailed",
    merged: "merged",
    "merged, kept": "merged, kept",
    "name changed": "name changed",
    paid: "paid",
    "pay link made": "pay link made",
    "payment asked": "payment asked",
    "payment disputed": "payment disputed",
    "payment failed": "payment failed",
    "push not sent": "push not sent",
    "push sent again": "push sent again",
    pushed: "pushed",
    "records cleared": "records cleared",
    "records reassigned": "records reassigned",
    "refund asked": "refund asked",
    "refund not answered": "refund not answered by the payment provider",
    "refund refused": "refund refused by the payment provider",
    refunded: "refunded",
    removed: "removed",
    "reply changed nothing": "reply kept, but it changed nothing",
    restored: "restored",
    "role changed": "role changed",
    "refused incoming calls": "refused incoming calls",
    "failed to handle incoming calls": "failed to handle incoming calls",
    "sign-in refused": "sign-in refused",
    "signed in": "signed in",
    "signed out": "signed out",
    "skipped in the preview": "skipped a call in the preview (published, it would have been made)",
    split: "split",
    "split undone": "split undone",
    "text not sent": "text not sent",
    "text sent again": "text sent again",
    "text unknown": "text sent, but not known to have arrived",
    texted: "texted",
    "timer caught up": "timer caught up",
    "timer completed": "timer completed",
    "timer stopped at a step": "timer stopped at a step",
    "timer given up": "timer given up",
    "timer skipped": "timer skipped",
    told: "told",
    trashed: "trashed",
    "user removed": "user removed",
  },
  /** The names of what a line of the activity log says besides (audit.server.ts), as it writes them. */
  detail: {
    line: "line",
    action: "action",
    after: "after",
    amount: "amount",
    arrivedLate: "records added or changed too late",
    back: "back",
    because: "because",
    before: "before",
    blocked: "could not be taken back",
    by: "by",
    call: "call",
    column: "column",
    devices: "devices",
    started: "started",
    step: "step",
    due: "due",
    email: "email",
    entry: "entry",
    error: "error",
    expired: "reminders past their time",
    field: "field",
    file: "file",
    from: "from",
    import: "import",
    incoming: "incoming call",
    into: "into",
    kept: "kept",
    late: "late",
    links: "links",
    madeUp: "runs made up",
    mail: "mail",
    merged: "merged",
    model: "model",
    moved: "moved",
    name: "name",
    note: "note",
    outgoing: "outgoing",
    payment: "payment",
    push: "push",
    reason: "reason",
    record: "record",
    reached: "rows read",
    records: "records",
    removed: "removed",
    role: "role",
    sms: "sms",
    status: "status",
    target: "target",
    through: "through",
    to: "to",
    undone: "undone",
    until: "until",
    user: "user",
    why: "why",
    withheld: "withheld",
  },
  paymentNotes: {
    "paid after the hold": "The payment arrived too late. Check whether it still needs a refund.",
    "amount differs":
      "The amount or currency did not match. Check whether the payment still needs a refund.",
    "the record no longer asks":
      "The record no longer requires payment. Check whether the money needs to be returned.",
    "a value could not be worked out":
      "A value the payment sets could not be worked out, so that field was left as it was.",
    "the record is gone": "The record is gone. Check whether the money needs to be returned.",
    "left unfinished": "Payment did not finish. Check with the provider before trying again.",
    "not paid in time": "Time ran out. Start a new payment if one is still needed.",
    cancelled: "Payment was cancelled. Start a new payment if needed.",
    declined: "Payment was declined. Ask the payer to check with their bank.",
    disputed: "The payer disputed the payment. Review the dispute with the provider.",
    "the provider could not be reached": "The payment service was unavailable. Try again later.",
    "no answer about the refund":
      "The payment provider has not answered about the refund. Ask again: it is not refunded twice.",
    "the fake provider refuses refunds":
      "The test provider refused the refund. Check the test settings.",
    "the payment has no charge to refund":
      "No charge was found to refund. Check the payment with the provider.",
    "an amount of … cannot be paid in …": (amount: string, currency: string) =>
      `Check the amount. The provider cannot accept ${amount} ${currency}.`,
    "the provider answered …": (code: string) =>
      `The payment service returned ${code}. Check the payment with the provider.`,
  },
  deliveryReasons: {
    "it is not an address": "Enter a valid address.",
    "it is not http or https": "Use an HTTP or HTTPS address.",
    "it is not https": "Use an HTTPS address.",
    "it is the app itself": "Choose an address outside this app.",
    "it does not resolve": "Check the spelling of the host name. Its address could not be found.",
    "it is a private or local network": "Use a public address instead of a private or local one.",
    "the target takes only calls of the outgoing section":
      "Check the destination. It only accepts calls from the app’s outgoing rules.",
    "the call cannot be read": "The call could not be read. Check the outgoing rule.",
    "the entry is not one of those the target may be sent, as it is now or was then":
      "This destination does not accept this event. Check which events it allows.",
    "the time from which the target may be sent cannot be read":
      "Check the start time for this destination. It could not be read.",
    "it happened before the time from which the target may be sent":
      "This event was too early. Check the start time for this destination.",
    "The app's calls for today are used up; tried again in ten minutes.":
      "The app reached its daily call limit. It retries in ten minutes.",
    "The app had started again; tried again in a minute.":
      "The app restarted. It retries in one minute.",
    "no answer within 10 seconds":
      "No reply within ten seconds. Check that the service is available.",
    "The result was not recorded: …": (reason: string) =>
      `Check delivery before trying again. The result could not be saved. ${reason}`,
    "Not sent: ….": (reason: string) => `Not sent. ${reason}`,
    "The hosted service does not let the app call …: connect its address on the project's Connections page.":
      (target: string) => `Connect the address for ${target} on the project’s Connections page.`,
    "a browser's push address was refused: …": (reason: string) =>
      `The browser’s notification address was refused. ${reason}`,
    "the push service answered …": (code: string) =>
      `The notification service returned ${code}. Check the service.`,
    "the egress proxy refused it (…)": (code: string) =>
      `The network blocked delivery (${code}). Check the allowed destinations.`,
    "The address of … is refused: ….": (target: string, reason: string) =>
      `The address for ${target} was refused. ${reason}`,
    "… answered ….": (target: string, code: string) => `Check ${target}. It returned ${code}.`,
    "… is on a private or local network (…)": (host: string, address: string) =>
      `Use a public address. ${host} is on a private network (${address}).`,
    "Proxy response (…)": (code: string) => `The network returned ${code}. Check the connection.`,
  },
  /** What the app itself writes as such a value, by the detail's name; anything else is a person's or the spec's. */
  detailSaid: {
    because: { "the list of administrators": "the list of administrators" },
    error: {
      "the body is not JSON": "the body is not JSON",
      "wrong secret or signature": "wrong secret or signature",
      "the role is not allowed": "the role is not allowed",
      "the body or its attachments could not be accepted":
        "the body or its attachments could not be accepted",
      "the app refused the values": "the app refused the values",
      "the app could not handle the call": "the app could not handle the call",
      "the secret is not set": "the secret is not set",
      "missing or invalid timestamp": "missing or invalid timestamp",
      "the timestamp is over five minutes off the app's clock":
        "the timestamp is over five minutes off the app's clock",
      "a reply was kept but what followed it failed":
        "a reply was kept but what followed it failed",
      "the mail thread changed": "the mail thread changed",
      "left running by a process that stopped": "left running by a process that stopped",
      "started, but the app stopped: it may not have finished":
        "started, but the app stopped: it may not have finished",
    },
    to: { "an address": "an address" },
    until: { none: "none" },
    why: {
      "its maker was removed": "its maker was removed",
      "its maker's role changed": "its maker's role changed",
      "its sender was removed": "its sender was removed",
      "its sender's role changed": "its sender's role changed",
    },
    withheld: {
      "the sign-in provider has not confirmed the address":
        "the sign-in provider has not confirmed the address",
    },
  },
  cancelBooking: "Cancel booking",
  changingClosed: "It is too late to move or cancel this here: contact us to change it.",
  cancelYourBooking: "Cancel your booking?",
  /** One of several bookings of the same thing, by what tells it from the others. */
  cancelBookingOf: (name: string) => `Cancel the booking “${name}”?`,
  cannotBeUndone: "This cannot be undone.",
  changeName: "Change name",
  changes: "changes",
  chooseLengthFirst: "Choose what to book first.",
  chooseTime: "Choose a time",
  day: "Day",
  findingTimes: "Looking for free times…",
  lookAgain: "Look again",
  timesFound: (count: number) => `${count} free ${count === 1 ? "time" : "times"}.`,
  noFreeTimes: "No free times this day.",
  timesNotRead: "The free times could not be read.",
  notFree: (times: string) =>
    times
      ? `That time is not free. Free that day: ${times}.`
      : "That time is not free, and that day has no other.",
  timePassed: "That time has passed. Choose a later one.",
  notInCalendar:
    "This is not on the calendar shown, or you cannot see it. Close this and choose another.",
  tooLateToCancel: "It is too late to cancel here. Contact us to change it.",
  editsWillBeLost: "What you entered on this form is not saved.",
  fieldsToFix: (n: number) => (n === 1 ? "1 field to fix:" : `${n} fields to fix:`),
  keepEditing: "Keep editing",
  discardChanges: "Discard changes",
  leaveWithout: "Leave without saving",
  leaveWithoutSaving: "Leave without saving?",
  trashKeepsIt: "It stays in the trash for 30 days, where it can be restored.",
  checkingPlaces: "Checking places…",
  checkFailedTryAgain: "What is theirs could not be checked. Close and try again.",
  checkingTheirRecords: "Checking what is theirs…",
  chooseFile: "Choose a file",
  chooseSound: "Choose a sound",
  chooseHeirFirst: "Choose who takes these over, then remove.",
  choosePicture: "Choose a picture",
  choosePictures: "Choose pictures",
  chooseSomeone: "Choose someone",
  close: "Close",
  closeNamed: (name: string) => `Close ${name}`,
  finishingChanges: "Wait for the changes to finish.",
  closeMenu: "Close menu",
  code: "Code",
  codeKept:
    "The preview sends no mail: the code is in Studio's Outbox. Or sign in with a role below (development only).",
  codeOnItsWay: "may sign in, a code is on its way. It works for ten minutes.",
  confirm: "Confirm",
  consentText:
    "This app would like to use cookies or similar to count visits or show content from other services. Nothing is used before you accept.",
  consentTitle: "Cookies",
  contactUs: "Contact us",
  /** The mail to a record's owner: its subject, and the line over the message. */
  contactSubject: (title: string) => `About “${title}”`,
  contactWrote: (who: string, title: string) => `${who} wrote about “${title}”:`,
  cookieSettings: "Cookie settings",
  copied: "Copied",
  copy: "Copy",
  copyKeyNow: "Copy the key now: it is not shown again.",
  copyLink: "Copy link",
  /** The banner of a copy of an app's data; `when` in UTC. */
  copyOfData: (when: string) =>
    `A copy of this app's data as of ${when} UTC: changes made here are not kept.`,
  demoNote: "This is a demo: sign in as anyone and try things; the data is reset every hour.",
  getStarted: "Get started",
  readyToStart: "Ready to get started?",
  cannotBeDoneNow:
    "This cannot be done now: the record may have changed. Load the page again to see it as it is.",
  cannotBeReached: (who: string) => `The ${who} cannot be reached.`,
  recordGone: (label: string) => `This ${label.toLowerCase()} is not there any more.`,
  couldNotSendCode: "Could not send a code. Check the address and try again in a moment.",
  couldNotSignIn: "Could not sign in. Please try again.",
  cover: "Cover",
  decline: "Decline",
  delete: "Delete",
  deletedByColumn: "Deleted by",
  deletedOn: "Deleted on",
  describedAt: "described at",
  developmentOnly: "Development only",
  developmentOnlyNote: "Only available in development.",
  done: "Done.",
  downloadDescription: "Download the description",
  edit: "Edit",
  email: "Email",
  emailAddress: "Email address",
  emptyTrash: "Empty trash",
  emptyTrashConfirm: (n: number) =>
    `Remove ${n === 1 ? "the record" : `all ${n}`} in the trash for good? This cannot be undone.`,
  enterNumber: "Enter a number",
  enterValidDate: "Enter a valid date",
  enterValidDateTime: "Enter a valid date and time",
  enterValidEmail: "Enter a valid email address",
  enterValidPhone: "Enter a valid phone number",
  enterValidUrl: "Enter a valid web address",
  enterWholeNumber: "Enter a whole number",
  errorTitle: "Something went wrong.",
  routeErrorNextStep: "Go back or open a different page.",
  everyone: "Everyone",
  exportCsv: "Export CSV",
  exportedSome: (shown: number, total: number) =>
    `Exported ${numberText(shown)} of ${numberText(total)} matching records`,
  fieldsMarked: "Fields marked",
  fileKinds: "Choose a PDF, a document, a spreadsheet, a text or a picture.",
  fileNotAdded: "The file could not be added. Try again, or choose another file.",
  fileNotUploaded: "This file was not uploaded here, or too long ago: choose it again.",
  storageFull: "There is no room left for files in this app. Ask its owner.",
  fileTooLarge: "The file is too large (at most 10 MB).",
  footer: "Footer",
  forgetInLog: "Forget in the log",
  from: "From",
  fromYourRecords: "From your records",
  full: "Full",
  giveThemTo: "Give them to",
  history: "History",
  home: "Home",
  changed: (when: string) => `Changed ${when}`,
  changedBy: (when: string, who: string) => `Changed ${when} by ${who}`,
  if: "If",
  inspectorPlaceholder: "How many … are there? Show the … that …",
  // A show window (docs/design/show-window.md §5): the form's group, a list's mark, the banner.
  onShow: "On show",
  onShowUntil: "Until",
  shownFrom: (from: string) => `Shown from ${from}`,
  shownUntil: (until: string) => `Shown until ${until}`,
  shownBetween: (from: string, until: string) => `Shown from ${from} until ${until}`,
  alwaysShown: "Always shown",
  markFrom: (from: string) => `From ${from}`,
  markEnded: (until: string) => `Ended ${until}`,
  notOnShowFrom: (from: string) => `Not on show: visitors see this from ${from}.`,
  notOnShowEnded: (until: string) => `Not on show: visitors stopped seeing this on ${until}.`,
  onShowNow: "On show now",
  onShowComing: "Coming",
  onShowEnded: "Ended",
  windowOrder: "Until must come after From.",
  seeAnotherTime: "See another time",
  seeAnotherTimeHint:
    "The pages show what is on show then, for what you may change; the rest stays as now.",
  lookTomorrow: "Tomorrow",
  lookWeekend: "The weekend",
  lookShow: "Show",
  lookingAt: (when: string) => `Showing ${when}, as you see it.`,
  lookOnlyShow: "Only what is on show changes.",
  lookChange: "Change",
  lookBack: "Back to now",
  showHidden: "Show me what is not on show",
  showHiddenHint:
    "Pages also show the records you may change that are waiting or ended, each marked.",
  inTrash: (
    at: string,
    by: string | null,
    until: string,
    heldBy?: string | null,
    withTitle?: string | null,
  ) =>
    `In the trash since ${at}${by ? `, deleted by ${by}` : ""}. ${
      withTitle
        ? `It is removed for good together with “${withTitle}”.`
        : heldBy
          ? `It stays here for as long as it is needed by ${heldBy}.`
          : `It is removed for good on ${until}.`
    }`,
  invitationExpired: "Invitation expired",
  /** Why an address is not let in, said on the sign-in page. */
  notLetIn: {
    otherDomain: (domains: string[]) => `Only ${domains.join(" and ")} accounts can sign in.`,
    expired: "Your invitation has expired. Ask an administrator for a new one.",
    notInvited: (app: string) =>
      `Only invited people can sign in to ${app}. Ask an administrator for an invitation.`,
    unconfirmed: "Your sign-in provider has not confirmed this address.",
  },
  /** What the team page refuses, and why. */
  teamRefused: {
    hasAccess: (address: string) => `${address} already has access.`,
    invitationGone: "This invitation no longer exists.",
    ownRole: "You cannot change your own role.",
    userGone: "This user no longer exists.",
    unconfirmed: (name: string) =>
      `${name}'s address is not confirmed yet: they get another role once they sign in with a code sent to it.`,
    roleChanged: "Their role changed meanwhile: look again and choose.",
    lastAdminStays: "The last administrator stays an administrator.",
    yourself: "You cannot remove yourself.",
    chooseHeir: "Choose someone on the team to give them to.",
    lastAdmin: "The last administrator cannot be removed.",
    stillNamed: (name: string) =>
      `${name} is still named in records: choose someone to give them to.`,
    twice: (name: string, records: string) =>
      `${name} cannot take over the ${records}: a value that must be unique would be there twice. Choose someone else, or change it first.`,
  },
  confirmAddressFirst:
    "Confirm your address first. Sign in with a code sent to it or with a provider that has confirmed it.",
  nameOwner: (label: string) => `Fill in “${label}” to say who owns the record.`,
  ownerForKey: (label: string) =>
    `An API key cannot own a record. Fill in “${label}” to name the owner.`,
  ownerForTimer: (label: string) =>
    `A timer cannot own a record. Fill in “${label}” to name the owner.`,
  relatedLimit: (limit: number) => `Choose at most ${limit} related records.`,
  twoLetters: "Enter at least two letters of the name.",
  endDatePast: "The end date is in the past.",
  invitationLinkCopied: "Invitation link copied.",
  invitations: "invitations",
  invitedNameByAdmin:
    "An invited person starts without a name: when they have signed in, an administrator gives them the one others see, with Change name.",
  invitedNameLater:
    "An invited person chooses the name others see after signing in: their name at the bottom of the menu.",
  keepIt: "Keep it",
  keys: "Keys",
  keysInPreview:
    "In the preview a key works only on this computer: other programs and assistants reach the app with it once it is published.",
  keysLead:
    "For other programs that use this app's API. A key acts with its role and owns nothing.",
  lastPlaceTaken: "Sorry, the last place was just taken.",
  leaveThisEmpty: "Leave this empty",
  less: "Less",
  loading: "Loading…",
  makeAKey: "Make a key",
  menu: "Menu",
  message: "Message",
  messageKept: "Your message is in the preview's outbox, not sent: the preview sends no mail.",
  messageNotSent: "The message could not be sent, please try again later.",
  messageSent: "Your message is sent.",
  month: "Month",
  /** The language switch of an app in several languages. */
  language: "Language",
  /** A person filter's chips (record-rules.md §6): the viewer, and nobody. */
  mine: "Mine",
  unassigned: "Unassigned",
  more: "More",
  moreArticles: "More articles",
  moreBelow: "More below",
  pauseFilm: "Pause the film",
  playFilm: "Play the film",
  /** A record's parts read one at a time (docs/design/reading-view.md). */
  read: "Read",
  partOf: (n: number, of: number) => `${n} of ${of}`,
  play: "Play",
  pause: "Pause",
  again: "Again",
  pace: "How long each part stays",
  secondsEach: (n: number) => `${n} seconds`,
  /** In a reading view, for a part whose sound was to be played (docs/design/sound.md §6). */
  noSound: "There is no sound to play here.",
  fullScreen: "Full screen",
  fade: "Fade",
  movedToTrash: (title: string) => `“${title}” is in the trash.`,
  moveToTrash: "Move to trash",
  // Deleting a record that others point to (docs/design/delete-together.md).
  moveAllToTrash: "Move all to the trash",
  /** "Move “Arctic Outdoor Co” to the trash?" (`what` is the quoted title, or thisOne). */
  moveToTrashAsk: (what: string) => `Move ${what} to the trash?`,
  /** "3 orders and 12 order lines go with it; they are restored together." */
  goesWith: (list: string, n: number) =>
    `${list} ${n === 1 ? "goes" : "go"} with it; ${n === 1 ? "it is" : "they are"} restored together.`,
  /** "5 notes will show no customer." */
  reject: "Reject",
  rejected: "Rejected",
  rejectedBecause: (reason: string) => `Rejected by a reviewer: ${reason}`,
  rejectReason: "Why (shown to the person who sent it)",
  reviewDecided: "Decided in the last 30 days",
  reviewEmpty: "Nothing waits for review.",
  reviewLead:
    "Pictures and files people sent, waiting until someone approves them. Others see them once they are approved.",
  reviewMailSubject: (n: number, app: string) =>
    `${n === 1 ? "A file awaits" : `${n} files await`} review in ${app}`,
  reviewMailText: (n: number, link: string) =>
    `${n === 1 ? "A picture or file someone sent waits" : `${n} pictures and files people sent wait`} for your review before others see them.\n\n${link}\n`,
  reviewRejectSure:
    "Reject it? The file is removed, and the reason is shown to the person who sent it.",
  sentBy: (who: string, when: string) => `Sent by ${who}, ${when}`,
  virusRefused: "This file was refused by the virus check.",
  willShowNone: (list: string, label: string) => `${list} will show no ${label.toLowerCase()}.`,
  cannotDeleteUsed: (title: string, list: string) =>
    `“${title}” is used by ${list}, so it cannot be deleted.`,
  turnTrashOn: (models: string) => `Turn the trash on for ${models} to delete them together.`,
  /** "3 orders", "1 order". */
  nOf: (n: number, one: string, many: string) => `${n} ${(n === 1 ? one : many).toLowerCase()}`,
  /** "a, b and c". */
  listed: (items: string[]) =>
    items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`,
  whatBelongsToThem: "what belongs to them",
  /** A member of a group in the trash: "with “Arctic Outdoor Co”". */
  withRoot: (title: string) => `with “${title}”`,
  /** A root with members in the trash: "and 15 records". */
  andRecords: (n: number) => `and ${n} ${n === 1 ? "record" : "records"}`,
  togetherColumn: "Together",
  heldByColumn: "Needed by",
  trashHeld: "A record that another one needs stays here longer, until that changes.",
  restoreRootFirst: (label: string, title: string) =>
    `Restore the ${label.toLowerCase()} “${title}” first: this record went to the trash with it.`,
  noRightToDelete: (label: string) =>
    `Some ${label.toLowerCase()} records are not yours to delete, so nothing was moved.`,
  name: "Name",
  nameOfPerson: (who: string) => `Name of ${who}`,
  namedAs: (count: number, noun: string, name: string, field: string) =>
    `${count} ${noun} ${count === 1 ? "has" : "have"} ${name} as ${field}.`,
  newerArticles: "Newer articles",
  newestFirst: "Newest first",
  soonestFirst: "Soonest first",
  latestFirst: "Latest first",
  next: "Next",
  nextPicture: "Next picture",
  no: cellWords.en.no,
  noActivityInPeriod: "No activity in this period.",
  showValues: "Show the numbers",
  chartEarlier: "Scroll left to see earlier periods.",
  chartMore: "Scroll to see more values.",
  noShares: "These numbers are not shares of a whole, so they are not drawn.",
  tooManySlices: "There are too many categories to draw as slices.",
  nobodyLeaveEmpty: "Nobody (leave them empty)",
  noStart: "No start",
  noEnd: "No end",
  noAnswer: "I don't know that. Here is what I can answer about:",
  noModelToAsk: "The app's assistant has no model yet to answer this; ask whoever runs the app.",
  noPlacesLeft: "No places left.",
  noValue: (label: string) =>
    `${label} has no value to send, so nothing was changed and nothing was sent.`,
  noNameYet: "No name yet",
  nobodyYet: "Nobody yet. Invite the first person above.",
  notAllowed: "You are not allowed to do this.",
  needsPerson: "A person must do this, since it says who did it. A key cannot.",
  notAllowedTitle: "Not for your role",
  notDone: "Not done.",
  notFound: "Not found",
  notFoundNote: "This page or record does not exist, or you cannot see it.",
  notRun: "Not run: a change the person would confirm first.",
  nothing: "Nothing",
  nothingHereYet: "Nothing here yet.",
  /** Signed in with no page of the app to open (the app's start page). */
  noPageForYou: "There is no page here for your role yet. An administrator can change that.",
  nothingMatches: "Nothing has happened that matches.",
  nothingThisMonth: "Nothing this month yet.",
  nothingThisWeek: "Nothing this week yet.",
  nothingToChooseYet: "There is nothing to choose yet.",
  optionSearchFailed: "Could not search for options. Please try again.",
  nothingToPreview: "Nothing to preview.",
  olderArticles: "Older articles",
  openIt: "Open it",
  skipToContent: "Skip to the content",
  countWaiting: (count: number) => `${count} waiting`,
  fromYou: "You",
  fromThem: "Them",
  shownOf: (shown: number, total: number) => `${shown} of ${total} shown.`,
  openMenu: "Open menu",
  openingHours: "Opening hours",
  otherArticles: "Other articles",
  pages: "Pages",
  person: "Person",
  phone: "Phone",
  pictureKinds: "Choose a picture (JPEG, PNG, WebP or HEIC).",
  /** A picture without a description, where it is said as text. */
  picture: "Picture",
  pictureOf: (n: number, of: number) => `Picture ${n} of ${of}`,
  pictureNotAdded: "The picture could not be added.",
  pictureNotRead: "The picture could not be read.",
  pictureRefused: "The picture could not be added. Try again, or choose another picture.",
  pictureTooLarge: "The picture is too large (at most 1 MB).",
  pictureTooWide: (side: number) =>
    `The picture is too large (at most ${side} pixels on its longest side).`,
  preview: "Preview",
  previous: "Previous",
  previousPicture: "Previous picture",
  privacy: "Privacy",
  proposedNote: "Shown to the person to confirm; nothing is changed yet.",
  /**
   * Ask's small talk (A 152): a greeting, thanks or "what can you do" answered by rule, with no
   * model, and questions to try that lead back to the app's records.
   */
  chatGreeting: /^(?:hi|hello|hey|hiya|howdy|good (?:morning|afternoon|evening|day))$/,
  chatThanks: /^(?:(?:many )?thanks|thank you|thx|ty|cheers)(?: (?:so|very) much| a lot)?$/,
  chatHow: /^(?:how are you(?: doing| today)?|how's it going)$/,
  chatWho: /^(?:who are you|what are you|what can you do|what do you do|help|what can i ask)$/,
  chatBye: /^(?:bye|goodbye|see you|that's all|no thanks)$/,
  chatOk: /^(?:ok|okay|cool|nice|great|good|perfect)$/,
  chatHello: "Hello! Ask me about the records you can see here.",
  chatWelcome: "You're welcome! Anything else you'd like to know?",
  chatWell: "I'm well, thank you. What would you like to know?",
  chatAbout:
    "I answer questions about the records you may see here: how many there are, which ones, and what they add up to.",
  chatGoodbye: "Bye for now.",
  chatNext: "Good. What would you like to know next?",
  tryAsking: "Try asking:",
  // Press-to-dictate in Ask (T4065): the maker is named only for a browser known for certain.
  dictate: "Dictate",
  dictateStop: "Stop dictating",
  dictateStart: "Start dictating",
  dictateNotNow: "Not now",
  dictateNote:
    "What is heard is written into the box for you to read and change. Your question is asked only when you send it.",
  dictateWhere: (maker: string | undefined) =>
    maker
      ? `Your voice is sent to ${maker} to be written out, and kept under ${maker}'s terms.`
      : "Your voice is sent to your browser's maker to be written out, and kept under its terms.",
  dictateHearing: (words: string) => `Hearing: ${words}`,
  dictateRefused: "The microphone was not allowed. You can type your question.",
  dictateFailed: "Dictation could not start. You can type your question.",
  howManyAre: (plural: string) => `How many ${plural} are there?`,
  perField: (plural: string, field: string) => `${plural} per ${field}`,
  showAll: (plural: string) => `Show all ${plural}`,
  /** How Ask reads a question without a model, using the same words as its suggestions. */
  askRules: {
    expand: (text: string) =>
      text.replace(/\b(what|who|where|when|how|that|there|it)'s\b/g, "$1 is"),
    currency: /\beuros?\b|\beur\b/g,
    singular: (word: string) =>
      word.length > 3 && word.endsWith("ies")
        ? `${word.slice(0, -3)}y`
        : word.length > 4 && /(s|x|ch|sh)es$/.test(word)
          ? word.slice(0, -2)
          : word.length > 3 && word.endsWith("s") && !word.endsWith("ss")
            ? word.slice(0, -1)
            : word,
    filler:
      "the a an all our my of do does did we have has are is was were there that which who still currently now right in at for with me us any it".split(
        " ",
      ),
    anyKind: ["thing", "item", "record", "everything", "anything", "one"],
    group: ["per", "by", "of each", "for each", "in each"],
    monthLead: ["during", "from"],
    dateWords: ["on", "date"],
    bounds: [
      ["more than", "over"],
      ["less than", "under"],
      ["over", "over"],
      ["above", "over"],
      ["under", "under"],
      ["below", "under"],
    ] as [string, "over" | "under"][],
    ambiguousAmount: undefined as RegExp | undefined,
    blocked: ["not", "no", "never", "without", "except", "and", "or", "but"],
    whose: /^what is (?<record>.+?)'s? (?<field>.+)$/,
    fieldSuffix: / (number|address)$/,
    collectiveRecord: undefined as RegExp | undefined,
    count: /^how many /,
    sum: /^what is the (?:total|sum) (?:of )?/,
    average: /^what is the average /,
    extreme:
      /^(?:what is|which is|show me|show) (?:the|our) (largest|biggest|highest|most expensive|smallest|lowest|cheapest) /,
    descending: ["largest", "biggest", "highest", "most expensive"],
    list: /^(?:which|show me|show|list|what) /,
  },
  /** Ask's answer checks (ask-checks.md §3): a claim that a change was made, or that there is none. */
  doneWords:
    /\b(?:I(?:'ve| have)? (?:added|changed|renamed|updated|marked|created|deleted|removed|saved|moved)|(?:has|have) been (?:added|changed|renamed|updated|marked|created|deleted|removed|saved|moved))\b|^done\b/im,
  noneWords:
    /\b(?:none|nothing|no such|not any|zero|there (?:are|is|were|was) no)\b|(?:^|[.!?]\s+)no \p{L}+(?: \p{L}+)?s\b|\bno \p{L}+(?: \p{L}+)? (?:found|matches|match)\b/imu,
  notConfirmed:
    "This answer could not be confirmed from the app's records: check it against the results below.",
  soundAsItIs: "Sent as it is, with what the file says of itself.",
  soundKinds: "Choose a sound: MP3, M4A or Ogg.",
  soundOn: "Sound on",
  soundOff: "Sound off",
  turnOnSound: "Turn on sound",
  playSpeech: "Play or resume the answer",
  pauseSpeech: "Pause the answer",
  speechVoice: "Voice",
  speechVoiceNumber: (index: number) => `Voice ${index}`,
  speechSpeed: "Speed",
  speakingSpeed: "Speaking speed",
  voiceSample: "Hello. This is my voice.",
  stopSpeech: "Stop",
  /** A record of any kind, where its own kind is not known (a refusal after an action). */
  record: "Record",
  records: "Records",
  remove: "Remove",
  removeUser: "Remove user",
  removedRole: (role: string) => `${role} (removed role)`,
  removedUserMayReturn:
    "They are signed out and lose their role. Sign-up is open here, so they can come back.",
  removedUserNote: "They can no longer sign in. They can be invited again.",
  replace: "Replace",
  required: "Required",
  resend: "Resend",
  restore: "Restore",
  /** A row's Restore as a screen reader says it; the button shows `restore`. */
  restoreNamed: (title: string) => `Restore ${title}`,
  restoreData: "Restore data…",
  results: "Results",
  revoke: "Revoke",
  role: "Role",
  questionsUsedUp: "The assistant has answered all the questions it may for now.",
  rulesStillAnswer: "Questions the rules read are still answered.",
  saveChanges: "Save changes",
  /** The question before saving a change that mails people (a session moved). */
  saveTheChange: "Save the change?",
  saveAnyway: "Save it anyway?",
  bookedUnder: (n: number) =>
    n === 1
      ? "1 booking lies in this time. It stays as it is until you change it."
      : `${n} bookings lie in this time. They stay as they are until you change them.`,
  comesAfter: (later: string, earlier: string) => `${later} must come after ${earlier}.`,
  /** Who a change tells: one mail per record of the list, and how many ("each of its bookings (3)"). */
  eachIsTold: (n: number, label: string) =>
    `The change is mailed to each of its ${label.toLowerCase()} (${n}).`,
  saved: "Saved",
  savedNow: "Saved.",
  saving: "Saving…",
  summary: "Summary",
  search: "Search…",
  /** A list's search box, by the fields it reads ("Search by name, email or phone"). */
  searchBy: (labels: string[]) => {
    const all = labels.map((label) => label.toLowerCase());
    return `Search by ${all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} or ${all.at(-1)}`}`;
  },
  searchThe: (plural: string) => `Search ${plural.toLowerCase()}`,
  noneMatch: (plural: string, text: string) => `No ${plural.toLowerCase()} match “${text}”.`,
  noneMatchFilters: (plural: string) => `No ${plural.toLowerCase()} match the search and filters.`,
  noneSaved: (plural: string) => `No saved ${plural.toLowerCase()} yet.`,
  noneSavedHeart: (plural: string) =>
    `No saved ${plural.toLowerCase()} yet: the heart on one saves it.`,
  /** Under a list that shows only its newest records; `searchable` when it has a search box. */
  newestShown: (count: number, searchable: boolean) =>
    `The newest ${count} are shown${searchable ? "; search to find the others" : ""}.`,
  searchAction: "Search",
  selectAll: "Select all",
  /** The reply box of a conversation (docs/design/conversation.md). */
  reply: "Reply",
  send: "Send",
  /** How many messages on a row the viewer has not read (conversation.md §1). */
  unreadCount: (count: number) => `${count} new`,
  callsTo: (target: string) => `Calls to ${target}`,
  lastCall: (when: string, answer: string) => `last ${when}, ${answer}.`,
  answered: (status: string) => `answered ${status}`,
  callNotMade: "not made after a day of tries",
  callNotMadeYet: "not made yet: it is tried again by itself for a day",
  noCallsYet: "No calls yet.",
  callsWaiting: (n: number) =>
    `${n} ${n === 1 ? "call waits" : "calls wait"} for an address and secret to be set.`,
  sentTo: "Sent to",
  resumeTimerStep: "Carry on from here",
  markSeen: "Mark as seen",
  unseenFailures: "Unseen failures",
  failureCount: (n: number) => `${n} ${n === 1 ? "thing" : "things"} could not be done`,
  sendAgain: "Send again",
  sendInvitation: "Send invitation",
  sendMeACode: "Send me a code",
  sending: "Sending…",
  shortcuts: "Shortcuts",
  openInGoogleMaps: "Open in Google Maps",
  signIn: "Sign in",
  /** On a full session, before a link to sign in. */
  bookedAlready: "Booked?",
  signInCodes: "sign-in codes",
  /** What the sign-in library refuses, by its code. */
  signInRefused: {
    INVALID_EMAIL: "Enter a valid email address.",
    INVALID_OTP: "That code is not right. Check it, or ask for a new one.",
    OTP_EXPIRED: "That code is too old. Ask for a new one.",
    TOO_MANY_ATTEMPTS: "That code has been tried too many times. Ask for a new one.",
  },
  signInFirst: "Please sign in first.",
  signInToBook: "Sign in to book",
  signOut: "Sign out",
  site: "Site",
  sortBy: "Sort by",
  /** Both ways of an order, by what the field holds, after the field's label ("Name, A to Z"). */
  sortWays: {
    text: ["A to Z", "Z to A"],
    number: ["low to high", "high to low"],
    date: ["oldest first", "newest first"],
  },
  /** The fields every record has, as a list filters and sorts by them. */
  addedAt: "Added",
  changedAt: "Changed",
  unread: "Unread",
  status: "Status",
  submissions: "submissions",
  testimonials: "Testimonials",
  thankYou: "Thank you! We will get back to you soon.",
  theApp: "the app",
  thisUser: "this user",
  to: "To",
  today: "Today",
  /** A date filter's relative values (Upcoming, Past, Today, This week, This month). */
  upcoming: "Upcoming",
  past: "Past",
  thisWeek: "This week",
  thisMonth: "This month",
  nothingListed: "Nothing to list.",
  listedSome: (shown: number, total: number) => `The first ${shown} of ${total}.`,
  lastMonth: "Last month",
  thisYear: "This year",
  period: "Period",
  /** The filters folded away when a list is first reached, and folding them again. */
  trashEmpty: "Nothing is in the trash.",
  trashLead: "Deleted records stay here for 30 days, then they are removed for good.",
  trashOf: (plural: string) => `${plural} in the trash`,
  trashView: "Trash",
  tryAgain: "Something went wrong. Please try again.",
  answerLost: "No answer came, so it may have gone through. Look before you try again.",
  tryItAs: "Try it as",
  undoIt: "Undo",
  useAnotherAddress: "Use another address",
  usingAKey: "Using a key",
  visitor: "visitor",
  was: "was",
  week: "Week",
  what: "What",
  whatItIsFor: "What it is for",
  withdraw: "Withdraw",
  write: "Write",
  yes: cellWords.en.yes,
  yesCancelIt: "Yes, cancel it",
  /** The activity log: a record that is gone, by its id. */
  aDeletedOne: (label: string, id: string) => `a deleted ${label.toLowerCase()} (#${id})`,
  aKey: (id: string) => `a key (#${id})`,
  /** Who did it, in Activity: a timer of the app (timed-actions.md). */
  byTimer: (name: string) => `the timer ${name}`,
  aRemovedUser: (id: string) => `a removed user (#${id})`,
  atLeastMoney: (amount: string) => `At least ${amount}`,
  atMostMoney: (amount: string) => `At most ${amount}`,
  atLeastCharacters: (n: number) => `At least ${n} characters`,
  atMostCharacters: (n: number) => `At most ${numberText(n)} characters`,
  /** The sign-in mail. */
  codeSubject: (app: string) => `Your code for ${app}`,
  codeText: (app: string, code: string) =>
    `Your code for ${app} is ${code}. It works for ten minutes. If you did not ask for it, ignore this mail.`,
  /** The form's button for a new record: "Create customer". */
  createOne: (label: string) => `Create ${label}`,
  deletedNamed: (label: string, title: string) => `${label} "${title}" (deleted)`,
  /** The invitation mail. */
  invitationSubject: (app: string) => `Invitation to ${app}`,
  invitationText: (
    by: string,
    app: string,
    role: string,
    email: string,
    link: string,
    until: string,
  ) =>
    `${by} invited you to ${app} as ${role}.\n\nSign in with ${email} here:\n${link}\n\nThe invitation is valid until ${until}.`,
  keyNamed: (name: string) => `key "${name}"`,
  moveEarlier: (name: string) => `Move ${name} earlier`,
  moveLater: (name: string) => `Move ${name} later`,
  /** "New customer": the page and the button. */
  newOne: (label: string) => `New ${label}`,
  openApp: (app: string) => `Open ${app}`,
  /** The site frame's link into the app's pages, for one who may open them. */
  workspace: "Workspace",
  removeIt: (name: string) => `Remove ${name}`,
  welcomeTo: (app: string) => `Welcome to ${app}`,
  you: "(you)",
  youAreBooked: "You're booked",
  yourEmail: "Your email",
  settings: "Settings",
  yourName: "Your name",
  yourTimeZone: "Your time zone",
  yourClock: "Your clock",
  asTheApp: "As the app",
  clock12: "12-hour",
  clock24: "24-hour",
  noticesMore: (n: number) => `and ${n} more`,
  noticeSoundOffer: "Play a sound for these?",
  noticeSound: "A sound with each notice",
  smsNotWhole:
    "The number is not in the international form: + and the country's code, then the number.",
  smsNoProvider:
    "The text provider in SMS_PROVIDER is not supported (46elks is). Ask the app operator to change it.",
  smsNoSettings: "Ask the app operator to finish setting up text messages.",
  smsRefused: (status: number) => `The text provider answered ${status}.`,
  smsTurnedOff: "Turned off before it was sent.",
  smsOverLimit: "Over the day's limit of texts: Send again works tomorrow.",
  smsUnknown: "The text provider did not answer: it may have sent it. Not tried again by itself.",
  smsCode: (code: string) => `Your code: ${code}. It confirms this number for the app's texts.`,
  smsCodesLimit: "Three codes a day, one a minute: try again later.",
  smsCodeGone: "The code has run out. Ask for a new one.",
  smsNoSuch: "No such text.",
  smsConfirmFirst: "Confirm your number first.",
  smsTitle: "Texts to your phone",
  smsHelp: "Each text is about your work in the app. Your number is used for nothing else.",
  smsPhone: "Your mobile number",
  smsSendCode: "Text me a code",
  smsCodeSent: "A code is on its way. Type it here.",
  smsCodeLabel: "The code",
  smsConfirm: "Confirm",
  smsWrongCode: "That is not the code.",
  smsRemove: "Remove my number",
  notifications: "Notifications",
  notificationsHelp: "In this browser, also when the app is closed. Turn on each you want.",
  pushUnavailable: "This browser cannot take notifications from this app.",
  pushHomeScreen:
    "On an iPhone or iPad, notifications need the app on your home screen: tap Share, then Add to Home Screen, and open the app from there.",
  pushRefused: "The browser did not allow notifications. Allow them in its settings for this site.",
  importIt: "Import",
  importTitle: (plural: string) => `Import ${plural.toLowerCase()} from a file`,
  importFile: "A CSV file",
  importHint:
    "A CSV file with the columns' names on its first line. A spreadsheet saves one: Save as, then CSV.",
  importColumns: "Columns:",
  importMail: {
    held: "Mail from this app is held: nobody is mailed, the addresses in this file included.",
    testers:
      "This app is set to mail its testers only: the mail server it sends through is to hold back the other addresses in this file.",
    all: "This app may mail the addresses in its records, the ones in this file too.",
  },
  importIgnored: (columns: string) => `Left out: ${columns}.`,
  importWorkedOut: (columns: string) =>
    `The app calculates these values, so the import skipped ${columns}.`,
  importWillAdd: (n: number) =>
    n === 1
      ? "1 row can be read. It is checked again when it is added."
      : `${n} rows can be read. Each is checked again when it is added.`,
  importAdded: (n: number) => (n === 1 ? "1 record was added." : `${n} records were added.`),
  importRefusedRows: (n: number) => (n === 1 ? "1 problem:" : `${n} problems:`),
  importRefusals: "Problems",
  importLine: (line: number, column?: string) =>
    line === 0 ? "The file:" : `Line ${line}${column ? `, ${column}` : ""}:`,
  importMore: (n: number) => `and ${n} more`,
  importGo: (n: number) => (n === 1 ? "Import 1 record" : `Import ${n} records`),
  importUndo: "Undo the import",
  importUndone: (n: number, kept: string[], blocked: string[]) =>
    `${n === 1 ? "1 record was taken back" : `${n} records were taken back`}.${kept.length ? ` Changed since, so kept: ${kept.join(", ")}.` : ""}${blocked.length ? ` ${blocked.join(" ")}` : ""}`,
  importUndoSkipped: (n: number) => `${n === 1 ? "1 record was" : `${n} records were`} skipped.`,
  importUndoInUse: (title: string) => `"${title}" was kept because it is still in use.`,
  importCannotFill: (label: string) => `"${label}" cannot be filled from a file.`,
  importTwoColumns: (label: string) => `Two columns fill "${label}".`,
  importNoSuchField: "This column is set to fill a field the file cannot fill.",
  importChooseAgain: "The columns chosen do not fit this file: choose them again.",
  importPreviewAgain:
    "The file or its columns changed after the preview: look at the preview again.",
  importFieldFor: (column: string) => `Field for the column "${column}"`,
  importIgnore: "Ignore",
  importColumnHeader: "Column",
  importFieldHeader: "Fills",
  importNoColumn: (label: string) => `No column fills "${label}", which every record needs.`,
  importTooMany: (n: number, max: number) =>
    `The file has ${n} records; at most ${max} go in one import.`,
  importNotOneOf: (choices: string) => `Not one of: ${choices}.`,
  importSeveral: (title: string) => `Several records are named "${title}".`,
  importNoSuch: (title: string) => `No record named "${title}".`,
  importNotYesNo: "Not yes or no.",
  importNotDate: "Not a date.",
  /** `date` is `written` as the order `other` reads it, "2026-12-25". */
  importOtherOrder: (written: string, date: string, other: "day-month" | "month-day") =>
    `"${written}" has the ${other === "month-day" ? "month" : "day"} first, and this app reads the ${other === "month-day" ? "day" : "month"} first. No date in this column is read: write them all as ${date}, or set the column to Ignore.`,
  importNotNumber: "Not a number.",
  importRowFailed: "This row could not be added.",
  importRepeated: (line: number) => `This value is repeated from line ${line}.`,
  importStopped: (row: number, of: number, n: number) =>
    `An import of this file stopped after ${row} of its ${of} rows, with ${n === 1 ? "1 record" : `${n} records`} added. Undo it before you import the file again, or they are added twice.`,
  importStillGoing: (row: number, of: number) =>
    `This file is being imported now: ${row} of its ${of} rows so far. Choose it again in a while to see how it went.`,
  importGoing: "This import is still going on. Try again when it has ended.",
  importUnfollowed: (rows: string) =>
    `Added, but what the app does after a new record failed for these lines of the file: ${rows}. Do not import them again.`,
  importItemUnfollowed: "It was added, but what the app does after a new record failed.",
  importUndoGone: "There is no such import.",
  importListTooLong: (max: number) => `At most ${max} records in one list.`,
  importUndoneAlready: "This import was taken back already.",
  importListEmpty: "An empty list adds nothing: give one record, or a list of them.",
  importUndoLate: "An import can be taken back for a day; this one is older.",
  importUndoClosed: (closed: number, all: number, records: string) =>
    `${closed} of the ${all} imported ${records} cannot be changed now, so the import was not undone.`,
  /** A list its record has closed (a sent invoice's lines). */
  listClosed: (list: string, record: string) =>
    `The ${list.toLowerCase()} of this ${record.toLowerCase()} cannot be changed now.`,
  /** Where such a list would have its button: "Closed while Status is Sent, Paid or Overdue." */
  closedWhile: (conditions: string[]) => `Closed while ${conditions.join(" and ")}.`,
  yourNameHelp: "The name others see in this app.",
  /** A unique field's value taken. */
  alreadyHas: (label: string, field: string) =>
    `Another ${label.toLowerCase()} already has this ${field.toLowerCase()}.`,
  /** A capacity below the places already booked. */
  alreadyTaken: (booked: string) =>
    `${booked} ${booked === "1" ? "is" : "are"} already taken; the number cannot go below that.`,
  atMostPictures: (max: number) => `At most ${max} pictures; the rest were left out.`,
  atMostFiles: (max: number) => `At most ${max} files; the rest were left out.`,
  /** The selection bar: "3 orders deleted, 1 skipped." */
  counted: (done: number, one: string, many: string, verb: string, skipped: number) =>
    `${done} ${done === 1 ? one : many} ${verb}${skipped ? `, ${skipped} skipped` : ""}.`,
  found: (total: number, first: string[]) =>
    `${total} found${first.length ? `: ${first.join(", ")}` : ""}.`,
  /** A range filter with no end. */
  fromValue: (from: string) => `from ${from}`,
  askedFind: (plural: string, conditions: string[], sort: string, shown: number, total?: number) =>
    `${plural}${conditions.length ? ` where ${conditions.join(", ")}` : ""}${sort ? `, ${sort}` : ""} · ${total === undefined || total === shown ? shown : `${shown} of ${total}`}`,
  askedMeasure: (
    how: string,
    field: string | undefined,
    plural: string,
    conditions: string[],
    by?: string,
  ) =>
    `${{ count: "Count of", sum: "Sum of", average: "Average", min: "Smallest", max: "Largest" }[how] ?? how}${field ? ` ${field} over` : ""} ${plural.toLowerCase()}${conditions.length ? ` where ${conditions.join(", ")}` : ""}${by ? `, per ${by}` : ""}`,
  askedRead: (label: string, id: string) => `${label} ${id}`,
  fieldIs: (label: string, value: string) => `${label} is ${value}`,
  fromTo: (from?: string, to?: string) =>
    from && to ? `from ${from} to ${to}` : from ? `from ${from}` : `to ${to}`,
  orList: (values: string[]) =>
    values.length > 2
      ? `${values.slice(0, -1).join(", ")} or ${values.at(-1)}`
      : values.join(" or "),
  over: (n: string) => `over ${n}`,
  sortedBy: (label: string, largestFirst: boolean) =>
    largestFirst ? `largest ${label} first` : `by ${label}`,
  under: (n: string) => `under ${n}`,
  withWords: (search: string) => `with "${search}"`,
  yoursOnly: "yours",
  inAll: (total: number) => `${total} in all`,
  invitationKept: (address: string) =>
    `Invitation to ${address} written to the preview's outbox, not sent: the preview sends no mail. Studio's Outbox shows it.`,
  invitationSentAgain: (address: string) => `Invitation sent again to ${address}.`,
  invitationSentTo: (address: string) => `Invitation sent to ${address}.`,
  /** Followed by the address in bold. */
  invitedAs: (app: string, role: string) => `You were invited to ${app} as ${role}. Sign in with`,
  invitedUntil: (date: string) => `Invited, valid until ${date}`,
  assistantNotNow: "The assistant cannot answer right now. Try again in a moment.",
  modelTimedOut: (seconds: number) => `The model did not answer within ${seconds} seconds.`,
  movePictureEarlier: (n: number) => `Move picture ${n} earlier`,
  movePictureLater: (n: number) => `Move picture ${n} later`,
  /** The calendar's empty slot: "New session, Monday 6 October at 09:00". */
  newAt: (what: string, day: string, time: string) => `${what}, ${day} at ${time}`,
  noMailYet: (app: string) =>
    `Signing in by email is not available yet: ${app} cannot send mail. Please contact whoever runs it.`,
  /** An empty list: "No customers yet". */
  noneYet: (plural: string) => `No ${plural} yet`,
  nothingMatchesText: (text: string) => `Nothing matches “${text}”.`,
  openPicture: (alt: string) => `Open ${alt}`,
  placesLeft: (left: number, max: number) =>
    `${left} of ${max} ${max === 1 ? "place" : "places"} left`,
  /** Under a table that is one page of a longer list: "1–50 of 1,234". */
  range: (from: string, to: string, total: string) => `${from}–${to} of ${total}`,
  // A field's rules on the record (record-rules.md): a lock, a requirement while a condition holds.
  cannotChangeNow: (label: string) => `${label} cannot be changed now.`,
  changedSinceShown:
    "Someone changed this record since it was shown to you. Look at it again, then try again.",
  rowNotSaved:
    "A line on this page is not saved yet. See what is said under it, mend it and save again.",
  /** What was paid for keeps its amount, and is not deleted (payments.md §4.8). */
  paidKept: "This is paid. Ask us to change it.",
  requiredNow: (label: string) => `${label} is required now.`,
  notYoursToFill: (label: string) =>
    `${label} must be filled in, and your role may not choose it. Ask someone who may.`,
  notYoursToChoose: (label: string) =>
    `Your role may not choose ${label}. Leave it as it is, or ask someone who may.`,
  /** Under a time the change to summer time skips: the one that is saved for it. */
  timeSkipped: (taken: string) =>
    `The clocks go forward then, so there is no such time: ${taken} is saved.`,
  requiredValue: (label: string) => `${label} is required.`,
  notThere: (label: string) => `${label}: there is no such record. Give the id of one that exists.`,
  someNotThere: "A record it refers to does not exist. Give the ids of ones that do.",
  removePicture: (n: number) => `Remove picture ${n}`,
  replacePicture: (n: number) => `Replace picture ${n}`,
  removeWho: (name: string) => `Remove ${name}?`,
  revokeKey: (name: string) => `Revoke "${name}"? Programs using it stop working at once.`,
  roleOf: (name: string) => `Role of ${name}`,
  saveIt: (label: string) => `Save ${label}`,
  selectIt: (label: string) => `Select ${label}`,
  signInAs: (role: string) => `Sign in as ${role}`,
  signInTo: (app: string) => `Sign in to ${app}`,
  stillInUse: (title: string) => `"${title}" is still in use, so nothing was deleted.`,
  stillUsed: (label: string) =>
    `This ${label.toLowerCase()} is still used by other records. Change or delete those first.`,
  stoppedAfter: (rounds: number) => `Stopped after ${rounds} model calls.`,
  /** "Delete this customer?" */
  thisOne: (label: string) => `this ${label.toLowerCase()}`,
  /** The rate limit; `what` is "changes" or "invitations". */
  tooMany: (what: string) => `Too many ${what} in a short time. Wait a minute and try again.`,
  toolsAt: (origin: string) =>
    `For an AI assistant: the tools are at ${origin}/mcp. Its settings need:`,
  /** A range filter with no start. */
  upToValue: (to: string) => `up to ${to}`,
  wentWrongReference: (reference: string | undefined) =>
    `Something went wrong. Please try again.${reference ? ` Reference: ${reference}` : ""}`,
  /** The inspector: a step the assistant proposed. */
  wouldDo: (tool: string, what: string) => `It would ${tool} ${what}; nothing was changed.`,
  calculated: "(calculated)",
  changedVerb: "changed",
  clear: "Clear",
  createFirst: "Create the first one to get started.",
  deletedVerb: "deleted",
  endsOptional: "Ends (optional)",
  filters: "Filters",
  inUse: (n: number) => `${n} in use`,
  reset: "Reset",
  /** A reference field whose record the person may not read. */
  setNotShown: "Set, not shown to you",
  apply: "Apply",
  anyDate: "Any date",
  dateRange: "Date range",
  fromDate: (from: string) => `From ${from}`,
  untilDate: (to: string) => `Until ${to}`,
  showCounted: (records: string) => `Show ${records}`,
  showResults: "Show results",
  mainMenu: "Main",
  markdownHint: "Markdown: **bold**, *italic*, ## a heading, - a list, [a link](https://…)",
  noModel: ", no model",
  options: "Options",
  pictureDescription: "Description (for those who cannot see it)",
  question: "Question",
  questions: "questions",
  trashedVerb: "moved to the trash",
  asRole: (role: string) => `as ${role}`,
  contactThe: (who: string) => `Contact the ${who}`,
  continueWith: (provider: string) => `Continue with ${provider}`,
  deleteHowMany: (n: number, noun: string) => `Delete ${n} ${noun}? This cannot be undone.`,
  deleteIt: (label: string) => `Delete ${label}`,
  deleteN: (n: number) => `Delete (${n})`,
  endsOn: (day: string) => `ends ${day}`,
  lastUsed: (day: string) => `last used ${day}`,
  pictureDescriptionN: (n: number) => `Description of picture ${n}`,
  /** A range filter's two boxes, for screen readers: "Price from". */
  rangeFrom: (label: string) => `${label} from`,
  rangeTo: (label: string) => `${label} to`,
  revokedOn: (day: string) => `Revoked ${day}`,
  selectedN: (n: number) => `${n} selected`,
  signInUnavailable: (app: string) =>
    `Signing in is not available right now. Please contact whoever runs ${app}.`,
  stepOf: (n: number, count: number) => `Step ${n} of ${count}`,
  tokensInOut: (tokensIn: number, tokensOut: number) => `, ${tokensIn} tokens in, ${tokensOut} out`,
  toolCalls: (n: number) => `${n} tool ${n === 1 ? "call" : "calls"}`,
  trashHowMany: (n: number, noun: string) =>
    `Move ${n} ${noun} to the trash? ${n === 1 ? "It" : "They"} can be restored from there for 30 days.`,
  trashN: (n: number) => `Move to trash (${n})`,
  /** The privacy page (kit LegalPage), written from the app's own definition. */
  legalIntro: (app: string) =>
    `This page says what ${app} stores about you and why. It is written from the app's own definition and changes with it.`,
  legalOperatorTitle: "Who runs it",
  legalOperator: (name: string, app: string) => `${app} is run by ${name}.`,
  legalOperatorUnknown: "The operator's name and contact details are not filled in yet.",
  legalPurpose: (app: string, purpose: string) => `${app}: ${purpose}`,
  legalAccountTitle: "Your account",
  legalByEmailCode: "a code sent to your email address",
  legalByGoogle: "your Google account",
  legalAccount: (providers: string[]) =>
    `When you sign in, the app keeps your name, your email address and your role, and sets a cookie that keeps you signed in.${providers.length ? ` You sign in with ${providers.join(" or ")}.` : ""}`,
  legalInvitedOnly: "Only people who are invited can sign in.",
  legalGoogle:
    "Signing in with Google takes you to Google, which tells the app your name and email address.",
  legalAssistantTitle: "The assistant",
  legalAssistant: (who: "visitors" | "members" | string[], changes: boolean) =>
    `The app has an assistant, Ask, for ${who === "visitors" ? "everyone" : who === "members" ? "everyone who signs in" : who.join(", ")}. It answers from the records the person asking may read${changes ? ", and may propose changes, which are made only once that person confirms them" : ""}. The questions of people who sign in, with the records needed to answer them, may go to an AI model the app's owner chose.${who === "visitors" ? " Visitors' questions are answered by the app's own rules, without a model." : ""}`,
  legalNoModelNow:
    "As the app is set up now, no AI model is used: questions are answered from the records by the app's own rules.",
  legalModelNow: (provider: string, region?: string) =>
    `As the app is set up now, the AI model is ${provider}'s${region ? `, in ${region}` : ""}.`,
  legalSmsNow: (provider: string) => `As the app is set up now, the SMS provider is ${provider}.`,
  legalFormsTitle: "What visitors are asked for",
  legalFormsIntro: "Forms anyone can fill in ask for:",
  legalIncomingTitle: "What comes in",
  legalMailInto: (entries: { into: string; sender: boolean }[]) =>
    `Mail sent to the app's address becomes ${entries.map((e) => `${e.into}${e.sender ? ", with the sender's address" : ""}`).join("; ")} in the app, holding what the mail says.`,
  legalCalls: (calls: { name: string; into?: string }[]) =>
    `Services the app's owner set up send it information: ${calls.map((c) => (c.into ? `${c.name}, which becomes ${c.into}` : `${c.name}, handled by the owner's own code`)).join("; ")}.`,
  legalServicesTitle: "Other services",
  legalServices: (services: { name: string; about?: string }[]) =>
    `The app sends information to services its owner set up: ${services.map((s) => (s.about ? `${s.name}, about ${s.about}` : s.name)).join("; ")}.`,
  legalKeeps: (text: string) => `How long they are kept: ${text}`,
  legalKeptUntil: "They are kept until the owner removes them or you ask for their removal.",
  legalOwnServices: "The app's owner also uses:",
  legalCustomTitle: "The owner's own functions",
  legalReviewed: (on: string) => `The operator reviewed this description of the app on ${on}.`,
  legalCustom: (actions: string[], described: boolean) =>
    `The app also runs functions written for it by its owner${actions.length ? ` (${actions.join(", ")})` : ""}. ${described ? "The owner describes them below." : "This page does not describe what they do."}`,
  legalRecordsTitle: "Information in records",
  legalRecordsIntro:
    "Besides accounts, the app keeps these kinds of records with personal details:",
  legalReadBy: (readers: "visitors" | "members" | string[]) =>
    readers === "visitors"
      ? "Anyone on the internet can read them."
      : readers === "members"
        ? "People who sign in can read them."
        : `Read by: ${readers.join(", ")}.`,
  legalNoRecords: "Besides accounts, no record in the app holds personal details.",
  legalUploads:
    "Pictures and documents people upload are stored with their records and shown to those who may read the record.",
  legalCookiesTitle: "Cookies",
  legalCookies:
    "The app sets one cookie, which keeps you signed in. It is needed for the app to work. There is no tracking cookie.",
  legalNoCookies: "The app sets no cookie of its own.",
  legalAnalytics: (provider: string) =>
    `Visits are counted with ${provider}, which sets no cookie and keeps no personal data.`,
  legalAnalyticsConsent: (provider: string) =>
    `Visits are counted with ${provider} only after you accept it in the cookie bar. You can change your choice under Cookie settings at the bottom of the page.`,
  legalPayTitle: "Payments",
  legalPay: (labels: string[], provider?: string) =>
    `Payments for ${labels.join(", ")} are made on ${provider ? `${provider}'s own page` : "the payment provider's own page, which the app's owner chose"}; the provider has its own privacy terms. The app keeps the amount, whether it was paid or refunded, and the provider's reference for it, never your card or bank details.`,
  legalSmsTitle: "Texts to your phone",
  legalSms: (labels: string[]) =>
    `If you give your mobile number in your settings, confirm it with the code texted to it and turn texts on, the app texts you about new ${labels.join(", ")}. A number you give with a record of your own may get a text about that record, sent when someone working in the app acts on it. The texts go through the SMS provider the app's owner chose. Your number is used for nothing else; removing it there ends the texts.`,
  legalPushTitle: "Notifications in your browser",
  legalPush: (labels: string[]) =>
    `If you turn notifications on in your settings, the app tells your browser of new ${labels.join(", ")} it may show you. The title and a link go, encrypted, through your browser's own push service (Google's, Apple's, Mozilla's or Microsoft's), which cannot read them. Turning them off, or signing out in that browser, ends them.`,
  legalMailTitle: "Mail",
  legalMailSignIn: "The app sends mail for signing in and for invitations.",
  legalMailContact: (forms: { about: string; keeps?: string }[]) =>
    forms
      .map(
        ({ about, keeps }) =>
          `When you use the contact form of one of the ${about}, what you write is mailed, with your name and email address, to the person responsible for it.${keeps ? ` A copy is kept among the app's ${keeps}.` : ""}`,
      )
      .join(" "),
  legalMailServer: (host: string) =>
    `As the app is set up now, mail goes through the mail server ${host}.`,
  legalMailEvents: (labels: string[]) =>
    `It also sends mail when something happens to ${labels.join(", ")}, to the person concerned or to people with a certain role in the app.`,
  legalMailDone:
    "It also sends mail when certain things are done in the app, to people with a certain role or to users the mail concerns.",
  legalLogsTitle: "Logs and backups",
  legalLogs,
  legalCopies: (days: number) =>
    `When the app sends something by itself, such as a mail or a message to another service, it keeps a copy, with where it went, for ${days} ${days === 1 ? "day" : "days"}. Then the copy is removed. What is saved in the app itself is not affected.`,
  legalBackups: "Backups are kept so the app can be restored after a mistake.",
  legalBackupsAt: (hosting: string) =>
    `The app and its backups are hosted ${hosting}. Backups are kept so the app can be restored after a mistake.`,
  legalRightsTitle: "Your rights",
  legalRights: (email?: string) =>
    `You may ask what the app holds about you, have it corrected or removed, and object to its use.${email ? ` Write to ${email}.` : " Contact whoever runs the app."} You may also complain to the data protection authority in your country.`,
  legalMoreTitle: "More",
  /** The inspector: a change the role may only propose. */
  wouldPropose: (tool: string, what: string) =>
    `Would ${tool} ${what}: an assistant with this role may propose it, and nothing was changed.`,
  /** The order page (orders.md §1). */
  orderRemove: (label: string) => `Remove one ${label}`,
  soldOut: "Sold out",
  orderBar: (count: number, total: string) =>
    `${count} ${count === 1 ? "item" : "items"} · ${total}`,
  orderSend: "Order",
  orderDetails: "Your details",
  orderPlace: "Send the order",
  orderPlaced: (number: string) => `Order ${number} is in.`,
  orderClosed: (opens?: string) => (opens ? `Closed, opens ${opens}` : "Closed"),
  orderClosedForOrders: "Closed for orders",
  orderMessage: (name: string) => `From ${name}`,
  orderToday: (time: string) => `today at ${time}`,
  orderTomorrow: (time: string) => `tomorrow at ${time}`,
  orderKept: "Your order is kept. You can send it when we open again.",
  orderReopens: (time: string) => `We open again ${time}.`,
  /** The staff's sign: whether orders are open, and how that is changed (order-opening.md). */
  opening: {
    sign: "Orders open or closed",
    open: "Open",
    closed: "Closed",
    customize: "Customize",
    openUntil: (time: string, byHours: boolean) =>
      `Orders are open until ${time}${byHours ? ", by the opening hours" : ""}.`,
    closedUntil: (time: string, byHours: boolean) =>
      `Orders are closed until ${time}${byHours ? ", by the opening hours" : ""}.`,
    timeToday: (time: string) => `${time} today`,
    timeTomorrow: (time: string) => `${time} tomorrow`,
    byTheHours: "By the opening hours.",
    notActive: "Opening hours not active - change by hand.",
    noHours: "No opening hours set.",
    openedBy: (when: string, who?: string) => `Opened${who ? ` by ${who}` : ""} ${when}.`,
    closedBy: (when: string, who?: string) => `Closed${who ? ` by ${who}` : ""} ${when}.`,
    customersSee: (text: string) => `Customers see: “${text}”`,
    close: "Close orders",
    closeHelp: "Nobody can order while orders are closed. Those already in stay as they are.",
    openUp: "Open up",
    openUpNow: "Open up now",
    hoursBegin: (now: string, when: string) => `It is ${now}. The opening hours begin ${when}.`,
    atTime: (time: string) => `at ${time}`,
    endsClosing: (time: string) => `This ends the closing until ${time}.`,
    howLong: "For how long",
    untilHours: "Until the opening hours change",
    restOfToday: "The rest of today",
    untilTomorrow: "Until this time tomorrow",
    untilIOpen: "Until I open again",
    untilIClose: "Until I close",
    byHandAfter: "You then open and close by hand",
    openAgain: (when: string) => `Open again ${when}`,
    openTill: (time: string) => `Open until ${time}`,
    openTillHours: (time: string) => `Open from now on, and until ${time} by the hours`,
    openFromNow: "Open from now on",
    midnight: "midnight",
    atMidnight: "at midnight",
    message: "Message to customers",
    messageWhenClosed:
      "Shown at the top of the order page. Left empty, customers see “Closed for orders” and when you open again.",
    messageStands: (text: string) =>
      `Shown at the top of the order page. Left empty, customers still see “${text}”.`,
    messageWhenOpen: "Shown at the top of the order page. It can be left empty.",
    messageAlways: "Shown at the top of the order page, also while you are open.",
    messagePlanned: "Customers see it while you are closed, not before.",
    title: "Opening for orders",
    save: "Save",
    add: "Add",
    ways: "How orders open and close",
    wayHours: "By the opening hours",
    wayHoursHelp: (hours: string) => `${hours}. You can still close or open for a while.`,
    wayHand: "By hand",
    wayHandHelp:
      "Orders stay open until you close them, and closed until you open them. The hours change nothing.",
    now: "Orders are now",
    plans: "Closings ahead",
    addPlan: "Add a closing",
    addPlanHelp: "Orders close and open again by themselves.",
    planFrom: "Closed from",
    planUntil: "Open again",
    planHelp: "A pickup time between these two can no longer be chosen.",
    planWrong: "Choose a start that is ahead of now, and an end after it.",
    removePlan: (when: string) => `Remove the closing ${when}`,
    span: (from: string, until: string) => `${from} to ${until}`,
    days: (first: string, last: string, next: boolean) => `${first} ${next ? "and" : "to"} ${last}`,
  },
  orderSoldOut: (label: string) => `Sold out: ${label}`,
  orderEarliest: (time: string) => `The earliest time is ${time}.`,
  /** The weekly hours, before a time is chosen: "Open Tuesday to Saturday 07:00 to 17:00." */
  orderHours: (hours: string) => `Open ${hours}.`,
  /** A wanted time refused: one sentence, with the next that can be had. */
  orderTooSoon: (time: string) => `That is too soon: the next possible time is ${time}.`,
  /** Opened by hand for a while: an order now is for before it ends. */
  orderTooLate: (time: string) => `That is too late: the last possible time is ${time}.`,
  orderClosedThen: (time: string) => `We are closed then: the next possible time is ${time}.`,
  orderOutsideHours: "We are closed then: choose a time when we are open.",
  orderGone: "Something you chose is no longer offered. Look through your order and send it again.",
  orderEmpty: "Nothing chosen yet.",
  /** Payments (payments.md §3.4, §4.2). */
  payAmount: (amount: string) => `Pay ${amount}`,
  paymentPaid: (amount: string) => `Paid ${amount}. Thank you!`,
  paymentWaiting: "Waiting for the payment to be confirmed",
  paymentReceiptLater: "The payment provider's receipt will tell you when it is done.",
  paymentHeldUntil: (time: string) => `Your place is held until ${time}.`,
  paymentRefunded: "The payment was refunded.",
  paymentNotMade: "The payment was not made, and nothing was charged.",
  paymentFake: "Test payment: no money moves",
  paymentApprove: "Approve",
  paymentDecline: "Decline",
  paymentUnavailable: "Payment is not possible right now. Please try again.",
  paymentGone: "This payment is no longer open.",
  amountUnknown:
    "The amount to pay could not be worked out. Check the numbers it comes from and try again.",
  amountMissing: (label: string) => `${label} could not be worked out, so nothing can be paid.`,
  /** The page a pay link opens (payments.md §4.1). */
  payLinkEnded: "This link no longer works. Ask the sender for a new one.",
  payLinkViews: "views of a payment link",
  refundRefused:
    "The payment provider refused the refund. Try again later, or refund at the provider.",
  refundPending: "The payment provider has not answered yet. The refund is asked again by itself.",
  payments: "Payments",
  allPayments: "All payments",
  refund: "Refund",
  refundAgain: "Ask for the refund again",
  refundAsk: (amount: string) => `Refund ${amount} to the payer?`,
  paymentStatus: (status: string) =>
    (
      ({
        pending: "Waiting",
        paid: "Paid",
        failed: "Not paid",
        refunding: "Being refunded",
        refunded: "Refunded",
      }) as Record<string, string>
    )[status] ?? status,
  paymentUnmatched:
    "The payment came, but not as asked, so nothing was ordered. It will be refunded.",
  /** A chart's bar for a quarter: "Q3 2026". */
  quarterOf: (quarter: number, year: string) => `Q${quarter} ${year}`,
  /** A list's totals row (intents.md §5): "Total of 12". */
  totalsRow: (count: number) => `Total of ${count}`,
  orderTotal: "Total",
  /** Merging two records (docs/design/intents.md §3). */
  mergeInto: "Merge into…",
  mergeIntoWhich: (label: string) => `Which ${label.toLowerCase()} does this one merge into?`,
  mergeChoose: "Choose one",
  mergeKeeps: "Keep",
  mergeDecide: "They differ here: choose what stays",
  mergeSum: "Added up",
  mergeJoin: "All of them, one after the other",
  mergeSame: "Choose two different records to merge.",
  mergeTooMany: (most: number) => `Choose at most ${most} records to merge at once.`,
  mergeBothHave: (label: string) =>
    `More than one of them has its own ${label.toLowerCase()}, and there can be only one: keep one first.`,
  mergeMayNotChange: (plural: string) =>
    `Some ${plural.toLowerCase()} that refer to it are not yours to change, so nothing was merged.`,
  mergeOverlaps: (n: number) =>
    `${n} ${n === 1 ? "booking" : "bookings"} would lie over time that is already taken there. Move ${n === 1 ? "it" : "them"} first.`,
  /** "Arctic Outdoor Co keeps its values; 3 orders move to it, and Arctic Outdoor goes to the trash." */
  mergeOwnerAddress: (record: string) =>
    `The owner address on ${record} does not move to the kept record.`,
  mergeSentence: (
    kept: string,
    moves: string[],
    others: string[],
    goes: "trash" | "gone" | "stays" | "some",
    taken: string[],
  ) => {
    const list = (items: string[]) =>
      items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
    const other = list(others);
    const one = others.length === 1;
    const values = taken.length
      ? `${kept} keeps its values and takes ${list(taken.map((t) => t.toLowerCase()))} from ${other}`
      : `${kept} keeps its values`;
    const moved = moves.length ? `; ${list(moves)} move to it` : "";
    const fate =
      goes === "trash"
        ? `${other} ${one ? "goes" : "go"} to the trash`
        : goes === "gone"
          ? `${other} ${one ? "is" : "are"} deleted for good`
          : goes === "some"
            ? `those of ${other} you may delete go to the trash, the rest stay`
            : `${other} ${one ? "stays, since you may not delete it" : "stay, since you may not delete them"}`;
    return `${values}${moved}, and ${fate}.`;
  },
  /** A combine's form: "A new customer is made from A, B and C, which stay as they are." */
  combineSentence: (from: string[], label: string, emptied: string[], removed: boolean) => {
    const list = (items: string[]) =>
      items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
    const made = `A new ${label.toLowerCase()} is made from ${list(from)}, which ${removed ? "go to the trash" : "stay as they are"}.`;
    return emptied.length
      ? `${made} Its ${list(emptied.map((e) => e.toLowerCase()))} ${emptied.length === 1 ? "is" : "are"} left empty, since that stays with theirs.`
      : made;
  },
  combineRemove:
    "Put them in the trash: they are the same apart from what is added up, and nothing refers to them",
  paidWhenMade: (label: string) =>
    `${label}: it is paid for when it is made, so make it on its own page.`,
  combineNotRemovable:
    "They can go to the trash only when they are the same apart from what is added up, nothing refers to them, and you may delete them.",
  /** "Combined A, B and C into a new customer; they stay as they were." */
  combined: (from: string[], label: string, removed: boolean) => {
    const list = (items: string[]) =>
      items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
    return `Combined ${list(from)} into a new ${label.toLowerCase()}; they ${removed ? "went to the trash" : "stay as they were"}.`;
  },
  /** Splitting a record (docs/design/intents.md §4). */
  splitIt: "Split…",
  splitWhich: (plural: string) => `Which ${plural.toLowerCase()} go to the new record?`,
  splitPickOne: (label: string) => `Pick at least one ${label.toLowerCase()} to move.`,
  splitLeaveOne: (label: string) => `Leave at least one ${label.toLowerCase()} where it is.`,
  splitMayNotChange: (plural: string) =>
    `Some of the ${plural.toLowerCase()} picked are not yours to change, so nothing was split.`,
  splitOriginalGone: "The record this was split from is gone, so there is nothing to undo into.",
  splitNotSplit: "This record was not made by a split.",
  splitDone: (from: string) => `Split off from ${from}.`,
  splitStayed: (n: number) =>
    `${n} ${n === 1 ? "record was" : "records were"} moved elsewhere since and stay there.`,
  mergedIntoTitle: (title: string) => `merged into “${title}”`,
  mergeChoiceMissing: (field: string) => `${field} differs among them: say whose stays.`,
  mergeStayed: (n: number) =>
    `${n} ${n === 1 ? "thing was" : "things were"} changed since the merge, or ${n === 1 ? "is" : "are"} not yours to change, and stay as ${n === 1 ? "it is" : "they are"}.`,
  /** The app card (kit AppCard, docs/design/app-card.md), for the administrators. */
  /** The question before an action that asks first (record-documents.md §6), unless the content file gives one. */
  asksFirst: {
    question: (label: string, title?: string) => (title ? `${label} "${title}"?` : `${label}?`),
    noRecipient:
      "Its message would reach nobody: this record has no address to send it to. Add one first.",
    toldNobody: "Nobody is told of it: this record names nobody to send its message to.",
    close: "Close",
  },
  /** A record as a document (record-documents.md §4.2): the words the maker did not give. */
  document: {
    print: "Print or save as PDF",
    open: "Print",
    from: "From",
    to: "To",
    refused: "You may not read all of this document, so it cannot be printed.",
    missing: (label: string) => `${label} has no value yet, so the document cannot be printed.`,
    settings: "Fill in your business details first",
    sendRefused: "You may not read all of this document, so it cannot be sent.",
    sendSettings: "Fill in your business details before sending the document.",
    views: "views of a sent document",
    sent: "Sent",
    sentAt: (when: string) => `Sent ${when}`,
    linkOpen: "link open",
    linkEnded: "link ended",
    withdraw: "Withdraw links",
    withdrawAsk:
      "End every link to this document? Whoever has one will no longer be able to open it.",
  },
  card: {
    list: (items: string[], or = false) =>
      items.length < 2
        ? (items[0] ?? "")
        : `${items.slice(0, -1).join(", ")} ${or ? "or" : "and"} ${items[items.length - 1]}`,
    quoted: (text: string) => `“${text}”`,
    makersWords: (quoted: string) => `${quoted} (the maker's words)`,
    inLanguages: (languages: string) => `In ${languages}.`,
    appRules: (rules: string) => `Its rules, in the maker's words: ${rules}`,
    version: (hash: string, engine?: string) =>
      `Version ${hash}${engine ? `, by version ${engine} of its generator` : ""}.`,
    written: "Written from the app's definition by fixed rules. Not edited by hand.",
    doesTitle: "What it does",
    kinds: {
      string: "text",
      text: "long text",
      markdown: "formatted text",
      int: "a whole number",
      decimal: "a number",
      money: "an amount",
      bool: "yes or no",
      date: "a date",
      datetime: "a date and time",
      email: "an email address",
      phone: "a phone number",
      url: "a web address",
      picture: "a picture",
      pictures: "pictures",
      file: "a document",
      files: "documents",
    },
    choiceOf: (choices: string) => `a choice of ${choices}`,
    referenceTo: (model: string) => `a reference to ${model}`,
    listOf: (model: string) => `a list of ${model}`,
    computed: "calculated",
    required: "required",
    unique: (scope: "owner" | "app") =>
      `unique ${scope === "owner" ? "per owner" : "in the whole app"}`,
    byRules: (rules: string) => `by the rules ${rules}`,
    uniqueTogether: (fields: string, scope: "owner" | "app") =>
      `${fields} unique together ${scope === "owner" ? "per owner" : "in the whole app"}`,
    belongs: (field: string) => `Each belongs to its ${field}.`,
    trash: "Deleted ones go to a trash first.",
    window:
      "Each may have a time visitors start seeing it and a time they stop; outside it, only those who may change it see it.",
    rules: (rules: string) => `Rules, in the maker's words: ${rules}`,
    pageKinds: {
      crud: "a list",
      landing: "a landing page",
      sections: "a page of parts",
      dashboard: "a dashboard",
      settings: "settings",
      onboarding: "a first-time setup",
      users: "the users page",
      data: "a data page",
      review: "a review page",
      calendar: "a calendar",
      calculator: "a calculator",
      articles: "articles",
      custom: "a custom page",
      legal: "the privacy page",
      order: "an order page",
    },
    ofModel: (model: string) => ` of ${model}`,
    at: (route: string) => `at ${route}`,
    pages: (pages: string) => `Pages: ${pages}.`,
    customAction: (label: string) => `${label}: custom code, described below.`,
    copies: (one: string) => `copies ${/^[aeiou]/i.test(one) ? "an" : "a"} ${one}`,
    merges: (many: string) => `merges ${many}`,
    splits: (one: string) => `splits ${/^[aeiou]/i.test(one) ? "an" : "a"} ${one}`,
    changes: (one: string, sets?: string) =>
      `changes ${/^[aeiou]/i.test(one) ? "an" : "a"} ${one}${sets ? `, setting ${sets}` : ""}`,
    adding: (many: string) => `, adding ${many}`,
    onlyWhile: (when: string) => `; only while ${when}`,
    peopleTitle: "What it stores about people",
    byCode: "a code sent by mail",
    signIn: (ways: string, invitedOnly: boolean, domains: string) =>
      `People sign in with ${ways}. ${invitedOnly ? "Only invited people and the administrators may sign in." : "Anyone may make an account."}${domains ? ` Only addresses at ${domains}.` : ""} The app stores each account's address, name and role.`,
    readAnyone: "anyone, signed in or not",
    readSignedIn: "everyone who signs in",
    eachOwner: "each record's owner",
    noOne: "no one",
    holds: (model: string, fields: string, readers: string, visitorsWhere?: string) =>
      `${model} hold ${fields}; read by ${readers}${visitorsWhere ? `, and by visitors where ${visitorsWhere}` : ""}.`,
    uploads: (models: string) => `Pictures or documents are stored with ${models}.`,
    auditLog: (days: number, lines: number, access: number | null, annual: boolean) =>
      `Every change is written to the activity log in the app's database (who, when, which fields). ${legalLogs(days, lines, access, annual)}`,
    sensitiveKinds: {
      "card-data": "a payment card's number, security code or expiry",
      "secret-field": "a password, a key or a token",
      "identity-number": "a national identity or passport number",
      "special-category-data": "health data or another specially protected kind of personal data",
    },
    sensitive: (field: string, kind: string) =>
      `The field ${field} has a name that looks like ${kind}.`,
    accessTitle: "Who may see or change what",
    visitors: "Visitors",
    read: "read",
    add: "add",
    change: "change",
    delete: "delete",
    own: "own",
    where: (condition: string) => `where ${condition}`,
    orJoin: ", or ",
    none: "none",
    ownOnly: "own only",
    whileWhen: (condition: string) => `while ${condition}`,
    opens: (pages: string) => `open ${pages}`,
    opensNone: "open no page",
    runs: (actions: string) => `run ${actions}`,
    approves: (models: string) => `approve the files of ${models}`,
    oneRole: "A person has one role.",
    api: (models: string, actions: string, assistantsDelete?: boolean) =>
      `The API offers ${models || "no records"}${actions ? ` and the actions ${actions}` : ""}; a key does what its role may.${assistantsDelete === undefined ? "" : ` Assistants connect at /mcp with a key, and ${assistantsDelete ? "may delete what the key's role may" : "never delete"}.`}`,
    customRunsAs:
      "Custom code runs with the access of the person who starts it; what it does is described below by its declarations only.",
    outsideTitle: "What it talks to outside the app",
    mailCodes: "Mail: sign-in codes.",
    mail: (text: string) => `Mail: ${text}`,
    call: (to: string, text: string) => `A call to ${to}: ${text}`,
    sms: (text: string) =>
      `A text: ${text}. The title line goes through the SMS provider the owner sets (SMS_PROVIDER), to people who confirmed their number and turned it on, or to a number on the record when someone working in the app acts on it.`,
    push: (text: string) =>
      `A browser push: ${text}. The title line and the link go, encrypted, through the browser's own push service (Google's, Apple's, Mozilla's or Microsoft's), to those who turned it on.`,
    callsIn: (text: string) => `Calls in: ${text}`,
    payments: (on: string) =>
      `Payments for ${on}: made on the payment provider's page (the one the owner sets, PAYMENTS_SECRET_KEY), recorded by its signed word. The app keeps the amount, the state and the provider's reference, never card or bank details.`,
    sentNone: "The text alone goes.",
    sentAction: "What the action was given and what it returned go.",
    sentFields: (fields: string) => `Fields that go: ${fields}.`,
    apiTalks: "The API, for programs with a key.",
    analytics: (provider: string, cookies: boolean) =>
      `Analytics: ${provider}, ${cookies ? "with cookies, after the visitor agrees in the consent bar" : "without cookies"}.`,
    anyone: "anyone",
    ask: (whom: string, may: "read" | "change") =>
      `Ask, the assistant in the app, is on for ${whom}, ${may === "change" ? "reading and changing what they may" : "reading only"}. Its model is the one whoever runs the app sets; this card cannot say where that model runs.`,
    policy: (policy: "local-only" | "eu-only" | "best-available" | "custom") =>
      `The project requests ${
        policy === "local-only"
          ? "only local models"
          : policy === "eu-only"
            ? "local and EU-hosted models"
            : policy === "custom"
              ? "providers named in the context file, otherwise the host’s list or local models if neither has a list"
              : "the best model configured, wherever it runs"
      } for building the app. The host may be stricter.`,
    customMayCall: "Custom code and plugins may call services this card cannot see.",
    builtTitle: "What is generated and what is custom",
    builtWith: (adapter?: string, database?: string) =>
      adapter
        ? `Built with ${adapter}${database ? ` on ${database}` : ""} (the context file).`
        : "Built with the stack of the generator that writes it; the context file names none.",
    rewritten: "Generated and kit code is rewritten on each change.",
    customContract: (
      label: string,
      touches: { reads: string[]; writes: string[] } | undefined,
      examples: number,
    ) =>
      `Custom action ${label}: ${
        touches
          ? `a contract (read ${touches.reads.join(", ") || "nothing"}, write ${touches.writes.join(", ") || "nothing"}): the type check holds the code to it, and a change to anything else is refused when it runs; not a proof of what it does`
          : "no contract, so it may reach anything the person running it may"
      }; ${examples ? `${examples === 1 ? "one example tests" : `${examples} examples test`} it` : "no example tests it"}.`,
    customPage: (page: string, component: string) => `Custom page ${page} (${component}).`,
    customSection: (section: string, page: string, component: string) =>
      `Custom section ${section} on ${page} (${component}).`,
    customQuery: (name: string, returns: string) => `Custom query ${name}, choosing ${returns}.`,
    customIncoming: (name: string) => `Custom code handles the call ${name}.`,
    plugins: (plugins: string) => `Plugins: ${plugins}.`,
    dutiesTitle: "What the person running it is responsible for",
    dutyMail: "The mail server's settings, since the app sends mail.",
    dutySecret: (name: string) => `The secret of the incoming ${name}.`,
    dutyCall: (target: string) => `The address and secret of ${target}.`,
    dutyAssistant: "The assistant's model settings.",
    dutyKeys: "The API keys, made and revoked by an administrator.",
    dutyPrivacy: (hosting?: string) =>
      `The operator's details on the privacy page${hosting ? `, which says of the hosting, in the operator's words: “${hosting}”` : ""}.`,
    noPrivacy: "The app has no privacy page while it stores people's details.",
    dutyBackups: (uploads: boolean) =>
      `Backups of the database${uploads ? " and the uploads" : ""}.`,
    dutyCustom:
      "The correctness of custom code, which is type-checked and run against its examples but has no rules written for it.",
    notTitle: "What this card is not",
    not: "This card describes how the app is defined. It is not a security review or legal advice.",
    link: "The app card",
  },
};

export type Words = typeof w;
