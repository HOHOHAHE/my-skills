---
name: figma-version-diff-v2
description: Compare two Figma or FigJam snapshots using resumable batched rendering and conservative screen matching, producing HTML visual differences. Use for version comparisons, not single-design reviews.
---

# Figma Version Diff v2

Produce an evidence-backed visual comparison between two snapshots. Prefer exact historical snapshots over reconstructing changes from names or timestamps.

## Acquire the snapshots

- If the user supplies two `.fig` or `.jam` files, use them directly.
- For two live links, export current local copies. Open **Show version history** only for requested historical endpoints. A `Can view` account may browse history but may not restore or name versions.
- To download a historical snapshot when direct export is unavailable, use that version’s **Duplicate** action, open the copy in Drafts, then **File → Save local copy**. Do not modify the source file. Tell the user about any draft copies created.
- For a date range, compare the earliest snapshot in range with the latest snapshot. State clearly that this is an aggregate endpoint comparison, not attribution of each change to an intermediate autosave.
- Do not request a token if UI access is sufficient. If an existing Figma API credential is used, keep it in an environment variable and never place it in a report or command output.

## Run the deterministic comparison

Use the bundled runner:

```bash
scripts/run_compare.sh BEFORE.jam AFTER.jam OUTPUT_DIR \
  --before-label "2026-08-21 10:11" \
  --after-label "2026-09-04 latest"
```

Defaults identify phone-sized FRAME/GROUP nodes, including those nested in non-screen containers: width 380–400 and height 800–1000. Nested candidates inside a selected screen are excluded. Inspect report coverage; adjust ranges for other screen sizes:

```bash
scripts/run_compare.sh BEFORE.fig AFTER.fig OUTPUT_DIR \
  --min-width 360 --max-width 440 --min-height 700 --max-height 1100
```

The runner requires Node.js, npm, and ImageMagick’s `magick`. It installs the pinned renderer in a temporary directory, applies `scripts/patch_refig.mjs` to eliminate `@grida/refig@0.0.7`’s per-page re-parsing and float allocation bottlenecks, and leaves dependencies out of the workspace.

## Interpret and verify

- Match persistent node IDs first. Recreated nodes require unique page/container/name matches, or unique visual structure within duplicate-name groups. Ambiguous candidates stay unmatched and appear in the report. Container renaming or recreated-and-renamed screens can remain unmatched; review visually.
- Ignore canvas-position changes. Treat pixel differences below the configured threshold as rendering noise; the default is `0.001` (0.1% of pixels).
- Distinguish a genuinely new design from a newly placed copy of a structurally existing design.
- For every modified screen, keep the before image, after image, and red-highlight image. Visually inspect these before reporting semantic changes.
- Do not infer user-facing meaning from node names alone. Add a concise human summary only when the visual evidence supports it.
- Verify `index.html`, `report.json`, and all referenced images exist. Open the report when practical.

Report the comparison labels, counts, notable changes, limitations, output link, and whether temporary Figma drafts were created.

## Resume and memory

Rendering runs in parallel worker processes (`--concurrency`, default `min(3, max(1, floor(cpus / 2)))`, range 1–8), eight screens per batch by default (`--batch-size`, range 1–32), at `--scale 1` by default (pass `--scale 2` for 2× resolution). Each screen is sliced to its minimal ancestor chain before rendering so workers avoid rebuilding entire FigJam pages, and each batch exits to release memory.

Re-run the same command and output directory to resume automatically. `.render-cache` stores atomic image checkpoints and hashes; corrupted images are rendered again. Source file hashes, scale, and worker identity guard reuse; `--batch-size` and `--concurrency` can be changed safely when resuming. Changed inputs or `--scale` require a new output directory. Keep the old skill and existing reports intact.

On memory failure, retry once with `--concurrency 1 --batch-size 1`; if one screen still fails, report the failing node and preserve its cache. Do not restart all work or keep increasing heap limits. Workers time out after five minutes. Use printed progress rather than assuming silence indicates success. A failed rerun may leave an older report; check exit status before claiming success.

## Metrics and reporting limits

`--color-tolerance 0.03` sets the per-channel color cutoff (default 3%). `--threshold 0.001` sets the changed-area fraction (default 0.1%). Red highlights and the metric share exactly the same mask. Different image sizes are aligned top-left and padded white. ImageMagick errors stop the run instead of being reported as visual changes.

Added/removed counts mean unmatched placements, not confirmed product changes. Visual structure hashes exclude node IDs, names, absolute bounds and root canvas transforms, preserving child layout. They do not resolve external component/image dependencies or font availability; independently check affected screens if these dependencies changed. Record renderer and font limitations. Inspect every modified triplet before semantic claims, and review unmatched nodes for copies/renames.

Run `node --test scripts/core.test.mjs` for regression tests covering matching, masks, cache corruption and mock-renderer end-to-end resume. JSON/HTML are published after referenced images are validated. Temporary renderer installation requires network access; design files remain local during comparison.
