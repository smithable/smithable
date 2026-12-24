// One page of chosen logos: node scripts/gallery.mjs <out.html>
import { writeFileSync } from "node:fs";
import { logos } from "../src/index.ts";
import { GALLERY } from "./briefs.mjs";

const cells = GALLERY.map((line) => {
  const [recipe, seed, name, description] = line.split("|");
  const [logo] = logos({ name, description, recipe, seed: Number(seed) });
  if (!logo) throw new Error(`no ${recipe} for ${name}`);
  return `<div>${logo.svg.light}</div>`;
});
writeFileSync(
  process.argv[2],
  `<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:24px;display:grid;grid-template-columns:repeat(4,1fr);gap:28px 36px;width:1400px;box-sizing:border-box}div{height:110px;display:flex;align-items:center;justify-content:center}svg{max-width:100%;max-height:100%;width:100%}</style>${cells.join("")}`,
);
