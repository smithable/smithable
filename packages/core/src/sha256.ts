// SHA-256 of a text's UTF-8 bytes, as lowercase hex: synchronous and the same in the browser and
// Node (the engine reads no Node built-in, and Web Crypto's digest is asynchronous).

const K = Uint32Array.from(
  [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89, 97]
    .concat([101, 103, 107, 109, 113, 127, 131, 137, 139, 149, 151, 157, 163, 167, 173, 179])
    .concat([181, 191, 193, 197, 199, 211, 223, 227, 229, 233, 239, 241, 251, 257, 263, 269])
    .concat([271, 277, 281, 283, 293, 307, 311])
    .map((p) => ((p ** (1 / 3) % 1) * 2 ** 32) >>> 0),
);
const H0 = [2, 3, 5, 7, 11, 13, 17, 19].map((p) => ((p ** (1 / 2) % 1) * 2 ** 32) >>> 0);

export function sha256Hex(text: string): string {
  // UTF-8 by way of encodeURIComponent: the engine's library has no TextEncoder type.
  const bytes = Uint8Array.from(
    encodeURIComponent(
      // A lone surrogate becomes U+FFFD (as toWellFormed does), so no address throws.
      text.replace(
        /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
        "\uFFFD",
      ),
    ).match(/%[0-9A-F]{2}|[^%]/g) ?? [],
    (c) => (c.length === 3 ? Number.parseInt(c.slice(1), 16) : c.charCodeAt(0)),
  );
  const length = Math.ceil((bytes.length + 9) / 64) * 64;
  const data = new Uint8Array(length);
  data.set(bytes);
  data[bytes.length] = 0x80;
  const view = new DataView(data.buffer);
  view.setUint32(length - 8, Math.floor(bytes.length / 2 ** 29));
  view.setUint32(length - 4, (bytes.length * 8) >>> 0);
  const h = [...H0];
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let block = 0; block < length; block += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(block + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15] as number;
      const b = w[i - 2] as number;
      const s0 = rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3);
      const s1 = rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10);
      w[i] = ((w[i - 16] as number) + s0 + (w[i - 7] as number) + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    for (let i = 0; i < 64; i++) {
      const t1 =
        (hh +
          (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) +
          ((e & f) ^ (~e & g)) +
          (K[i] as number) +
          (w[i] as number)) >>>
        0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    [a, b, c, d, e, f, g, hh].forEach((v, i) => {
      h[i] = ((h[i] as number) + v) >>> 0;
    });
  }
  return h.map((v) => v.toString(16).padStart(8, "0")).join("");
}
