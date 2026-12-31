import {
  emptyContent,
  LOOK_PLUGINS,
  validateAuth,
  validateContent,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { expect, test } from "vitest";
import productAuth from "../../../examples/product/smithable.auth.yml?raw";
import productContent from "../../../examples/product/smithable.content.yml?raw";
import productUx from "../../../examples/product/smithable.ux.yml?raw";
import productSpec from "../../../examples/product/smithable.yml?raw";
import { generateApp } from "./generate.js";
import { FOOT_FILE, LOOK_FILES } from "./looks.js";
import { TEMPLATES } from "./templates.gen.js";

const generate = (uxText?: string) => {
  const ir = validateSpec({ path: "smithable.yml", text: productSpec }).ir;
  if (!ir) throw new Error("no ir");
  const auth = validateAuth({ path: "smithable.auth.yml", text: productAuth }, ir).auth;
  if (!auth) throw new Error("no auth");
  const ux = uxText ? validateUx({ path: "smithable.ux.yml", text: uxText }, ir).ux : undefined;
  const content =
    validateContent({ path: "smithable.content.yml", text: productContent }, ir).content ??
    emptyContent();
  return generateApp(ir, {
    smithableVersion: "0.0.0",
    auth,
    content,
    ...(ux ? { ux } : {}),
  });
};

test("a look plugin's stylesheet comes only with a look the app uses, imported by src/looks.css", () => {
  // The product starter: rays-soft on its hero by its theme's defaults, aurora on two sections.
  const files = generate(productUx);
  const paths = files.map((f) => f.path);
  expect(paths).toEqual(expect.arrayContaining([LOOK_FILES.aurora, LOOK_FILES.rays]));
  expect(paths).not.toContain(LOOK_FILES.glass);
  expect(paths).not.toContain(LOOK_FILES.bar);
  expect(files.find((f) => f.path === "src/looks.css")?.content).toContain(
    '@import "./kit/looks/aurora.css";\n@import "./kit/looks/rays.css";\n',
  );
  expect(files.find((f) => f.path === "src/routes/index.tsx")?.content).toContain(
    'field="rays-soft"',
  );
  // No ux file, no field: no plugin file, and src/looks.css imports nothing.
  const plain = generate();
  for (const file of Object.values(LOOK_FILES))
    expect(plain.map((f) => f.path)).not.toContain(file);
  expect(plain.find((f) => f.path === "src/looks.css")?.content).not.toContain("@import");
});

test("band edges ship only on request and compose with section spacing and inverse bands", () => {
  const page = (edge: string) => `smithableUx: 0.1
pages:
  home:
    sections:
      features: { band: primary, rhythm: compact${edge} }
      faq: { band: inverse, edge: straight }
      callToAction: { band: muted }
`;
  const plain = generate(page("").replace(", edge: straight", ""));
  expect(generate(page(", edge: straight"))).toEqual(plain);
  const path = "src/kit/looks/band-edges.css";
  expect(plain.some((f) => f.path === path)).toBe(false);
  const input = page(", edge: curve").replace("edge: straight", "edge: slant");
  const files = generate(input);
  const get = (name: string) => files.find((f) => f.path === name)?.content ?? "";
  const route = get("src/routes/index.tsx");
  expect(route).toMatch(
    /data-band-edge="curve">\s*<SectionPresentation rhythm="compact">\s*<Features/,
  );
  expect(route).toMatch(/data-band-edge="slant">\s*<Faq/);
  expect(route).not.toMatch(/<(Features|Faq)\s[^>]* edge=/);
  expect(get("src/looks.css")).toContain('@import "./kit/looks/band-edges.css"');
  expect(get(path)).toContain("var(--band-surface, var(--background))");
  expect(get(path)).toContain("pointer-events: none");
  expect(generate(input)).toEqual(files);
});

test("short and long field settings produce identical files", () => {
  const short = `smithableUx: 0.1
field: aurora
pages:
  home:
    field: rays-soft
    sections:
      hero: { layout: plain, field: soft-pools }
`;
  const long = short.replace(/field: (aurora|rays-soft|soft-pools)/g, "field: { look: $1 }");
  const files = generate(short);
  expect(files.find((f) => f.path === "src/routes/index.tsx")?.content).toContain(
    'field="soft-pools"',
  );
  expect(generate(long)).toEqual(files);
});

test("the landing foot is flat unless the app has a field that moves: the fade is its own kit file", () => {
  const home = (lines: string) =>
    `smithableUx: 0.1\ntheme: { preset: modern }\npages:\n  home:\n${lines}`;
  const foot = (files: ReturnType<typeof generate>) => ({
    file: files.some((f) => f.path === FOOT_FILE),
    imported: !!files.find((f) => f.path === "src/looks.css")?.content.includes("looks/foot.css"),
    inStyles: !!files
      .find((f) => f.path === "src/styles.css")
      ?.content.includes('[data-part="footer"]'),
  });
  // No ux file, no field, a still field, a field on no landing section: the foot is flat everywhere.
  expect(foot(generate())).toEqual({ file: false, imported: false, inStyles: false });
  expect(foot(generate(home("    sections: { hero: { layout: plain } }\n")))).toEqual({
    file: false,
    imported: false,
    inStyles: false,
  });
  expect(
    foot(generate(home("    field: soft-pools\n    sections: { hero: { layout: plain } }\n"))),
  ).toEqual({ file: false, imported: false, inStyles: false });
  // A field that moves brings the fade, for the whole app (src/looks.css is the app's, not a page's).
  for (const field of ["aurora", "rays-soft", "rays-bold"])
    expect(
      foot(generate(home(`    sections: { hero: { layout: plain, field: ${field} } }\n`))),
    ).toEqual({ file: true, imported: true, inStyles: false });
  // The product starter (aurora and rays) looks as it did: the same rule, now in its own file.
  expect(foot(generate(productUx))).toEqual({ file: true, imported: true, inStyles: false });
  const css = TEMPLATES[FOOT_FILE] ?? "";
  expect(css).toContain('[data-kit="landing"] [data-part="footer"]:not(.bg-muted)');
  expect(css.match(/radial-gradient\(/g)?.length).toBe(3);
  expect(css).toContain("linear-gradient(to bottom, var(--background), var(--muted))");
});

test("soft-pools alone brings its own stylesheet, only the hero's layer, and no other plugin's", () => {
  const home = (lines: string) =>
    `smithableUx: 0.1\ntheme: { preset: modern }\npages:\n  home:\n${lines}`;
  const pools = generate(
    home("    field: soft-pools\n    sections: { hero: { layout: plain } }\n"),
  );
  expect(pools.find((f) => f.path === "src/looks.css")?.content).toContain(
    '@import "./kit/looks/soft-pools.css";\n',
  );
  expect(pools.map((f) => f.path)).toContain(LOOK_FILES["soft-pools"]);
  for (const other of [LOOK_FILES.aurora, LOOK_FILES.rays, LOOK_FILES.glass, LOOK_FILES.bar])
    expect(pools.map((f) => f.path)).not.toContain(other);
  // One layer on the page: the plain hero's, exactly one in all the generated files.
  const layers = pools.filter((f) => f.content.includes('field="soft-pools"'));
  expect(layers.map((f) => f.path)).toEqual(["src/routes/index.tsx"]);
  expect(layers[0]?.content.split('field="soft-pools"').length).toBe(2);
  // An app that does not use it gets no byte of it; aurora's file is the one it always was.
  const none = generate(home("    sections: { hero: { layout: plain, field: aurora } }\n"));
  expect(none.map((f) => f.path)).not.toContain(LOOK_FILES["soft-pools"]);
  expect(none.find((f) => f.path === "src/looks.css")?.content).not.toContain("soft-pools");
});

test("soft-pools: three pools of fixed size that fade out, each tint at most the envelope", () => {
  const css = TEMPLATES["src/kit/looks/soft-pools.css"] ?? "";
  expect(css.match(/radial-gradient\(/g)?.length).toBe(3);
  expect(css).toContain("--field-share: 15%");
  expect(css).toContain("mask-image: linear-gradient(to bottom");
  expect(css).not.toMatch(/@keyframes|url\(/);
  // The pools stay put when the page scrolls off the hero (the lively theme's travel): the layer
  // sets the token styles.css's hero rule reads to none on itself, where an inherited theme token
  // cannot win and the order of the two files does not matter; the rule stays for other fields.
  expect(css).toMatch(/\[data-field-layer="soft-pools"\] \{[^}]*--field-travel: none;/);
  expect(css).not.toMatch(/animation/);
  const styles = TEMPLATES["src/styles.css"] ?? "";
  expect(styles).toMatch(
    /\[data-hero\] > \[data-field-layer\] \{\s*animation: var\(--field-travel\) linear both;/,
  );
  expect(styles).not.toContain("soft-pools");
  // The theme still sets the token to kit-travel when lively: the layer overrides it, others inherit it.
  expect(TEMPLATES["src/kit/looks/aurora.css"] ?? "").not.toContain("--field-travel");
  expect(css).toContain("calc(h + 55)");
  expect(css).toContain("calc(h - 55)");
  expect(TEMPLATES["src/styles.css"]).toMatch(
    /\[data-hero\] > \[data-field-layer\] \{\s*animation: var\(--field-travel\)/,
  );
  const envelope = LOOK_PLUGINS.find((p) => p.name === "soft-pools")?.looks["soft-pools"]
    ?.envelope as { light: number } | undefined;
  expect(envelope?.light).toBe(0.15);
});

test("rays alone bring rays only; glass cards and a glass header bring theirs, the props named", () => {
  const home = (lines: string) =>
    `smithableUx: 0.1\ntheme: { preset: modern }\npages:\n  home:\n${lines}`;
  const rays = generate(home("    sections: { hero: { layout: plain, field: rays-bold } }\n"));
  expect(rays.find((f) => f.path === "src/looks.css")?.content).toContain(
    '@import "./kit/looks/rays.css";\n',
  );
  expect(rays.find((f) => f.path === "src/looks.css")?.content).not.toContain("aurora.css");
  for (const other of [LOOK_FILES.aurora, LOOK_FILES.glass, LOOK_FILES.bar])
    expect(rays.map((f) => f.path)).not.toContain(other);
  const glass = generate(
    home(
      "    header: { look: floating-glass }\n    cards: glass-clear\n    sections: { features: { cards: glass-frosted } }\n",
    ),
  );
  expect(glass.find((f) => f.path === "src/looks.css")?.content).toBe(
    '/* The looks this app uses (generated): each look plugin\'s stylesheet in src/kit/looks/. */\n@import "./kit/looks/glass.css";\n@import "./kit/looks/bar.css";\n',
  );
  const route = glass.find((f) => f.path === "src/routes/index.tsx")?.content ?? "";
  // The page's cards reach the sections that draw cards; a section's own wins.
  const inherited = generate(home("    cards: glass-clear\n"));
  expect(inherited.find((f) => f.path === "src/routes/index.tsx")?.content).toContain(
    'cardLook="glass-clear"',
  );
  expect(route).toContain('cardLook="glass-frosted"');
  expect(route).toContain('look: "floating-glass"');
});

test("every look plugin of the registry has its stylesheet in the kit", () => {
  for (const plugin of LOOK_PLUGINS) {
    const file = LOOK_FILES[plugin.name];
    expect(file, plugin.name).toBeDefined();
    expect(Object.keys(TEMPLATES)).toContain(file);
  }
});

test("cards said none bring the glass file only under a theme of glass cards, to undo its glass", () => {
  const none = (preset: string) =>
    generate(
      `smithableUx: 0.1\ntheme: { preset: ${preset} }\npages:\n  home:\n    sections: { features: { cards: none } }\n`,
    ).map((f) => f.path);
  expect(none("modern")).not.toContain(LOOK_FILES.glass);
  expect(none("dusk")).toContain(LOOK_FILES.glass);
});

test("the compact header follows inverse bands even without a field", () => {
  const withBand = generate(
    "smithableUx: 0.1\npages:\n  home:\n    header: { compact: scroll }\n    sections: { faq: { band: inverse } }\n",
  );
  for (const path of ["src/kit/LandingLayout.tsx", "src/styles.css"]) {
    const file = (files: typeof withBand) => files.find((f) => f.path === path)?.content;
    expect(file(withBand)).toContain("data-on-inverse");
    expect(file(generate(productUx))).toContain("data-on-inverse");
    expect(file(generate())).not.toContain("data-on-inverse");
  }
});

test("the compact header's card is solid: no page text shows through it", () => {
  const kit =
    generate(productUx).find((f) => f.path === "src/kit/LandingLayout.tsx")?.content ?? "";
  const card = /small &&\s*"(mx-3 [^"]+)"/.exec(kit)?.[1]?.split(" ") ?? [];
  expect(card.filter((c) => c.startsWith("bg-"))).toEqual(["bg-card"]);
});

test("the rays repeat a whole number of times around their source", () => {
  const css = TEMPLATES["src/kit/looks/rays.css"] ?? "";
  const period = /transparent (\d+)deg\s*\);/.exec(css)?.[1];
  expect(360 % Number(period)).toBe(0);
});

test("only the phone hero softens the left aurora wash", () => {
  const css = TEMPLATES["src/kit/looks/aurora.css"] ?? "";
  expect(css).toContain("var(--aurora-left, var(--field-share))");
  expect(css).toMatch(/@media \(max-width: 40rem\)\s*\{\s*\[data-hero\][^{]+\{\s*--aurora-left:/);
});

test("hero-shapes alone bring their stylesheet and the hero's layer of three shapes, and leave the foot flat", () => {
  const home = (lines: string) =>
    `smithableUx: 0.1\ntheme: { preset: modern }\npages:\n  home:\n${lines}`;
  const shapes = generate(
    home("    sections: { hero: { layout: plain, field: shapes-horizon } }\n"),
  );
  const paths = shapes.map((f) => f.path);
  expect(paths).toContain(LOOK_FILES["hero-shapes"]);
  expect(shapes.find((f) => f.path === "src/looks.css")?.content).toContain(
    '@import "./kit/looks/hero-shapes.css";\n',
  );
  for (const other of [
    LOOK_FILES.aurora,
    LOOK_FILES.rays,
    LOOK_FILES["soft-pools"],
    LOOK_FILES.glass,
  ])
    expect(paths).not.toContain(other);
  // The shapes do not move: no fade of the landing's foot.
  expect(paths).not.toContain(FOOT_FILE);
  expect(
    shapes.filter((f) => f.content.includes('field="shapes-horizon"')).map((f) => f.path),
  ).toEqual(["src/routes/index.tsx"]);
  // An app without them gets no byte of the file.
  const none = generate(home("    sections: { hero: { layout: plain, field: aurora } }\n"));
  expect(none.map((f) => f.path)).not.toContain(LOOK_FILES["hero-shapes"]);
  expect(none.find((f) => f.path === "src/looks.css")?.content).not.toContain("hero-shapes");
});

test("hero-shapes' stylesheet draws three looks from the theme's own tokens, past the text column, still", () => {
  const css = TEMPLATES["src/kit/looks/hero-shapes.css"] ?? "";
  for (const look of ["horizon", "slopes", "fan"])
    expect(css).toContain(`[data-field-layer="shapes-${look}"] i`);
  // The field and the text are the theme's: the primary and its text, softer in dark mode.
  expect(css).toContain("--wash-field: var(--primary);");
  expect(css).toContain("--wash-text: var(--primary-foreground);");
  expect(css).toContain(
    '[data-appearance="dark"] [data-field-tone="wash"] {\n    --wash-field: color-mix(in oklab, var(--primary) 35%, var(--background));\n    --wash-text: var(--foreground);',
  );
  // Each shape mixes from the field towards the text colour; no colour is written out.
  expect(
    css.match(
      /color-mix\(in oklab, var\(--wash-text\) var\(--tint-[123]\), var\(--wash-field\)\)/g,
    ),
  ).toHaveLength(3);
  expect(css.split("#000").join("")).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|oklch\(\d|hsl\(/i);
  // On a wide screen they begin where the 48rem text column ends and fade in; below lg they have a strip.
  expect(css).toContain(
    "--text-end: calc(max(0px, 50% - var(--landing-width) / 2) + 1.25rem + 48rem);",
  );
  expect(css).toMatch(
    /mask-image:\s*linear-gradient\(\s*to right,\s*transparent var\(--text-end\),\s*#000 calc\(var\(--text-end\) \+ 24%\)/,
  );
  expect(css).toContain("height: var(--room);");
  expect(css).toMatch(
    /\[data-field-tone="wash"\] \[data-part="hero-text"\],\s*\[data-field-tone="wash"\] nav \{\s*max-width: 48rem;/,
  );
  // They do not move, and no picture, script or link is in it.
  expect(css).not.toMatch(/@keyframes|animation:|url\(|<script/);
  expect(css).toContain("--field-travel: none;");
  // The Landing kit says the same by the look's name, and draws the layer's three shapes.
  const landing = TEMPLATES["src/kit/LandingHero.tsx"] ?? "";
  expect(landing).toContain('field?.startsWith("shapes-")');
  expect(landing).toContain('data-field-tone={onField ? (washed ? "wash" : "light") : undefined}');
  expect(landing).toMatch(/<span>\s*<i \/>\s*<i \/>\s*<i \/>\s*<\/span>/);
  // The headline is the large one of a hero with no picture, also where a kept picture is hidden.
  expect(landing).toContain("(!image || washed) && !logoMark");
});

test("a bar over a hero on the shapes stands on the brand's wash, over any other field on the field", () => {
  const home = (field: string) =>
    `smithableUx: 0.1\ntheme: { preset: modern }\npages:\n  home:\n    header: { over: hero }\n    sections: { hero: { layout: plain, field: ${field} } }\n`;
  const over = (field: string) =>
    generate(home(field))
      .find((f) => f.path === "src/routes/index.tsx")
      ?.content.match(/over:\s*"(\w+)"|over=\{?"(\w+)"/);
  expect(over("shapes-fan")?.slice(1).find(Boolean)).toBe("brand");
  expect(over("aurora")?.slice(1).find(Boolean)).toBe("field");
});
