import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import crypto from 'node:crypto';
const job = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const { FigmaDocument, FigmaRenderer } = await import(pathToFileURL(process.env.REFIG_MODULE_PATH));
const document = FigmaDocument.fromFile(job.source);
document.listFontFamilies();
const renderer = new FigmaRenderer(document);
try {
  for (const item of job.items) {
    const result = await renderer.render(item.id, { format: 'png', scale: job.scale });
    const buffer = Buffer.from(result.data);
    if (!buffer.length || !result.width || !result.height) throw new Error(`Empty render: ${item.id}`);
    fs.writeFileSync(item.file + '.tmp', buffer);
    fs.renameSync(item.file + '.tmp', item.file);
    const meta = { hash: crypto.createHash('sha256').update(buffer).digest('hex'), width: result.width, height: result.height };
    fs.writeFileSync(item.file + '.json.tmp', JSON.stringify(meta));
    fs.renameSync(item.file + '.json.tmp', item.file + '.json');
    console.log(`Rendered ${item.id}: ${item.name}`);
  }
} finally { renderer.dispose(); }
