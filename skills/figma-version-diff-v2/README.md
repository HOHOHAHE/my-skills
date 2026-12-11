# figma-version-diff-v2

Compare two Figma or FigJam snapshots and produce an HTML visual diff report,
using resumable batched rendering and conservative screen matching.

> This README is for humans browsing the repo. The agent-facing instructions
> live in [SKILL.md](SKILL.md).

## Usage

Invoke the skill with a Figma/FigJam link and what you want compared, e.g.:

```
/figma-version-diff-v2
幫我看 <Figma/FigJam 連結> 最近 2 週修改的部分
```

You can also supply two local `.fig` / `.jam` snapshot files directly.

## Requirements

- Node.js and npm
- ImageMagick (`magick`)

The runner installs its pinned renderer in a temporary directory and leaves
dependencies out of the workspace.

## Notes

- Shell scripts may lose their executable bit when pushed through the GitHub
  API. After cloning, run with `bash scripts/run_compare.sh ...` or restore
  the bit once with `chmod +x scripts/*.sh`.
- Never put Figma API tokens in reports or command output; keep credentials
  in environment variables.
