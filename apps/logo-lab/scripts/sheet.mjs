// A page of logos to look at: node scripts/sheet.mjs <out.html> [seed] [set | "name|description" ...]
import { writeFileSync } from "node:fs";
import { logos } from "../src/index.ts";
import { BRIEFS } from "./briefs.mjs";

const [out, seed = "1", ...asked] = process.argv.slice(2);
const set = BRIEFS[asked[0]] ?? (asked.length ? asked : BRIEFS.examples);
const rows = set.map((line) => {
  const [name, description] = line.split("|");
  const all = logos({ name, description, seed: Number(seed) });
  return `<h2>${name}<small> ${description ?? ""} · ${all[0]?.subject ?? "no subject"}${all[0]?.because ? ` (“${all[0].because}”)` : ""}</small></h2><div class=row>${all
    .map(
      (l) =>
        `<figure><div class=l>${l.svg.light}</div><div class=d>${l.svg.dark}<i>${l.mark.dark}</i></div><figcaption>${l.recipe} ${l.score.toFixed(2)} ${l.font} · ${l.note}</figcaption></figure>`,
    )
    .join("")}</div>`;
});
writeFileSync(
  out,
  `<meta charset=utf8><style>body{font:14px sans-serif;margin:14px;color:#333;width:1460px}h2{margin:10px 0 4px;font-size:15px}small{color:#888;font-weight:400}.row{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}figure{margin:0;border:1px solid #ddd}.l{padding:10px;height:120px;display:flex;justify-content:center}.d{background:#101b2a;padding:6px;height:44px;display:flex;justify-content:center;gap:16px}svg{height:100%;max-width:100%;width:auto}.l svg{width:100%}i{width:32px;height:44px}i svg{height:32px;margin-top:6px}figcaption{font-size:10px;color:#777;padding:2px 6px}</style>${rows.join("")}`,
);
