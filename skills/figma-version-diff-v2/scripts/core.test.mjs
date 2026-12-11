import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { normalize, matchRecreated, differenceMask, magick, cached, hash } from './core.mjs';
import { buildReport } from './report.mjs';
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'figma-v2-test-'));
test('visual structure ignores IDs/names/root position but retains child position', () => {
  const a = { id:'1', name:'A', relativeTransform:[1], children:[{ id:'2', name:'B', relativeTransform:[2], text:'hi' }] };
  const b = { ...a, id:'3', name:'C', relativeTransform:[9], children:[{ ...a.children[0], id:'4' }] };
  assert.deepEqual(normalize(a), normalize(b));
  b.children[0].relativeTransform = [3];
  assert.notDeepEqual(normalize(a), normalize(b));
});
test('duplicate names stay ambiguous; unique structure pairs independently of order', () => {
  const screen = (id, structure) => ({ id, structure, name:'Home', page:'Page', context:'Section' });
  let aa = [screen('a','x'), screen('b','x')], bb = [screen('c','x'), screen('d','x')];
  assert.equal(matchRecreated(aa,bb).pairs.length,0);
  assert.equal(aa.length,2);
  aa = [screen('a','y'),screen('b','x')]; bb=[screen('c','x'),screen('d','y')];
  assert.deepEqual(matchRecreated(aa,bb).pairs.map(p=>p.map(x=>x.id)), [['d','a'],['c','b']]);
  assert.equal(aa.length,0);
});
test('cache detects partial writes and corrupted images', () => {
  const dir=temp(), file=path.join(dir,'a.png');
  try {
    fs.writeFileSync(file,'image'); assert.equal(cached(file),null);
    fs.writeFileSync(file+'.json',JSON.stringify({hash:hash('image'),width:2,height:2}));
    assert.ok(cached(file)); fs.writeFileSync(file,'broken'); assert.equal(cached(file),null);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
test('mask tolerance, changed area, size alignment and errors', () => {
  const dir=temp(), a=path.join(dir,'a.png'), b=path.join(dir,'b.png'), m=path.join(dir,'mask.png');
  try {
    magick(['-size','10x10','xc:white',a]);
    magick(['-size','10x10','xc:#fefefe',b]);
    assert.equal(differenceMask(a,b,m,0.03),0);
    magick(['-size','10x10','xc:white','-fill','black','-draw','rectangle 0,0 0,9',b]);
    assert.equal(differenceMask(a,b,m,0.03),0.1);
    magick(['-size','20x10','xc:black',b]);
    assert.equal(differenceMask(a,b,m,0.03),1);
    assert.throws(()=>differenceMask(a,path.join(dir,'missing'),m,0.03),/ImageMagick failed/);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
test('report escapes titles and page content', () => {
  const html=buildReport({title:'<script>bad</script>',beforeLabel:'a',afterLabel:'b',screenCounts:{before:0,after:0},unchanged:0,counts:{},coverage:{},ambiguous:[],limitations:[],settings:{colorTolerance:0.03,pixelThreshold:0.001},changes:[]});
  assert.ok(!html.includes('<script>bad'));
  assert.ok(html.includes('&lt;script&gt;bad'));
});
test('full pipeline resumes after worker failure and rejects mismatched inputs', () => {
  const dir=temp();
  try {
    const mock=path.join(dir,'mock.mjs');
    fs.writeFileSync(mock, `import fs from 'node:fs';import {spawnSync} from 'node:child_process';export class FigmaDocument {static fromFile(p){return new FigmaDocument(JSON.parse(fs.readFileSync(p,'utf8')))}constructor(nodes){this._figFile={pages:[{name:'Page',rootNodes:nodes}]}}listFontFamilies(){return []}}export class FigmaRenderer {constructor(d){this.d=d}async render(id){if(id===process.env.TEST_FAIL_ID)throw new Error('simulated failure');const n=this.d._figFile.pages[0].rootNodes.find(n=>n.id===id);const r=spawnSync('magick',['-size','10x10','xc:'+n.color,'png:-']);return {data:r.stdout,width:10,height:10}}dispose(){}}`);
    const node=(id,name,color)=>({id,name,type:'FRAME',size:{x:390,y:844},color});
    const a=path.join(dir,'a.fig'),b=path.join(dir,'b.fig'),out=path.join(dir,'out');
    fs.writeFileSync(a,JSON.stringify([node('a1','One','white'),node('a2','Two','white')]));
    fs.writeFileSync(b,JSON.stringify([node('b1','One','black'),node('b2','Two','white')]));
    const args=[fileURLToPath(new URL('./compare_versions.mjs',import.meta.url)),a,b,out,'--batch-size','1'];
    const run=extra=>spawnSync(process.execPath,args,{encoding:'utf8',timeout:30000,env:{...process.env,REFIG_MODULE_PATH:mock,...extra}});
    const failed=run({TEST_FAIL_ID:'b2'}); assert.notEqual(failed.status,0);
    assert.ok(!fs.existsSync(path.join(out,'report.json')));
    const resumed=run({TEST_FAIL_ID:''}); assert.equal(resumed.status,0,resumed.stderr);
    assert.match(resumed.stdout,/before: 2\/2 cached/); assert.match(resumed.stdout,/after: 1\/2 cached/);
    const report=JSON.parse(fs.readFileSync(path.join(out,'report.json')));
    assert.equal(report.counts.modified,1); assert.equal(report.counts.recreated,1);
    for(const c of report.changes)for(const key of ['before','after','diff'])if(c[key])assert.ok(fs.statSync(path.join(out,c[key])).size>0);
    const again=run({TEST_FAIL_ID:''});assert.equal(again.status,0,again.stderr);assert.doesNotMatch(again.stdout,/Rendered /);
    fs.appendFileSync(b,' '); const mismatch=run({TEST_FAIL_ID:''}); assert.notEqual(mismatch.status,0);assert.match(mismatch.stderr,/Cache belongs/);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
