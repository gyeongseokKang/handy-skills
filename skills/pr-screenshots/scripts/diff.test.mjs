import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import sharp from "sharp";

import {
  LABELS,
  diffScreenshots,
  findLargestChangedRegionsTopDown,
  formatChangedRatio,
} from "./diff.mjs";

function makeDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "pr-screenshots-diff-"));
}

async function solidPng({ width, height, square }) {
  const base = sharp({
    create: { width, height, channels: 4, background: "#ffffff" },
  });
  if (!square) {
    return base.png().toBuffer();
  }
  const block = await sharp({
    create: {
      width: square.size,
      height: square.size,
      channels: 4,
      background: "#ff00ff",
    },
  })
    .png()
    .toBuffer();
  return base
    .composite([{ input: block, left: square.left, top: square.top }])
    .png()
    .toBuffer();
}

test("identical screens report no change and produce no focus image", async () => {
  const dir = makeDir();
  const image = await solidPng({ width: 200, height: 100 });

  const result = await diffScreenshots({
    sharp,
    before: image,
    after: image,
    width: 200,
    diffPath: path.join(dir, "diff.png"),
    focusPathOf: (index) => path.join(dir, `focus-${index}.png`),
  });

  assert.equal(result.changedRatio, 0);
  assert.deepEqual(result.focusPaths, []);
  assert.equal(fs.existsSync(path.join(dir, "focus-1.png")), false);
});

test("crops only the changed region into a before|after focus image", async () => {
  const dir = makeDir();
  const before = await solidPng({ width: 200, height: 100 });
  const after = await solidPng({
    width: 200,
    height: 100,
    square: { left: 150, top: 60, size: 20 },
  });

  const result = await diffScreenshots({
    sharp,
    before,
    after,
    width: 200,
    diffPath: path.join(dir, "diff.png"),
    focusPathOf: (index) => path.join(dir, `focus-${index}.png`),
  });

  assert.equal(result.changedRatio, (20 * 20) / (200 * 100));
  assert.deepEqual(result.regions, [
    { left: 126, top: 36, width: 68, height: 64 },
  ]);
  const focus = await sharp(path.join(dir, "focus-1.png")).metadata();
  assert.deepEqual([focus.width, focus.height], [68 * 2 + 16, 64]);
});

test("pads the shorter screen with white when heights differ", async () => {
  const dir = makeDir();
  const before = await solidPng({ width: 200, height: 100 });
  const after = await solidPng({ width: 200, height: 150 });

  const result = await diffScreenshots({
    sharp,
    before,
    after,
    width: 200,
    diffPath: path.join(dir, "diff.png"),
    focusPathOf: (index) => path.join(dir, `focus-${index}.png`),
  });

  assert.equal(result.changedRatio, 0);
  const diff = await sharp(path.join(dir, "diff.png")).metadata();
  assert.equal(diff.height, 150);
});

function maskWithChangedRows(width, height, rows) {
  const mask = Buffer.alloc(width * height * 4);
  for (const y of rows) {
    mask[(y * width + 1) * 4 + 3] = 255;
  }
  return mask;
}

test("splits changes more than 40px apart vertically into separate regions", () => {
  const mask = maskWithChangedRows(10, 300, [10, 40, 200]);

  const regions = findLargestChangedRegionsTopDown(mask, 10, 300);

  assert.deepEqual(
    regions.map((region) => region.top),
    [0, 176],
  );
});

test("keeps only the 3 largest regions, ordered top to bottom", () => {
  const rows = [0, 100, 101, 200, 201, 202, 300, 301, 302, 303];
  const mask = maskWithChangedRows(10, 400, rows);

  const regions = findLargestChangedRegionsTopDown(mask, 10, 400);

  assert.deepEqual(
    regions.map((region) => region.top + 24),
    [100, 200, 300],
  );
});

for (const [ratio, label] of [
  [0, "no change"],
  [0.0004, "<0.1% changed"],
  [0.123, "12.3% changed"],
]) {
  test(`ratio ${ratio} is shown as "${label}"`, () => {
    assert.equal(formatChangedRatio(ratio), label);
  });
}

test("labels follow the requested language", () => {
  assert.equal(formatChangedRatio(0.123, LABELS.ko), "12.3% 변경");
});
