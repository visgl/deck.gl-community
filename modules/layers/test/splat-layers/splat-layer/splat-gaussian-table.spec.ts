// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors
import {SPLATLoader} from '@loaders.gl/splats/splat/bundled';
import type {Deck} from '@deck.gl/core';
import {NullDevice} from '@luma.gl/core/test-utils';
import {expect, it} from 'vitest';
import {
  getSplatSourceFromGaussianSplatsTable,
  isGaussianSplatsTable
} from '../../../src/splat-layers/splat-layer/splat-gaussian-table';
import {
  DEFAULT_GET_SOURCE,
  isSplatDataInput,
  resolveSplatInput
} from '../../../src/splat-layers/splat-layer/splat-input';
import {SplatSceneLayer} from '../../../src/splat-layers/splat-layer/scene/splat-scene-layer';
import {SplatSceneRuntime} from '../../../src/splat-layers/splat-layer/scene/splat-scene-runtime';
import {validateSplatSource} from '../../../src/splat-layers/splat-layer/splat-source';

/** Two splats in the uncompressed antimatter15 `.splat` layout (32 bytes each). */
function makeSplatFile(): ArrayBuffer {
  const rows = [
    {
      position: [1, 2, 3],
      scale: [0.1, 0.2, 0.3],
      rgba: [255, 128, 0, 255],
      rot: [255, 128, 128, 128]
    },
    {position: [-1, 0, 5], scale: [1, 1, 1], rgba: [0, 0, 255, 128], rot: [128, 255, 128, 128]}
  ];
  const buffer = new ArrayBuffer(rows.length * 32);
  const view = new DataView(buffer);
  rows.forEach((row, i) => {
    const offset = i * 32;
    row.position.forEach((v, k) => view.setFloat32(offset + k * 4, v, true));
    row.scale.forEach((v, k) => view.setFloat32(offset + 12 + k * 4, v, true));
    row.rgba.forEach((v, k) => view.setUint8(offset + 24 + k, v));
    row.rot.forEach((v, k) => view.setUint8(offset + 28 + k, v));
  });
  return buffer;
}

async function loadTable() {
  return SPLATLoader.parse(makeSplatFile());
}

it('converts a decoded @loaders.gl/splats table into prepared source columns', async () => {
  const table = await loadTable();
  expect(isGaussianSplatsTable(table)).toBe(true);
  const source = getSplatSourceFromGaussianSplatsTable(table);

  expect(validateSplatSource(source)).toBe(2);
  expect(Array.from(source.positions)).toEqual([1, 2, 3, -1, 0, 5]);
  expect(Array.from(source.scales)).toEqual(Array.from(new Float32Array([0.1, 0.2, 0.3, 1, 1, 1])));
  expect(Array.from(source.rotations)).toEqual([1, 0, 0, 0, 0, 1, 0, 0]);
  // colours round-trip through the table's SH DC terms; alpha lives in the opacities
  expect(Array.from(source.colors)).toEqual([255, 128, 0, 255, 0, 0, 255, 255]);
  expect(source.opacities[0]).toBeCloseTo(1);
  expect(source.opacities[1]).toBeCloseTo(128 / 255);
  // one conversion per table: the same table keeps one source identity
  expect(getSplatSourceFromGaussianSplatsTable(table)).toBe(source);
});

it('reads positions from sliced Arrow batches', async () => {
  const table = await loadTable();
  const slice = table.slice(1);
  const combined = slice.concat(table.slice(0, 1));
  const source = getSplatSourceFromGaussianSplatsTable(combined);
  expect(Array.from(source.positions)).toEqual([-1, 0, 5, 1, 2, 3]);
});

it('resolves a table as direct data and as instance rows', async () => {
  const table = await loadTable();
  expect(isSplatDataInput(table)).toBe(true);

  const direct = resolveSplatInput({data: table, getSource: DEFAULT_GET_SOURCE});
  // deep equality walks an Arrow table's rows and does not match it to itself; compare by identity
  const directRows = direct.data as {splats: unknown; position: number[]}[];
  expect(directRows).toHaveLength(1);
  expect(directRows[0].splats).toBe(table);
  expect(Object.keys(directRows[0]).sort()).toEqual(['position', 'splats']);
  expect(directRows[0].position).toEqual([0, 0, 0]);
  expect(direct.assets[0].source).toBe(getSplatSourceFromGaussianSplatsTable(table));
  expect(resolveSplatInput({data: table, getSource: DEFAULT_GET_SOURCE}).assets[0]).toBe(
    direct.assets[0]
  );

  const rows = [{splats: table}, {splats: table}];
  const resolved = resolveSplatInput({data: rows, getSource: DEFAULT_GET_SOURCE});
  expect(resolved.assets).toHaveLength(1);
  expect(resolved.rowAssets[0]).toBe(resolved.rowAssets[1]);
  expect(resolved.assets[0]).toBe(direct.assets[0]);
});

it('accepts the table in a loaders.gl arrow-table wrapper', async () => {
  const table = await loadTable();
  const wrapped = {shape: 'arrow-table' as const, data: table};
  expect(isGaussianSplatsTable(wrapped)).toBe(true);
  const source = getSplatSourceFromGaussianSplatsTable(wrapped);
  expect(Array.from(source.positions)).toEqual([1, 2, 3, -1, 0, 5]);
  expect(Array.from(source.colors)).toEqual([255, 128, 0, 255, 0, 0, 255, 255]);
});

it('rejects Arrow tables that do not carry Gaussian splats', async () => {
  const table = await loadTable();
  const plain = {
    numRows: table.numRows,
    getChild: (name: string) => table.getChild(name),
    schema: {metadata: new Map<string, string>()}
  };
  expect(isGaussianSplatsTable(plain)).toBe(false);
  expect(isGaussianSplatsTable({shape: 'arrow-table', data: plain})).toBe(false);
  expect(() => resolveSplatInput({data: [{splats: plain}], getSource: DEFAULT_GET_SOURCE})).toThrow(
    '@loaders.gl/splats'
  );
});

it('normalizes table owners in a scene without losing picking identity', async () => {
  const table = await loadTable();
  const source = getSplatSourceFromGaussianSplatsTable(table);
  const tableOwner = {position: [0, 0, 0], splats: table};
  const fileOwner = {position: [1, 0, 0], splats: '/capture.rad'};
  const device = new NullDevice({});
  const runtime = new SplatSceneRuntime({} as Deck, device);
  try {
    const mixed = new SplatSceneLayer({id: 'mixed', data: [tableOwner, fileOwner]});
    runtime.register(mixed);
    expect(runtime['owners'].get(mixed.id)?.map(owner => owner.asset)).toEqual([
      source,
      fileOwner.splats
    ]);
    expect(runtime.getPickingOwner(mixed.id, 0)).toBe(tableOwner);
    const direct = new SplatSceneLayer({id: 'direct', data: table});
    runtime.register(direct);
    const directOwner = runtime.getPickingOwner(direct.id, 0);
    runtime.register(direct);
    expect(runtime.getPickingOwner(direct.id, 0)).toBe(directOwner);
  } finally {
    runtime.cleanup();
    device.destroy();
  }
});
