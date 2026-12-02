---
name: pr-screenshots
description: Capture before/after screenshots of a UI change, upload them to an image-only branch of the same repo, and put a "Screen | Figma | Before | After | Diff" table in the PR body. Use when a PR changes anything visible (layout, copy, color, modal, button), when asked for "before/after screenshots", "PR screenshots", "visual diff", "스크린샷 표", "before/after 찍어줘", or "/pr-screenshots".
---

# PR screenshots (before / after / diff)

Produces a table like this in the PR body:

| Screen | Figma | Before | After | Diff |
| --- | --- | --- | --- | --- |
| Quote detail (390px) | design frame | base branch | PR branch | `2.4% changed` + red overlay + cropped before\|after close-ups |

Scripts live in `scripts/` next to this file (`${CLAUDE_SKILL_DIR}/scripts` in Claude Code). They need Node 20.11+ and git; `sharp` and `pixelmatch` install themselves into `scripts/node_modules` on first run. Run every command from the repository being worked on, not from the skill folder.

## When to add the table

- Add it when the PR changes something a user can see.
- Skip it for logic, types, tests, docs, or config only.
- If the repo has its own PR rules (CLAUDE.md, a PR template, a rule file), those win over the defaults here — section title, language, viewports.

## Steps

### 1. Decide the rows

One row per changed screen and viewport. Put the viewport in the label: `Quote detail (390px)`, `Dashboard (1440px)`. Typical viewports: mobile web 375 or 390, desktop 1440. If web and app both changed, make one table per app.

### 2. Capture Before and After

Before is the base branch's code, After is the PR branch's code. Same screen, same viewport, same data.

1. Start the dev server the way this repo does (check its README / CLAUDE.md / package.json scripts).
2. Capture **After** on the PR branch.
3. Switch only the changed files to base: `git stash` if needed, then `git checkout <base> -- <changed files>` (or check out the base branch in a second worktree on another port). Capture **Before** with the identical command.
4. Restore the working tree (`git checkout HEAD -- <files>`, `git stash pop`) and confirm `git status` is what it was.

Simple page that opens by URL:

```bash
node <skill>/scripts/capture.mjs --url http://localhost:3000/quotes/1 \
  --viewport 390x844 --out /tmp/shots/01-after.png
```

Options: `--full-page`, `--wait-for "<selector>"` (wait until visible), `--mask "<selector>"` (repeatable; hides carousels, tickers, timestamps), `--storage-state state.json` (logged-in session), `--scale 2`.

Screens that need clicks, login, or mocked APIs: write a short Playwright script and import the helper so both shots are taken the same way.

```js
import { captureStableScreenshot, seedPageRandomness } from "<skill>/scripts/stable-screenshot.mjs";

await seedPageRandomness(page);            // before page.goto — fixes Math.random
await page.route("**/api/quotes**", (route) => route.fulfill({ json: fixture }));
await page.goto("http://localhost:3000/quotes");
await page.getByRole("button", { name: "Add quote" }).click();
await captureStableScreenshot(page, { path: "after.png", mask: [page.locator(".banner")] });
```

`captureStableScreenshot` freezes animations and transitions, waits for fonts and images, scrolls to the top, and retakes until two consecutive shots are identical. If it warns that the screen kept changing, mask the moving element and capture again.

Never skip the screenshot because real data is missing. Mock the API response from the schema (`page.route`) or adjust URL state so the same UI path opens, and use the same mock for Before and After.

### 3. Figma column (optional)

If the change implements a Figma design, export the matching frame as PNG (Figma MCP `get_screenshot`, or the Figma REST images API) and pass it with `--figma` right after that row. One row with `--figma` adds the Figma column to the whole table; rows without it show `-`.

### 4. Upload and get the table

```bash
node <skill>/scripts/pr-screenshots.mjs --key <branch-name> \
  --row "Quote detail (390px)" 01-before.png 01-after.png --figma 01-figma.png \
  --row "New empty state (390px)" - 02-after.png
```

- `--key` — folder name on the image branch; use the working branch name. Uploading again with the same key replaces that folder.
- `-` as the before image — new screen; Before shows `(new screen)` and Diff shows `-`.
- `--width 480` — display width of each image (default 280; use wider for desktop).
- `--no-diff` — drop the Diff column (e.g. pure image swaps).
- `--lang ko` — Korean labels (`화면`, `2.4% 변경`, `(새 화면)`). Match the language of the PR.
- `--branch` (default `pr-screenshots`), `--remote` (default `origin`), `--host` (default `github.com`; set for GitHub Enterprise).
- `--dry-run <dir>` — write images to a local folder and print the table with local paths, without touching git. Use it to look at the diff images before uploading.

The script converts to PNG (max 1200px wide — WebP does not render in the GitHub mobile app), commits to the orphan branch through a temporary worktree, pushes, and prints the table. Images are linked as `https://github.com/<owner>/<repo>/blob/pr-screenshots/<key>/<file>?raw=true`, which works in private repos for anyone with repo access. No external image host, and nothing is committed to the working branch.

### 5. Check the result before pasting

- **"before and after are identical" warning** — the same screen was captured twice or the change did not apply. Capture again; do not publish that row.
- Open the `focus-N` close-ups (largest changes first, up to 3). Red areas unrelated to the changed files mean unstable capture (carousel, lazy image, time-based text) — mask and retake, or explain it in the PR body.
- Paste the table under a `## Screenshots` section of the PR body (or the section the repo's template uses).
- When later pushes change the screen again, recapture After and re-run with the same `--key`, then update the PR body.

## Notes

- The image branch has no history in common with the code and is never merged. Delete old folders on it whenever you like.
- The upload sets `HUSKY=0` so commit hooks meant for code do not run on the image branch.
- Pushing needs write access to the repo. In a sandbox that restricts pushes to one branch, ask the user before pushing to the image branch.
