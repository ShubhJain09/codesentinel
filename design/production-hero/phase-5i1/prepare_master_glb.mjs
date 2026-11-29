/** Replace only the surface maps and named prop finishes on the byte-exact prior rig export. */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const [source, output, directory] = process.argv.slice(2);
assert(source && output && directory && resolve(source) !== resolve(output));
const file = readFileSync(source);
assert.equal(file.toString('ascii', 0, 4), 'glTF');
const jsonLength = file.readUInt32LE(12);
const doc = JSON.parse(file.toString('utf8', 20, 20 + jsonLength));
const original = file.subarray(28 + jsonLength);
const pngs = new Map(doc.images.map((image, index) => [image.bufferView, readFileSync(join(directory, index + '.png'))]));
const finishes = JSON.parse(readFileSync(join(directory, 'part-finishes.json'), 'utf8'));
const padding = (n) => (4 - n % 4) % 4;
let size = 0;
const payload = [];
for (const [i, view] of doc.bufferViews.entries()) {
  const start = view.byteOffset ?? 0;
  const data = pngs.get(i) ?? original.subarray(start, start + view.byteLength);
  view.byteOffset = size;
  view.byteLength = data.length;
  payload.push(data, Buffer.alloc(padding(data.length)));
  size += data.length + padding(data.length);
}
doc.buffers[0].byteLength = size;
for (const material of doc.materials) {
  const finish = finishes[material.name];
  if (finish) [material.pbrMetallicRoughness.roughnessFactor, material.pbrMetallicRoughness.metallicFactor] = finish;
}
const json = Buffer.from(JSON.stringify(doc));
const padded = Buffer.concat([json, Buffer.alloc(padding(json.length), ' ')]);
const header = Buffer.alloc(20);
header.write('glTF');
header.writeUInt32LE(2, 4);
header.writeUInt32LE(28 + padded.length + size, 8);
header.writeUInt32LE(padded.length, 12);
header.write('JSON', 16);
const binaryHeader = Buffer.alloc(8);
binaryHeader.writeUInt32LE(size);
binaryHeader.write('BIN\0', 4);
writeFileSync(output, Buffer.concat([header, padded, binaryHeader, ...payload]));
