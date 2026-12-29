// Whether a hero's words read on any picture: its picture made one flat colour, white and then
// black, then toned, partly clear and moving from dark to light, and each line of text measured against the darkest and lightest pixel behind it, the words
// of a header standing over the picture too. A hero whose wash hides the picture is said, and so is
// a dark shade where the picture itself is dark enough for white words.
import { createHash } from "node:crypto";

const PICTURES = {
  white: [
    "white.png",
    "iVBORw0KGgoAAAANSUhEUgAAABAAAAAICAIAAAB/FOjAAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAEUlEQVR4nGP4TyJgGNVACw0A7KR+kCdLKfUAAAAASUVORK5CYII=",
  ],
  black: [
    "black.png",
    "iVBORw0KGgoAAAANSUhEUgAAABAAAAAICAIAAAB/FOjAAAAACXBIWXMAAAABAAAAAQBPJcTWAAAADklEQVR4nGNgGAWDAQAAAYgAAfJhrFEAAAAASUVORK5CYII=",
  ],
  // Black, but for a clear band across it, where the page behind may be white: words on the band
  // need the shade, and only a crop that is reckoned right finds it.
  "a clear band": [
    "band.png",
    "iVBORw0KGgoAAAANSUhEUgAAAAkAAAAQCAYAAADESFVDAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAGUlEQVR4nGNgYGD4TwQe5oqoBwaj7+ioCABszX2DCyzRLQAAAABJRU5ErkJggg==",
  ],
  // Grey, that a theme's duotone makes lighter than its file (themes.ts, pictureFilter).
  "a toned grey": [
    "grey.png",
    "iVBORw0KGgoAAAANSUhEUgAAABAAAAAICAIAAAB/FOjAAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAEUlEQVR4nGNoIhEwjGqghQYAVkPDAfb+AaUAAAAASUVORK5CYII=",
  ],
  // One black frame, then a white one that stays.
  "a moving webp": [
    "moving.webp",
    "UklGRoQAAABXRUJQVlA4WAoAAAACAAAADwAACAAAQU5JTQYAAAD/////AQBBTk1GJgAAAAAAAAAAAA8AAAgAAGQAAAJWUDhMDgAAAC8PAAIABxAR/Q9ERP8DQU5NRioAAAAAAAAAAAAPAAAIAABkAAAAVlA4TBEAAAAvDwACAAfQ//73v/+BiOh/AAA=",
  ],
  "a moving png": [
    "moving.png",
    "iVBORw0KGgoAAAANSUhEUgAAABAAAAAJCAIAAAC0SDtlAAAACXBIWXMAAAABAAAAAQBPJcTWAAAACGFjVEwAAAACAAAAAYSKo+YAAAAaZmNUTAAAAAAAAAAQAAAACQAAAAAAAAAAAAEACgAAUVZHBQAAAA5JREFUeJxjYBgFQxIAAAG5AAH7WOKSAAAAGmZjVEwAAAABAAAAEAAAAAkAAAAAAAAAAAABAAoAAMolrdEAAAAWZmRBVAAAAAJ4nGP4TyJgGNUwKDQAALtPrmBYUCg9AAAAAElFTkSuQmCC",
  ],
};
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
  // At an address like the app's own pictures', with the content's tag: the kit reads the file too.
  await page.route("**/images/hero-contrast/*", (route) => {
    const file = Object.values(PICTURES).find(([name]) =>
      route.request().url().includes(`/${name}?`),
    );
    return route.fulfill({
      contentType: `image/${file[0].split(".")[1]}`,
      body: Buffer.from(file[1], "base64"),
    });
  });
  for (const [color, [file, bytes]] of Object.entries(PICTURES)) {
    const tag = createHash("sha256")
      .update(Buffer.from(bytes, "base64"))
      .digest("hex")
      .slice(0, 16);
    await hero.evaluate(
      async (el, { src, tone }) => {
        // The picture across the hero, not the app's logo in place of the title.
        const img = el.querySelector("img.object-cover");
        img.removeAttribute("srcset");
        img.style.filter = tone;
        img.src = src;
        await img.decode();
      },
      { src: `/images/hero-contrast/${file}?v=${tag}`, tone: color === "a toned grey" ? TONE : "" },
    );
    // The shade under white words is measured again on the new picture (the kit's WordShade).
    await page.waitForTimeout(300);
    // It is at its fullest until the file has been read, which can take a moment on a busy machine.
    if (color === "black")
      await page
        .waitForFunction(
          () => {
            const under = document.querySelector("[data-hero] [data-part='word-shade']");
            return !under || getComputedStyle(under).opacity === "0";
          },
          null,
          { timeout: 5000 },
        )
        .catch(() => {});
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
      // On a wide window a header over the brand's wash is not measured yet (T6558).
      const over =
        window.innerWidth < 1024 ? "[data-over]" : "[data-over]:not([data-over='brand'])";
      const name = `[data-part='header']${over} a, `;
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
  await page.unroute("**/images/hero-contrast/*");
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
