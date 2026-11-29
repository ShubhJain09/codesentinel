/** Pack browser variants from the approved, uncompressed 5I.1 export. The master stays read-only. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { MeshoptEncoder } from 'meshoptimizer/encoder';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';

const [source, atlasDir, outputDir, candidate] = process.argv.slice(2);
assert(source && atlasDir && outputDir,
  'Usage: node pack-tiers.mjs MASTER-RAW.glb KTX-DIRECTORY OUTPUT-DIRECTORY [comparison]');
const input = readFileSync(source);
const jsonLength = input.readUInt32LE(12);
assert.equal(input.toString('ascii', 0, 4), 'glTF');
const original = JSON.parse(input.toString('utf8', 20, 20 + jsonLength));
const binary = input.subarray(28 + jsonLength);
assert.equal(original.buffers.length, 1);
assert(!original.extensionsUsed.includes('EXT_meshopt_compression'));
const pad = (length) => (4 - length % 4) % 4;
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]);

const specs = [
  { tier: 'ultra', color: 'ultra-color', data: 'ultra-data-1536', ratio: 1 },
  { tier: 'balanced', color: 'balanced-color', data: 'balanced-data', ratio: 0.82 },
  { tier: 'efficient', color: 'efficient-color', data: 'efficient-data', ratio: 0.65 },
];
const variants = candidate === 'comparison' ? [
  { tier: 'ultra-etc1s', color: 'ultra-color-etc1s', data: 'ultra-data-1536', ratio: 1 },
  { tier: 'efficient-uastc', color: 'efficient-color-uastc', data: 'efficient-data', ratio: 0.65 },
] : specs;

function pack({ tier, color, data, ratio }) {
  const doc = structuredClone(original);
  const bytes = original.bufferViews.map(({ byteOffset = 0, byteLength }) =>
    binary.subarray(byteOffset, byteOffset + byteLength));
  const body = doc.meshes.find(({ name }) => name.startsWith('Cascade exterior')).primitives[0];
  const index = doc.accessors[body.indices];
  const streams = Object.fromEntries(Object.entries(body.attributes).map(([name, id]) => {
    const accessor = doc.accessors[id];
    const source = bytes[accessor.bufferView];
    return [name, { accessor, source, stride: source.length / accessor.count }];
  }));
  const streamList = Object.values(streams);
  const count = streams.POSITION.accessor.count;
  const unoptimizedTriangles = index.count / 3;

  // Merge exact duplicate vertices only, retaining all UV, normal and skin seams.
  const canonical = new Map();
  const uniqueVertices = [];
  const remap = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    const key = streamList.map(({ source, stride }) => source.toString('hex', i * stride, (i + 1) * stride)).join('');
    let at = canonical.get(key);
    if (at === undefined) {
      at = uniqueVertices.length;
      canonical.set(key, at);
      uniqueVertices.push(i);
    }
    remap[i] = at;
  }
  assert.equal(index.componentType, 5125);
  let indices = new Uint32Array(index.count);
  for (let i = 0; i < index.count; i++) indices[i] = remap[bytes[index.bufferView].readUInt32LE(i * 4)];

  let simplificationError = 0;
  let lockedVertices = 0;
  if (ratio < 1) {
    const positions = new Float32Array(uniqueVertices.length * 3);
    const attributes = new Float32Array(uniqueVertices.length * 5);
    const locked = new Uint8Array(uniqueVertices.length);
    const importantBones = /^(Head|Neck|Ear|Clavicle|UpperArm|Forearm|Hand|Shin|Foot|Tail)/;
    for (const [i, vertex] of uniqueVertices.entries()) {
      const attr = (name, component) => streams[name].source.readFloatLE(vertex * streams[name].stride + component * 4);
      for (let c = 0; c < 3; c++) {
        positions[i * 3 + c] = attr('POSITION', c);
        attributes[i * 5 + c] = attr('NORMAL', c);
      }
      for (let c = 0; c < 2; c++) attributes[i * 5 + 3 + c] = attr('TEXCOORD_0', c);
      const joints = streams.JOINTS_0.source.subarray(vertex * 4, vertex * 4 + 4);
      const bone = doc.nodes[doc.skins[0].joints[joints[0]]].name;
      // Keep expressive surfaces, paws and joint transitions. Constrain collapses to mostly rigid torso patches.
      locked[i] = Number(positions[i * 3 + 1] >= 2.44 || importantBones.test(bone) || attr('WEIGHTS_0', 1) > 0.25);
      lockedVertices += locked[i];
    }
    [indices, simplificationError] = MeshoptSimplifier.simplifyWithAttributes(
      indices, positions, 3, attributes, 5, [0.5, 0.5, 0.5, 2, 2], locked,
      Math.floor(indices.length * ratio / 3) * 3, ratio < 0.8 ? 0.004 : 0.002, ['LockBorder'],
    );
  }

  const [order, usedCount] = MeshoptEncoder.reorderMesh(indices, true, true);
  for (const { accessor, source, stride } of streamList) {
    const packed = Buffer.alloc(usedCount * stride);
    for (const [i, vertex] of uniqueVertices.entries()) {
      if (order[i] >= usedCount) continue;
      source.copy(packed, order[i] * stride, vertex * stride, (vertex + 1) * stride);
    }
    accessor.count = usedCount;
    bytes[accessor.bufferView] = packed;
  }
  const indexBytes = Buffer.alloc(indices.length * 4);
  indices.forEach((vertex, offset) => indexBytes.writeUInt32LE(vertex, offset * 4));
  bytes[index.bufferView] = indexBytes;
  index.count = indices.length;

  const images = doc.images.map((image, i) => {
    const path = ['emblem', color, data][i];
    const payload = readFileSync(join(atlasDir, path + '.ktx2'));
    assert.equal(payload.readUInt32LE(12), 0, 'Basis KTX2 must have undefined VkFormat');
    image.mimeType = 'image/ktx2';
    bytes[image.bufferView] = payload;
    return {
      map: image.name, encoding: payload.readUInt32LE(44) === 1 ? 'ETC1S/BasisLZ' : 'UASTC/Zstd',
      width: payload.readUInt32LE(20), height: payload.readUInt32LE(24),
      levels: payload.readUInt32LE(40), bytes: payload.length,
    };
  });
  for (const texture of doc.textures) {
    texture.extensions = { ...texture.extensions, KHR_texture_basisu: { source: texture.source } };
    delete texture.source;
  }

  const chunks = [];
  let size = 0;
  let decodedSize = 0;
  function append(payload) {
    const offset = size;
    chunks.push(Buffer.from(payload), Buffer.alloc(pad(payload.length)));
    size += payload.length + pad(payload.length);
    return offset;
  }

  const indexViews = new Set(doc.meshes.flatMap(({ primitives }) => primitives.map(
    ({ indices }) => doc.accessors[indices].bufferView,
  )));
  const accessors = new Map(doc.accessors.map((accessor) => [accessor.bufferView, accessor]));
  const precision = { POSITION: 18, TEXCOORD_0: 18 };
  const quantized = new Map(Object.entries(precision).map(([name, bits]) => [streams[name].accessor.bufferView, bits]));
  const maxAttributeError = {};
  for (const [i, view] of doc.bufferViews.entries()) {
    const payload = bytes[i];
    const accessor = accessors.get(i);
    if (i === streams.NORMAL.accessor.bufferView) {
      const normals = new Float32Array(usedCount * 4);
      for (let number = 0; number < usedCount; number++) {
        for (let axis = 0; axis < 3; axis++) normals[number * 4 + axis] = payload.readFloatLE(number * 12 + axis * 4);
      }
      const filtered = MeshoptEncoder.encodeFilterOct(normals, usedCount, 8, 13);
      const encoded = MeshoptEncoder.encodeGltfBuffer(filtered, usedCount, 8, 'ATTRIBUTES');
      const decoded = Buffer.alloc(filtered.length);
      MeshoptDecoder.decodeGltfBuffer(decoded, usedCount, 8, encoded, 'ATTRIBUTES', 'OCTAHEDRAL');
      let maximum = 0;
      for (let number = 0; number < usedCount; number++) {
        for (let axis = 0; axis < 3; axis++) {
          maximum = Math.max(maximum, Math.abs(normals[number * 4 + axis] - decoded.readInt16LE(number * 8 + axis * 2) / 32767));
        }
      }
      assert(maximum < 0.001, 'Octahedral normals exceeded the error cap');
      maxAttributeError.NORMAL = maximum;
      accessor.componentType = 5122;
      accessor.normalized = true;
      view.byteLength = decoded.length;
      view.byteStride = 8;
      view.buffer = 1;
      view.byteOffset = decodedSize;
      decodedSize += decoded.length;
      view.extensions = { EXT_meshopt_compression: {
        buffer: 0, byteOffset: append(encoded), byteLength: encoded.length, byteStride: 8, count: usedCount,
        mode: 'ATTRIBUTES', filter: 'OCTAHEDRAL',
      } };
      continue;
    }
    const stride = accessor ? (view.byteStride ?? payload.length / accessor.count) : 0;
    const isIndex = indexViews.has(i);
    const mode = isIndex ? (i === index.bufferView ? 'TRIANGLES' : 'INDICES') : 'ATTRIBUTES';
    const eligible = accessor && !accessor.sparse && !accessor.byteOffset && stride * accessor.count === payload.length
      && (isIndex ? stride === 2 || stride === 4 : stride % 4 === 0 && stride >= 4 && stride <= 256);
    view.byteLength = payload.length;
    if (eligible) {
      const bits = quantized.get(i);
      const floats = bits ? new Float32Array(payload.buffer, payload.byteOffset, payload.length / 4) : null;
      const filtered = floats ? MeshoptEncoder.encodeFilterExp(floats, accessor.count, stride, bits, 'Separate') : payload;
      const filter = bits ? 'EXPONENTIAL' : 'NONE';
      const encoded = MeshoptEncoder.encodeGltfBuffer(filtered, accessor.count, stride, mode);
      if (encoded.length < payload.length) {
        const verify = Buffer.alloc(payload.length);
        MeshoptDecoder.decodeGltfBuffer(verify, accessor.count, stride, encoded, mode, filter);
        if (floats) {
          let maximum = 0;
          for (let value = 0; value < floats.length; value++) {
            maximum = Math.max(maximum, Math.abs(floats[value] - verify.readFloatLE(value * 4)));
          }
          maxAttributeError[Object.keys(precision).find(name => streams[name].accessor.bufferView === i)] = maximum;
          assert(maximum < 0.0001, 'Quantized floats exceeded the error cap');
        } else if (mode === 'TRIANGLES') {
          // TRIANGLES can rotate the three indices of a face while keeping its winding.
          for (let face = 0; face < indices.length; face += 3) {
            const rotation = indices.subarray(face, face + 3).indexOf(verify.readUInt32LE(face * 4));
            assert(rotation >= 0);
            for (let corner = 1; corner < 3; corner++) {
              assert.equal(verify.readUInt32LE((face + corner) * 4), indices[face + (rotation + corner) % 3]);
            }
          }
        } else {
          assert.deepEqual(verify, payload);
        }
        view.extensions = { ...view.extensions, EXT_meshopt_compression: {
          buffer: 0, byteOffset: append(encoded), byteLength: encoded.length, byteStride: stride, count: accessor.count, mode, filter,
        } };
        view.buffer = 1;
        view.byteOffset = decodedSize;
        decodedSize += payload.length + pad(payload.length);
        continue;
      }
    }
    view.byteOffset = append(payload);
  }

  const required = ['EXT_meshopt_compression', 'KHR_texture_basisu', 'KHR_mesh_quantization'];
  doc.extensionsUsed = [...new Set([...doc.extensionsUsed, ...required])];
  doc.extensionsRequired = [...new Set([...(doc.extensionsRequired ?? []), ...required])];
  doc.buffers = [{ byteLength: size }, {
    byteLength: decodedSize, extensions: { EXT_meshopt_compression: { fallback: true } },
  }];
  const json = Buffer.from(JSON.stringify(doc));
  const alignedJson = Buffer.concat([json, Buffer.alloc(pad(json.length), 32)]);
  const header = Buffer.alloc(20);
  header.write('glTF');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + alignedJson.length + size, 8);
  header.writeUInt32LE(alignedJson.length, 12);
  header.write('JSON', 16);
  const bin = Buffer.alloc(8);
  bin.writeUInt32LE(size);
  bin.write('BIN\0', 4);
  const model = Buffer.concat([header, alignedJson, bin, ...chunks]);
  const output = join(outputDir, 'code-detective-' + tier + '.glb');
  assert.notEqual(resolve(output), resolve(source));
  writeFileSync(output, model);
  const primitives = doc.meshes.flatMap((mesh) => mesh.primitives);
  return {
    tier, bytes: model.length, sha256: digest(model), images,
    bodyVertices: { before: count, after: usedCount, locked: lockedVertices },
    bodyTriangles: { before: unoptimizedTriangles, after: index.count / 3 },
    simplificationError, maxAttributeError, triangles: primitives.reduce((sum, item) => sum + doc.accessors[item.indices].count / 3, 0),
    primitives: primitives.length, joints: doc.skins[0].joints.length,
    clips: doc.animations.map(({ name, channels, samplers }) => {
      const accessors = samplers.flatMap(({ input, output }) => [input, output]);
      return { name, channels: channels.length, seconds: Math.max(...samplers.map(({ input }) => doc.accessors[input].max[0])),
        samplesSha256: digest(Buffer.concat(accessors.map((id) => bytes[doc.accessors[id].bufferView]))) };
    }),
  };
}
mkdirSync(outputDir, { recursive: true });
console.log(JSON.stringify(variants.map(pack), null, 2));
