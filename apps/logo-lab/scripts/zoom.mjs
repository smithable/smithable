// A few logos large: node scripts/zoom.mjs <out.html> "recipe|seed|name|description" ...
import { writeFileSync } from "node:fs";
import { logos } from "../src/index.ts";

const [out, ...asked] = process.argv.slice(2);
const cells = asked.map((line) => {
  const [recipe, seed, name, description] = line.split("|");
  const [l] = logos({ name, description, recipe, seed: Number(seed) });
  return `<figure>${l ? `${l.svg.light}<figcaption>${l.note} · ${l.font}</figcaption>` : `no ${recipe} for ${name}`}</figure>`;
});
writeFileSync(
  out,
  `<meta charset=utf8><style>body{margin:8px;display:grid;grid-template-columns:1fr 1fr;gap:10px;font:11px sans-serif;width:1380px}figure{margin:0;border:1px solid #ddd;padding:12px}svg{width:100%;height:230px}</style>${cells.join("")}`,
);
