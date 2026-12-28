import { expect, test } from "vitest";
import { sha256Hex } from "./sha256.js";

test("sha256Hex gives the standard digests, across block edges and non-ASCII text", () => {
  expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  expect(sha256Hex("a".repeat(56))).toBe(
    "b35439a4ac6f0948b6d6f9e3c6af0f5f590ce20f1bde7090ef7970686ec6738a",
  );
  expect(sha256Hex("a".repeat(64))).toBe(
    "ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb",
  );
  expect(sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe(
    "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
  );
  expect(sha256Hex("a".repeat(1000))).toBe(
    "41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3",
  );
  expect(sha256Hex("Storgatan 1\nMariehamn ÅÄÖ 🗺️")).toBe(
    "97ec31c924e102f2c1215ae5e5aae4ca9192c8531b1f074c56b806b9ddcd9152",
  );
});

test("a lone surrogate hashes as U+FFFD instead of throwing", () => {
  expect(sha256Hex("a\uD800b")).toBe(sha256Hex("a�b"));
});
