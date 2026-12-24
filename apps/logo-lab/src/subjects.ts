// What a name and a description are about, and what that looks like: symbols, colours, a tone of
// lettering, and the treatments that mean something for it. English and Swedish words.

export type Tone =
  | "clean"
  | "soft"
  | "bold"
  | "classic"
  | "craft"
  | "script"
  | "loud"
  | "tech"
  | "elegant";
export type Treatment = "aflame" | "drip" | "waterline" | "speed" | "sunset" | "frost";

/** The ink of the lettering, the colour of the symbol, and a second colour beside it. */
export const PALETTES: Record<string, readonly [string, string, string]> = {
  ember: ["#2b1710", "#e4442b", "#ffb020"],
  ocean: ["#0f2a43", "#1273c4", "#23b5d3"],
  forest: ["#17352a", "#2e7d4f", "#a4c639"],
  reef: ["#12343b", "#1b8a8f", "#ff7a66"],
  berry: ["#3a1230", "#c2256b", "#ff9a5a"],
  coffee: ["#3a2218", "#9a5230", "#e8a55c"],
  sun: ["#3b2a14", "#e8730c", "#ffc833"],
  violet: ["#221a45", "#6246ea", "#ff8a5c"],
  signal: ["#14213d", "#2f5dff", "#ff5d3a"],
  night: ["#1b1f3b", "#4350af", "#f2b84b"],
  brick: ["#2a2320", "#b5482f", "#e8b04a"],
  candy: ["#4a1942", "#e0468f", "#ffc145"],
  mint: ["#10302b", "#0e9f7e", "#ffc857"],
  mono: ["#171717", "#171717", "#e4442b"],
  slate: ["#1e2a35", "#46637f", "#e9a23b"],
};

export interface Subject {
  id: string;
  words: string[];
  symbols: string[];
  palettes: string[];
  tones: Tone[];
  treatments: Treatment[];
}

/** id | words | symbols | palettes | tones | treatments; the first symbol is the plainest one. */
const TABLE = `
yoga | yoga pilates meditation mindfulness zen lotus retreat | flower-lotus sun moon | reef berry forest | elegant soft clean |
water | stillwater water lake river sea ocean wave tide aqua vatten sjö hav våg quay bay harbour harbor lighthouse fyr marina hamn boat båt sail segel ferry färja fishing fiske | drop sailboat anchor-simple whale fish-simple lighthouse | ocean reef | clean bold classic | waterline
swim | swim swimming pool sim simning badhus surf surfing | whale drop swimming-pool | ocean reef | soft bold | waterline
fire | fire ember flame grill bbq barbecue smokehouse burn hot blaze torch eld grillen glöd hett rök | flameplain fire flame campfire | ember | bold loud classic | aflame
spice | chili chilli pepper spicy taco mexican thai curry wok | pepper flameplain bowl-steam | ember | loud bold | aflame
forge | forge smith blacksmith smithy smed smedja metal weld welding steel stål | hammer flameplain | ember brick | bold craft | aflame
barber | barber barbershop hair haircut salon cuts frisör frisersalong hår clippers | scissors barberpole | brick mono night | classic craft bold |
beauty | beauty nails spa skin cosmetics makeup lashes skönhet naglar hud | flower sparkle flower-tulip | berry candy | elegant classic script |
food | food restaurant kitchen dinner menu meal bistro diner mat restaurang kök krog lunch catering | fork-knife chef-hat cooking-pot bowl-steam | brick ember forest | classic craft script |
truck | kiosk kiosken street-food truck foodtruck snack korv burger hamburger burgare fries | hamburger storefront van | sun ember candy | loud bold script |
pizza | pizza pizzeria pasta italian italiano trattoria | pizza | ember brick | script loud |
coffee | coffee café cafe espresso barista roastery latte kaffe kafé fika rosteri | coffee-bean coffee | coffee | craft script soft |
bakery | bakery baker bread bake sourdough pastry bageri bröd bagare bullar | bread grains cookie | coffee sun | script classic soft |
sweets | cake cupcake dessert sweets candy chocolate cookie tårta godis choklad kakor | cake cookie ice-cream | candy coffee | script loud soft | drip
icecream | icecream gelato glassbar mjukglass popsicle | ice-cream popsicle | candy | loud soft script | drip
honey | honey bee beekeeper apiary honung bi | drop flower | sun | soft craft | drip
bar | bar pub beer brewery ale tap taproom öl bryggeri | beer-stein beer-bottle | sun brick | craft loud bold |
wine | wine vineyard cellar cocktail vin vingård | wine martini orange | berry | elegant classic script |
fish | seafood sushi fishmonger oyster shrimp skaldjur fiskaffär fisk | fish-simple fish shrimp | ocean reef | craft bold |
fruit | fruit juice orange smoothie citrus berry berries frukt bär apelsin | orange cherries avocado | sun candy | soft loud | drip
plants | garden plant plants florist flower flowers gardening botanical nursery trädgård växt blommor blomma odling allotment | plant leafplain flower-tulip potted-plant flower | forest mint | soft classic craft |
forest | forest tree wood woods timber lumber alder oak pine birch skog träd park | tree-evergreen tree leafplain | forest | craft classic bold |
eco | eco green sustainable recycling climate organic miljö återvinning hållbar ekologisk | leafplain plant globe-hemisphere-west | forest mint | clean soft |
farm | farm farmer farmers harvest dairy cow barn gård bonde lantbruk mjölk | cow carrot hen grains tree | forest brick | craft classic |
egg | hen hens egg eggs chicken poultry höns ägg kyckling | hen egg | sun brick | soft craft |
fox | fox foxglove räv | fox | ember brick | bold craft soft |
owl | owl night uggla | owl moon | night coffee | soft craft |
bear | bear björn teddy | bear | coffee brick | bold soft craft |
swan | swan svan | swan | night ocean | elegant classic |
whale | whale val | whale | ocean | soft bold | waterline
cat | cat cats kitten katt katter | catsit cat | night brick | soft loud |
dog | dog dogs puppy kennel hund hundar valp | dog bone paw-print | reef coffee | soft loud |
pets | pet pets paw paws grooming vet veterinary veterinarian animal animals husdjur djur veterinär | paw-print catsit dog rabbit | reef violet | soft |
bird | bird birds nest feather fågel sparrow finch wren | bird feather | reef ocean | classic soft |
horse | horse horses stable riding equestrian häst stall ridning | horse | brick forest | classic craft |
child | child children kids toys baby preschool barn förskola leksaker | baby balloon puzzle-piece bear | candy reef sun | loud soft |
music | music band choir concert guitar piano song musik kör konsert gitarr | music-notes guitar vinyl-record music-note | violet berry night | loud bold tech |
podcast | podcast radio recording | microphone headphones broadcast | violet ember | bold tech |
film | film movie cinema video bio theatre theater teater | film-slate mask-happy ticket | night berry | bold classic |
photo | photo photography photographer camera foto fotograf | camera eye | mono violet | clean elegant |
art | art artist gallery paint painting konst galleri ateljé craft crafts creative | palette paint-brush | violet candy | soft loud |
painter | painter painters decorator målare måleri | paint-roller paint-brush paint-bucket | reef sun ocean | bold craft clean | drip
build | builder building joinery carpenter carpentry construction roofing bygg snickare snickeri byggare renovation | hammer house ruler wrench | brick slate forest | bold craft clean |
repair | repair fix handyman workshop tool tools maintenance plumber plumbing reparation verkstad verktyg rörmokare | wrench screwdriver gear | slate brick signal | bold craft tech |
electric | electric electrician energy power solar battery charging el elektriker energi | lightning lightbulb plug | sun signal | bold tech | speed
cleaning | cleaning cleaner laundry wash städ städning tvätt | sparkle broom drop washing-machine | mint ocean | clean soft |
home | home house property rental housing apartment realestate landlord hem hus bostad lägenhet fastighet | house key door | reef slate | clean classic |
furniture | furniture interior design decor lamp möbler inredning | armchair lamp | brick slate | elegant clean |
hotel | hotel hostel inn lodge cabin stay guesthouse hotell stuga vandrarhem | bed key moon | night brick | elegant classic |
camping | camping camp tent hike hiking outdoor outdoors trail mountain fjäll tält vandring äventyr adventure scout | tent mountains tree-evergreen compass | forest sun | craft bold | sunset
travel | travel trip holiday vacation tour tours beach island coast resa resor semester strand | compass tree-palm sailboat airplane sun | sun reef | bold script loud | sunset
winter | winter snow ice ski skiing arctic frost vinter snö is skidor | snowflake mountains | ocean | bold clean | frost
sport | sport sports club league match förening lag träning idrott | trophy medal star | signal ember | bold loud | speed
football | football soccer fotboll | soccer-ball | forest signal | bold loud | speed
basket | basketball basket | basketball | ember | bold loud | speed
racket | tennis padel badminton squash | tennis-ball | mint signal | bold clean | speed
gym | gym fitness workout strength crossfit styrka | barbell heartbeat lightning | mono ember signal | bold tech | speed
running | run running runner race marathon löpning lopp | person-simple-run lightning sneaker | signal ember | bold tech | speed
bike | bike bicycle cycle cycling cykel cyklar | bicycle gear | mint signal | bold clean | speed
car | car cars auto garage vehicle motor bil bilar däck driving körskola | car car-profile gear | signal slate | bold tech | speed
delivery | delivery courier parcel shipping logistics transport freight bud leverans frakt | package truck van | signal sun | bold clean | speed
health | health clinic doctor medical care hälsa klinik läkare vård physio therapy | heartbeat first-aid heart stethoscope | reef signal | clean soft |
dental | dental dentist teeth tooth tandläkare tand | tooth | reef ocean | clean soft |
community | charity volunteer community care neighbour neighbor neighborhood support help hjälp granne | hand-heart handshake heart users-three | reef berry | soft clean |
school | school learning course courses lesson education academy tutor university skola kurs utbildning lektion | graduation-cap book-open pencil | signal night | clean soft classic |
books | book books library reading bookshop bok böcker bibliotek läsning | book-open books owl | brick night | classic craft |
writing | writing writer blog journal magazine story news tidning skriva | pen-nib pencil feather | mono night | classic elegant |
law | law lawyer legal attorney court jurist advokat juridik | scales | slate night | classic elegant |
money | accounting bank finance budget money bookkeeping tax payment payments bokföring ekonomi pengar skatt redovisning | coins piggy-bank chart-bar | forest slate signal | clean classic |
invoice | invoice invoicing invoices invoicely billing receipt faktura fakturor kvitto | receipt coin | mint signal | clean tech |
crm | crm sales customer customers client clients lead leads kunder försäljning | handshake users-three chats | signal violet | clean tech |
shop | shop store market marketplace torget torg second-hand sell buy butik handel loppis marknad boutique | tag shopping-bag storefront basket | berry sun violet | bold clean soft |
clothes | clothes clothing fashion wear tailor sewing yarn knitting kläder mode skräddare garn stickning | coat-hanger yarn t-shirt | berry mono | elegant clean classic |
jewel | jewelry jewellery jewel gold ring diamond smycken guld | diamond crown sparkle | night berry | elegant classic |
events | event events festival party wedding ticket tickets fest bröllop evenemang biljett | confetti ticket star balloon | candy violet | loud script bold |
booking | booking bookings appointment appointments schedule calendar bokning tid kalender | calendar clock check-circle | signal reef | clean |
tasks | task tasks todo project projects plan planner planning release uppgift projekt planering | check-circle kanban list-checks target | violet signal | clean tech |
collection | collection collections archive records inventory samling arkiv | stack cards cube | slate violet | clean classic |
chat | chat message messages mail inbox helpdesk meddelande | chat-circle chats envelope headset | signal violet | soft clean |
status | status uptime monitoring monitor incident alert drift | heartbeat bell broadcast | mint signal | tech clean |
data | data analytics dashboard report reports statistics insight statistik rapport | chart-bar chart-pie | signal violet | tech clean |
software | software code developer api app cloud server data-base ai robot kod utvecklare | code terminal cpu cloud robot | violet signal mono | tech |
games | game games gaming arcade chess spel | game-controller dice-five puzzle-piece | violet candy | loud tech |
space | space rocket startup launch star planet rymd raket | rocket star | night violet | tech bold |
security | security lock guard safe alarm säkerhet lås larm | shield-check lock key | slate signal | bold tech |
weather | weather sun sunny fairweather summer sol sommar väder | sun cloud rainbow | sun ocean | soft bold | sunset
north | north northern northshore northbay northwind nordic arctic norr nord norra | compass mountains wind star-four | ocean slate | clean bold classic |
crown | king queen royal crown kung drottning | crown | night berry | classic loud |
`;

const known = (text: string | undefined) => (text ?? "").trim().split(/\s+/).filter(Boolean);
export const SUBJECTS: Subject[] = TABLE.trim()
  .split("\n")
  .map((line) => {
    const [id, words, symbols, palettes, tones, treatments] = line.split("|");
    return {
      id: (id as string).trim(),
      words: known(words),
      symbols: known(symbols),
      palettes: known(palettes),
      tones: known(tones) as Tone[],
      treatments: known(treatments) as Treatment[],
    };
  });

const fold = (text: string) => text.toLowerCase().normalize("NFC");
const tokens = (text: string) => fold(text).match(/[\p{L}\p{N}]+/gu) ?? [];
const stem = (w: string) => (w.length > 4 ? w.replace(/(ies|es|s)$/, "") : w);

/** How well a text's word says a subject's word: whole, or as a part of a compound ("kaffebaren"). */
function says(token: string, word: string): number {
  const [t, w] = [stem(token), stem(word)];
  if (t === w) return 1;
  if (w.length >= 4 && t.length > w.length && (t.startsWith(w) || t.endsWith(w))) return 0.8;
  return 0;
}

/** What an app does, or where it is, rather than what it is about: another subject goes first. */
const VAGUE = new Set([
  "booking",
  "shop",
  "tasks",
  "status",
  "data",
  "community",
  "north",
  "collection",
  "chat",
  "repair",
]);

export interface Match {
  subject: Subject;
  score: number;
  word: string;
}
/** The subjects the name and the description say, the best first. A word of the name says more. */
export function subjectsOf(name: string, description = ""): Match[] {
  const said: [string, number, string][] = [
    ...tokens(name).map((t): [string, number, string] => [t, 3, "name"]),
    // The first words of a description say what the thing is.
    ...tokens(description).map((t, i): [string, number, string] => [t, i < 12 ? 1.5 : 0.7, "text"]),
  ];
  return SUBJECTS.map((subject) => {
    let score = 0;
    let best = { v: 0, word: "" };
    const counted = new Set<string>();
    for (const [t, weight, where] of said) {
      if (counted.has(where + stem(t))) continue;
      const how = Math.max(0, ...subject.words.map((w) => says(t, w)));
      if (how) counted.add(where + stem(t));
      if (how * weight > best.v) best = { v: how * weight, word: t };
      score += how * weight;
    }
    return { subject, score: score * (VAGUE.has(subject.id) ? 0.4 : 1), word: best.word };
  })
    .filter((m) => m.score >= 0.4)
    .sort((a, b) => b.score - a.score || (a.subject.id < b.subject.id ? -1 : 1));
}

export const FONTS: Record<Tone, string[]> = {
  clean: ["outfit", "poppins", "urbanist", "sora", "jost", "league-spartan"],
  soft: ["fredoka", "baloo-2", "rubik", "comfortaa", "lilita-one"],
  bold: ["archivo-black", "unbounded", "league-spartan", "anton", "oswald"],
  classic: ["fraunces", "playfair-display", "young-serif", "dm-serif-display", "abril-fatface"],
  craft: ["zilla-slab", "alfa-slab-one", "bree-serif", "young-serif"],
  script: ["pacifico", "lobster", "kaushan-script"],
  loud: ["titan-one", "luckiest-guy", "bowlby-one", "bungee", "lilita-one"],
  tech: ["space-grotesk", "sora", "orbitron", "righteous"],
  elegant: ["marcellus", "cinzel", "josefin-sans", "playfair-display"],
};
