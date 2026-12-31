import {
  type AuthIR,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// A licensed cut-out in a split hero (picture-providers.md §4): one flag on the
// hero's picture, the same rendering in Studio's preview and the generated app, nothing else changed.
const ir = validateSpec({
  path: "smithable.yml",
  text: "smithable: 0.1\napp: { name: Pots }\npages:\n  home:\n    route: /\n    landing:\n      hero: {}\n",
}).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home] }\n",
  },
  ir,
).auth as AuthIR;
const ASSET = "m_aaaaaaaaaaaaaaaaaaaaaaaaaa";
const stored = (extra: string) =>
  `{ asset: ${ASSET}, alt: A blue jug, kind: photograph, width: 1600, widths: [480], library: { provider: example, style: vessels, subject: pottery${extra} } }`;
const app = (image: string, look = "smithableUx: 0.1\n") => {
  const { content, diagnostics } = validateContent(
    {
      path: "smithable.content.yml",
      text: `smithableContent: 0.1\npages:\n  home:\n    hero:\n      title: Pots\n      image: ${image}\n`,
    },
    ir,
  );
  expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const { ux } = validateUx({ path: "smithable.ux.yml", text: look }, ir);
  return generateApp(ir, { smithableVersion: "0.0.0", auth, content, ux });
};
const file = (files: ReturnType<typeof app>, path: string) =>
  files.find((f) => f.path === path)?.content ?? "";

test("the hero is handed only the rendering flag, and the app is otherwise the photo's", () => {
  const photo = app(stored(""));
  const cutout = app(stored(", cutout: true"));
  const route = file(cutout, "src/routes/index.tsx");
  expect(route).toContain(`src: "/media/${ASSET}/w1600.webp"`);
  expect(route).toContain('alt: "A blue jug"');
  expect(route).toContain(
    'srcSet: "/media/' + ASSET + "/w480.webp 480w, /media/" + ASSET + '/w1600.webp 1600w"',
  );
  expect(route).toContain(", cutout: true }");
  // No provider, style, subject or credit in the page, and no request to any provider.
  expect(route).not.toMatch(/example|vessels|pottery/);
  // An ordinary photo's output has no mark at all, and nothing else differs from the cut-out's.
  expect(file(photo, "src/routes/index.tsx")).not.toContain("cutout");
  const others = (files: typeof photo) => files.filter((f) => f.path !== "src/routes/index.tsx");
  expect(others(cutout)).toEqual(others(photo));
  expect(file(photo, "src/routes/index.tsx")).toBe(route.replace(", cutout: true", ""));
  // Deterministic: the same content makes the same files.
  expect(app(stored(", cutout: true"))).toEqual(cutout);
});

test("the split hero draws a cut-out whole, on the theme's surface, on either side, at every width", () => {
  const kit = file(app(stored(", cutout: true")), "src/kit/LandingHero.tsx");
  const branch = kit.slice(kit.indexOf("if (image.cutout)"));
  const at = branch.slice(0, branch.indexOf("// Beside the text on wide screens"));
  expect(at).toContain('data-layout="split"');
  expect(at).toContain('data-cutout=""');
  // Whole and centred, in the same reserved box; never cropped, framed, filmed or shadowed.
  expect(at).toContain("object-contain object-center");
  expect(at).toContain("aspect-[3/2] w-full");
  expect(at).toContain('imageSide === "right" && "lg:order-2"');
  expect(at).toContain("srcSet={image.srcSet}");
  expect(at).toContain("width={1200}");
  expect(at).toContain("height={800}");
  expect(at).toContain("grid max-w-(--landing-width)");
  expect(at).toContain("lg:grid-cols-2");
  for (const crop of [
    "object-cover",
    "mediaClasses",
    "framedFilm",
    "film",
    "shadow",
    "border",
    "rounded",
  ])
    expect(at, crop).not.toContain(crop);
  // Marked when an AI made it, like every other picture (AiMark.tsx); the mark adds no frame.
  expect(at).toContain("<AiMarked generated={image.generated} kind={image.kind} full");
  expect(at).not.toMatch(/bg-(?!transparent)/);
  // The ordinary split hero is still there after it, unchanged.
  expect(kit).toContain("object-cover");
  expect(kit).toContain("[var(--picture-radius,var(--radius-xl))] border-(length:--picture-frame)");
});

test("a cut-out has no say in the look: the side and the theme are the page's", () => {
  const left = file(
    app(
      stored(", cutout: true"),
      "smithableUx: 0.1\npages:\n  home:\n    sections:\n      hero: { layout: split, image: left }\n",
    ),
    "src/routes/index.tsx",
  );
  expect(left).toContain('imageSide="left"');
  expect(left).toContain(", cutout: true }");
});

test("a tiles hero never borrows another page's cut-out as a tile's picture", () => {
  const two = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Shop }
models:
  Item: { fields: { name: string! } }
pages:
  home:
    route: /
    landing:
      hero: { button: items, shortcuts: [items, about] }
      footer: {}
  about:
    landing:
      hero: {}
  items: { crud: Item }
`,
  }).ir as SpecIR;
  const open = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home, about] }\n",
    },
    two,
  ).auth as AuthIR;
  const build = (image: string) => {
    const { content, diagnostics } = validateContent(
      {
        path: "smithable.content.yml",
        text: `smithableContent: 0.1\npages:\n  about:\n    hero:\n      title: About\n      image: ${image}\n`,
      },
      two,
    );
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const { ux } = validateUx(
      {
        path: "smithable.ux.yml",
        text: "smithableUx: 0.1\npages: { home: { sections: { hero: { layout: tiles } } } }\n",
      },
      two,
    );
    return generateApp(two, { smithableVersion: "0.0.0", auth: open, content, ux });
  };
  const route = (files: ReturnType<typeof build>) =>
    files.find((f) => f.path === "src/routes/index.tsx")?.content ?? "";
  // A photograph is lent to the tile, as before; a cut-out is not.
  expect(route(build(stored("")))).toContain(`/media/${ASSET}/w1600.webp`);
  expect(route(build(stored(", cutout: true")))).not.toContain(`/media/${ASSET}`);
  // Its own page's hero still draws it.
  expect(
    build(stored(", cutout: true"))
      .filter((f) => f.path.startsWith("src/routes/"))
      .some((f) => f.content.includes(", cutout: true }")),
  ).toBe(true);
});
