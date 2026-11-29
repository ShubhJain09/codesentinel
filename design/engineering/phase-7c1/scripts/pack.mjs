import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const assets = new URL('../assets/', import.meta.url);
const masters = new URL('../../../artwork/code-detective-3d/production-hero/', import.meta.url);
const read = async url => {
  const file = await readFile(url);
  assert.equal(file.toString('utf8',0,4), 'glTF');
  const json = file.readUInt32LE(12);
  const binary = file.readUInt32LE(20 + json);
  return {doc: JSON.parse(file.toString('utf8',20,json+20)), bin:file.subarray(json+28,json+28+binary), file};
};
const align = n => (n + 3) & ~3;
const {doc: donor, bin: donorBin} = await read(new URL('workspace-donor.glb', assets));
const identity = content => createHash('sha256').update(content).digest('hex');
const inventory = [];

for (const tier of ['ultra','balanced','efficient']) {
  const {doc,bin,file} = await read(new URL('code-detective-'+tier+'.glb',masters));
  const manifest = {
    tier, originalSha256:identity(file), originalBinarySha256:identity(bin), originalBytes:file.length,
    joints:doc.skins[0].joints.length,
  };

  let offset=align(bin.length);
  const bytes=[bin,Buffer.alloc(offset-bin.length)];
  const views=new Map();
  const accessors=new Map();
  function accessor(index) {
    if(accessors.has(index)) return accessors.get(index);
    const item=structuredClone(donor.accessors[index]);
    assert(!item.sparse && item.bufferView!==undefined);
    if(!views.has(item.bufferView)){
      const view=structuredClone(donor.bufferViews[item.bufferView]);
      assert.equal(view.buffer,0);
      const part=donorBin.subarray(view.byteOffset??0,(view.byteOffset??0)+view.byteLength);
      views.set(item.bufferView,doc.bufferViews.push({...view,byteOffset:offset})-1);
      bytes.push(part,Buffer.alloc(align(part.length)-part.length));
      offset+=align(part.length);
    }
    item.bufferView=views.get(item.bufferView);
    const result=doc.accessors.push(item)-1;
    accessors.set(index,result);
    return result;
  }
  const skeleton=new Map(doc.skins[0].joints.map(index=>[doc.nodes[index].name,index]));
  for (const animation of donor.animations) {
    const samplers=[];
    const channels=[];
    for (const {sampler,target} of animation.channels) {
      if (target.path!=='rotation') continue;
      const joint=skeleton.get(donor.nodes[target.node].name);
      assert(joint!==undefined,'Missing joint '+donor.nodes[target.node].name);
      const {input,output,interpolation}=animation.samplers[sampler];
      samplers.push({input:accessor(input),output:accessor(output),interpolation});
      channels.push({sampler:samplers.length-1,target:{node:joint,path:'rotation'}});
    }
    assert(channels.length>0,'No animated joints for '+animation.name);
    doc.animations.push({name:animation.name,samplers,channels});
  }
  const materials=new Map();
  function prop(index){
    const node=structuredClone(donor.nodes[index]);
    assert(node.name.startsWith('Workspace Tablet'));
    assert(node.skin===undefined);
    if(node.children) node.children=node.children.map(prop);
    if(node.mesh!==undefined){
      const mesh=structuredClone(donor.meshes[node.mesh]);
      for (const part of mesh.primitives){
        part.attributes=Object.fromEntries(Object.entries(part.attributes).map(([key,value])=>[key,accessor(value)]));
        if(part.indices!==undefined) part.indices=accessor(part.indices);
        if(part.material!==undefined){
          if(!materials.has(part.material)) materials.set(part.material,doc.materials.push(donor.materials[part.material])-1);
          part.material=materials.get(part.material);
        }
      }
      node.mesh=doc.meshes.push(mesh)-1;
    }
    return doc.nodes.push(node)-1;
  }
  const hand=donor.nodes.find(node=>node.name==='Hand.L');
  const tablet=hand.children.find(index=>donor.nodes[index].name==='Workspace Tablet');
  assert(tablet!==undefined,'Tablet must be parented to the original wrist joint.');
  const joint=doc.nodes[skeleton.get('Hand.L')];
  joint.children=[...(joint.children??[]),prop(tablet)];
  const combined=Buffer.concat(bytes);
  assert(combined.subarray(0,bin.length).equals(bin));
  doc.buffers[0].byteLength=combined.length;
  const json=Buffer.from(JSON.stringify(doc));
  const chars=Buffer.concat([json,Buffer.alloc(align(json.length)-json.length,32)]);
  const head=Buffer.alloc(20);
  head.write('glTF');
  head.writeUInt32LE(2,4);
  head.writeUInt32LE(20+chars.length+8+combined.length,8);
  head.writeUInt32LE(chars.length,12);
  head.write('JSON',16);
  const chunk=Buffer.alloc(8);
  chunk.writeUInt32LE(combined.length);
  chunk.writeUInt32LE(0x004e4942,4);
  const output=Buffer.concat([head,chars,chunk,combined]);
  await writeFile(new URL('workspace-code-detective-'+tier+'.glb',assets),output);
  inventory.push({...manifest,derivedBytes:output.length,derivedSha256:identity(output),
    addedClips:donor.animations.map(animation=>animation.name),propParent:'Hand.L'});
}
await writeFile(new URL('../evidence/asset-inventory.json',import.meta.url), JSON.stringify(inventory,null,2)+'\n');
