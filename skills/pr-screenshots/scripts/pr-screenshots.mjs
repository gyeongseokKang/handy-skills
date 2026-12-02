#!/usr/bin/env node
/**
 * Upload before/after screenshots to an orphan image branch of the current
 * repository and print a markdown table for the PR body.
 *
 *   node pr-screenshots.mjs --key <branch-or-slug> \
 *     --row "Quote detail (390px)" before.png after.png [--figma figma.png] \
 *     [--row "…" - after2.png] \
 *     [--width 280] [--no-diff] [--lang en|ko] \
 *     [--branch pr-screenshots] [--remote origin] [--host github.com] [--dry-run <dir>]
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ensureDeps } from "./ensure-deps.mjs";

ensureDeps();
const { default: sharp } = await import("sharp");
const { LABELS, diffScreenshots, formatChangedRatio } =
  await import("./diff.mjs");

const MAX_WIDTH_PX = 1200;
const DIFF_COMPARE_WIDTH_PX = 600;
const ROW_VALUE_COUNT = 3;
const NO_BEFORE = "-";

const VALUE_FLAGS = {
  "--key": "key",
  "--branch": "branch",
  "--remote": "remote",
  "--host": "host",
  "--lang": "lang",
  "--dry-run": "dryRunDir",
};

function parseArgs(argv) {
  const options = {
    key: "",
    width: 280,
    rows: [],
    isDiffEnabled: true,
    branch: "pr-screenshots",
    remote: "origin",
    host: "github.com",
    lang: "en",
    dryRunDir: "",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg in VALUE_FLAGS) {
      options[VALUE_FLAGS[arg]] = argv[(i += 1)] ?? "";
    } else if (arg === "--width") {
      options.width = Number(argv[(i += 1)]);
    } else if (arg === "--no-diff") {
      options.isDiffEnabled = false;
    } else if (arg === "--row") {
      const [label, before, after] = argv.slice(i + 1, i + 1 + ROW_VALUE_COUNT);
      if (!label || !before || !after) {
        throw new Error('--row takes three values: "label" before after');
      }
      options.rows.push({ label, before, after, figma: null });
      i += ROW_VALUE_COUNT;
    } else if (arg === "--figma") {
      const lastRow = options.rows.at(-1);
      const figma = argv[(i += 1)];
      if (!lastRow || !figma) {
        throw new Error("--figma takes one image path and must follow a --row");
      }
      lastRow.figma = figma;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  if (!options.key || options.rows.length === 0) {
    throw new Error("--key and at least one --row are required");
  }
  if (!(options.lang in LABELS)) {
    throw new Error(`--lang must be one of: ${Object.keys(LABELS).join(", ")}`);
  }
  return options;
}

function toFolderName(value) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function git(args, cwd) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, HUSKY: "0" },
  }).trim();
}

function repoSlug(repoRoot, remote) {
  const url = git(["remote", "get-url", remote], repoRoot).replace(
    /\.git$/,
    "",
  );
  const [owner, repo] = url.split(/[/:]/).slice(-2);
  return `${owner}/${repo}`;
}

async function toPng(source, target) {
  await sharp(source)
    .resize({ width: MAX_WIDTH_PX, withoutEnlargement: true })
    .png({ compressionLevel: 9 })
    .toFile(target);
}

function openWorktree({ repoRoot, remote, branch }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pr-screenshots-"));
  const exists = git(["ls-remote", "--heads", remote, branch], repoRoot) !== "";
  if (exists) {
    git(["fetch", remote, branch], repoRoot);
    git(["worktree", "add", "--detach", dir, "FETCH_HEAD"], repoRoot);
    return { dir, tempBranch: null };
  }
  const tempBranch = `${branch}-tmp-${Date.now()}`;
  git(["worktree", "add", "--detach", dir], repoRoot);
  git(["switch", "--orphan", tempBranch], dir);
  return { dir, tempBranch };
}

async function writeRowImages({ row, name, dir, image, options, labels }) {
  const cells = [];
  if (options.hasFigma) {
    if (row.figma) {
      await toPng(row.figma, path.join(dir, `${name}-figma.png`));
      cells.push(image(`${name}-figma.png`));
    } else {
      cells.push("-");
    }
  }
  for (const [side, source] of [
    ["before", row.before],
    ["after", row.after],
  ]) {
    if (source === NO_BEFORE) {
      cells.push(labels.newScreen);
      continue;
    }
    await toPng(source, path.join(dir, `${name}-${side}.png`));
    cells.push(image(`${name}-${side}.png`));
  }
  if (!options.isDiffEnabled) {
    return cells;
  }
  if (row.before === NO_BEFORE) {
    return [...cells, "-"];
  }
  const diffPath = path.join(dir, `${name}-diff.png`);
  const { changedRatio, focusPaths } = await diffScreenshots({
    sharp,
    before: row.before,
    after: row.after,
    width: DIFF_COMPARE_WIDTH_PX,
    diffPath,
    focusPathOf: (index) => path.join(dir, `${name}-focus-${index}.png`),
  });
  const ratioLabel = formatChangedRatio(changedRatio, labels);
  if (changedRatio === 0) {
    console.error(
      `warning: "${row.label}" before and after are identical — was the same screen captured twice?`,
    );
    fs.rmSync(diffPath);
    return [...cells, ratioLabel];
  }
  const images = [diffPath, ...focusPaths].map((file) =>
    image(path.basename(file)),
  );
  return [...cells, [ratioLabel, ...images].join("<br>")];
}

async function buildTable({ options, dir, urlOf }) {
  const labels = LABELS[options.lang];
  const image = (file) => `<img src="${urlOf(file)}" width="${options.width}">`;
  const columns = [
    labels.screen,
    ...(options.hasFigma ? ["Figma"] : []),
    "Before",
    "After",
    ...(options.isDiffEnabled ? ["Diff"] : []),
  ];
  const lines = [
    `| ${columns.join(" | ")} |`,
    `| ${columns.map(() => "---").join(" | ")} |`,
  ];
  for (const [index, row] of options.rows.entries()) {
    const cells = await writeRowImages({
      row,
      name: String(index + 1).padStart(2, "0"),
      dir,
      image,
      options,
      labels,
    });
    lines.push(`| ${row.label} | ${cells.join(" | ")} |`);
  }
  return lines.join("\n");
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  options.hasFigma = options.rows.some((row) => row.figma);
  const key = toFolderName(options.key);
  if (!key) {
    throw new Error("--key must contain letters or digits (e.g. branch name)");
  }

  if (options.dryRunDir) {
    const dir = path.join(options.dryRunDir, key);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    console.log(
      await buildTable({ options, dir, urlOf: (file) => path.join(dir, file) }),
    );
    return;
  }

  const repoRoot = git(["rev-parse", "--show-toplevel"], process.cwd());
  const { remote, branch, host } = options;
  const slug = repoSlug(repoRoot, remote);
  const { dir: worktree, tempBranch } = openWorktree({
    repoRoot,
    remote,
    branch,
  });
  try {
    const dir = path.join(worktree, key);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const table = await buildTable({
      options,
      dir,
      urlOf: (file) =>
        `https://${host}/${slug}/blob/${branch}/${key}/${file}?raw=true`,
    });
    git(["add", "--all", key], worktree);
    if (git(["status", "--porcelain"], worktree) !== "") {
      git(["commit", "-m", `chore: ${key} screenshots`], worktree);
      git(["push", remote, `HEAD:refs/heads/${branch}`], worktree);
    }
    console.log(table);
  } finally {
    git(["worktree", "remove", "--force", worktree], repoRoot);
    if (tempBranch) {
      git(["branch", "-D", tempBranch], repoRoot);
    }
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
