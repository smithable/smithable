// Whether a hero's words read on any picture: its picture made one flat colour, white and then
// black, and each line of text measured against the darkest and lightest pixel behind it, the words
// of a header standing over the picture too. A hero whose wash hides the picture is said, and so is
// a dark shade where the picture itself is dark enough for white words.
const PICTURE = (color) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"><rect width="16" height="9" fill="${color}"/></svg>`)}`;

/** Black, but for a clear band across it, where the page behind may be white: words on the band need
 * the shade, and only a crop that is reckoned right finds it. */
const BAND = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="16"><path d="M0 0h9v7H0zM0 9h9v7H0z"/></svg>')}`;

/** A grey picture that a theme's duotone makes lighter than its file (themes.ts, pictureFilter). */
const TONED = PICTURE("rgb(130,130,130)");
const TONE = "grayscale(1) sepia(1) hue-rotate(102deg) saturate(1.6) contrast(1.05)";

/** The least of its picture that a hero shows, all washes taken together. */
const SHOWN = 0.1;

/** The lines over the hero's picture that do not read: WCAG's 4.5 to 1, and 3 to 1 for large text. */
export async function heroUnreadable(page) {
  const low = [];
  const shots = [];
  const hero = page.locator("[data-hero]");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => window.scrollTo(0, 0));
  for (const color of ["white", "black", "a clear band", "a toned grey"]) {
    await hero.evaluate(
      async (el, { src, tone }) => {
        // The picture across the hero, not the app's logo in place of the title.
        const img = el.querySelector("img.object-cover");
        img.removeAttribute("srcset");
        img.style.filter = tone;
        img.src = src;
        await img.decode();
      },
      color === "a toned grey"
        ? { src: TONED, tone: TONE }
        : { src: color === "a clear band" ? BAND : PICTURE(color), tone: "" },
    );
    // The shade under white words is measured again on the new picture (the kit's WordShade).
    await page.waitForTimeout(300);
    const lines = await hero.evaluate(() => {
      const canvas = document.createElement("canvas").getContext("2d", {
        willReadFrequently: true,
      });
      const rgba = (value) => {
        canvas.clearRect(0, 0, 1, 1);
        canvas.fillStyle = value;
        canvas.fillRect(0, 0, 1, 1);
        return [...canvas.getImageData(0, 0, 1, 1).data];
      };
      const name = "[data-part='header'][data-over] a, ";
      const found = [];
      for (const node of document.querySelectorAll(
        `${name}${["h1", "p", "dt", "dd", "[data-part='second-button'] span"].map((e) => `[data-hero] [data-part='hero-text'] ${e}`).join(", ")}`,
      )) {
        if (!node.checkVisibility() || !node.textContent.trim()) continue;
        const style = getComputedStyle(node);
        let shade = 1;
        for (let at = node; at; at = at.parentElement)
          shade *= Number(getComputedStyle(at).opacity);
        const size = Number.parseFloat(style.fontSize);
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const { x, y, width, height } of range.getClientRects())
          if (width > 1 && height > 1)
            found.push({
              text: node.textContent.trim().slice(0, 24),
              large: size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700),
              color: rgba(style.color),
              shade,
              box: { x, y: y + window.scrollY, width, height },
            });
        node.dataset.measured = "";
        node.style.visibility = "hidden";
      }
      return found;
    });
    const shot = (await page.screenshot({ fullPage: true, scale: "css" })).toString("base64");
    if (color === "white" || color === "black") shots.push(shot);
    const worst = await hero.evaluate(
      async (_, { shot, lines }) => {
        const img = new Image();
        img.src = `data:image/png;base64,${shot}`;
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        const context = canvas.getContext("2d");
        context.drawImage(img, 0, 0);
        const light = (rgb) => {
          const [r, g, b] = rgb.map((v) =>
            v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
          );
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        for (const node of document.querySelectorAll("[data-measured]")) {
          node.style.visibility = "";
          delete node.dataset.measured;
        }
        return lines.map(({ color, shade, box }) => {
          const { data } = context.getImageData(box.x, box.y, box.width, box.height);
          const alpha = (color[3] / 255) * shade;
          let least = 21;
          for (let i = 0; i < data.length; i += 4) {
            const under = [data[i], data[i + 1], data[i + 2]];
            const [a, b] = [
              light(under),
              light(under.map((v, n) => color[n] * alpha + v * (1 - alpha))),
            ];
            least = Math.min(least, (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05));
          }
          return least;
        });
      },
      { shot, lines },
    );
    // White words need nothing under them on a black picture.
    const shade = await hero.evaluate((el) => {
      const under = el.querySelector("[data-part='word-shade']");
      return under && !el.querySelector("[data-part='film']") ? getComputedStyle(under).opacity : 0;
    });
    if (color === "black" && Number(shade) > 0) low.push(`a shade of ${shade} on a black picture`);
    lines.forEach((line, i) => {
      if (worst[i] < (line.large ? 3 : 4.5))
        low.push(`"${line.text}" ${worst[i].toFixed(1)} on ${color}`);
    });
    if (!lines.length) throw new Error("the hero has no text to measure");
  }
  // How much of the picture comes through: how far white and black are apart on the page.
  low.shown = await hero.evaluate(async (el, shots) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    const [white, black] = await Promise.all(
      shots.map(async (shot) => {
        const img = new Image();
        img.src = `data:image/png;base64,${shot}`;
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        context.drawImage(img, -x, -(y + window.scrollY));
        return context.getImageData(0, 0, canvas.width, canvas.height).data;
      }),
    );
    let apart = 0;
    for (let i = 0; i < white.length; i += 4) apart += white[i + 1] - black[i + 1];
    return apart / (white.length / 4) / 255;
  }, shots);
  if (low.shown < SHOWN) low.push(`${Math.round(low.shown * 100)}% of the picture shows`);
  return low;
}
