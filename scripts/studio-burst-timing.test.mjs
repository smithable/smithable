import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizePreviewWaits } from "./studio-burst-timing.mjs";

test("a small undo sample reports its timings and skips the p90 check", () => {
  const undo = Array(11).fill(8711);
  const other = Array(50).fill(4396);
  const { lines, tooSlow } = summarizePreviewWaits(undo, other, 3000);
  assert.equal(tooSlow, false);
  assert.match(lines.join("\n"), /11 undos: median 8711 ms, p90 8711 ms/);
  assert.match(lines.join("\n"), /Skipped.*20.*11 undos and 50 other changes/);
});

test("the comparison also skips a small or absent baseline", () => {
  for (const count of [0, 19]) {
    const { lines, tooSlow } = summarizePreviewWaits(
      Array(20).fill(8000),
      Array(count).fill(1000),
      3000,
    );
    assert.equal(tooSlow, false);
    assert.match(lines.join("\n"), new RegExp(`Skipped.*20 undos and ${count} other changes`));
  }
});

test("with enough samples, only a p90 gap above the allowed slack fails", () => {
  const other = Array(20).fill(1000);
  const slow = [...Array(17).fill(1000), 4001, 9000, 9000];
  const { lines, tooSlow } = summarizePreviewWaits(slow, other, 3000);
  assert.equal(tooSlow, true);
  assert.match(lines.join("\n"), /p90 4001 ms is more than 3000 ms/);
  assert.equal(summarizePreviewWaits(slow, other, 3001).tooSlow, false);
  assert.equal(summarizePreviewWaits(slow, other).tooSlow, false);
});
