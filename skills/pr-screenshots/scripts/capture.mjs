#!/usr/bin/env node
/**
 * Capture one stable screenshot of a URL.
 *
 *   node capture.mjs --url http://localhost:3000/quotes --out before.png \
 *     [--viewport 390x844] [--full-page] [--wait-for "css or text=…"] \
 *     [--mask ".carousel"]… [--storage-state state.json] [--scale 2]
 *
 * Playwright is resolved from the current project first, then globally.
 * For flows that need clicks, logins or API mocks, write a Playwright script
 * and import `captureStableScreenshot` from ./stable-screenshot.mjs instead.
 */
import { createRequire } from "node:module";
import path from "node:path";

import {
  captureStableScreenshot,
  seedPageRandomness,
} from "./stable-screenshot.mjs";

const VALUE_FLAGS = {
  "--url": "url",
  "--out": "out",
  "--viewport": "viewport",
  "--wait-for": "waitFor",
  "--storage-state": "storageState",
  "--scale": "scale",
};

function parseArgs(argv) {
  const options = {
    url: "",
    out: "",
    viewport: "390x844",
    waitFor: "",
    storageState: "",
    scale: "2",
    isFullPage: false,
    masks: [],
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg in VALUE_FLAGS) {
      options[VALUE_FLAGS[arg]] = argv[(i += 1)] ?? "";
    } else if (arg === "--full-page") {
      options.isFullPage = true;
    } else if (arg === "--mask") {
      options.masks.push(argv[(i += 1)] ?? "");
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  if (!options.url || !options.out) {
    throw new Error("--url and --out are required");
  }
  const [width, height] = options.viewport.split("x").map(Number);
  if (!width || !height) {
    throw new Error("--viewport must look like 390x844");
  }
  return { ...options, width, height };
}

function loadChromium() {
  const requireFromProject = createRequire(
    path.join(process.cwd(), "package.json"),
  );
  for (const name of ["playwright", "@playwright/test", "playwright-core"]) {
    for (const load of [requireFromProject, createRequire(import.meta.url)]) {
      try {
        return load(name).chromium;
      } catch {
        continue;
      }
    }
  }
  throw new Error(
    "Playwright not found — install it in this project (npm i -D playwright)",
  );
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const browser = await loadChromium().launch();
  try {
    const context = await browser.newContext({
      viewport: { width: options.width, height: options.height },
      deviceScaleFactor: Number(options.scale),
      ...(options.storageState ? { storageState: options.storageState } : {}),
    });
    const page = await context.newPage();
    await seedPageRandomness(page);
    await page.goto(options.url, { waitUntil: "domcontentloaded" });
    if (options.waitFor) {
      await page.locator(options.waitFor).first().waitFor({ state: "visible" });
    }
    const { isSettled } = await captureStableScreenshot(page, {
      path: options.out,
      fullPage: options.isFullPage,
      mask: options.masks.map((selector) => page.locator(selector)),
    });
    console.log(`${options.out}${isSettled ? "" : " (not settled)"}`);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
