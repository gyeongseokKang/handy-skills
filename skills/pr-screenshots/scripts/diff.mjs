import pixelmatch from "pixelmatch";

const PIXEL_THRESHOLD = 0.1;
const DIMMED_AFTER_ALPHA = 0.25;
const FOCUS_PADDING_PX = 24;
const FOCUS_GAP_PX = 16;
const REGION_SPLIT_GAP_PX = 40;
const MAX_FOCUS_REGIONS = 3;
const RGBA_CHANNELS = 4;
const ALPHA_OFFSET = 3;
const WHITE = { r: 255, g: 255, b: 255, alpha: 1 };

async function scaledHeight(sharp, input, width) {
  const meta = await sharp(input).metadata();
  return Math.round((meta.height * width) / meta.width);
}

async function toRawPaddedToHeight(sharp, input, width, height) {
  const { data } = await sharp(input)
    .resize({ width })
    .flatten({ background: WHITE })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const padded = Buffer.alloc(width * height * RGBA_CHANNELS, 255);
  data.copy(padded, 0, 0, Math.min(data.length, padded.length));
  return padded;
}

function isChanged(mask, width, x, y) {
  return mask[(y * width + x) * RGBA_CHANNELS + ALPHA_OFFSET] > 0;
}

function countChangedInRow(mask, width, y) {
  let count = 0;
  for (let x = 0; x < width; x += 1) {
    if (isChanged(mask, width, x, y)) {
      count += 1;
    }
  }
  return count;
}

function splitChangedBands(mask, width, height) {
  const bands = [];
  for (let y = 0; y < height; y += 1) {
    const rowCount = countChangedInRow(mask, width, y);
    if (rowCount === 0) {
      continue;
    }
    const last = bands.at(-1);
    if (last && y - last.bottom <= REGION_SPLIT_GAP_PX) {
      last.bottom = y;
      last.count += rowCount;
    } else {
      bands.push({ top: y, bottom: y, count: rowCount });
    }
  }
  return bands;
}

function horizontalBounds(mask, width, band) {
  let left = width;
  let right = -1;
  for (let y = band.top; y <= band.bottom; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (isChanged(mask, width, x, y)) {
        left = Math.min(left, x);
        right = Math.max(right, x);
      }
    }
  }
  return { left, right };
}

function padBox({ left, right, top, bottom }, width, height) {
  const paddedLeft = Math.max(0, left - FOCUS_PADDING_PX);
  const paddedTop = Math.max(0, top - FOCUS_PADDING_PX);
  return {
    left: paddedLeft,
    top: paddedTop,
    width: Math.min(width, right + FOCUS_PADDING_PX + 1) - paddedLeft,
    height: Math.min(height, bottom + FOCUS_PADDING_PX + 1) - paddedTop,
  };
}

export function findLargestChangedRegionsTopDown(mask, width, height) {
  return splitChangedBands(mask, width, height)
    .toSorted((a, b) => b.count - a.count)
    .slice(0, MAX_FOCUS_REGIONS)
    .toSorted((a, b) => a.top - b.top)
    .map((band) =>
      padBox(
        {
          ...horizontalBounds(mask, width, band),
          top: band.top,
          bottom: band.bottom,
        },
        width,
        height,
      ),
    );
}

async function writeDiffImage({ sharp, afterRaw, mask, raw, diffPath }) {
  const whiteVeil = Buffer.from([
    255,
    255,
    255,
    Math.round(255 * (1 - DIMMED_AFTER_ALPHA)),
  ]);
  await sharp(afterRaw, { raw })
    .composite([
      {
        input: whiteVeil,
        raw: { width: 1, height: 1, channels: RGBA_CHANNELS },
        tile: true,
      },
      { input: mask, raw },
    ])
    .png({ compressionLevel: 9 })
    .toFile(diffPath);
}

async function writeSideBySideFocus({
  sharp,
  beforeRaw,
  afterRaw,
  raw,
  box,
  focusPath,
}) {
  const crop = (input) => sharp(input, { raw }).extract(box).png().toBuffer();
  await sharp({
    create: {
      width: box.width * 2 + FOCUS_GAP_PX,
      height: box.height,
      channels: RGBA_CHANNELS,
      background: WHITE,
    },
  })
    .composite([
      { input: await crop(beforeRaw), left: 0, top: 0 },
      { input: await crop(afterRaw), left: box.width + FOCUS_GAP_PX, top: 0 },
    ])
    .png({ compressionLevel: 9 })
    .toFile(focusPath);
}

export async function diffScreenshots({
  sharp,
  before,
  after,
  width,
  diffPath,
  focusPathOf,
}) {
  const height = Math.max(
    await scaledHeight(sharp, before, width),
    await scaledHeight(sharp, after, width),
  );
  const raw = { width, height, channels: RGBA_CHANNELS };
  const beforeRaw = await toRawPaddedToHeight(sharp, before, width, height);
  const afterRaw = await toRawPaddedToHeight(sharp, after, width, height);
  const mask = Buffer.alloc(width * height * RGBA_CHANNELS);
  const changedPixels = pixelmatch(beforeRaw, afterRaw, mask, width, height, {
    threshold: PIXEL_THRESHOLD,
    diffMask: true,
  });

  await writeDiffImage({ sharp, afterRaw, mask, raw, diffPath });
  const regions = findLargestChangedRegionsTopDown(mask, width, height);
  const focusPaths = regions.map((_, index) => focusPathOf(index + 1));
  await Promise.all(
    regions.map((box, index) =>
      writeSideBySideFocus({
        sharp,
        beforeRaw,
        afterRaw,
        raw,
        box,
        focusPath: focusPaths[index],
      }),
    ),
  );
  return {
    changedRatio: changedPixels / (width * height),
    regions,
    focusPaths,
  };
}

export const LABELS = {
  en: {
    screen: "Screen",
    newScreen: "(new screen)",
    unchanged: "no change",
    changed: (percent) => `${percent}% changed`,
  },
  ko: {
    screen: "화면",
    newScreen: "(새 화면)",
    unchanged: "변화 없음",
    changed: (percent) => `${percent}% 변경`,
  },
};

export function formatChangedRatio(ratio, labels = LABELS.en) {
  if (ratio === 0) {
    return labels.unchanged;
  }
  const percent = ratio * 100;
  return labels.changed(percent < 0.1 ? "<0.1" : percent.toFixed(1));
}
