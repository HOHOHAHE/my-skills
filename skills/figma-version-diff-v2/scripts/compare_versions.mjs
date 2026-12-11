import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { serialize } from "node:v8";
import { spawn } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";
import { normalize, matchRecreated, magick, differenceMask, cached } from './core.mjs';
import { buildReport } from './report.mjs';

const argv = process.argv.slice(2);
if (argv.length < 3 || !process.env.REFIG_MODULE_PATH) {
  console.error("Usage: compare_versions.mjs BEFORE.fig AFTER.fig OUTPUT_DIR [options]");
  process.exit(2);
}

const [beforeFile, afterFile, outputDir] = argv.splice(0, 3);
const defaultConcurrency = Math.min(3, Math.max(1, Math.floor((os.cpus()?.length || 2) / 2)));
const options = {
  beforeLabel: path.basename(beforeFile),
  afterLabel: path.basename(afterFile),
  minWidth: 380,
  maxWidth: 400,
  minHeight: 800,
  maxHeight: 1000,
  threshold: 0.001,
  title: "Figma version comparison",
  batchSize: 8,
  concurrency: defaultConcurrency,
  scale: 1,
  colorTolerance: 0.03,
  morphology: "",
};
const optionMap = {
  "--before-label": "beforeLabel",
  "--after-label": "afterLabel",
  "--min-width": "minWidth",
  "--max-width": "maxWidth",
  "--min-height": "minHeight",
  "--max-height": "maxHeight",
  "--threshold": "threshold",
  "--title": "title",
  "--batch-size": "batchSize",
  "--concurrency": "concurrency",
  "--scale": "scale",
  "--color-tolerance": "colorTolerance",
  "--morphology": "morphology",
};
for (let index = 0; index < argv.length; index += 2) {
  const key = optionMap[argv[index]];
  if (!key || argv[index + 1] === undefined) throw new Error(`Unknown or incomplete option: ${argv[index]}`);
  options[key] = ["beforeLabel", "afterLabel", "title", "morphology"].includes(key) ? argv[index + 1] : Number(argv[index + 1]);
}
if (![options.minWidth, options.maxWidth, options.minHeight, options.maxHeight, options.threshold].every(Number.isFinite)) throw new Error("Numeric options must be valid numbers");
if (options.minWidth > options.maxWidth || options.minHeight > options.maxHeight || options.minWidth <= 0 || options.minHeight <= 0 || options.threshold <= 0 || options.threshold > 1 || !Number.isFinite(options.colorTolerance) || options.colorTolerance < 0 || options.colorTolerance >= 1 || !Number.isInteger(options.batchSize) || options.batchSize < 1 || options.batchSize > 32 || !Number.isInteger(options.concurrency) || options.concurrency < 1 || options.concurrency > 8 || !Number.isFinite(options.scale) || options.scale <= 0 || options.scale > 4) throw new Error('Invalid dimensions, thresholds, scale, concurrency or batch size');

const { FigmaDocument } = await import(pathToFileURL(process.env.REFIG_MODULE_PATH));
const assetsDir = path.join(outputDir, "assets");
const beforeDir = path.join(assetsDir, "before");
const afterDir = path.join(assetsDir, "after");
const diffDir = path.join(assetsDir, "diff");
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "figma-version-diff-"));
process.on('exit', () => fs.rmSync(tempDir, { recursive: true, force: true }));
for (const directory of [outputDir, beforeDir, afterDir, diffDir]) fs.mkdirSync(directory, { recursive: true });

const hash = (value) => crypto.createHash("sha256").update(value).digest("hex");
const slug = (value) => String(value || "screen").normalize("NFKD").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 64) || "screen";

function openDocument(file) {
  const document = FigmaDocument.fromFile(file);
  document.listFontFamilies();
  if (!document._figFile?.pages) throw new Error(`Could not parse ${file}`);
  return document;
}

const coverage = [];
function collectScreens(document) {
  const screens = [];
  let excludedSize = 0;
  function walk(node, parent, pageName, pageMeta, ancestors = [], ancestorNodes = [], insideScreen = false) {
    const width = node.size?.x ?? 0;
    const height = node.size?.y ?? 0;
    const candidate = ["FRAME", "GROUP"].includes(node.type)
      && width >= options.minWidth && width <= options.maxWidth
      && height >= options.minHeight && height <= options.maxHeight
      && !insideScreen;
    if (candidate) screens.push({ id: node.id, name: node.name || "Untitled", page: pageName, context: ancestors.join('/'), node, pageMeta, ancestorNodes });
    else if (!insideScreen && ['FRAME', 'GROUP'].includes(node.type)) excludedSize++;
    for (const child of node.children || []) walk(child, node, pageName, pageMeta, [...ancestors, node.name || node.type], [...ancestorNodes, node], insideScreen || candidate);
  }
  for (const page of document._figFile.pages) {
    const { rootNodes, ...pageMeta } = page;
    for (const root of rootNodes) walk(root, null, page.name, pageMeta);
  }
  coverage.push({ selected: screens.length, excludedSize, note: 'Nested candidates inside selected screens excluded; excludedSize counts non-matching frames/groups.' });
  return screens;
}

const structureHash = (screen) => hash(JSON.stringify(normalize(screen.node)));

async function render(renderer, screen) {
  const result = cached(cachePath(renderer, screen));
  if (!result) throw new Error(`Missing or invalid render: ${renderer}/${screen.id}`);
  return result;
}

function pixelDifference(left, right, key) {
  if (left.hash === right.hash) return 0;
  const leftPath = path.join(tempDir, `${key}-left.png`);
  const rightPath = path.join(tempDir, `${key}-right.png`);
  fs.writeFileSync(leftPath, left.buffer);
  fs.writeFileSync(rightPath, right.buffer);
  const morphArgs = options.morphology ? options.morphology.trim().split(/\s+/) : null;
  return differenceMask(leftPath, rightPath, path.join(tempDir, `${key}-mask.png`), options.colorTolerance, morphArgs);
}

function saveImage(side, screen, rendered) {
  const fileName = `${screen.id.replace(":", "-")}-${slug(screen.name)}.png`;
  fs.writeFileSync(path.join(side === "before" ? beforeDir : afterDir, fileName), rendered.buffer);
  return `assets/${side}/${fileName}`;
}

function makeHighlight(change) {
  const key = change.id.replace(":", "-");
  const mask = path.join(tempDir, `${key}-mask.png`);
  const overlay = path.join(tempDir, `${key}-overlay.png`);
  const output = path.join(diffDir, `${key}-highlight.png`);
  const afterPath = path.join(outputDir, change.after);
  const size = magick(['identify', '-format', '%wx%h', mask]);
  magick(["-size", size, "xc:#ff1744", mask, "-alpha", "off", "-compose", "CopyOpacity", "-composite", overlay]);
  magick([afterPath, '-background', 'white', '-gravity', 'NorthWest', '-extent', size, overlay, "-compose", "over", "-composite", output]);
  return `assets/diff/${key}-highlight.png`;
}

const beforeDocument = openDocument(beforeFile);
const afterDocument = openDocument(afterFile);
const beforeScreens = collectScreens(beforeDocument).map((screen) => ({ ...screen, structure: structureHash(screen) }));
const afterScreens = collectScreens(afterDocument).map((screen) => ({ ...screen, structure: structureHash(screen) }));
if (!beforeScreens.length && !afterScreens.length) throw new Error("No screen candidates matched the configured dimensions");

const beforeById = new Map(beforeScreens.map((screen) => [screen.id, screen]));
const afterById = new Map(afterScreens.map((screen) => [screen.id, screen]));
const beforeStructures = new Set(beforeScreens.map((screen) => screen.structure));
const afterStructures = new Set(afterScreens.map((screen) => screen.structure));
const suspected = [];
const added = [];
const removed = [];
const metadataChanges = [];
let unchanged = 0;

for (const previous of beforeScreens) {
  const current = afterById.get(previous.id);
  if (!current) removed.push(previous);
  else if (previous.structure !== current.structure) suspected.push([previous, current]);
  else {
    unchanged += 1;
    if (previous.name !== current.name || previous.page !== current.page) metadataChanges.push({ before: previous.name, after: current.name, id: current.id });
  }
}
for (const current of afterScreens) if (!beforeById.has(current.id)) added.push(current);

const { pairs: recreated, ambiguous } = matchRecreated(added, removed);

console.log(`Candidates: before=${beforeScreens.length}, after=${afterScreens.length}, suspected=${suspected.length}, recreated=${recreated.length}, added=${added.length}, removed=${removed.length}`);
const beforeRenderer = 'before', afterRenderer = 'after';
const cacheDir = path.join(outputDir, '.render-cache');
fs.mkdirSync(cacheDir, { recursive: true });
function cachePath(side, screen) { return path.join(cacheDir, `${side}-${hash(screen.id)}.png`); }
const provenance = { version: 2, before: hash(fs.readFileSync(beforeFile)), after: hash(fs.readFileSync(afterFile)), scale: options.scale, renderer: '@grida/refig@0.0.7', worker: hash(fs.readFileSync(new URL('./render_worker.mjs', import.meta.url))) };
const manifestFile = path.join(cacheDir, 'manifest.json');
if (fs.existsSync(manifestFile) && fs.readFileSync(manifestFile, 'utf8') !== JSON.stringify(provenance)) throw new Error('Cache belongs to different inputs or renderer settings. Choose a new output directory.');
fs.writeFileSync(manifestFile, JSON.stringify(provenance));
const neededBefore = [...suspected, ...recreated].map(pair => pair[0]).concat(removed);
const neededAfter = [...suspected, ...recreated].map(pair => pair[1]).concat(added);
const workerScript = fileURLToPath(new URL('./render_worker.mjs', import.meta.url));
function runRenderBatch(jobFile, timeoutMs = 300000) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [workerScript, jobFile], { stdio: 'inherit' });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 5000).unref();
    }, timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (timedOut) reject(new Error('ETIMEDOUT'));
      else if (code !== 0) reject(new Error(signal || String(code)));
      else resolve();
    });
  });
}
for (const [side, source, document, screens] of [['before', beforeFile, beforeDocument, neededBefore], ['after', afterFile, afterDocument, neededAfter]]) {
  const missing = screens.filter(screen => !cached(cachePath(side, screen)));
  const canSlice = Boolean(document._figFile?.metadata && document._figFile?.zip_files);
  console.log(`${side}: ${screens.length - missing.length}/${screens.length} cached; ${missing.length} to render (batch=${options.batchSize}, concurrency=${options.concurrency}, scale=${options.scale}${canSlice ? ', sliced' : ''})`);
  const batches = [];
  let imagesDir = null;
  let metadata = null;
  if (missing.length) {
    if (canSlice) {
      imagesDir = path.join(tempDir, `images-${side}`);
      const slicesDir = path.join(tempDir, `slices-${side}`);
      fs.mkdirSync(imagesDir, { recursive: true });
      fs.mkdirSync(slicesDir, { recursive: true });
      metadata = document._figFile.metadata;
      for (const [key, data] of Object.entries(document._figFile.zip_files)) {
        if (!key.startsWith('images/')) continue;
        const name = key.slice('images/'.length);
        if (!name || name.includes('/') || name.includes('..')) continue;
        fs.writeFileSync(path.join(imagesDir, name), data);
      }
      const prepared = missing.map(screen => {
        const root = screen.ancestorNodes.reduceRight((child, ancestor) => ({ ...ancestor, children: [child] }), screen.node);
        const sliceData = serialize({ ...screen.pageMeta, rootNodes: [root] });
        const sliceFile = path.join(slicesDir, `${hash(screen.id)}.bin`);
        fs.writeFileSync(sliceFile, sliceData);
        return { id: screen.id, name: screen.name, file: cachePath(side, screen), sliceFile, weight: sliceData.byteLength };
      }).sort((a, b) => b.weight - a.weight);
      const bucketCount = Math.ceil(prepared.length / options.batchSize);
      const buckets = Array.from({ length: bucketCount }, () => ({ weight: 0, items: [] }));
      for (const item of prepared) {
        let best = null;
        for (const bucket of buckets) {
          if (bucket.items.length >= options.batchSize) continue;
          if (!best || bucket.weight < best.weight) best = bucket;
        }
        best.weight += item.weight + 1e5;
        best.items.push({ id: item.id, name: item.name, file: item.file, sliceFile: item.sliceFile });
      }
      for (const bucket of buckets) if (bucket.items.length) batches.push(bucket.items);
    } else {
      for (let offset = 0; offset < missing.length; offset += options.batchSize) {
        batches.push(missing.slice(offset, offset + options.batchSize).map(screen => ({ id: screen.id, name: screen.name, file: cachePath(side, screen) })));
      }
    }
  }
  for (const screen of screens) { screen.node = null; screen.ancestorNodes = null; screen.pageMeta = null; }
  let completed = screens.length - missing.length;
  let nextIndex = 0;
  const errors = [];
  const workerCount = Math.min(options.concurrency, batches.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      if (errors.length) return;
      const batchIndex = nextIndex++;
      if (batchIndex >= batches.length) return;
      const items = batches[batchIndex];
      const jobFile = path.join(tempDir, `job-${side}-${batchIndex}.json`);
      fs.writeFileSync(jobFile, JSON.stringify({ source, scale: options.scale, sliced: canSlice, imagesDir, metadata, items }));
      try {
        await runRenderBatch(jobFile);
        completed += items.length;
        console.log(`${side}: ${completed}/${screens.length} complete`);
      } catch (error) {
        const ids = items.map(item => item.id).join(', ');
        errors.push(`batch ${batchIndex} [${ids}]: ${error.message}`);
      }
    }
  }));
  if (errors.length) {
    throw new Error(`Render batch failed (${errors[0]}). Re-run to resume; reduce --concurrency 1 --batch-size 1 for memory failures.`);
  }
}
const changes = [];

for (const [previous, current] of suspected) {
  const beforeRender = await render(beforeRenderer, previous);
  const afterRender = await render(afterRenderer, current);
  const difference = pixelDifference(beforeRender, afterRender, current.id.replace(":", "-"));
  if (difference < options.threshold && beforeRender.width === afterRender.width && beforeRender.height === afterRender.height) {
    unchanged += 1;
    if (previous.name !== current.name || previous.page !== current.page) metadataChanges.push({ before: previous.name, after: current.name, id: current.id });
  } else {
    changes.push({ type: "modified", id: current.id, name: current.name, oldName: previous.name, page: current.page, difference, before: saveImage("before", previous, beforeRender), after: saveImage("after", current, afterRender) });
  }
}

for (const [previous, current] of recreated) {
  const beforeRender = await render(beforeRenderer, previous);
  const afterRender = await render(afterRenderer, current);
  const difference = pixelDifference(beforeRender, afterRender, current.id.replace(":", "-"));
  changes.push({
    type: difference < options.threshold && beforeRender.width === afterRender.width && beforeRender.height === afterRender.height ? "recreated" : "modified",
    id: current.id,
    oldId: previous.id,
    name: current.name,
    page: current.page,
    difference,
    recreated: true,
    before: saveImage("before", previous, beforeRender),
    after: saveImage("after", current, afterRender),
  });
}

for (const current of added) {
  const rendered = await render(afterRenderer, current);
  changes.push({ type: beforeStructures.has(current.structure) ? "reused" : "added", id: current.id, name: current.name, page: current.page, after: saveImage("after", current, rendered) });
}
for (const previous of removed) {
  const rendered = await render(beforeRenderer, previous);
  changes.push({ type: afterStructures.has(previous.structure) ? "relocated" : "removed", id: previous.id, name: previous.name, page: previous.page, before: saveImage("before", previous, rendered) });
}

for (const change of changes) {
  if (change.type !== "modified") continue;
  change.summary = change.recreated
    ? `Same-named screen was recreated with a new node ID; ${(change.difference * 100).toFixed(2)}% of rendered pixels changed.`
    : `${(change.difference * 100).toFixed(2)}% of rendered pixels changed.`;
  change.diff = makeHighlight(change);
}
fs.rmSync(tempDir, { recursive: true, force: true });

const typeOrder = { added: 0, modified: 1, reused: 2, removed: 3, recreated: 4, relocated: 5 };
changes.sort((a, b) => typeOrder[a.type] - typeOrder[b.type] || a.page.localeCompare(b.page) || a.name.localeCompare(b.name));
const counts = Object.fromEntries(Object.keys(typeOrder).map((type) => [type, changes.filter((change) => change.type === type).length]));
const report = { title: options.title, beforeLabel: options.beforeLabel, afterLabel: options.afterLabel, screenCounts: { before: beforeScreens.length, after: afterScreens.length }, counts, unchanged, metadataChanges, settings: { dimensions: [options.minWidth, options.maxWidth, options.minHeight, options.maxHeight], pixelThreshold: options.threshold }, changes };
Object.assign(report, { provenance, coverage: { before: coverage[0], after: coverage[1] }, ambiguous, limitations: ['Unmatched nodes are not confirmed product additions/removals.', 'External renderer fidelity and fonts require visual verification.', 'Structure matching does not resolve external component or asset dependencies.'] });
report.settings.colorTolerance = options.colorTolerance;
report.settings.morphology = options.morphology || 'none';
report.settings.scale = options.scale;
report.settings.batchSize = options.batchSize;
report.settings.concurrency = options.concurrency;
for (const change of changes) for (const field of ['before', 'after', 'diff']) if (change[field]) magick(['identify', path.join(outputDir, change[field])]);
fs.writeFileSync(path.join(outputDir, "report.json.tmp"), JSON.stringify(report, null, 2));
fs.renameSync(path.join(outputDir, "report.json.tmp"), path.join(outputDir, "report.json"));

fs.writeFileSync(path.join(outputDir, "index.html.tmp"), buildReport(report));
fs.renameSync(path.join(outputDir, 'index.html.tmp'), path.join(outputDir, 'index.html'));
console.log(`Report: ${path.join(outputDir, "index.html")}`);
console.log(JSON.stringify({ counts, unchanged, metadataChanges: metadataChanges.length }));
