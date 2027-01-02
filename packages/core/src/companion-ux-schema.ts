import { strings, text } from "./companion-schema-fields.js";
import { DRAWING_NAME } from "./drawing.js";
import { CARDS_LOOKS, HEADER_MATERIALS } from "./look-plugins.js";
import type { JsonSchema } from "./section.js";
import { FONTS } from "./theme.js";
import { fieldLookSchema } from "./ux/field-look.js";
import { READ_OPENS, READ_SECONDS, READ_TURNS } from "./ux/read.js";
import {
  CONTROLS,
  HEADER_LOOKS,
  ICONS,
  RECORD_GRID_COLUMNS,
  SECTION_LOOKS,
  THEME_AREAS,
  THEME_PRESETS,
  TONES,
  UX_VERSION,
} from "./ux.js";
import { MENU_PLACEMENTS, MENU_TONES, UX_CAPABILITIES } from "./ux-capabilities.js";

/** How an option's description starts what it says of a key left out, when a theme may set it. */
const UNSAID = "Unsaid, the theme's, else";

/** The menu's placement and background, for the app or a page (T4299). */
const menuSchema = (where: string): JsonSchema => ({
  type: "object",
  additionalProperties: false,
  description: `The menu of ${where}: where its links sit and its background. Unsaid, it follows the app, then the theme.`,
  properties: {
    placement: {
      enum: [...MENU_PLACEMENTS],
      description:
        "auto (the context's own, whatever the app or theme says), top (a bar across the top), side (a sidebar) or none (the links are not drawn; the bar or sidebar and the account stay). Side is refused for a page in the public site's frame.",
    },
    tone: {
      enum: [...MENU_TONES],
      description:
        "match (as the header), plain (the page's surface), soft (a tint of it) or contrast (inverse).",
    },
  },
});

// What each free-text look option names.
const TEXT_LOOKS: Record<string, string> = {
  figure:
    "The unit after a ledger's or dates' number, such as min, or false to hide the figure. Money keeps its currency; dates show a number only with its unit.",
  by: "The date field that places each record under its day in a week layout, or shows it at in a dates layout; unsaid, the model's first date field.",
  line: "A field shown under each record's title, a second line (text, a number, an amount, an address, a choice, or a date with its label); two or three short ones on one line: [price, place]; or two dates or date-times, a start and an end: [startsAt, endsAt]; unsaid, none.",
  highlight: "The name of the plan drawn forward.",
  sort: "The order of the section's records: a stored field of its model, or \"-field\" for the largest or latest first; unsaid, their list page's. Not with a week or dates, which go by their date.",
};

const look = Object.fromEntries(
  Object.entries(SECTION_LOOKS).map(([kind, options]) => [
    kind,
    {
      type: "object",
      additionalProperties: false,
      properties: Object.fromEntries(
        Object.entries(options ?? {}).map(([option, values]) => [
          option,
          values === "text" || values === "unit" || values === "sort"
            ? {
                ...(values === "unit"
                  ? { anyOf: [{ type: "string" }, { enum: [false] }] }
                  : { type: "string" }),
                description: TEXT_LOOKS[option] ?? "A name the look refers to.",
              }
            : values === "drawing"
              ? {
                  type: "string",
                  pattern: DRAWING_NAME.source,
                  description:
                    "One of the project's drawings (drawings/<name>.yml), which lays out the records and draws around them. Where it does not fit what is shown, the section is as its other keys say. Unsaid, none.",
                }
              : values === "fields"
                ? {
                    anyOf: [
                      { type: "string" },
                      { type: "array", items: { type: "string" }, minItems: 2, maxItems: 3 },
                    ],
                    description: TEXT_LOOKS[option] ?? "Fields of the section's model.",
                  }
                : values === "page"
                  ? {
                      type: "string",
                      description:
                        "A stage hero's list page, drawn with its first six records; unsaid, the first list page in the navigation.",
                    }
                  : values === "models"
                    ? {
                        type: "array",
                        items: { type: "string" },
                        description:
                          "Models whose records are counted in a row of figures under the hero's text (on a public page, ones visitors may read).",
                      }
                    : {
                        ...(option === "field"
                          ? fieldLookSchema("A field look by name or as a map.")
                          : { enum: [...values] }),
                        description:
                          kind === "records" && option === "columns"
                            ? `One of ${values.join(", ")}, side by side on a wide screen; a list has none. ${UNSAID} ${values[0]} for cards and ${RECORD_GRID_COLUMNS} for a grid.`
                            : kind === "faq" && option === "columns"
                              ? `One of ${values.join(", ")}, for the list layout; four have a thin rule between them. ${UNSAID} 1.`
                              : kind === "faq" && option === "layout"
                                ? `accordion: an answer opens on a click; list: every answer under its question; rows: every answer beside its question. ${UNSAID} the section's own.`
                                : kind === "callToAction" && option === "layout"
                                  ? `What stands beside the words on a wide screen, under them on a phone. standard: nothing; picture: the section's picture, which otherwise lies behind them; contact: the button with the site's contact details under it. Without a picture or details, as standard. ${UNSAID} the section's own.`
                                  : kind === "records" && option === "image"
                                    ? `Where the picture the content file gives the section stands: beside the records, right or left (under them on a phone), or behind them, under a dark veil. ${UNSAID} right.`
                                    : kind === "hero" && option === "overlay"
                                      ? "A cover or photo hero's wash: brand, dark or paper (the page's own background under its own text color); unsaid, the layout's own."
                                      : kind === "hero" && option === "height"
                                        ? "auto: only as tall as its content; full: the window's height under the header; unsaid, the layout's own."
                                        : kind === "hero" && option === "phoneFocal"
                                          ? "On a phone, the point kept in view of a picture across the hero (cover, photo, centered or tiles); unsaid, focal's."
                                          : kind === "hero" && option === "eyebrow"
                                            ? "A line over the title from the page's contact section: address (its city) or hours (the first line of its hours)."
                                            : option === "heading"
                                              ? "aside: from a wide screen, the section's title and lead stand in a column at the start with the content beside them; above (unsaid): over the content, as on a phone always."
                                              : option === "band"
                                                ? `The section across the width on a surface of the theme: ${values.join(", ")}. ${UNSAID} an open section (none), or the muted band a banded theme gives every second section.`
                                                : option === "edge"
                                                  ? "The lower edge of a band where it meets the next section. Unsaid, straight."
                                                  : option === "measure"
                                                    ? `The width of the body text: reading (66ch) or wide (80ch). ${UNSAID} the section's own width, as before.`
                                                    : option === "field"
                                                      ? "A field look by name or as a map. Unsaid, the page's, the app's or the theme's."
                                                      : option === "cards"
                                                        ? "A cards look by name, or none. Unsaid, the page's, the app's or the theme's."
                                                        : option === "mark" || kind === "footer"
                                                          ? `One of ${values.join(", ")}; unsaid, ${values[0]}.`
                                                          : `One of ${values.join(", ")}. ${UNSAID} the section's own.`,
                      },
        ]),
      ),
    } satisfies JsonSchema,
  ]),
);

/** What `record.read` and `table.read` say alike, for one screen named `one`. */
const readingView = (one: string, stays: string, button: string) => ({
  text: {
    anyOf: [{ type: "string" }, { enum: [false] }],
    description: `The ${one}s' text field, or false for no text; unsaid, their one text or markdown field.`,
  },
  picture: {
    anyOf: [{ type: "string" }, { enum: [false] }],
    description: `The ${one}s' picture field, or false for no picture; unsaid, their one picture field.`,
  },
  sound: {
    anyOf: [{ type: "string" }, { enum: [false] }],
    description: `The ${one}s' sound field, or false for no sound; unsaid, their one sound field.`,
  },
  turn: {
    enum: [...READ_TURNS],
    description: `hand (the default); timed: the view also offers Play, and the ${one}s then turn by themselves; or sound: after Play a ${one} turns when its sound has ended.`,
  },
  seconds: {
    type: "integer",
    minimum: READ_SECONDS.min,
    maximum: READ_SECONDS.max,
    description: `How long a ${one} stays with turn: timed, until the reader picks another pace; 20 unsaid.`,
  },
  opens: {
    enum: [...READ_OPENS],
    description: `button (the default): a Read button in the ${button}; page: the page opens in the view for whoever may not ${stays}.`,
  },
  fade: {
    type: "boolean",
    description:
      "Whether the view offers to go dark when nobody has touched it for a while; false unsaid.",
  },
  awake: {
    type: "boolean",
    description: "Whether the screen is kept on while someone reads; true unsaid.",
  },
});

export const UX_SCHEMA: JsonSchema = {
  $schema: "http://json-schema.org/draft-07/schema#",
  $id: `https://docs.smithable.ai/schema/smithable-ux-${UX_VERSION}.json`,
  title: "smithable.ux.yml",
  description: "How the app looks: the theme, icons, columns, forms and the sections' looks.",
  type: "object",
  required: ["smithableUx"],
  additionalProperties: false,
  properties: {
    smithableUx: {
      description: "The file format version.",
      enum: [Number(UX_VERSION), UX_VERSION],
    },
    theme: {
      type: "object",
      description:
        "The app's theme: a preset, the owner's colours and font, the density and the motion.",
      additionalProperties: false,
      properties: {
        preset: {
          type: "string",
          description: `A built-in theme (${THEME_PRESETS.join(", ")}) or one of the project's own (themes/<name>.yml).`,
        },
        brand: {
          type: "object",
          description: "The owner's own colours and font, over the preset.",
          additionalProperties: false,
          properties: {
            primary: text("The main colour, as #rrggbb."),
            background: text("A background colour, as #rrggbb: a wash of its hue in both modes."),
            font: { enum: [...FONTS], description: `The font: ${FONTS.join(", ")}.` },
          },
        },
        density: {
          enum: ["comfortable", "standard", "compact"],
          description: "How much space the lists and forms take.",
        },
        motion: {
          enum: ["none", "subtle", "lively"],
          description:
            "How much moves: none, subtle (a field's rays sway, nothing enters on scroll) or lively (which adds the entrances on scroll). Subtle is the default unless the preset sets its own (playful uses lively).",
        },
        area: {
          enum: [...THEME_AREAS],
          description:
            "What kind of app it is, for the two looks Studio suggests first; it changes no look by itself.",
        },
      },
    },
    pages: {
      type: "object",
      description: "Each page's look, by the page's name.",
      additionalProperties: {
        type: "object",
        additionalProperties: false,
        properties: {
          icon: { enum: [...ICONS], description: "The page's icon in the navigation." },
          table: {
            type: "object",
            description:
              "A list page's table: its columns, their order, the default sort and the view.",
            additionalProperties: false,
            properties: {
              columns: strings("The fields shown as columns, in order."),
              totals: strings(
                "Number and amount fields summed in a last row, with the count, over every record the viewer may see that fits the filters.",
              ),
              below: {
                type: "object",
                description:
                  "A field shown under another in its column, e.g. { email: phone }: the phone number under the email.",
                additionalProperties: { type: "string" },
              },
              sort: text(
                'The field the list is sorted by, with "-" in front for the highest first, e.g. -createdAt.',
              ),
              view: {
                enum: ["table", "cards"],
                description: "On a wide screen: a table, or cards (a phone shows cards anyway).",
              },
              text: {
                anyOf: [{ type: "string" }, { enum: [false] }],
                description:
                  "The long text each card says under its title, or false for no text. Unsaid, the model's first required long text. For a table too: a phone shows it as cards.",
              },
              cover: text(
                "The picture field on top of each card. Unsaid, the model's first picture field. Cards only.",
              ),
              open: {
                enum: ["picture"],
                description:
                  "picture: a card's picture opens whole and steps through the records shown; the cards are two across, their pictures bigger. Cards only, on a model with a picture field.",
              },
              mark: {
                enum: UX_CAPABILITIES.mark.values,
                description:
                  "A round mark before each record's title: its initials on a colour of their own, or the model's first picture.",
              },
              phone: {
                type: "object",
                additionalProperties: false,
                description: "Presentation overrides for a list's narrow cards.",
                properties: {
                  fields: strings(
                    "The fields shown under the title, in order. An empty list shows the title alone.",
                  ),
                  mark: {
                    enum: UX_CAPABILITIES.mark.values,
                    description: "The record mark on narrow cards. Unsaid, use the list's mark.",
                  },
                },
              },
              read: {
                description:
                  "The list's records read one after another, a picture, a text or both filling the window, in the list's own order and filters: true, or { picture: picture, text: caption, turn: timed }.",
                anyOf: [
                  { enum: [true] },
                  {
                    type: "object",
                    additionalProperties: false,
                    properties: readingView("record", "add to the list", "list's head"),
                  },
                ],
              },
              actions: {
                enum: ["below", "menu"],
                description: `Each row's actions as buttons (below) or in a … menu at the row's end (menu). ${UNSAID} below.`,
              },
            },
          },
          filters: {
            type: "object",
            description:
              "A list page's filters: shown, the ones shown when the list is first reached; the rest wait behind the filter icon.",
            additionalProperties: false,
            properties: {
              shown: strings(
                "The filters shown at once, from the page's filters in smithable.yml.",
              ),
              look: {
                enum: ["default", "chips"],
                description:
                  "How the filters show: default (chips up to eight values, a list to pick from above) or chips (every choice and reference as a row of chips, with a referenced record's picture).",
              },
              pick: {
                type: "object",
                description:
                  "How a filter on a reference is picked, by its name: list (every related record as a choice) or search (found as you type); unsaid, a search from 200 related records.",
                additionalProperties: { enum: ["list", "search"] },
              },
            },
          },
          record: {
            type: "object",
            description:
              "The record page: how its lists of related records are shown, and its title row.",
            additionalProperties: false,
            properties: {
              summary: {
                type: "object",
                additionalProperties: false,
                description:
                  "Omitted slots are automatic; [] shows none; names select existing fields.",
                properties: {
                  status: {
                    description:
                      "One choice field for status; omitted uses automatic selection, [] shows none.",
                    type: "array",
                    maxItems: 1,
                    uniqueItems: true,
                    items: { type: "string" },
                  },
                  amount: {
                    description:
                      "One money field or formula for the amount; omitted uses automatic selection, [] shows none.",
                    type: "array",
                    maxItems: 1,
                    uniqueItems: true,
                    items: { type: "string" },
                  },
                  dates: {
                    description:
                      "Up to two date/date-time fields in authored order; omitted uses automatic selection, [] shows none.",
                    type: "array",
                    maxItems: 2,
                    uniqueItems: true,
                    items: { type: "string" },
                  },
                },
              },
              lists: {
                type: "object",
                description:
                  "By list field: table (the default), thread, a conversation with a reply box, e.g. { messages: thread }, or inline, rows edited in place, e.g. { lines: inline }.",
                additionalProperties: { enum: ["table", "thread", "inline"] },
              },
              pictures: {
                enum: ["aside", "top", "none"],
                description:
                  "aside: the record's pictures large beside its fields; top: across the top, a strip of thumbnails switching them; none (the default): among the fields.",
              },
              header: {
                enum: ["summary", "none"],
                description:
                  "summary: the title row carries the record's status, its amount and its key dates; none (the default).",
              },
              first: {
                enum: ["form", "thread"],
                description: `What the page shows first: form, or thread, the lists shown as conversations before the form. ${UNSAID} form.`,
              },
              read: {
                description:
                  "The record's parts read one at a time, a picture, a text or both filling the window: the list whose records are the parts, e.g. steps, or { parts: steps, order: place, turn: timed }.",
                anyOf: [
                  { type: "string" },
                  {
                    type: "object",
                    additionalProperties: false,
                    required: ["parts"],
                    properties: {
                      parts: {
                        type: "string",
                        description:
                          "A list field of the page's model, or its pictures field: each picture is a part.",
                      },
                      order: {
                        type: "string",
                        description:
                          "The parts' number, date or date-time field that orders them, - before it for the largest or latest first; unsaid, the order they were added in.",
                      },
                      ...readingView("part", "change the record", "title row"),
                    },
                  },
                ],
              },
              subtitle: {
                type: "string",
                description:
                  "The line under a record's name on cards and in pickers: a field, a reference or a field one reference away (instructor.name).",
              },
              detail: {
                type: "array",
                items: { type: "string" },
                description: "Smaller parts after the subtitle, e.g. [classType.level, capacity].",
              },
            },
          },
          form: {
            type: "object",
            description: "The page's form: the fields' order, sections, columns and controls.",
            additionalProperties: false,
            properties: {
              fieldOrder: strings("The fields in the order the form shows them."),
              sections: {
                type: "array",
                description:
                  "Groups of fields with headings: - { name: contact, fields: [email, phone] }; the heading's text is in smithable.content.yml.",
                items: {
                  type: "object",
                  additionalProperties: false,
                  required: ["name", "fields"],
                  properties: {
                    name: {
                      type: "string",
                      description: "The group's name; its heading is in smithable.content.yml.",
                    },
                    fields: strings("The fields under the heading."),
                  },
                },
              },
              columns: {
                enum: [1, 2],
                description:
                  "2 puts short fields two abreast; long texts and pictures stay full width.",
              },
              aside: {
                enum: ["summary", "none"],
                description:
                  "summary: a panel beside the form with the record's status, its amount and its key dates (under the form on a phone); none (the default).",
              },
              control: {
                type: "object",
                description: `How a field is entered: ${CONTROLS.join(", ")}; input is the default for its kind.`,
                additionalProperties: { enum: [...CONTROLS] },
              },
              results: {
                enum: ["beside", "below"],
                description:
                  "A calculator page: the results beside the inputs (the default) or below them.",
              },
            },
          },
          calendar: {
            type: "object",
            description: "A calendar page's blocks: their colour, and the places left on each.",
            additionalProperties: false,
            properties: {
              view: {
                enum: ["week", "agenda", "days"],
                description: `week: the week's grid, its hours fitted to the records; agenda: the coming four weeks as one list by day; days: the coming seven days side by side, each a list. ${UNSAID} week.`,
              },
              filters: {
                type: "array",
                items: { enum: ["timeOfDay"] },
                description:
                  "The calendar's own filters: timeOfDay, morning before 12, afternoon 12 to 17, evening from 17, by the start hour.",
              },
              colorBy: {
                type: "string",
                description:
                  "A choice field (its values' tones), a reference (each record its own colour), or a choice one reference away, e.g. classType.level.",
              },
              capacity: {
                type: "object",
                description: "The places left of the places there are, from two number fields.",
                additionalProperties: false,
                required: ["left", "of"],
                properties: {
                  left: {
                    type: "string",
                    description: "The number field of places left, e.g. placesLeft.",
                  },
                  of: {
                    type: "string",
                    description: "The number field of places there are, e.g. capacity.",
                  },
                  look: {
                    enum: ["number", "pips", "bar"],
                    description:
                      "number (4 of 12 left, the default), pips (a dot a place, up to 20) or bar.",
                  },
                },
              },
            },
          },
          menu: menuSchema("this page"),
          frame: {
            enum: ["site", "app", "none"],
            description:
              "The frame the page shows in: site (the public frame with the top menu), app (the workspace with the side menu) or none (the page alone). Without it, the page kind's own.",
          },
          width: {
            enum: ["contained", "wide", "full"],
            description: `A landing page's width: contained (72rem), wide (80rem) or full (edge to edge, the page's gutter kept). ${UNSAID} contained.`,
          },
          field: fieldLookSchema(
            "A landing page's field, for each of its sections that takes one (a plain hero, a mediaText on an inverse band, a call to action under no band). A section's own field wins.",
          ),
          cards: {
            enum: [...CARDS_LOOKS],
            description:
              "A landing page's cards, for each of its sections that draws cards (a stage hero, features, records, testimonials, pricing, contact): a cards look by name, or none (the theme's card, opaque). A section's own wins.",
          },
          sections: {
            type: "object",
            description:
              "A landing page's sections' looks, by section name: a hero's layout, a feature list's columns.",
            // Not a oneOf: a look several section kinds take (a band, columns) fits several of these.
            additionalProperties: { anyOf: Object.values(look) },
          },
          header: {
            type: "object",
            description:
              "A landing page's header's look: its position, sticky (kept at the top as the page scrolls) or scrolling (away with the page); over the hero or not; compact on scroll or not; and its look, its own surface (none) or a bar of glass across the top (translucent, not with position scrolling) or inset from the edges (floating-glass, not with compact scroll).",
            additionalProperties: false,
            properties: Object.fromEntries(
              Object.entries(HEADER_LOOKS).map(([option, values]) => [
                option,
                {
                  enum: [...values],
                  description:
                    option === "compact"
                      ? `One of ${values.join(", ")}; unsaid, none.`
                      : option === "look"
                        ? `One of ${values.join(", ")}. Unsaid, the app's or the theme's, else none.`
                        : `One of ${values.join(", ")}. ${UNSAID} ${values[0]}.`,
                },
              ]),
            ),
          },
          theme: {
            type: "object",
            description:
              "A landing page's own theme, over the app's: { preset: playful }, with brand, density and motion as the app's theme takes them.",
            additionalProperties: false,
            properties: {
              preset: text("A built-in theme or one of the project's."),
              brand: { type: "object", description: "The colours and font, as the app's brand." },
              density: {
                enum: ["comfortable", "standard", "compact"],
                description: "The page's density.",
              },
              motion: { enum: ["none", "subtle", "lively"], description: "The page's motion." },
            },
          },
        },
      },
    },
    assistant: {
      type: "object",
      description:
        "Ask, the assistant in the app: its manner, as a theme is a manner, and whether it takes dictation (its texts are smithable.content.yml's).",
      additionalProperties: false,
      properties: {
        voice: {
          enum: ["plain", "friendly", "formal"],
          description: "plain (the default: short, no pleasantries), friendly or formal.",
        },
        dictation: {
          type: "boolean",
          description:
            "Whether Ask offers press-to-dictate, a microphone in its panel. Off unless true. A browser may send what is said to its maker; Ask says so before the first use.",
        },
      },
    },
    field: fieldLookSchema(
      "The field behind every landing page's sections that take one, unless a page or a section says its own; none stops it.",
    ),
    cards: {
      enum: [...CARDS_LOOKS],
      description:
        "The cards of every landing page's sections that draw cards, unless a page or a section says its own; none stops it.",
    },
    header: {
      type: "object",
      description:
        "The public site's header: its look on every landing page, under what a page says of its own, and what of it is shown on every page of the site.",
      additionalProperties: false,
      properties: {
        look: {
          enum: [...HEADER_MATERIALS],
          description:
            "The look of every landing page's header, unless a page says its own (none, its own surface).",
        },
        bar: {
          type: "boolean",
          description:
            "Whether the public site has its top bar (the default). Without it a page leads back to the start page by the site's name above its title; the footer stays.",
        },
        menu: {
          type: "boolean",
          description:
            "Whether the top bar has the menu of pages (the default). The footer lists them either way.",
        },
        signIn: {
          type: "boolean",
          description:
            "Whether the top bar offers Sign in to visitors (the default). It is always at /sign-in; who may sign in does not change.",
        },
      },
    },
    navigation: {
      enum: ["sidebar", "topbar", "topbar-centered"],
      description: `Where the menu sits on a wide screen: sidebar, topbar (a bar across the top, the name at the start) or topbar-centered (the name centred between the links). ${UNSAID} sidebar.`,
    },
    menuActive: {
      enum: ["filled", "subtle", "underline"],
      description: `How the menu marks the open page: filled (the primary behind it), subtle (a tint behind it) or underline. ${UNSAID} filled in the sidebar and underlined in a bar.`,
    },
    menu: menuSchema("the whole app"),
    chrome: {
      enum: ["light", "dark"],
      description:
        "The menu's surface: light (the page's own colours) or dark (the text colour as its surface); unsaid, the theme's own menu colours.",
    },
    pictures: {
      type: "object",
      additionalProperties: false,
      required: ["style"],
      properties: {
        style: {
          type: "string",
          pattern: "^[a-z][a-z0-9]*(-[a-z0-9]+)*$",
          description:
            "The image style of the app's library pictures, a style of the image library (e.g. lifelike, pastel). Set it with setPictureStyle, which places the pictures.",
        },
      },
      description: "The app's library pictures: which image style they are in.",
    },
    aiBadge: {
      type: "boolean",
      description:
        "Whether pictures an AI made carry the badge (the EU’s common icon for AI-generated content). Unsaid, each picture by its kind: on for an ai-realistic one (or one without a kind), off for an ai-drawn one; true puts it on every picture an AI made, false on none. A photograph never has it. Whether your audience needs it is your responsibility.",
    },
    builtWith: {
      type: "boolean",
      description:
        "Whether the public site's footer has the line Built with Smithable, a link to smithable.ai. Unsaid, it has none.",
    },
    tones: {
      type: "object",
      description:
        "The meaning of a choice field's values, shown as the badge's colour: { \"Order.status\": { paid: success, overdue: danger } }.",
      additionalProperties: {
        type: "object",
        additionalProperties: {
          enum: [...TONES],
          description: `${TONES.join(", ")}; values not listed are neutral.`,
        },
      },
    },
  },
};
