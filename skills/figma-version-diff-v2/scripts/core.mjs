import fs from 'node:fs';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
export const hash = value => crypto.createHash('sha256').update(value).digest('hex');
export function normalize(value, root = true) {
  if (Array.isArray(value)) return value.map(item => normalize(item, false));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().filter(key => !['id', 'name', 'absoluteBoundingBox', 'absoluteRenderBounds'].includes(key) && !(root && key === 'relativeTransform')).map(key => [key, normalize(value[key], false)]));
}
export function matchRecreated(added, removed) {
  const pairs = [], ambiguous = [];
  const key = s => JSON.stringify([s.page, s.context, s.name]);
  for (const group of new Set(added.map(key))) {
    const aa = added.filter(s => key(s) === group), bb = removed.filter(s => key(s) === group);
    if (aa.length === 1 && bb.length === 1) { pairs.push([bb[0], aa[0]]); continue; }
    for (const a of aa) {
      const b = bb.filter(s => s.structure === a.structure);
      if (b.length === 1 && aa.filter(s => s.structure === a.structure).length === 1) pairs.push([b[0], a]);
      else if (bb.length) ambiguous.push({ id: a.id, name: a.name, reason: 'Non-unique match; review unmatched nodes.' });
    }
  }
  for (const [b, a] of pairs) { added.splice(added.indexOf(a), 1); removed.splice(removed.indexOf(b), 1); }
  return { pairs, ambiguous };
}
export function magick(args) {
  const r = spawnSync('magick', args, { encoding: 'utf8', timeout: 60000 });
  if (r.error || r.status !== 0) throw new Error(`ImageMagick failed: ${r.error?.message || r.stderr}`);
  return r.stdout.trim();
}
export function differenceMask(left, right, mask, tolerance, morphology = null) {
  const sizes = [left, right].map(file => magick(['identify', '-format', '%w %h', file]).split(' ').map(Number));
  const size = `${Math.max(...sizes.map(x => x[0]))}x${Math.max(...sizes.map(x => x[1]))}`;
  const morphArgs = Array.isArray(morphology) && morphology.length ? ['-morphology', ...morphology] : [];
  magick([left, right, '-background', 'white', '-alpha', 'remove', '-alpha', 'off', '-gravity', 'NorthWest', '-extent', size, '-compose', 'difference', '-composite', '-separate', '-evaluate-sequence', 'max', '-threshold', `${tolerance * 100}%`, ...morphArgs, mask]);
  const ratio = Number(magick([mask, '-format', '%[fx:mean]', 'info:']));
  if (!Number.isFinite(ratio)) throw new Error('Invalid difference metric');
  return ratio;
}
export function cached(file) {
  try {
    const buffer = fs.readFileSync(file), meta = JSON.parse(fs.readFileSync(file + '.json', 'utf8'));
    return hash(buffer) === meta.hash && meta.width > 0 && meta.height > 0 ? { ...meta, buffer } : null;
  } catch { return null; }
}
