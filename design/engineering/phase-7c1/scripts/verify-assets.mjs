import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';

const assets=new URL('../assets/',import.meta.url);
const original=new URL('../../../artwork/code-detective-3d/production-hero/',import.meta.url);
const open=async url=>{
  const file=await readFile(url);
  const end=20+file.readUInt32LE(12);
  return {file,doc:JSON.parse(file.toString('utf8',20,end)),bin:file.subarray(end+8)};
};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const results=[];
let authored=[];
for (const tier of ['ultra','balanced','efficient']) {
  const base=await open(new URL('code-detective-'+tier+'.glb',original));
  const variant=await open(new URL('workspace-code-detective-'+tier+'.glb',assets));
  assert(variant.bin.subarray(0,base.bin.length).equals(base.bin));
  for (const key of ['images','textures','skins','samplers']) assert.deepEqual(variant.doc[key],base.doc[key]);
  assert.deepEqual(variant.doc.materials.slice(0,base.doc.materials.length),base.doc.materials);
  assert.deepEqual(variant.doc.meshes.slice(0,base.doc.meshes.length),base.doc.meshes);
  assert.deepEqual(variant.doc.animations.slice(0,base.doc.animations.length),base.doc.animations);
  const clips=variant.doc.animations.slice(base.doc.animations.length).map(clip=>{
    const duration=Math.max(...clip.samplers.map(s=>variant.doc.accessors[s.input].max[0]));
    let moving=0;
    for(const {output} of clip.samplers) {
      const accessor=variant.doc.accessors[output];
      const view=variant.doc.bufferViews[accessor.bufferView];
      const start=(view.byteOffset??0)+(accessor.byteOffset??0);
      const bytes=variant.bin.subarray(start,start+accessor.count*16);
      for(let i=16;i<bytes.length;i+=16) {
        if(!bytes.subarray(0,16).equals(bytes.subarray(i,i+16))) {moving++;break;}
      }
    }
    assert(duration>0 && moving>0,clip.name+' must have animated joints');
    return {name:clip.name,duration,moving};
  });
  if (authored.length) assert.deepEqual(clips,authored);
  else authored=clips;
  const hand=variant.doc.nodes.find(node=>node.name==='Hand.L');
  assert(hand.children.some(i=>variant.doc.nodes[i].name==='Workspace Tablet'));
  const saved=base.doc.animations.map(clip=>[clip.name,Math.max(...clip.samplers.map(s=>base.doc.accessors[s.input].max[0]))]);
  results.push({tier,originalHash:hash(base.file),derivedHash:hash(variant.file),originalBytes:base.file.length,
    derivedBytes:variant.file.length,originalClips:saved,embeddedCharacterBuffersMatch:true});
}
await writeFile(new URL('../evidence/asset-verification.json',import.meta.url),JSON.stringify({results,authored},null,2)+'\n');
console.log('Verified '+results.length+' untouched original families and '+authored.length+' moving workspace actions across all derived variants.');
