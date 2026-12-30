// Smithable app kit: the app's words in Swedish, the same keys as en.ts (checked by `satisfies`).
// Written by Fable from en.ts on 2026-10-06 and read through by C the same day. Swedish nouns
// have two genders and a definite form the label does not give, so a phrase around a label
// avoids both: "Lägg till kund", "den här posten", not "Ny/Nytt …" or "den här kund". Correct
// what reads wrong here, never in the app's code.

import { numberText } from "../formats";
import { cellWords } from "./cells";
import type { Words } from "./en";

const legalLogs = (days: number, lines: number, access: number | null, annual: boolean) =>
  `${access === null ? "En logg över anrop sparas, med din adress, din webbläsare och, när du är inloggad, vilken användare du är. Den som driver appen bestämmer hur länge." : `En logg över anrop sparas i ${access} ${access === 1 ? "dag" : "dagar"}, med din adress, din webbläsare och, när du är inloggad, vilken användare du är.`} Ändringar av poster, och inloggningar där appen har sådana, sparas i aktivitetsloggen i ${annual ? "12 månader" : `${lines} ${lines === 1 ? "dag" : "dagar"}`}, med vem som gjorde det, personens adress och webbläsare. Adresser, webbläsare och namnen på borttagna poster tas bort ur den efter ${days} ${days === 1 ? "dag" : "dagar"}.`;

export const w = {
  callExpired: "Adressen angavs inte innan anropet gick ut.",
  accept: "Godkänn",
  addFiles: "Lägg till filer",
  addOne: (label: string) => `Lägg till ${label}`,
  afternoon: "Eftermiddag",
  am: "fm",
  pm: "em",
  thousandShort: "\u00a0tn",
  millionShort: "\u00a0mn",
  billionShort: "\u00a0md",
  months: cellWords.sv.months,
  monthsShort: cellWords.sv.monthsShort,
  weekdays: ["måndag", "tisdag", "onsdag", "torsdag", "fredag", "lördag", "söndag"],
  weekdaysShort: ["mån", "tis", "ons", "tors", "fre", "lör", "sön"],
  agenda: "Agenda",
  anyTime: "När som helst",
  days: "Dagar",
  evening: "Kväll",
  morning: "Morgon",
  nothingInTheseDays: "Inget de här dagarna.",
  timeOfDay: "Tid på dagen",
  addYourName: "Lägg till ditt namn",
  admin: "Admin",
  adminGivesThemOver: "En administratör ger dem till någon först; sedan kan personen tas bort.",
  aFirstCall: "Ett första anrop:",
  actAs: "Agera som",
  actions: "Åtgärder",
  active: "Aktiv",
  sampleUser: "Exempelanvändare",
  addressUnconfirmed: "Adressen ej bekräftad",
  activity: "Aktivitet",
  overdue: "Försenad",
  previewOf: (list: string) => `En förhandsvisning av ${list}`,
  nothingDue: "Inget förfaller.",
  nothingYet: "Inget har hänt än.",
  activityLead:
    "Vem som gjorde vad, och när. Sparas i 12 månader; uppgifter om anslutningen i 90 dagar.",
  addPictures: "Lägg till bilder",
  adding: "Lägger till…",
  address: "Adress",
  ai: "AI",
  aiNotice: (eu: boolean) =>
    `AI-assistent – svaren kan vara fel. Din fråga och relevanta uppgifter du får läsa kan skickas till en AI-tjänst${eu ? " och behandlas i EU" : ""}. Ta inte med förbjudna känsliga uppgifter.`,
  aiWhich: "Vilken AI?",
  aiSentTo: (to: string) => `Skickas till ${to}.`,
  aiWhat:
    "Det som skickas: din fråga, det här samtalet och de uppgifter svaret behöver som du får läsa.",
  aiIn: (provider: string, region: string) => `${provider} i ${region}`,
  aiConfigured: "den AI-tjänst appen är inställd på",
  aiGenerated: "AI-genererad",
  aiMayBeWrong: "Svaren kan komma från en AI och kan vara fel. Kontrollera det som är viktigt.",
  all: "Alla",
  any: "Alla",
  anything: "Vad som helst",
  apiIsAt: "API:et finns på",
  appearance: "Utseende",
  appearanceButton: (now: string, next: string) => `Utseende: ${now}. Byt till ${next}`,
  appearanceDark: "Mörkt",
  appearanceLight: "Ljust",
  appearanceSystem: "System",
  approve: "Godkänn",
  approved: "Godkänd",
  areRequired: "är obligatoriska.",
  as: "Som",
  ask: "Fråga",
  askPlaceholder: "",
  askAsRoleLead:
    "Vad en assistent får med en nyckel för varje roll: fråga som den rollen och se svaret och varje verktyg som användes. Ändringar visas bara, de görs aldrig här.",
  visitorNoKey: "En besökare, utan nyckel",
  askTheApp: "Fråga appen",
  asking: "Frågar…",
  awaitingReview: "Väntar på granskning",
  belongTo: (count: number, noun: string, name: string) => `${count} ${noun} tillhör ${name}.`,
  bookAPlace: "Boka en plats",
  booking: "Bokar…",
  bookingClosed: "Bokningen för det här har stängt.",
  bookUntil: (when: string) => `Boka senast ${when}.`,
  bookingClosedAt: (when: string) => `Bokningen stängde ${when}.`,
  builtWith: (name: string) => `Byggd med ${name}`,
  cancelUntil: (when: string) => `Avboka senast ${when}.`,
  cancellingClosedAt: (when: string) => `Avbokningen stängde ${when}: kontakta oss för att ändra.`,
  cancel: "Avbryt",
  back: "Tillbaka",
  doThisLater: "Gör det här senare",
  finish: "Klar",
  goOn: "Fortsätt",
  did: {
    "account created": "skapade ett konto",
    called: "anropade",
    "call not made": "anrop inte gjort",
    "calls waiting": "har anrop som väntar: ingen adress och hemlighet är angivna för dem",
    cancelled: "avbokade",
    changed: "ändrade",
    copied: "kopierade",
    created: "skapade",
    deleted: "tog bort",
    "file approved": "godkände filen",
    "file rejected": "avvisade filen",
    "forgotten in the log": "glömde i loggen",
    imported: "importerade",
    "import undone": "tog tillbaka importen",
    "invitation accepted": "tackade ja till inbjudan",
    "invitation sent again": "skickade inbjudan igen",
    "invitation withdrawn": "drog tillbaka inbjudan",
    invited: "bjöd in",
    "kept in the outbox": "behöll ett mejl i utkorgen",
    "kept in the preview": "behöll ett mejl i förhandsvisningen (publicerad hade den skickats)",
    "key made": "skapade en nyckel",
    "key revoked": "återkallade en nyckel",
    "link made": "skapade en länk",
    "links withdrawn": "drog tillbaka länkarna",
    "mail not sent": "mejl inte skickat",
    "mail not sent yet": "mejl inte skickat ännu",
    "mail to nobody": "mejl inte skickat: ingen har rollen det är till för",
    "message without a value":
      "meddelande inte skickat: ett värde det beror på gick inte att räkna ut",
    mailed: "mejlade",
    merged: "slog ihop",
    "merged, kept": "slog ihop, behöll",
    paid: "betalade",
    "pay link made": "skapade en betallänk",
    "payment asked": "bad om betalning",
    "payment disputed": "betalning bestridd",
    "payment failed": "betalning misslyckades",
    "push not sent": "avisering inte skickad",
    pushed: "skickade en avisering",
    "records cleared": "tog bort användaren ur poster",
    "records reassigned": "gav poster till någon annan",
    "refund asked": "bad om återbetalning",
    "refund not answered": "betaltjänsten svarade inte om återbetalningen",
    "refund refused": "betaltjänsten nekade återbetalningen",
    refunded: "återbetalade",
    removed: "tog bort för gott",
    "reply changed nothing": "svaret sparades, men ändrade inget",
    restored: "återställde",
    "role changed": "ändrade rollen",
    "sign-in refused": "inloggning nekad",
    "signed in": "loggade in",
    "signed out": "loggade ut",
    "skipped in the preview":
      "hoppade över ett anrop i förhandsvisningen (publicerad hade det gjorts)",
    split: "delade upp",
    "split undone": "ångrade uppdelningen",
    "text not sent": "sms inte skickat",
    "text unknown": "skickade ett sms, men det är okänt om det kom fram",
    texted: "skickade ett sms",
    "timer caught up": "timern tog igen missade körningar",
    "timer completed": "timern körde klart",
    "timer stopped at a step": "timern stannade vid ett steg",
    "timer given up": "timern gav upp",
    "timer skipped": "timern hoppade över",
    told: "meddelade",
    trashed: "flyttade till papperskorgen",
    "user removed": "tog bort användaren",
  },
  detail: {
    action: "åtgärd",
    amount: "belopp",
    arrivedLate: "poster som lades till eller ändrades för sent",
    back: "tillbaka",
    because: "på grund av",
    blocked: "kunde inte tas tillbaka",
    by: "genom",
    call: "anrop",
    column: "kolumn",
    devices: "enheter",
    started: "startade",
    step: "steg",
    due: "skulle köras",
    email: "e-post",
    entry: "utskick",
    error: "fel",
    expired: "påminnelser som inte längre var aktuella",
    field: "fält",
    file: "fil",
    from: "från",
    import: "import",
    into: "till",
    kept: "behållna",
    late: "missade",
    links: "länkar",
    madeUp: "körningar som togs igen",
    mail: "mejl",
    merged: "sammanslagna",
    model: "typ",
    moved: "flyttade",
    name: "namn",
    note: "anteckning",
    outgoing: "utskick",
    payment: "betalning",
    push: "avisering",
    reason: "anledning",
    record: "post",
    reached: "lästa rader",
    records: "poster",
    removed: "borttagna",
    role: "roll",
    sms: "sms",
    status: "status",
    target: "mottagare",
    through: "via",
    to: "till",
    undone: "ångrade",
    until: "till och med",
    user: "användare",
    why: "orsak",
    withheld: "rollen gavs inte",
  },
  paymentNotes: {
    "paid after the hold":
      "Betalningen kom för sent. Kontrollera om pengarna behöver betalas tillbaka.",
    "amount differs":
      "Beloppet eller valutan stämde inte. Kontrollera om pengarna behöver betalas tillbaka.",
    "the record no longer asks":
      "Posten kräver inte längre betalning. Kontrollera om pengarna behöver betalas tillbaka.",
    "a value could not be worked out":
      "Ett värde som betalningen sätter gick inte att räkna ut, så det fältet lämnades som det var.",
    "the record is gone":
      "Posten finns inte kvar. Kontrollera om pengarna behöver betalas tillbaka.",
    "left unfinished":
      "Betalningen slutfördes inte. Kontrollera med betaltjänsten innan du försöker igen.",
    "not paid in time": "Tiden gick ut. Starta en ny betalning om det fortfarande behövs.",
    cancelled: "Betalningen avbröts. Starta en ny betalning vid behov.",
    declined: "Betalningen nekades. Be betalaren kontakta sin bank.",
    disputed: "Betalaren har bestridit betalningen. Följ upp ärendet hos betaltjänsten.",
    "the provider could not be reached": "Det gick inte att nå betaltjänsten. Försök igen senare.",
    "no answer about the refund":
      "Betaltjänsten har inte svarat om återbetalningen. Begär den igen: den görs inte två gånger.",
    "the fake provider refuses refunds":
      "Testtjänsten nekade återbetalningen. Kontrollera testinställningarna.",
    "the payment has no charge to refund":
      "Det finns ingen debitering att återbetala. Kontrollera betalningen hos betaltjänsten.",
    "an amount of … cannot be paid in …": (amount: string, currency: string) =>
      `Kontrollera beloppet. Betaltjänsten kan inte ta emot ${amount} ${currency}.`,
    "the provider answered …": (code: string) =>
      `Betaltjänsten svarade med ${code}. Kontrollera betalningen hos betaltjänsten.`,
  },
  deliveryReasons: {
    "it is not an address": "Ange en giltig adress.",
    "it is not http or https": "Använd en HTTP- eller HTTPS-adress.",
    "it is not https": "Använd en HTTPS-adress.",
    "it is the app itself": "Välj en adress utanför den här appen.",
    "it does not resolve": "Kontrollera stavningen av värdnamnet. Adressen kunde inte hittas.",
    "it is a private or local network":
      "Använd en offentlig adress i stället för en privat eller lokal adress.",
    "the target takes only calls of the outgoing section":
      "Kontrollera mottagaren. Den tar bara emot anrop från appens regler för utgående anrop.",
    "the call cannot be read": "Anropet kunde inte läsas. Kontrollera regeln för utgående anrop.",
    "the entry is not one of those the target may be sent, as it is now or was then":
      "Mottagaren tar inte emot den här händelsen. Kontrollera vilka händelser som är tillåtna.",
    "the time from which the target may be sent cannot be read":
      "Kontrollera mottagarens starttid. Den kunde inte läsas.",
    "it happened before the time from which the target may be sent":
      "Händelsen inträffade för tidigt. Kontrollera mottagarens starttid.",
    "The app's calls for today are used up; tried again in ten minutes.":
      "Appen har nått dagens gräns för anrop. Den försöker igen om tio minuter.",
    "The app had started again; tried again in a minute.":
      "Appen startade om. Den försöker igen om en minut.",
    "no answer within 10 seconds":
      "Inget svar inom tio sekunder. Kontrollera att tjänsten är tillgänglig.",
    "The result was not recorded: …": (reason: string) =>
      `Kontrollera leveransen innan du försöker igen. Resultatet kunde inte sparas. ${reason}`,
    "Not sent: ….": (reason: string) => `Skickades inte. ${reason}`,
    "The hosted service does not let the app call …: connect its address on the project's Connections page.":
      (target: string) => `Anslut adressen för ${target} på projektets sida för anslutningar.`,
    "a browser's push address was refused: …": (reason: string) =>
      `Webbläsarens aviseringsadress nekades. ${reason}`,
    "the push service answered …": (code: string) =>
      `Aviseringstjänsten svarade med ${code}. Kontrollera tjänsten.`,
    "the egress proxy refused it (…)": (code: string) =>
      `Nätverket stoppade leveransen (${code}). Kontrollera vilka mottagare som är tillåtna.`,
    "The address of … is refused: ….": (target: string, reason: string) =>
      `Adressen för ${target} nekades. ${reason}`,
    "… answered ….": (target: string, code: string) => `Kontrollera ${target}. Svaret var ${code}.`,
    "… is on a private or local network (…)": (host: string, address: string) =>
      `Använd en offentlig adress. ${host} finns i ett privat nätverk (${address}).`,
    "Proxy response (…)": (code: string) =>
      `Nätverket svarade med ${code}. Kontrollera anslutningen.`,
  },
  detailSaid: {
    because: { "the list of administrators": "listan över administratörer" },
    error: {
      "left running by a process that stopped": "avbröts när appen stannade",
      "started, but the app stopped: it may not have finished":
        "startade, men appen stannade: den blev kanske inte klar",
    },
    to: { "an address": "en adress" },
    until: { none: "inget slutdatum" },
    why: {
      "its maker was removed": "den som skapade den togs bort",
      "its maker's role changed": "den som skapade den fick en annan roll",
      "its sender was removed": "den som skickade den togs bort",
      "its sender's role changed": "den som skickade den fick en annan roll",
    },
    withheld: {
      "the sign-in provider has not confirmed the address":
        "inloggningstjänsten har inte bekräftat adressen",
    },
  },
  cancelBooking: "Avboka",
  changingClosed: "Det är för sent att flytta eller avboka här: kontakta oss för att ändra.",
  cancelYourBooking: "Avboka din plats?",
  cancelBookingOf: (name: string) => `Avboka platsen ”${name}”?`,
  cannotBeUndone: "Det här går inte att ångra.",
  changes: "ändringar",
  chooseLengthFirst: "Välj först vad du vill boka.",
  chooseTime: "Välj en tid",
  day: "Dag",
  findingTimes: "Letar efter lediga tider…",
  lookAgain: "Sök igen",
  timesFound: (count: number) => `${count} ${count === 1 ? "ledig tid" : "lediga tider"}.`,
  noFreeTimes: "Inga lediga tider den här dagen.",
  timesNotRead: "De lediga tiderna kunde inte läsas.",
  notFree: (times: string) =>
    times
      ? `Den tiden är inte ledig. Lediga samma dag: ${times}.`
      : "Den tiden är inte ledig, och dagen har ingen annan.",
  timePassed: "Den tiden har passerat. Välj en senare.",
  notInCalendar:
    "Det här finns inte i kalendern som visas, eller så kan du inte se det. Stäng och välj ett annat.",
  tooLateToCancel: "Det är för sent att avboka här. Kontakta oss för att ändra.",
  editsWillBeLost: "Det du har skrivit i formuläret är inte sparat.",
  fieldsToFix: (n: number) => (n === 1 ? "1 fält att rätta:" : `${n} fält att rätta:`),
  keepEditing: "Fortsätt redigera",
  leaveWithout: "Lämna utan att spara",
  leaveWithoutSaving: "Lämna utan att spara?",
  trashKeepsIt: "Den ligger kvar i papperskorgen i 30 dagar och kan återställas där.",
  checkingPlaces: "Kontrollerar platser…",
  checkFailedTryAgain: "Det gick inte att kontrollera vad som är deras. Stäng och försök igen.",
  checkingTheirRecords: "Kontrollerar vad som är deras…",
  chooseFile: "Välj en fil",
  chooseSound: "Välj ett ljud",
  chooseHeirFirst: "Välj vem som tar över dem, ta sedan bort.",
  choosePicture: "Välj en bild",
  choosePictures: "Välj bilder",
  chooseSomeone: "Välj någon",
  close: "Stäng",
  closeMenu: "Stäng menyn",
  code: "Kod",
  codeKept:
    "Förhandsvisningen skickar ingen e-post: koden finns i Studios Utkorg. Eller logga in med en roll nedan (bara under utveckling).",
  codeOnItsWay: "får logga in är en kod på väg. Den gäller i tio minuter.",
  confirm: "Bekräfta",
  consentText:
    "Appen vill använda kakor eller liknande för att räkna besök eller visa innehåll från andra tjänster. Inget används innan du godkänner.",
  consentTitle: "Kakor",
  contactUs: "Kontakta oss",
  contactSubject: (title: string) => `Om ”${title}”`,
  contactWrote: (who: string, title: string) => `${who} skrev om ”${title}”:`,
  cookieSettings: "Inställningar för kakor",
  copied: "Kopierad",
  copy: "Kopiera",
  copyKeyNow: "Kopiera nyckeln nu: den visas inte igen.",
  copyLink: "Kopiera länk",
  copyOfData: (when: string) =>
    `En kopia av appens data från ${when} UTC: ändringar som görs här sparas inte.`,
  demoNote:
    "Det här är en demo: logga in som vem som helst och prova. Allt återställs varje timme.",
  getStarted: "Kom igång",
  readyToStart: "Redo att komma igång?",
  cannotBeDoneNow:
    "Det går inte att göra nu: posten kan ha ändrats. Ladda om sidan för att se den som den är.",
  cannotBeReached: (who: string) => `Det går inte att nå ${who === "owner" ? "ägaren" : who}.`,
  recordGone: (label: string) => `Posten (${label.toLowerCase()}) finns inte längre.`,
  couldNotSendCode:
    "Kunde inte skicka någon kod. Kontrollera adressen och försök igen om en stund.",
  couldNotSignIn: "Kunde inte logga in. Försök igen.",
  cover: "Omslag",
  decline: "Avböj",
  delete: "Ta bort",
  deletedByColumn: "Borttagen av",
  deletedOn: "Borttagen",
  describedAt: "som beskrivs i",
  developmentOnly: "Endast under utveckling",
  developmentOnlyNote: "Finns bara under utveckling.",
  done: "Klart.",
  downloadDescription: "Ladda ner beskrivningen",
  edit: "Redigera",
  email: "E-post",
  emailAddress: "E-postadress",
  emptyTrash: "Töm papperskorgen",
  emptyTrashConfirm: (n: number) =>
    `Ta bort ${n === 1 ? "posten" : `alla ${n}`} i papperskorgen för gott? Det går inte att ångra.`,
  enterNumber: "Ange ett tal",
  enterValidDate: "Ange ett giltigt datum",
  enterValidDateTime: "Ange ett giltigt datum och klockslag",
  enterValidEmail: "Ange en giltig e-postadress",
  enterValidPhone: "Ange ett giltigt telefonnummer",
  enterValidUrl: "Ange en giltig webbadress",
  enterWholeNumber: "Ange ett heltal",
  errorTitle: "Något gick fel.",
  routeErrorNextStep: "Gå tillbaka eller öppna en annan sida.",
  everyone: "Alla",
  exportCsv: "Exportera CSV",
  exportedSome: (shown: number, total: number) =>
    `Exporterade ${numberText(shown)} av ${numberText(total)} poster som passar`,
  fieldsMarked: "Fält märkta med",
  fileKinds: "Välj en PDF, ett dokument, ett kalkylark, en text eller en bild.",
  fileNotAdded: "Filen kunde inte läggas till. Försök igen, eller välj en annan fil.",
  fileNotUploaded: "Filen laddades inte upp här, eller för länge sedan: välj den igen.",
  storageFull: "Det finns inget utrymme kvar för filer i appen. Fråga dess ägare.",
  fileTooLarge: "Filen är för stor (högst 10 MB).",
  footer: "Sidfot",
  forgetInLog: "Glöm i loggen",
  from: "Från",
  fromYourRecords: "Från dina uppgifter",
  full: "Fullbokat",
  giveThemTo: "Ge dem till",
  history: "Historik",
  home: "Hem",
  changed: (when: string) => `Ändrad ${when}`,
  changedBy: (when: string, who: string) => `Ändrad ${when} av ${who}`,
  if: "Om",
  inspectorPlaceholder: "Hur många … finns det? Visa de … som …",
  onShow: "Visas",
  onShowUntil: "Till",
  shownFrom: (from: string) => `Visas från ${from}`,
  shownUntil: (until: string) => `Visas till ${until}`,
  shownBetween: (from: string, until: string) => `Visas från ${from} till ${until}`,
  alwaysShown: "Visas alltid",
  markFrom: (from: string) => `Från ${from}`,
  markEnded: (until: string) => `Slutade ${until}`,
  notOnShowFrom: (from: string) => `Visas inte: besökare ser detta från ${from}.`,
  notOnShowEnded: (until: string) => `Visas inte: besökare såg detta till ${until}.`,
  onShowNow: "Visas nu",
  onShowComing: "Kommande",
  onShowEnded: "Avslutade",
  windowOrder: "Till måste komma efter Från.",
  seeAnotherTime: "Se en annan tid",
  seeAnotherTimeHint: "Sidorna visar det som visas då, för det du får ändra; resten är som nu.",
  lookTomorrow: "I morgon",
  lookWeekend: "Helgen",
  lookShow: "Visa",
  lookingAt: (when: string) => `Visar ${when}, som du ser det.`,
  lookOnlyShow: "Bara det som visas ändras.",
  lookChange: "Ändra",
  lookBack: "Tillbaka till nu",
  showHidden: "Visa mig det som inte visas",
  showHiddenHint:
    "Sidorna visar också de poster du får ändra som väntar eller har slutat, var och en märkt.",
  inTrash: (
    at: string,
    by: string | null,
    until: string,
    heldBy?: string | null,
    withTitle?: string | null,
  ) =>
    `I papperskorgen sedan ${at}${by ? `, borttagen av ${by}` : ""}. ${
      withTitle
        ? `Den tas bort för gott tillsammans med ”${withTitle}”.`
        : heldBy
          ? `Den ligger kvar här så länge den behövs av ${heldBy}.`
          : `Den tas bort för gott ${until}.`
    }`,
  invitationExpired: "Inbjudan har gått ut",
  /** Varför en adress inte släpps in, på inloggningssidan. */
  notLetIn: {
    otherDomain: (domains: string[]) => `Bara konton på ${domains.join(" och ")} kan logga in.`,
    expired: "Din inbjudan har gått ut. Be en administratör om en ny.",
    notInvited: (app: string) =>
      `Bara den som är inbjuden kan logga in i ${app}. Be en administratör om en inbjudan.`,
    unconfirmed: "Tjänsten du loggar in med har inte bekräftat adressen.",
  },
  /** Vad teamsidan nekar, och varför. */
  teamRefused: {
    hasAccess: (address: string) => `${address} har redan tillgång.`,
    invitationGone: "Inbjudan finns inte längre.",
    ownRole: "Du kan inte ändra din egen roll.",
    userGone: "Användaren finns inte längre.",
    unconfirmed: (name: string) =>
      `Adressen för ${name} är inte bekräftad än. En annan roll går att ge när personen har loggat in med en kod som skickats dit.`,
    roleChanged: "Rollen ändrades under tiden: titta igen och välj.",
    lastAdminStays: "Den sista administratören förblir administratör.",
    yourself: "Du kan inte ta bort dig själv.",
    chooseHeir: "Välj en annan användare att ge dem till.",
    lastAdmin: "Den sista administratören kan inte tas bort.",
    stillNamed: (name: string) => `${name} står fortfarande i poster: välj någon att ge dem till.`,
    twice: (name: string, records: string) =>
      `${name} kan inte ta över ${records}: ett värde som måste vara unikt skulle finnas två gånger. Välj någon annan, eller ändra det först.`,
  },
  confirmAddressFirst:
    "Bekräfta din adress först. Logga in med en kod som skickas till adressen eller med en tjänst som har bekräftat den.",
  nameOwner: (label: string) => `Fyll i ”${label}” för att ange vem som äger posten.`,
  ownerForKey: (label: string) =>
    `En API-nyckel kan inte äga en post. Fyll i ”${label}” för att ange ägaren.`,
  ownerForTimer: (label: string) =>
    `En timer kan inte äga en post. Fyll i ”${label}” för att ange ägaren.`,
  relatedLimit: (limit: number) => `Välj högst ${limit} relaterade poster.`,
  twoLetters: "Ange minst två bokstäver i namnet.",
  endDatePast: "Slutdatumet har redan passerat.",
  invitationLinkCopied: "Inbjudningslänken är kopierad.",
  invitations: "inbjudningar",
  invitedNameLater:
    "Den som bjuds in väljer namnet andra ser efter inloggningen: sitt namn längst ned i menyn.",
  keepIt: "Behåll den",
  keys: "Nycklar",
  keysInPreview:
    "I förhandsvisningen fungerar en nyckel bara på den här datorn: andra program och assistenter når appen med den när den är publicerad.",
  keysLead:
    "För andra program som använder appens API. En nyckel agerar med sin roll och äger ingenting.",
  lastPlaceTaken: "Tyvärr, den sista platsen togs just.",
  leaveThisEmpty: "Lämna det här tomt",
  less: "Mindre",
  loading: "Laddar…",
  makeAKey: "Skapa en nyckel",
  menu: "Meny",
  message: "Meddelande",
  messageKept:
    "Ditt meddelande ligger i förhandsvisningens utkorg, inte skickat: förhandsvisningen skickar ingen e-post.",
  messageNotSent: "Meddelandet kunde inte skickas, försök igen senare.",
  messageSent: "Ditt meddelande är skickat.",
  month: "Månad",
  language: "Språk",
  mine: "Mina",
  unassigned: "Ej tilldelade",
  more: "Mer",
  moreArticles: "Fler artiklar",
  moreBelow: "Mer längre ned",
  pauseFilm: "Pausa filmen",
  playFilm: "Spela filmen",
  read: "Läs",
  partOf: (n: number, of: number) => `${n} av ${of}`,
  play: "Spela",
  pause: "Pausa",
  again: "Igen",
  pace: "Hur länge varje del visas",
  secondsEach: (n: number) => `${n} sekunder`,
  noSound: "Här finns inget ljud att spela.",
  fullScreen: "Helskärm",
  fade: "Tona ned",
  movedToTrash: (title: string) => `”${title}” ligger i papperskorgen.`,
  moveToTrash: "Flytta till papperskorgen",
  moveAllToTrash: "Flytta allt till papperskorgen",
  moveToTrashAsk: (what: string) => `Flytta ${what} till papperskorgen?`,
  goesWith: (list: string, n: number) =>
    `${list} följer med; ${n === 1 ? "den" : "de"} återställs tillsammans.`,
  reject: "Avvisa",
  rejected: "Avvisad",
  rejectedBecause: (reason: string) => `Avvisad av en granskare: ${reason}`,
  rejectReason: "Varför (visas för den som skickade den)",
  reviewDecided: "Avgjort de senaste 30 dagarna",
  reviewEmpty: "Inget väntar på granskning.",
  reviewLead:
    "Bilder och filer som väntar tills någon godkänner dem. Andra ser dem först när de är godkända.",
  reviewMailSubject: (n: number, app: string) =>
    `${n === 1 ? "En fil väntar" : `${n} filer väntar`} på granskning i ${app}`,
  reviewMailText: (n: number, link: string) =>
    `${n === 1 ? "En bild eller fil som någon skickat väntar" : `${n} bilder och filer som andra skickat väntar`} på din granskning innan andra ser dem.\n\n${link}\n`,
  reviewRejectSure: "Avvisa den? Filen tas bort, och skälet visas för den som skickade den.",
  sentBy: (who: string, when: string) => `Skickad av ${who}, ${when}`,
  virusRefused: "Filen stoppades av viruskontrollen.",
  willShowNone: (list: string, label: string) => `${list} kommer att sakna ${label.toLowerCase()}.`,
  cannotDeleteUsed: (title: string, list: string) =>
    `”${title}” används av ${list}, så den kan inte tas bort.`,
  turnTrashOn: (models: string) =>
    `Slå på papperskorgen för ${models} för att ta bort dem tillsammans.`,
  nOf: (n: number, one: string, many: string) => `${n} ${(n === 1 ? one : many).toLowerCase()}`,
  listed: (items: string[]) =>
    items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} och ${items.at(-1)}`,
  whatBelongsToThem: "det som hör till dem",
  withRoot: (title: string) => `med ”${title}”`,
  andRecords: (n: number) => `och ${n} ${n === 1 ? "post" : "poster"}`,
  togetherColumn: "Tillsammans",
  heldByColumn: "Behövs av",
  trashHeld: "En post som en annan behöver ligger kvar här längre, tills det ändras.",
  restoreRootFirst: (label: string, title: string) =>
    `Återställ först ${label.toLowerCase()} ”${title}”: den här posten hamnade i papperskorgen tillsammans med den.`,
  noRightToDelete: (label: string) =>
    `Några poster av typen ${label.toLowerCase()} får du inte ta bort, så inget flyttades.`,
  name: "Namn",
  namedAs: (count: number, noun: string, name: string, field: string) =>
    `${count} ${noun} har ${name} som ${field}.`,
  newerArticles: "Nyare artiklar",
  newestFirst: "Nyast först",
  soonestFirst: "Närmast först",
  latestFirst: "Senast först",
  next: "Nästa",
  nextPicture: "Nästa bild",
  no: cellWords.sv.no,
  noActivityInPeriod: "Ingen aktivitet under perioden.",
  showValues: "Visa siffrorna",
  chartEarlier: "Rulla åt vänster för att se tidigare perioder.",
  chartMore: "Rulla för att se fler värden.",
  noShares: "Siffrorna är inte delar av en helhet, så de ritas inte.",
  tooManySlices: "Det finns för många kategorier för att visa dem som sektorer.",
  nobodyLeaveEmpty: "Ingen (lämna tomt)",
  noStart: "Ingen start",
  noEnd: "Inget slut",
  noAnswer: "Det vet jag inte. Det här kan jag svara på:",
  noModelToAsk:
    "Appens assistent har ingen modell än som kan svara på det här; fråga den som driver appen.",
  noPlacesLeft: "Inga platser kvar.",
  noValue: (label: string) =>
    `${label} har inget värde att skicka, så inget ändrades och inget skickades.`,
  nobodyYet: "Ingen ännu. Bjud in den första personen ovan.",
  notAllowed: "Du får inte göra det här.",
  needsPerson:
    "En person måste göra det här, eftersom det anger vem som gjorde det. En nyckel kan inte.",
  notAllowedTitle: "Inte för din roll",
  notDone: "Inte gjort.",
  notFound: "Hittades inte",
  notFoundNote: "Sidan eller posten finns inte, eller så får du inte se den.",
  notRun: "Inte utfört: en ändring som personen skulle bekräfta först.",
  nothing: "Inget",
  nothingHereYet: "Inget här ännu.",
  noPageForYou: "Det finns ingen sida här för din roll ännu. En administratör kan ändra det.",
  nothingMatches: "Inget som matchar har hänt.",
  nothingThisMonth: "Inget den här månaden ännu.",
  nothingThisWeek: "Inget den här veckan ännu.",
  nothingToChooseYet: "Det finns inget att välja ännu.",
  optionSearchFailed: "Det gick inte att söka efter alternativ. Försök igen.",
  nothingToPreview: "Inget att förhandsgranska.",
  olderArticles: "Äldre artiklar",
  openIt: "Öppna den",
  skipToContent: "Hoppa till innehållet",
  countWaiting: (count: number) => `${count} väntar`,
  fromYou: "Du",
  fromThem: "Motparten",
  shownOf: (shown: number, total: number) => `${shown} av ${total} visas.`,
  openMenu: "Öppna menyn",
  openingHours: "Öppettider",
  otherArticles: "Andra artiklar",
  pages: "Sidor",
  person: "Person",
  phone: "Telefon",
  pictureKinds: "Välj en bild (JPEG, PNG, WebP eller HEIC).",
  picture: "Bild",
  pictureOf: (n: number, of: number) => `Bild ${n} av ${of}`,
  pictureNotAdded: "Bilden kunde inte läggas till.",
  pictureNotRead: "Bilden kunde inte läsas.",
  pictureRefused: "Bilden kunde inte läggas till. Försök igen, eller välj en annan bild.",
  pictureTooLarge: "Bilden är för stor (högst 1 MB).",
  pictureTooWide: (side: number) => `Bilden är för stor (högst ${side} pixlar på längsta sidan).`,
  preview: "Förhandsgranska",
  previous: "Föregående",
  previousPicture: "Föregående bild",
  privacy: "Integritet",
  proposedNote: "Visas för personen att bekräfta; inget är ändrat ännu.",
  chatGreeting: /^(?:hej|hallå|tjena|hejsan|god (?:morgon|eftermiddag|kväll|dag))$/,
  chatThanks: /^(?:tack|tusen tack|tack så mycket|tack ska du ha)$/,
  chatHow: /^(?:hur mår du|hur är läget|hur går det)$/,
  chatWho: /^(?:vem är du|vad är du|vad kan du|vad gör du|hjälp|vad kan jag fråga)$/,
  chatBye: /^(?:hej då|adjö|vi ses|det var allt|nej tack)$/,
  chatOk: /^(?:ok|okej|bra|fint|toppen|perfekt)$/,
  chatHello: "Hej! Fråga mig om posterna du kan se här.",
  chatWelcome: "Varsågod! Är det något mer du vill veta?",
  chatWell: "Jag mår bra, tack. Vad vill du veta?",
  chatAbout:
    "Jag svarar på frågor om posterna du får se här: hur många de är, vilka, och vad de blir tillsammans.",
  chatGoodbye: "Hej då så länge.",
  chatNext: "Bra. Vad vill du veta härnäst?",
  tryAsking: "Fråga till exempel:",
  dictate: "Diktera",
  dictateStop: "Sluta diktera",
  dictateStart: "Börja diktera",
  dictateNotNow: "Inte nu",
  dictateNote:
    "Det som hörs skrivs i rutan så att du kan läsa och ändra det. Din fråga ställs först när du skickar den.",
  dictateWhere: (maker: string | undefined) =>
    maker
      ? `Din röst skickas till ${maker} för att skrivas ut och sparas enligt ${maker}s villkor.`
      : "Din röst skickas till webbläsarens tillverkare för att skrivas ut och sparas enligt dess villkor.",
  dictateHearing: (words: string) => `Hör: ${words}`,
  dictateRefused: "Mikrofonen tilläts inte. Du kan skriva din fråga.",
  dictateFailed: "Diktering kunde inte starta. Du kan skriva din fråga.",
  howManyAre: (plural: string) => `Hur många ${plural} finns det?`,
  perField: (plural: string, field: string) => `${plural} per ${field}`,
  showAll: (plural: string) => `Visa alla ${plural}`,
  askRules: {
    expand: (text: string) => text,
    currency: /\b(?:eur|euro|sek|kr|kronor)\b/g,
    // Use the app's singular and plural labels as written.
    singular: (word: string) => word,
    filler: "alla av de den det ett en finns för har i med mig nu på som till vi är".split(" "),
    anyKind: ["sak", "saker", "post", "poster", "allt", "något"],
    group: ["per", "för varje"],
    monthLead: ["under", "från"],
    dateWords: ["datum"],
    bounds: [
      ["mer än", "over"],
      ["mindre än", "under"],
      ["över", "over"],
      ["under", "under"],
    ],
    // A plausible year after under/över can mean during/after that year.
    ambiguousAmount:
      /(?<!\p{L})(?:under|över)\s+(?:19\d{2}|20\d{2}|2100)\b(?![.,]\d)(?!\s*(?:[€$£]|(?:eur|euro|sek|kr|kronor)\b))/iu,
    blocked: [
      "inte",
      "ej",
      "ingen",
      "inget",
      "inga",
      "aldrig",
      "utan",
      "utom",
      "och",
      "eller",
      "men",
    ],
    whose: /^vad är (?<field>.+?) för (?<record>.+)$/,
    fieldSuffix: / (nummer|adress)$/,
    collectiveRecord: /^alla /,
    count: /^hur många /,
    sum: /^vad är (?:summan|totalen)(?: av)? /,
    average: /^vad är (?:medelvärdet|genomsnittet)(?: av)? /,
    extreme:
      /^(?:vad är|vilken är|visa) (?:den |det )?(största|högsta|dyraste|minsta|lägsta|billigaste) /,
    descending: ["största", "högsta", "dyraste"],
    list: /^(?:vilka|visa mig|visa|lista) /,
  },
  doneWords:
    /(?<!\p{L})(?:jag har (?:lagt till|ändrat|bytt namn på|uppdaterat|markerat|skapat|tagit bort|sparat|flyttat)|har (?:lagts till|ändrats|uppdaterats|markerats|skapats|tagits bort|sparats|flyttats))(?!\p{L})|^klart(?!\p{L})/imu,
  noneWords: /(?<!\p{L})(?:inga|inget|ingenting|noll|inte några|det finns ingen)(?!\p{L})/imu,
  notConfirmed: "Svaret kunde inte bekräftas mot appens poster: jämför med resultaten nedan.",
  soundAsItIs: "Skickas som den är, med det filen säger om sig själv.",
  soundKinds: "Välj ett ljud: MP3, M4A eller Ogg.",
  soundOn: "Ljud på",
  soundOff: "Ljud av",
  turnOnSound: "Slå på ljud",
  playSpeech: "Spela eller fortsätt svaret",
  pauseSpeech: "Pausa svaret",
  speechVoice: "Röst",
  speechVoiceNumber: (index: number) => `Röst ${index}`,
  speechSpeed: "Hastighet",
  speakingSpeed: "Uppläsningshastighet",
  voiceSample: "Hej. Det här är min röst.",
  stopSpeech: "Stoppa",
  record: "Post",
  records: "Poster",
  remove: "Ta bort",
  removeUser: "Ta bort användare",
  removedUserNote: "De kan inte längre logga in. De kan bjudas in igen.",
  replace: "Byt ut",
  required: "Obligatoriskt",
  resend: "Skicka igen",
  restore: "Återställ",
  restoreNamed: (title: string) => `Återställ ${title}`,
  restoreData: "Återställ data…",
  results: "Resultat",
  revoke: "Återkalla",
  role: "Roll",
  questionsUsedUp: "Assistenten har svarat på alla frågor den får just nu.",
  rulesStillAnswer: "Frågor som reglerna kan läsa besvaras fortfarande.",
  saveChanges: "Spara ändringar",
  saveTheChange: "Spara ändringen?",
  saveAnyway: "Spara ändå?",
  bookedUnder: (n: number) =>
    n === 1
      ? "1 bokning ligger i den här tiden. Den står kvar tills du ändrar den."
      : `${n} bokningar ligger i den här tiden. De står kvar tills du ändrar dem.`,
  comesAfter: (later: string, earlier: string) => `${later} måste komma efter ${earlier}.`,
  eachIsTold: (n: number, label: string) =>
    `Ändringen mejlas till var och en av dess ${label.toLowerCase()} (${n}).`,
  saved: "Sparade",
  savedNow: "Sparat.",
  saving: "Sparar…",
  summary: "Sammanfattning",
  search: "Sök…",
  searchBy: (labels: string[]) => {
    const all = labels.map((label) => label.toLowerCase());
    return `Sök på ${all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} eller ${all.at(-1)}`}`;
  },
  searchThe: (plural: string) => `Sök bland ${plural.toLowerCase()}`,
  noneMatch: (plural: string, text: string) => `Inga ${plural.toLowerCase()} matchar ”${text}”.`,
  noneMatchFilters: (plural: string) =>
    `Inga ${plural.toLowerCase()} matchar sökningen och filtren.`,
  noneSaved: (plural: string) => `Inga sparade ${plural.toLowerCase()} ännu.`,
  noneSavedHeart: (plural: string) =>
    `Inga sparade ${plural.toLowerCase()} ännu: spara med hjärtat.`,
  newestShown: (count: number, searchable: boolean) =>
    `De ${count} nyaste visas${searchable ? "; sök för att hitta de andra" : ""}.`,
  searchAction: "Sök",
  selectAll: "Välj alla",
  reply: "Svara",
  send: "Skicka",
  unreadCount: (count: number) => `${count} nya`,
  callsTo: (target: string) => `Anrop till ${target}`,
  lastCall: (when: string, answer: string) => `senast ${when}, ${answer}.`,
  answered: (status: string) => `svarade ${status}`,
  callNotMade: "inte gjort efter ett dygns försök",
  noCallsYet: "Inga anrop ännu.",
  callsWaiting: (n: number) => `${n} anrop väntar på att adress och hemlighet anges.`,
  sentTo: "Skickat till",
  resumeTimerStep: "Fortsätt härifrån",
  sendAgain: "Skicka igen",
  sendInvitation: "Skicka inbjudan",
  sendMeACode: "Skicka mig en kod",
  sending: "Skickar…",
  shortcuts: "Genvägar",
  openInGoogleMaps: "Öppna i Google Maps",
  signIn: "Logga in",
  bookedAlready: "Har du bokat?",
  signInCodes: "inloggningskoder",
  signInRefused: {
    INVALID_EMAIL: "Ange en giltig e-postadress.",
    INVALID_OTP: "Koden stämmer inte. Kontrollera den eller be om en ny.",
    OTP_EXPIRED: "Koden är för gammal. Be om en ny.",
    TOO_MANY_ATTEMPTS: "Koden har prövats för många gånger. Be om en ny.",
  },
  signInFirst: "Logga in först.",
  signInToBook: "Logga in för att boka",
  signOut: "Logga ut",
  site: "Webbplats",
  sortBy: "Sortera efter",
  sortWays: {
    text: ["A till Ö", "Ö till A"],
    number: ["lägst först", "högst först"],
    date: ["äldst först", "nyast först"],
  },
  addedAt: "Tillagd",
  changedAt: "Ändrad",
  unread: "Olästa",
  status: "Status",
  submissions: "inskick",
  testimonials: "Omdömen",
  thankYou: "Tack! Vi hör av oss snart.",
  theApp: "appen",
  thisUser: "den här användaren",
  to: "Till",
  today: "I dag",
  upcoming: "Kommande",
  past: "Tidigare",
  thisWeek: "Denna vecka",
  thisMonth: "Denna månad",
  nothingListed: "Inget att lista.",
  listedSome: (shown: number, total: number) => `De första ${shown} av ${total}.`,
  lastMonth: "Förra månaden",
  thisYear: "I år",
  period: "Period",
  trashEmpty: "Papperskorgen är tom.",
  trashLead: "Borttagna poster ligger här i 30 dagar och tas sedan bort för gott.",
  trashOf: (plural: string) => `${plural} i papperskorgen`,
  trashView: "Papperskorg",
  tryAgain: "Något gick fel. Försök igen.",
  answerLost: "Inget svar kom, så det kan ha gått igenom. Titta efter innan du försöker igen.",
  tryItAs: "Prova som",
  undoIt: "Ångra",
  useAnotherAddress: "Använd en annan adress",
  usingAKey: "Så används en nyckel",
  visitor: "besökare",
  was: "var",
  week: "Vecka",
  what: "Vad",
  whatItIsFor: "Vad den är till för",
  withdraw: "Dra tillbaka",
  write: "Skriv",
  yes: cellWords.sv.yes,
  yesCancelIt: "Ja, avboka",
  aDeletedOne: (label: string, id: string) => `${label.toLowerCase()} #${id} (finns inte längre)`,
  aKey: (id: string) => `en nyckel (#${id})`,
  byTimer: (name: string) => `timern ${name}`,
  aRemovedUser: (id: string) => `en borttagen användare (#${id})`,
  atLeastCharacters: (n: number) => `Minst ${n} tecken`,
  atMostCharacters: (n: number) => `Högst ${numberText(n)} tecken`,
  codeSubject: (app: string) => `Din kod till ${app}`,
  codeText: (app: string, code: string) =>
    `Din kod till ${app} är ${code}. Den gäller i tio minuter. Om du inte bad om den kan du bortse från det här mejlet.`,
  createOne: (label: string) => `Skapa ${label}`,
  deletedNamed: (label: string, title: string) => `${label} ”${title}” (finns inte längre)`,
  invitationSubject: (app: string) => `Inbjudan till ${app}`,
  invitationText: (
    by: string,
    app: string,
    role: string,
    email: string,
    link: string,
    until: string,
  ) =>
    `${by} har bjudit in dig till ${app} som ${role}.\n\nLogga in med ${email} här:\n${link}\n\nInbjudan gäller till ${until}.`,
  keyNamed: (name: string) => `nyckeln ”${name}”`,
  moveEarlier: (name: string) => `Flytta ${name} tidigare`,
  moveLater: (name: string) => `Flytta ${name} senare`,
  newOne: (label: string) => `Lägg till ${label}`,
  openApp: (app: string) => `Öppna ${app}`,
  workspace: "Arbetsyta",
  removeIt: (name: string) => `Ta bort ${name}`,
  welcomeTo: (app: string) => `Välkommen till ${app}`,
  you: "(du)",
  youAreBooked: "Du är bokad",
  yourEmail: "Din e-post",
  yourName: "Ditt namn",
  yourTimeZone: "Din tidszon",
  yourClock: "Din klocka",
  asTheApp: "Som appen",
  clock12: "12-timmars",
  clock24: "24-timmars",
  noticesMore: (n: number) => `och ${n} till`,
  noticeSoundOffer: "Spela ett ljud för dessa?",
  noticeSound: "Ett ljud vid varje notis",
  smsNotWhole: "Numret är inte i internationell form: + och landskoden, sedan numret.",
  smsNoProvider:
    "Sms-leverantören i SMS_PROVIDER stöds inte (46elks gör det). Be den som driver appen att byta.",
  smsNoSettings: "Be den som driver appen att slutföra inställningarna för sms.",
  smsRefused: (status: number) => `Sms-leverantören svarade ${status}.`,
  smsTurnedOff: "Avslaget innan det skickades.",
  smsOverLimit: "Över dagens gräns för sms: Skicka igen fungerar i morgon.",
  smsUnknown:
    "Sms-leverantören svarade inte: den kan ha skickat det. Försöks inte igen av sig själv.",
  smsCode: (code: string) => `Din kod: ${code}. Den bekräftar det här numret för appens sms.`,
  smsCodesLimit: "Tre koder om dagen, en i minuten: försök igen senare.",
  smsCodeGone: "Koden har gått ut. Be om en ny.",
  smsNoSuch: "Inget sådant sms.",
  smsConfirmFirst: "Bekräfta ditt nummer först.",
  smsTitle: "Sms till din telefon",
  smsHelp: "Varje sms gäller ditt arbete i appen. Ditt nummer används inte till något annat.",
  smsPhone: "Ditt mobilnummer",
  smsSendCode: "Sms:a mig en kod",
  smsCodeSent: "En kod är på väg. Skriv den här.",
  smsCodeLabel: "Koden",
  smsConfirm: "Bekräfta",
  smsWrongCode: "Det är inte koden.",
  smsRemove: "Ta bort mitt nummer",
  notifications: "Aviseringar",
  notificationsHelp: "I den här webbläsaren, även när appen är stängd. Slå på de du vill ha.",
  pushUnavailable: "Den här webbläsaren kan inte ta emot aviseringar från appen.",
  pushHomeScreen:
    "På en iPhone eller iPad behöver aviseringar appen på hemskärmen: tryck på Dela, sedan Lägg till på hemskärmen, och öppna appen därifrån.",
  pushRefused:
    "Webbläsaren tillät inte aviseringar. Tillåt dem i dess inställningar för den här webbplatsen.",
  importIt: "Importera",
  importTitle: (plural: string) => `Importera ${plural.toLowerCase()} från en fil`,
  importFile: "En CSV-fil",
  importHint:
    "En CSV-fil med kolumnernas namn på första raden. Ett kalkylark sparar en: Spara som, sedan CSV.",
  importColumns: "Kolumner:",
  importMail: {
    held: "E-post från appen hålls kvar: ingen får e-post, inte heller adresserna i den här filen.",
    testers:
      "Appen är inställd på att skicka e-post bara till sina testare: e-postservern den skickar genom ska hålla tillbaka de andra adresserna i filen.",
    all: "Appen kan skicka e-post till adresserna i sina poster, också dem i den här filen.",
  },
  importIgnored: (columns: string) => `Utelämnade: ${columns}.`,
  importWorkedOut: (columns: string) =>
    `Appen beräknar de här värdena, så importen utelämnade ${columns}.`,
  importWillAdd: (n: number) =>
    n === 1
      ? "1 rad går att läsa. Den kontrolleras igen när den läggs till."
      : `${n} rader går att läsa. Varje rad kontrolleras igen när den läggs till.`,
  importAdded: (n: number) => (n === 1 ? "1 post lades till." : `${n} poster lades till.`),
  importRefusedRows: (n: number) => (n === 1 ? "1 problem:" : `${n} problem:`),
  importRefusals: "Problem",
  importLine: (line: number, column?: string) =>
    line === 0 ? "Filen:" : `Rad ${line}${column ? `, ${column}` : ""}:`,
  importMore: (n: number) => `och ${n} till`,
  importGo: (n: number) => (n === 1 ? "Importera 1 post" : `Importera ${n} poster`),
  importUndo: "Ångra importen",
  importUndone: (n: number, kept: string[], blocked: string[]) =>
    `${n === 1 ? "1 post togs tillbaka" : `${n} poster togs tillbaka`}.${kept.length ? ` Ändrade sedan dess, så de behölls: ${kept.join(", ")}.` : ""}${blocked.length ? ` ${blocked.join(" ")}` : ""}`,
  importUndoSkipped: (n: number) =>
    n === 1 ? "1 post hoppades över." : `${n} poster hoppades över.`,
  importUndoInUse: (title: string) => `"${title}" behölls eftersom den fortfarande används.`,
  importCannotFill: (label: string) => `"${label}" kan inte fyllas från en fil.`,
  importTwoColumns: (label: string) => `Två kolumner fyller "${label}".`,
  importNoSuchField: "Kolumnen är satt att fylla ett fält som filen inte kan fylla.",
  importChooseAgain: "De valda kolumnerna passar inte filen: välj dem igen.",
  importPreviewAgain:
    "Filen eller dess kolumner ändrades efter förhandsvisningen: titta på den igen.",
  importFieldFor: (column: string) => `Fält för kolumnen "${column}"`,
  importIgnore: "Hoppa över",
  importColumnHeader: "Kolumn",
  importFieldHeader: "Fyller",
  importNoColumn: (label: string) => `Ingen kolumn fyller "${label}", som varje post behöver.`,
  importTooMany: (n: number, max: number) =>
    `Filen har ${n} poster; högst ${max} går in i en import.`,
  importNotOneOf: (choices: string) => `Inte något av: ${choices}.`,
  importSeveral: (title: string) => `Flera poster heter "${title}".`,
  importNoSuch: (title: string) => `Ingen post heter "${title}".`,
  importNotYesNo: "Inte ja eller nej.",
  importNotDate: "Inte ett datum.",
  importOtherOrder: (written: string, date: string, other: "day-month" | "month-day") =>
    `"${written}" har ${other === "month-day" ? "månaden" : "dagen"} först, och den här appen läser ${other === "month-day" ? "dagen" : "månaden"} först. Inget datum i kolumnen läses: skriv alla som ${date}, eller sätt kolumnen till Hoppa över.`,
  importNotNumber: "Inte ett tal.",
  importRowFailed: "Raden kunde inte läggas till.",
  importRepeated: (line: number) => `Det här värdet finns redan på rad ${line}.`,
  importStopped: (row: number, of: number, n: number) =>
    `En import av den här filen stannade efter ${row} av dess ${of} rader, med ${n === 1 ? "1 post" : `${n} poster`} tillagda. Ångra den innan du importerar filen igen, annars läggs de till två gånger.`,
  importStillGoing: (row: number, of: number) =>
    `Den här filen importeras just nu: ${row} av dess ${of} rader hittills. Välj den igen om en stund för att se hur det gick.`,
  importGoing: "Importen pågår fortfarande. Försök igen när den är klar.",
  importUnfollowed: (rows: string) =>
    `Tillagda, men det appen gör efter en ny post misslyckades för de här raderna i filen: ${rows}. Importera dem inte igen.`,
  importItemUnfollowed: "Den lades till, men det appen gör efter en ny post misslyckades.",
  importUndoGone: "Det finns ingen sådan import.",
  importListTooLong: (max: number) => `Högst ${max} poster i en lista.`,
  importUndoneAlready: "Den här importen är redan tagen tillbaka.",
  importListEmpty: "En tom lista lägger inte till något: ge en post, eller en lista av dem.",
  importUndoLate: "En import kan tas tillbaka i ett dygn; den här är äldre.",
  importUndoClosed: (closed: number, all: number, records: string) =>
    `${closed} av ${all} importerade ${records} kan inte ändras nu, så importen togs inte tillbaka.`,
  listClosed: (list: string) => `Listan ”${list}” kan inte ändras nu.`,
  closedWhile: (conditions: string[]) => `Stängd när ${conditions.join(" och ")}.`,
  yourNameHelp: "Namnet andra ser i appen.",
  alreadyHas: (_label: string, field: string) =>
    `Det finns redan en post med samma ${field.toLowerCase()}.`,
  alreadyTaken: (booked: string) =>
    `${booked} ${booked === "1" ? "plats är redan bokad" : "platser är redan bokade"}; antalet kan inte bli lägre än så.`,
  atMostPictures: (max: number) => `Högst ${max} bilder; resten lämnades utanför.`,
  atMostFiles: (max: number) => `Högst ${max} filer; resten lämnades utanför.`,
  counted: (done: number, one: string, many: string, verb: string, skipped: number) =>
    `${done} ${done === 1 ? one : many} ${verb}${skipped ? `, ${skipped} hoppades över` : ""}.`,
  found: (total: number, first: string[]) =>
    `${total} hittades${first.length ? `: ${first.join(", ")}` : ""}.`,
  fromValue: (from: string) => `från ${from}`,
  askedFind: (plural: string, conditions: string[], sort: string, shown: number, total?: number) =>
    `${plural}${conditions.length ? ` där ${conditions.join(", ")}` : ""}${sort ? `, ${sort}` : ""} · ${total === undefined || total === shown ? shown : `${shown} av ${total}`}`,
  askedMeasure: (
    how: string,
    field: string | undefined,
    plural: string,
    conditions: string[],
    by?: string,
  ) =>
    `${{ count: "Antal", sum: "Summa av", average: "Medel av", min: "Minsta", max: "Största" }[how] ?? how}${field ? ` ${field} för` : ""} ${plural.toLowerCase()}${conditions.length ? ` där ${conditions.join(", ")}` : ""}${by ? `, per ${by}` : ""}`,
  askedRead: (label: string, id: string) => `${label} ${id}`,
  fieldIs: (label: string, value: string) => `${label} är ${value}`,
  fromTo: (from?: string, to?: string) =>
    from && to ? `från ${from} till ${to}` : from ? `från ${from}` : `till ${to}`,
  orList: (values: string[]) =>
    values.length > 2
      ? `${values.slice(0, -1).join(", ")} eller ${values.at(-1)}`
      : values.join(" eller "),
  over: (n: string) => `över ${n}`,
  sortedBy: (label: string, largestFirst: boolean) =>
    largestFirst ? `största ${label} först` : `efter ${label}`,
  under: (n: string) => `under ${n}`,
  withWords: (search: string) => `med "${search}"`,
  yoursOnly: "dina",
  inAll: (total: number) => `${total} totalt`,
  invitationKept: (address: string) =>
    `Inbjudan till ${address} ligger i förhandsvisningens utkorg, inte skickad: förhandsvisningen skickar ingen e-post. Studios Utkorg visar den.`,
  invitationSentAgain: (address: string) => `Inbjudan är skickad igen till ${address}.`,
  invitationSentTo: (address: string) => `Inbjudan är skickad till ${address}.`,
  invitedAs: (app: string, role: string) => `Du är inbjuden till ${app} som ${role}. Logga in med`,
  invitedUntil: (date: string) => `Inbjuden, gäller till ${date}`,
  assistantNotNow: "Assistenten kan inte svara just nu. Försök igen om en stund.",
  modelTimedOut: (seconds: number) => `Modellen svarade inte inom ${seconds} sekunder.`,
  movePictureEarlier: (n: number) => `Flytta bild ${n} tidigare`,
  movePictureLater: (n: number) => `Flytta bild ${n} senare`,
  newAt: (what: string, day: string, time: string) => `${what}, ${day} kl. ${time}`,
  noMailYet: (app: string) =>
    `Inloggning via e-post går inte ännu: ${app} kan inte skicka e-post. Kontakta den som ansvarar för appen.`,
  noneYet: (plural: string) => `Inga ${plural.toLowerCase()} ännu`,
  nothingMatchesText: (text: string) => `Inget matchar ”${text}”.`,
  openPicture: (alt: string) => `Öppna ${alt}`,
  placesLeft: (left: number, max: number) =>
    `${left} av ${max} ${max === 1 ? "plats" : "platser"} kvar`,
  range: (from: string, to: string, total: string) => `${from}–${to} av ${total}`,
  cannotChangeNow: (label: string) => `${label} kan inte ändras nu.`,
  changedSinceShown:
    "Någon har ändrat posten sedan den visades för dig. Titta på den igen och försök sedan igen.",
  rowNotSaved:
    "En rad på sidan är inte sparad än. Se vad som står under den, rätta den och spara igen.",
  paidKept: "Det här är betalt. Be oss ändra det.",
  requiredNow: (label: string) => `${label} måste fyllas i nu.`,
  notYoursToFill: (label: string) =>
    `${label} måste fyllas i, och din roll får inte välja det. Be någon som får.`,
  notYoursToChoose: (label: string) =>
    `Din roll får inte välja ${label}. Låt det vara som det är, eller be någon som får.`,
  timeSkipped: (taken: string) =>
    `Klockan ställs fram då, så den tiden finns inte: ${taken} sparas.`,
  requiredValue: (label: string) => `${label} måste fyllas i.`,
  notThere: (label: string) => `${label}: det finns ingen sådan post. Ange id för en som finns.`,
  someNotThere: "En post den hänvisar till finns inte. Ange id för poster som finns.",
  removePicture: (n: number) => `Ta bort bild ${n}`,
  replacePicture: (n: number) => `Byt ut bild ${n}`,
  removeWho: (name: string) => `Ta bort ${name}?`,
  revokeKey: (name: string) =>
    `Återkalla ”${name}”? Program som använder den slutar fungera direkt.`,
  roleOf: (name: string) => `Roll för ${name}`,
  saveIt: (label: string) => `Spara ${label.toLowerCase()}`,
  selectIt: (label: string) => `Välj ${label.toLowerCase()}`,
  signInAs: (role: string) => `Logga in som ${role}`,
  signInTo: (app: string) => `Logga in på ${app}`,
  stillInUse: (title: string) => `”${title}” används fortfarande, så inget togs bort.`,
  stillUsed: (_label: string) =>
    "Posten används fortfarande av andra poster. Ändra eller ta bort dem först.",
  stoppedAfter: (rounds: number) => `Stoppade efter ${rounds} modellanrop.`,
  thisOne: (_label: string) => "den här posten",
  tooMany: (what: string) => `För många ${what} på kort tid. Vänta en minut och försök igen.`,
  toolsAt: (origin: string) =>
    `För en AI-assistent: verktygen finns på ${origin}/mcp. Dess inställningar behöver:`,
  upToValue: (to: string) => `upp till ${to}`,
  wentWrongReference: (reference: string | undefined) =>
    `Något gick fel. Försök igen.${reference ? ` Referens: ${reference}` : ""}`,
  wouldDo: (tool: string, what: string) => `Den skulle ${tool} ${what}; inget ändrades.`,
  calculated: "(beräknat)",
  changedVerb: "ändrades",
  clear: "Rensa",
  createFirst: "Lägg till den första posten för att komma i gång.",
  deletedVerb: "togs bort",
  endsOptional: "Slutar gälla (valfritt)",
  filters: "Filter",
  inUse: (n: number) => `${n} används`,
  reset: "Återställ",
  setNotShown: "Ifyllt, visas inte för dig",
  apply: "Använd",
  anyDate: "Alla datum",
  dateRange: "Datumintervall",
  fromDate: (from: string) => `Från ${from}`,
  untilDate: (to: string) => `Till ${to}`,
  showCounted: (records: string) => `Visa ${records}`,
  showResults: "Visa resultat",
  mainMenu: "Huvudmeny",
  markdownHint: "Markdown: **fetstil**, *kursiv*, ## en rubrik, - en lista, [en länk](https://…)",
  noModel: ", ingen modell",
  options: "Alternativ",
  pictureDescription: "Beskrivning (för den som inte kan se bilden)",
  question: "Fråga",
  questions: "frågor",
  trashedVerb: "flyttades till papperskorgen",
  asRole: (role: string) => `som ${role}`,
  contactThe: (who: string) => `Kontakta ${who === "owner" ? "ägaren" : who}`,
  continueWith: (provider: string) => `Fortsätt med ${provider}`,
  deleteHowMany: (n: number, noun: string) => `Ta bort ${n} ${noun}? Det går inte att ångra.`,
  deleteIt: (label: string) => `Ta bort ${label}`,
  deleteN: (n: number) => `Ta bort (${n})`,
  endsOn: (day: string) => `gäller till ${day}`,
  lastUsed: (day: string) => `senast använd ${day}`,
  pictureDescriptionN: (n: number) => `Beskrivning av bild ${n}`,
  rangeFrom: (label: string) => `${label} från`,
  rangeTo: (label: string) => `${label} till`,
  revokedOn: (day: string) => `Återkallad ${day}`,
  selectedN: (n: number) => `${n} valda`,
  signInUnavailable: (app: string) =>
    `Inloggning går inte just nu. Kontakta den som ansvarar för ${app}.`,
  stepOf: (n: number, count: number) => `Steg ${n} av ${count}`,
  tokensInOut: (tokensIn: number, tokensOut: number) => `, ${tokensIn} token in, ${tokensOut} ut`,
  toolCalls: (n: number) => `${n} verktygsanrop`,
  trashHowMany: (n: number, noun: string) =>
    `Flytta ${n} ${noun} till papperskorgen? ${n === 1 ? "Den" : "De"} kan återställas därifrån i 30 dagar.`,
  trashN: (n: number) => `Flytta till papperskorgen (${n})`,
  /** Integritetssidan (kit LegalPage), skriven ur appens egen definition. */
  legalIntro: (app: string) =>
    `Den här sidan berättar vad ${app} lagrar om dig och varför. Den är skriven ur appens egen definition och ändras med den.`,
  legalOperatorTitle: "Vem som driver den",
  legalOperator: (name: string, app: string) => `${app} drivs av ${name}.`,
  legalOperatorUnknown: "Namn och kontaktuppgifter till den som driver appen är inte ifyllda än.",
  legalPurpose: (app: string, purpose: string) => `${app}: ${purpose}`,
  legalAccountTitle: "Ditt konto",
  legalByEmailCode: "en kod som skickas till din e-postadress",
  legalByGoogle: "ditt Google-konto",
  legalAccount: (providers: string[]) =>
    `När du loggar in sparar appen ditt namn, din e-postadress och din roll, och sätter en kaka som håller dig inloggad.${providers.length ? ` Du loggar in med ${providers.join(" eller ")}.` : ""}`,
  legalInvitedOnly: "Bara den som är inbjuden kan logga in.",
  legalGoogle:
    "När du loggar in med Google skickas du till Google, som berättar ditt namn och din e-postadress för appen.",
  legalAssistantTitle: "Assistenten",
  legalAssistant: (who: "visitors" | "members" | string[], changes: boolean) =>
    `Appen har en assistent, Fråga, för ${who === "visitors" ? "alla" : who === "members" ? "alla som loggar in" : who.join(", ")}. Den svarar utifrån de poster den som frågar får läsa${changes ? " och kan föreslå ändringar, som görs först när den personen bekräftar dem" : ""}. Frågor från dem som loggar in, med de poster som behövs för svaret, kan gå till en AI-modell som appens ägare har valt.${who === "visitors" ? " Besökares frågor besvaras av appens egna regler, utan modell." : ""}`,
  legalNoModelNow:
    "Som appen är inställd nu används ingen AI-modell: frågor besvaras utifrån posterna av appens egna regler.",
  legalModelNow: (provider: string, region?: string) =>
    `Som appen är inställd nu är AI-modellen ${provider}s${region ? `, i ${region}` : ""}.`,
  legalSmsNow: (provider: string) => `Som appen är inställd nu är sms-tjänsten ${provider}.`,
  legalFormsTitle: "Vad besökare ombeds uppge",
  legalFormsIntro: "Formulär som vem som helst kan fylla i frågar efter:",
  legalIncomingTitle: "Vad som kommer in",
  legalMailInto: (entries: { into: string; sender: boolean }[]) =>
    `E-post som skickas till appens adress blir ${entries.map((e) => `${e.into}${e.sender ? ", med avsändarens adress" : ""}`).join("; ")} i appen, med det brevet säger.`,
  legalCalls: (calls: { name: string; into?: string }[]) =>
    `Tjänster som appens ägare har kopplat in skickar uppgifter till den: ${calls.map((c) => (c.into ? `${c.name}, som blir ${c.into}` : `${c.name}, som ägarens egen kod tar hand om`)).join("; ")}.`,
  legalServicesTitle: "Andra tjänster",
  legalServices: (services: { name: string; about?: string }[]) =>
    `Appen skickar uppgifter till tjänster som dess ägare har kopplat in: ${services.map((s) => (s.about ? `${s.name}, om ${s.about}` : s.name)).join("; ")}.`,
  legalKeeps: (text: string) => `Hur länge de sparas: ${text}`,
  legalKeptUntil: "De sparas tills ägaren tar bort dem eller du ber om att de tas bort.",
  legalOwnServices: "Appens ägare använder också:",
  legalCustomTitle: "Ägarens egna funktioner",
  legalReviewed: (on: string) =>
    `Den som driver appen granskade den här beskrivningen av appen ${on}.`,
  legalCustom: (actions: string[], described: boolean) =>
    `Appen kör också funktioner som dess ägare har skrivit för den${actions.length ? ` (${actions.join(", ")})` : ""}. ${described ? "Ägaren beskriver dem här nedan." : "Den här sidan beskriver inte vad de gör."}`,
  legalRecordsTitle: "Uppgifter i poster",
  legalRecordsIntro: "Utöver konton har appen dessa slags poster med personuppgifter:",
  legalReadBy: (readers: "visitors" | "members" | string[]) =>
    readers === "visitors"
      ? "Vem som helst på internet kan läsa dem."
      : readers === "members"
        ? "Den som är inloggad kan läsa dem."
        : `Läses av: ${readers.join(", ")}.`,
  legalNoRecords: "Utöver konton finns inga poster med personuppgifter i appen.",
  legalUploads:
    "Bilder och dokument som laddas upp sparas med sina poster och visas för den som får läsa posten.",
  legalCookiesTitle: "Kakor",
  legalCookies:
    "Appen sätter en kaka, som håller dig inloggad. Den behövs för att appen ska fungera. Det finns ingen spårningskaka.",
  legalNoCookies: "Appen sätter inga egna kakor.",
  legalAnalytics: (provider: string) =>
    `Besök räknas med ${provider}, som inte sätter någon kaka och inte sparar personuppgifter.`,
  legalAnalyticsConsent: (provider: string) =>
    `Besök räknas med ${provider} först när du godkänt det i kakrutan. Du kan ändra ditt val under Kakinställningar längst ner på sidan.`,
  legalPayTitle: "Betalningar",
  legalPay: (labels: string[], provider?: string) =>
    `Betalningar för ${labels.join(", ")} görs på ${provider ? `${provider}s egen sida` : "betaltjänstens egen sida, som appens ägare valt"}; betaltjänsten har egna villkor för personuppgifter. Appen sparar beloppet, om det betalades eller återbetalades och betaltjänstens referens, aldrig dina kort- eller bankuppgifter.`,
  legalSmsTitle: "Sms till din telefon",
  legalSms: (labels: string[]) =>
    `Om du anger ditt mobilnummer under ditt namn, bekräftar det med koden som sms:as till det och slår på sms, sms:ar appen dig om nya ${labels.join(", ")}. Ett nummer du anger med en egen post kan få ett sms om den posten, när någon som arbetar i appen gör något med den. Sms:en går via den sms-leverantör appens ägare har valt. Ditt nummer används inte till något annat; att ta bort det under ditt namn avslutar sms:en.`,
  legalPushTitle: "Aviseringar i din webbläsare",
  legalPush: (labels: string[]) =>
    `Om du slår på aviseringar under ditt namn talar appen om för din webbläsare när det finns nya ${labels.join(", ")} den får visa dig. Rubriken och en länk går krypterade via webbläsarens egen aviseringstjänst (Googles, Apples, Mozillas eller Microsofts), som inte kan läsa dem. Att slå av dem, eller logga ut i den webbläsaren, avslutar dem.`,
  legalMailTitle: "E-post",
  legalMailSignIn: "Appen skickar e-post för inloggning och inbjudningar.",
  legalMailContact: (forms: { about: string; keeps?: string }[]) => {
    const kept = forms.filter((f) => f.keeps);
    const copy =
      kept.length === forms.length
        ? " En kopia sparas i appen."
        : kept.length
          ? ` Gäller det ${kept.map((f) => f.about).join(", ")} sparas en kopia i appen.`
          : "";
    return `När du använder ett kontaktformulär i appen skickas det du skriver, tillsammans med ditt namn och din e-postadress, med e-post till den som ansvarar för det du frågar om.${copy}`;
  },
  legalMailServer: (host: string) =>
    `Som appen är inställd nu går e-post via e-postservern ${host}.`,
  legalMailEvents: (labels: string[]) =>
    `Den skickar också e-post när något händer med ${labels.join(", ")}, till den det gäller eller till personer med en viss roll i appen.`,
  legalMailDone:
    "Den skickar också e-post när vissa saker görs i appen, till personer med en viss roll eller till användare som mejlet gäller.",
  legalLogsTitle: "Loggar och säkerhetskopior",
  legalLogs,
  legalCopies: (days: number) =>
    `När appen själv skickar något, till exempel ett mejl eller ett meddelande till en annan tjänst, sparar den en kopia, med uppgift om vart det gick, i ${days} ${days === 1 ? "dag" : "dagar"}. Sedan tas kopian bort. Det som är sparat i själva appen påverkas inte.`,
  legalBackups: "Säkerhetskopior sparas så att appen kan återställas efter ett misstag.",
  legalBackupsAt: (hosting: string) =>
    `Appen och dess säkerhetskopior finns ${hosting}. Säkerhetskopior sparas så att appen kan återställas efter ett misstag.`,
  legalRightsTitle: "Dina rättigheter",
  legalRights: (email?: string) =>
    `Du får fråga vad appen har om dig, få det rättat eller borttaget, och invända mot att det används.${email ? ` Skriv till ${email}.` : " Kontakta den som driver appen."} Du kan också klaga hos dataskyddsmyndigheten i ditt land.`,
  legalMoreTitle: "Mer",
  wouldPropose: (tool: string, what: string) =>
    `Skulle ${tool} ${what}: en assistent med den här rollen får föreslå det, och inget ändrades.`,
  orderRemove: (label: string) => `Ta bort en ${label}`,
  soldOut: "Slutsåld",
  orderBar: (count: number, total: string) =>
    `${count} ${count === 1 ? "vara" : "varor"} · ${total}`,
  orderSend: "Beställ",
  orderDetails: "Dina uppgifter",
  orderPlace: "Skicka beställningen",
  orderPlaced: (number: string) => `Beställning ${number} har kommit in.`,
  orderClosed: (opens?: string) => (opens ? `Stängt, öppnar ${opens}` : "Stängt"),
  orderSoldOut: (label: string) => `Slutsåld: ${label}`,
  orderEarliest: (time: string) => `Tidigast ${time}.`,
  orderOutsideHours: "Då har vi stängt. Välj en tid när vi har öppet.",
  orderGone: "Något du valde finns inte längre. Se över beställningen och skicka den igen.",
  orderEmpty: "Inget valt ännu.",
  payAmount: (amount: string) => `Betala ${amount}`,
  paymentPaid: (amount: string) => `Betalt ${amount}. Tack!`,
  paymentWaiting: "Väntar på att betalningen bekräftas",
  paymentReceiptLater: "Betaltjänstens kvitto berättar när den är klar.",
  paymentHeldUntil: (time: string) => `Din plats hålls till ${time}.`,
  paymentRefunded: "Betalningen har återbetalats.",
  paymentNotMade: "Betalningen gjordes inte, och inget drogs.",
  paymentFake: "Testbetalning: inga pengar flyttas",
  paymentApprove: "Godkänn",
  paymentDecline: "Avböj",
  paymentUnavailable: "Betalning går inte just nu. Försök igen.",
  paymentGone: "Den här betalningen är inte längre öppen.",
  amountUnknown:
    "Beloppet att betala gick inte att räkna ut. Kontrollera talen det räknas ut från och försök igen.",
  amountMissing: (label: string) => `${label} gick inte att räkna ut, så inget kan betalas.`,
  payLinkEnded: "Länken fungerar inte längre. Be avsändaren om en ny.",
  payLinkViews: "visningar av en betalningslänk",
  refundRefused:
    "Betaltjänsten nekade återbetalningen. Försök igen senare, eller återbetala hos betaltjänsten.",
  refundPending: "Betaltjänsten har inte svarat än. Återbetalningen begärs igen av sig själv.",
  payments: "Betalningar",
  allPayments: "Alla betalningar",
  refund: "Återbetala",
  refundAgain: "Begär återbetalningen igen",
  refundAsk: (amount: string) => `Återbetala ${amount} till betalaren?`,
  paymentStatus: (status: string) =>
    (
      ({
        pending: "Väntar",
        paid: "Betald",
        failed: "Inte betald",
        refunding: "Återbetalas",
        refunded: "Återbetald",
      }) as Record<string, string>
    )[status] ?? status,
  paymentUnmatched: "Betalningen kom, men inte som begärt, så inget beställdes. Den återbetalas.",
  quarterOf: (quarter: number, year: string) => `K${quarter} ${year}`,
  totalsRow: (count: number) => `Summa av ${count}`,
  orderTotal: "Totalt",
  mergeInto: "Slå ihop med…",
  mergeIntoWhich: (_label: string) => "Vilken post ska den här slås ihop med?",
  mergeChoose: "Välj en",
  mergeKeeps: "Behåll",
  mergeDecide: "De skiljer sig här: välj vad som blir kvar",
  mergeSum: "Adderade",
  mergeJoin: "Alla, den ena efter den andra",
  mergeSame: "Välj två olika poster att slå ihop.",
  mergeTooMany: (most: number) => `Välj högst ${most} poster att slå ihop på en gång.`,
  mergeBothHave: (label: string) =>
    `Fler än en av dem har en egen post av typen ${label.toLowerCase()}, och det får bara finnas en: behåll en först.`,
  mergeMayNotChange: (plural: string) =>
    `Några poster av typen ${plural.toLowerCase()} som hänvisar till den får du inte ändra, så inget slogs ihop.`,
  mergeOverlaps: (n: number) =>
    `${n} ${n === 1 ? "bokning" : "bokningar"} skulle hamna på tid som redan är upptagen där. Flytta ${n === 1 ? "den" : "dem"} först.`,
  mergeOwnerAddress: (record: string) =>
    `Ägaradressen på ${record} flyttas inte till den post som behålls.`,
  mergeSentence: (
    kept: string,
    moves: string[],
    others: string[],
    goes: "trash" | "gone" | "stays" | "some",
    taken: string[],
  ) => {
    const list = (items: string[]) =>
      items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} och ${items.at(-1)}`;
    const other = list(others);
    const one = others.length === 1;
    const values = taken.length
      ? `${kept} behåller sina värden och tar ${list(taken.map((t) => t.toLowerCase()))} från ${other}`
      : `${kept} behåller sina värden`;
    const moved = moves.length ? `; ${list(moves)} flyttas dit` : "";
    const fate =
      goes === "trash"
        ? `${other} läggs i papperskorgen`
        : goes === "gone"
          ? `${other} tas bort för gott`
          : goes === "some"
            ? `de av ${other} som du får ta bort läggs i papperskorgen, resten blir kvar`
            : `${other} blir kvar, eftersom du inte får ta bort ${one ? "den" : "dem"}`;
    return `${values}${moved}, och ${fate}.`;
  },
  combineSentence: (from: string[], label: string, emptied: string[], removed: boolean) => {
    const list = (items: string[]) =>
      items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} och ${items.at(-1)}`;
    const made = `En ny post av typen ${label.toLowerCase()} görs av ${list(from)}, som ${removed ? "läggs i papperskorgen" : "blir kvar som de är"}.`;
    return emptied.length
      ? `${made} Dess ${list(emptied.map((e) => e.toLowerCase()))} lämnas tomt, eftersom det blir kvar hos dem.`
      : made;
  },
  combineRemove:
    "Lägg dem i papperskorgen: de är lika så när som på det som adderas, och inget hänvisar till dem",
  paidWhenMade: (label: string) =>
    `${label}: betalas när den skapas, så skapa den på dess egen sida.`,
  combineNotRemovable:
    "De kan läggas i papperskorgen bara när de är lika så när som på det som adderas, inget hänvisar till dem och du får ta bort dem.",
  combined: (from: string[], label: string, removed: boolean) => {
    const list = (items: string[]) =>
      items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} och ${items.at(-1)}`;
    return `${list(from)} slogs samman till en ny post av typen ${label.toLowerCase()}; de ${removed ? "lades i papperskorgen" : "blev kvar som de var"}.`;
  },
  splitIt: "Dela…",
  splitWhich: (plural: string) =>
    `Vilka poster av typen ${plural.toLowerCase()} går till den nya posten?`,
  splitPickOne: (label: string) => `Välj minst en post av typen ${label.toLowerCase()} att flytta.`,
  splitLeaveOne: (label: string) => `Lämna minst en post av typen ${label.toLowerCase()} kvar.`,
  splitMayNotChange: (plural: string) =>
    `Några av de valda posterna av typen ${plural.toLowerCase()} får du inte ändra, så inget delades.`,
  splitOriginalGone:
    "Posten den här delades från finns inte längre, så det finns inget att ångra till.",
  splitNotSplit: "Den här posten kom inte till genom en delning.",
  splitDone: (from: string) => `Delad från ${from}.`,
  splitStayed: (n: number) =>
    `${n} ${n === 1 ? "post har" : "poster har"} flyttats någon annanstans sedan och blir kvar där.`,
  mergedIntoTitle: (title: string) => `ihopslagen med ”${title}”`,
  mergeChoiceMissing: (field: string) => `${field} skiljer sig mellan dem: säg vems som blir kvar.`,
  mergeStayed: (n: number) =>
    `${n} ${n === 1 ? "sak har" : "saker har"} ändrats sedan sammanslagningen, eller får inte ändras av dig, och blir som de är.`,
  /** Appkortet (kit AppCard, docs/design/app-card.md), för administratörerna. */
  asksFirst: {
    question: (label: string, title?: string) => (title ? `${label} ”${title}”?` : `${label}?`),
    noRecipient:
      "Meddelandet skulle inte nå någon: posten har ingen adress att skicka till. Lägg till en först.",
    toldNobody: "Ingen får veta det: posten anger ingen att skicka meddelandet till.",
    close: "Stäng",
  },
  document: {
    print: "Skriv ut eller spara som PDF",
    open: "Skriv ut",
    from: "Från",
    to: "Till",
    refused: "Du får inte läsa allt i det här dokumentet, så det kan inte skrivas ut.",
    missing: (label: string) => `${label} har inget värde ännu, så dokumentet kan inte skrivas ut.`,
    settings: "Fyll i dina företagsuppgifter först",
    sendRefused: "Du får inte läsa allt i det här dokumentet, så det kan inte skickas.",
    sendSettings: "Fyll i dina företagsuppgifter innan dokumentet skickas.",
    views: "visningar av ett skickat dokument",
    sent: "Skickat",
    sentAt: (when: string) => `Skickat ${when}`,
    linkOpen: "länken öppen",
    linkEnded: "länken avslutad",
    withdraw: "Dra tillbaka länkar",
    withdrawAsk: "Avsluta alla länkar till dokumentet? Den som har en kan inte längre öppna det.",
  },
  card: {
    list: (items: string[], or = false) =>
      items.length < 2
        ? (items[0] ?? "")
        : `${items.slice(0, -1).join(", ")} ${or ? "eller" : "och"} ${items[items.length - 1]}`,
    quoted: (text: string) => `”${text}”`,
    makersWords: (quoted: string) => `${quoted} (skaparens ord)`,
    inLanguages: (languages: string) => `På ${languages}.`,
    appRules: (rules: string) => `Dess regler, med skaparens ord: ${rules}`,
    version: (hash: string, engine?: string) =>
      `Version ${hash}${engine ? `, av version ${engine} av dess generator` : ""}.`,
    written: "Skrivet ur appens definition med fasta regler. Inte redigerat för hand.",
    doesTitle: "Vad den gör",
    kinds: {
      string: "text",
      text: "lång text",
      markdown: "formaterad text",
      int: "ett heltal",
      decimal: "ett tal",
      money: "ett belopp",
      bool: "ja eller nej",
      date: "ett datum",
      datetime: "ett datum och en tid",
      email: "en e-postadress",
      phone: "ett telefonnummer",
      url: "en webbadress",
      picture: "en bild",
      pictures: "bilder",
      file: "ett dokument",
      files: "dokument",
    },
    choiceOf: (choices: string) => `ett val mellan ${choices}`,
    referenceTo: (model: string) => `en hänvisning till ${model}`,
    listOf: (model: string) => `en lista med ${model}`,
    computed: "beräknat",
    required: "obligatoriskt",
    unique: (scope: "owner" | "app") => `unikt ${scope === "owner" ? "per ägare" : "i hela appen"}`,
    byRules: (rules: string) => `enligt reglerna ${rules}`,
    uniqueTogether: (fields: string, scope: "owner" | "app") =>
      `${fields} unika tillsammans ${scope === "owner" ? "per ägare" : "i hela appen"}`,
    belongs: (field: string) => `Var och en hör till sin ${field}.`,
    trash: "Borttagna hamnar först i papperskorgen.",
    window:
      "Var och en kan ha en starttid och en sluttid för när besökare ser den; utanför den perioden syns den bara för dem som får ändra den.",
    rules: (rules: string) => `Regler, med skaparens ord: ${rules}`,
    pageKinds: {
      crud: "en lista",
      landing: "en startsida",
      sections: "en sida av delar",
      dashboard: "en översikt",
      settings: "inställningar",
      onboarding: "en första uppstart",
      users: "användarsidan",
      data: "en datasida",
      review: "en granskningssida",
      calendar: "en kalender",
      calculator: "en kalkylator",
      articles: "artiklar",
      custom: "en egen sida",
      legal: "integritetssidan",
      order: "en beställningssida",
    },
    ofModel: (model: string) => ` över ${model}`,
    at: (route: string) => `på ${route}`,
    pages: (pages: string) => `Sidor: ${pages}.`,
    customAction: (label: string) => `${label}: egen kod, beskriven nedan.`,
    copies: (one: string) => `kopierar: ${one}`,
    merges: (many: string) => `slår ihop ${many}`,
    splits: (one: string) => `delar: ${one}`,
    changes: (one: string, sets?: string) => `ändrar: ${one}${sets ? `, och sätter ${sets}` : ""}`,
    adding: (many: string) => `, och lägger till ${many}`,
    onlyWhile: (when: string) => `; bara medan ${when}`,
    peopleTitle: "Vad den lagrar om människor",
    byCode: "en kod som skickas med e-post",
    signIn: (ways: string, invitedOnly: boolean, domains: string) =>
      `Man loggar in med ${ways}. ${invitedOnly ? "Bara inbjudna och administratörerna kan logga in." : "Vem som helst kan skapa ett konto."}${domains ? ` Bara adresser på ${domains}.` : ""} Appen lagrar varje kontos adress, namn och roll.`,
    readAnyone: "vem som helst, inloggad eller inte",
    readSignedIn: "alla som loggar in",
    eachOwner: "varje posts ägare",
    noOne: "ingen",
    holds: (model: string, fields: string, readers: string, visitorsWhere?: string) =>
      `${model} innehåller ${fields}; läses av ${readers}${visitorsWhere ? `, och av besökare där ${visitorsWhere}` : ""}.`,
    uploads: (models: string) => `Bilder eller dokument lagras med ${models}.`,
    auditLog: (days: number, lines: number, access: number | null, annual: boolean) =>
      `Varje ändring skrivs i aktivitetsloggen i appens databas (vem, när, vilka fält). ${legalLogs(days, lines, access, annual)}`,
    sensitiveKinds: {
      "card-data": "ett betalkorts nummer, säkerhetskod eller giltighetstid",
      "secret-field": "ett lösenord, en nyckel eller en token",
      "identity-number": "ett personnummer eller passnummer",
      "special-category-data": "hälsodata eller annan särskilt skyddad personuppgift",
    },
    sensitive: (field: string, kind: string) =>
      `Fältet ${field} har ett namn som ser ut som ${kind}.`,
    accessTitle: "Vem som får se eller ändra vad",
    visitors: "Besökare",
    read: "läsa",
    add: "lägga till",
    change: "ändra",
    delete: "ta bort",
    own: "egna",
    where: (condition: string) => `där ${condition}`,
    orJoin: ", eller ",
    none: "inget",
    ownOnly: "bara egna",
    whileWhen: (condition: string) => `medan ${condition}`,
    opens: (pages: string) => `öppna ${pages}`,
    opensNone: "öppna ingen sida",
    runs: (actions: string) => `köra ${actions}`,
    approves: (models: string) => `godkänna filerna för ${models}`,
    oneRole: "En person har en roll.",
    api: (models: string, actions: string, assistantsDelete?: boolean) =>
      `API:et erbjuder ${models || "inga poster"}${actions ? ` och åtgärderna ${actions}` : ""}; en nyckel gör vad dess roll får.${assistantsDelete === undefined ? "" : ` Assistenter ansluter på /mcp med en nyckel och ${assistantsDelete ? "får ta bort vad nyckelns roll får" : "tar aldrig bort något"}.`}`,
    customRunsAs:
      "Egen kod körs med samma behörighet som personen som startar den; vad den gör beskrivs nedan bara utifrån det den deklarerar.",
    outsideTitle: "Vad den pratar med utanför appen",
    mailCodes: "E-post: inloggningskoder.",
    mail: (text: string) => `E-post: ${text}`,
    call: (to: string, text: string) => `Ett anrop till ${to}: ${text}`,
    sms: (text: string) =>
      `Ett sms: ${text}. Rubrikraden går via den sms-leverantör ägaren anger (SMS_PROVIDER), till dem som har bekräftat sitt nummer och slagit på det, eller till ett nummer på posten när någon som arbetar i appen gör något med den.`,
    push: (text: string) =>
      `En webbläsaravisering: ${text}. Rubrikraden och länken går krypterade via webbläsarens egen avisering (Googles, Apples, Mozillas eller Microsofts) till dem som har slagit på den.`,
    callsIn: (text: string) => `Inkommande anrop: ${text}`,
    payments: (on: string) =>
      `Betalningar för ${on}: görs på betaltjänstens sida (den ägaren väljer, PAYMENTS_SECRET_KEY) och registreras på dess signerade besked. Appen sparar beloppet, läget och betaltjänstens referens, aldrig kort- eller bankuppgifter.`,
    sentNone: "Bara texten skickas.",
    sentAction: "Det som åtgärden fick och det den gav tillbaka skickas.",
    sentFields: (fields: string) => `Fält som skickas: ${fields}.`,
    apiTalks: "API:et, för program med en nyckel.",
    analytics: (provider: string, cookies: boolean) =>
      `Besöksstatistik: ${provider}, ${cookies ? "med kakor, efter att besökaren godkänt i samtyckesraden" : "utan kakor"}.`,
    anyone: "vem som helst",
    ask: (whom: string, may: "read" | "change") =>
      `Fråga, assistenten i appen, är på för ${whom}, ${may === "change" ? "läser och ändrar det de får" : "läser bara"}. Dess modell är den som den som driver appen ställer in; det här kortet kan inte säga var den modellen körs.`,
    policy: (policy: "local-only" | "eu-only" | "best-available" | "custom") =>
      `För att bygga appen begär projektet ${
        policy === "local-only"
          ? "bara lokala modeller"
          : policy === "eu-only"
            ? "lokala modeller och modeller som körs inom EU"
            : policy === "custom"
              ? "leverantörer i kontextfilens lista, annars värdens lista eller bara lokala modeller om båda listorna saknas"
              : "den bästa tillgängliga modellen, oavsett var den körs"
      }. Värden kan ha strängare krav.`,
    customMayCall: "Egen kod och tillägg kan anropa tjänster som det här kortet inte ser.",
    builtTitle: "Vad som är genererat och vad som är eget",
    builtWith: (adapter?: string, database?: string) =>
      adapter
        ? `Byggd med ${adapter}${database ? ` på ${database}` : ""} (kontextfilen).`
        : "Byggd med den teknik som generatorn som skriver den använder; kontextfilen nämner ingen.",
    rewritten: "Genererad kod och kitkod skrivs om vid varje ändring.",
    customContract: (
      label: string,
      touches: { reads: string[]; writes: string[] } | undefined,
      examples: number,
    ) =>
      `Egen åtgärd ${label}: ${
        touches
          ? `ett kontrakt (läser ${touches.reads.join(", ") || "inget"}, skriver ${touches.writes.join(", ") || "inget"}): typkontrollen håller koden till det, och en ändring av något annat nekas när den körs; inte ett bevis för vad den gör`
          : "inget kontrakt, så den kan nå allt som personen som kör den får"
      }; ${examples ? `${examples === 1 ? "ett exempel testar" : `${examples} exempel testar`} den` : "inget exempel testar den"}.`,
    customPage: (page: string, component: string) => `Egen sida ${page} (${component}).`,
    customSection: (section: string, page: string, component: string) =>
      `Egen del ${section} på ${page} (${component}).`,
    customQuery: (name: string, returns: string) => `Egen fråga ${name}, som väljer ${returns}.`,
    customIncoming: (name: string) => `Egen kod tar emot anropet ${name}.`,
    plugins: (plugins: string) => `Tillägg: ${plugins}.`,
    dutiesTitle: "Vad den som driver den ansvarar för",
    dutyMail: "E-postserverns inställningar, eftersom appen skickar e-post.",
    dutySecret: (name: string) => `Hemligheten för det inkommande ${name}.`,
    dutyCall: (target: string) => `Adressen och hemligheten för ${target}.`,
    dutyAssistant: "Assistentens modellinställningar.",
    dutyKeys: "API-nycklarna, som en administratör skapar och återkallar.",
    dutyPrivacy: (hosting?: string) =>
      `Driftens uppgifter på integritetssidan${hosting ? `, som säger om driften, med driftens egna ord: ”${hosting}”` : ""}.`,
    noPrivacy: "Appen har ingen integritetssida fast den lagrar personuppgifter.",
    dutyBackups: (uploads: boolean) =>
      `Säkerhetskopior av databasen${uploads ? " och de uppladdade filerna" : ""}.`,
    dutyCustom:
      "Att den egna koden är rätt; den typkontrolleras och körs mot sina exempel, men inga regler skrivs för den.",
    notTitle: "Vad det här kortet inte är",
    not: "Det här kortet beskriver hur appen är definierad. Det är ingen säkerhetsgranskning eller juridisk rådgivning.",
    link: "Appkortet",
  },
} satisfies Words;
