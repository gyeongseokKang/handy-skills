import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const MAX_CAPTURE_ATTEMPTS = 5;
const RETAKE_DELAY_MS = 250;
const RANDOM_SEED = 20_260_101;
const IMAGE_WAIT_TIMEOUT_MS = 5000;

const FREEZE_MOTION_CSS = `
*, *::before, *::after {
  animation-delay: 0s !important;
  animation-duration: 0s !important;
  animation-iteration-count: 1 !important;
  transition-delay: 0s !important;
  transition-duration: 0s !important;
  caret-color: transparent !important;
  scroll-behavior: auto !important;
}
html { scrollbar-width: none !important; }
::-webkit-scrollbar { display: none !important; }
`;

/**
 * Call before `page.goto` so `Math.random` returns the same sequence on every load.
 * @param {import("playwright").Page} page
 */
export async function seedPageRandomness(page) {
  await page.addInitScript((seed) => {
    let state = seed;
    Math.random = () => {
      state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
      return state / 4_294_967_296;
    };
  }, RANDOM_SEED);
}

async function settlePage(page) {
  await page.addStyleTag({ content: FREEZE_MOTION_CSS });
  await page.evaluate(async (timeoutMs) => {
    const isPending = (image) => !image.complete && image.loading !== "lazy";
    const imagesLoaded = Promise.all(
      Array.from(document.images)
        .filter(isPending)
        .map(
          (image) =>
            new Promise((resolve) => {
              image.addEventListener("load", resolve, { once: true });
              image.addEventListener("error", resolve, { once: true });
            }),
        ),
    );
    const timeout = new Promise((resolve) => {
      setTimeout(resolve, timeoutMs);
    });
    await document.fonts.ready;
    await Promise.race([imagesLoaded, timeout]);
    window.scrollTo(0, 0);
  }, IMAGE_WAIT_TIMEOUT_MS);
}

/**
 * Freezes motion, waits for fonts and images, scrolls to top, and retakes
 * until two consecutive shots are byte-identical.
 * @param {import("playwright").Page} page
 * @param {{ path: string, fullPage?: boolean, mask?: import("playwright").Locator[] }} options
 * @returns {Promise<{ isSettled: boolean }>}
 */
export async function captureStableScreenshot(
  page,
  { path, fullPage = false, mask = [] },
) {
  await settlePage(page);
  const shoot = () =>
    page.screenshot({ fullPage, mask, animations: "disabled", caret: "hide" });

  let previous = await shoot();
  let isSettled = false;
  for (
    let attempt = 1;
    attempt < MAX_CAPTURE_ATTEMPTS && !isSettled;
    attempt += 1
  ) {
    await page.waitForTimeout(RETAKE_DELAY_MS);
    const current = await shoot();
    isSettled = current.equals(previous);
    previous = current;
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, previous);
  if (!isSettled) {
    console.warn(
      `${path}: the screen kept changing across ${MAX_CAPTURE_ATTEMPTS} shots — mask carousels/tickers with --mask`,
    );
  }
  return { isSettled };
}
