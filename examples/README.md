# Examples

Specs that validate with the current Smithable. They are checked on every `pnpm check`.

The `kiosk` example is the food truck starter, with ordering, stops and catering enquiries.

The `ultra` example is "best of Smithable": as many features, pages, sections, UI settings and media as Smithable supports, in one app. It is for the maintainers, not a starter for people: `smithable new` does not list it, the starter picks from a description never choose it, and the site, the theme lab and the benchmarks leave it out. `smithable new --starter ultra` still makes it, to open locally. It is built, type-checked and opened page by page with the other examples in `pnpm test:apps`. `node scripts/ultra-coverage.mjs --list` shows which spec keys and listed values it does not use yet.

Until T3047 is merged (its generated access tests fail), ultra is left out of the full `pnpm test:apps` run; `pnpm test:apps:one ultra` still runs it.
