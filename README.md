# handy-skills

Agent skills I use across repos. Works with Claude Code (plugin) and any agent that reads `SKILL.md` folders (Cursor, Codex, …).

## Skills

| Skill | What it does | Result |
| --- | --- | --- |
| [`pr-screenshots`](skills/pr-screenshots/SKILL.md) | Captures stable before/after screenshots, uploads them to an image-only branch of the same repo, and prints a `Screen \| Figma \| Before \| After \| Diff` table for the PR body. The Diff column has the changed-pixel ratio, a red overlay, and cropped before\|after close-ups. | <img src="docs/pr-screenshots-result.png" width="480" alt="PR body table with Figma, Before, After and Diff columns"> |

## Install

**Claude Code (plugin)**

```
/plugin marketplace add gyeongseokKang/handy-skills
/plugin install handy-skills@handy-skills
```

Then ask for "before/after screenshots for this PR" or run `/handy-skills:pr-screenshots`.

**Any agent (`skills` CLI)** — copies the skill into the current repo:

```bash
npx skills add gyeongseokKang/handy-skills
```

**Manual** — copy `skills/pr-screenshots` into `.claude/skills/` (or your agent's skills folder).

## Requirements

- Node 20.11+ and git
- Playwright in the project (or globally) for capturing
- `sharp` and `pixelmatch` install themselves into the skill's `scripts/node_modules` on first run (already gitignored)

## Develop

```bash
cd skills/pr-screenshots/scripts
npm install
npm test
```

## License

MIT
