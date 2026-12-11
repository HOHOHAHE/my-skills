import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PATCH_MARKER = "/* figma-version-diff-v2 fast-patch */";

const FAST_READ_F32 = `${PATCH_MARKER}
const _f32U8 = new Uint8Array(4);
const _f32View = new DataView(_f32U8.buffer);
function readF32LE(bytes, offset) {
	_f32U8[0] = bytes[offset];
	_f32U8[1] = bytes[offset + 1];
	_f32U8[2] = bytes[offset + 2];
	_f32U8[3] = bytes[offset + 3];
	return _f32View.getFloat32(0, true);
}`;

const FAST_EXTRACT_PAGES = `\t\tfunction extractPages(figData, options = {}) {
\t\t\tconst nodeChanges = figData.message.nodeChanges || [];
\t\t\tconst guidToKiwi = buildGuidToKiwiMap(nodeChanges);
\t\t\tconst { flat, guidToNode } = buildFlatFigmaNodes(nodeChanges, figData.message);
\t\t\tbuildChildrenRelationsInPlace(flat, guidToNode, guidToKiwi);
\t\t\tconst byParent = new Map();
\t\t\tfor (const node of flat) {
\t\t\t\tconst parentGuid = guidToKiwi.get(node.id)?.parentIndex?.guid;
\t\t\t\tif (!parentGuid) continue;
\t\t\t\tconst key = iofigma.kiwi.guid(parentGuid);
\t\t\t\tlet list = byParent.get(key);
\t\t\t\tif (!list) {
\t\t\t\t\tlist = [];
\t\t\t\t\tbyParent.set(key, list);
\t\t\t\t}
\t\t\t\tlist.push(node);
\t\t\t}
\t\t\treturn nodeChanges.filter((nc) => nc.type === "CANVAS" && !nc.internalOnly).map((canvas) => {
\t\t\t\tconst rootNodes = canvas.guid ? (byParent.get(iofigma.kiwi.guid(canvas.guid)) || []) : [];
\t\t\t\tflattenInstancesInPlace({
\t\t\t\t\trootNodes,
\t\t\t\t\tguidToNode,
\t\t\t\t\tguidToKiwi,
\t\t\t\t\toptions
\t\t\t\t});
\t\t\t\treturn {
\t\t\t\t\tname: canvas.name || "Untitled Page",
\t\t\t\t\tcanvas,
\t\t\t\t\trootNodes,
\t\t\t\t\tsortkey: canvas.parentIndex?.position ?? ""
\t\t\t\t};
\t\t\t});
\t\t}`;

function replaceBlock(source, startMarker, endMarker, replacement, label) {
  const start = source.indexOf(startMarker);
  if (start === -1) throw new Error(`Could not locate ${label} start in @grida/refig bundle`);
  const end = source.indexOf(endMarker, start + startMarker.length);
  if (end === -1) throw new Error(`Could not locate ${label} end in @grida/refig bundle`);
  return source.slice(0, start) + replacement + source.slice(end + endMarker.length);
}

export function patchRefigSource(source) {
  if (source.includes(PATCH_MARKER)) return source;
  let patched = replaceBlock(source, "function readF32LE(bytes, offset) {", "\n}", FAST_READ_F32, "readF32LE");
  patched = replaceBlock(patched, "\t\tfunction extractPages(figData, options) {", "\n\t\t}", FAST_EXTRACT_PAGES, "extractPages");
  return patched;
}

export function patchRefigDist(distDir) {
  const files = fs.readdirSync(distDir).filter((file) => /^lib-.*\.mjs$/.test(file));
  if (!files.length) throw new Error(`Could not locate lib-*.mjs in ${distDir}`);
  const target = path.join(distDir, files[0]);
  const original = fs.readFileSync(target, "utf8");
  const patched = patchRefigSource(original);
  if (patched !== original) fs.writeFileSync(target, patched, "utf8");
  return target;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const distDir = process.argv[2];
  if (!distDir) {
    console.error("Usage: patch_refig.mjs <refig-dist-dir>");
    process.exit(2);
  }
  patchRefigDist(distDir);
}
