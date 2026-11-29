// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import type {SplatSource} from './splat-source';

/** Spherical harmonic band 0 basis constant, `1 / (2 * sqrt(pi))`. */
const SH_C0 = 0.28209479177387814;

/** The part of an Arrow vector chunk that a fixed-size list column is read through. */
type GaussianListChunk = {
  length: number;
  children: {values: ArrayLike<number>}[];
};

/** The part of an Arrow vector that the adapter reads. */
type GaussianColumn = {
  toArray(): ArrayLike<number>;
  data?: GaussianListChunk[];
};

/** Schema metadata: a Map on an Arrow schema, a plain object on a loaders.gl wrapper. */
type GaussianMetadata = Map<string, string> | Record<string, string>;

/** The part of an Apache Arrow table that the adapter reads. */
type GaussianArrowTable = {
  numRows: number;
  schema?: {metadata?: GaussianMetadata};
  getChild(name: string): GaussianColumn | null;
};

/**
 * A decoded Gaussian splat table, as `@loaders.gl/splats` loaders (`SPZLoader`, `SPLATLoader`,
 * `KSPLATLoader`) return it: an Apache Arrow table whose schema metadata marks it
 * `gaussian-splats`, with `POSITION`, `f_dc_0..2`, linear `opacity`, linear `scale_0..2` and
 * WXYZ `rot_0..3` columns, or that table in a loaders.gl `{shape: 'arrow-table', data}` wrapper.
 * Typed structurally, so the layer takes no loaders.gl or Arrow runtime dependency.
 */
export type GaussianSplatsTable =
  | GaussianArrowTable
  | {shape: 'arrow-table'; schema?: {metadata?: GaussianMetadata}; data: GaussianArrowTable};

const SEMANTIC_TYPE = 'loaders_gl.semantic_type';

const SOURCES = new WeakMap<GaussianSplatsTable, SplatSource>();

/** True for an Arrow table, bare or wrapped, that carries Gaussian splats. */
export function isGaussianSplatsTable(input: unknown): input is GaussianSplatsTable {
  const table = getArrowTable(input);
  if (!table) return false;
  const wrapper = input as {schema?: {metadata?: GaussianMetadata}};
  return [wrapper.schema?.metadata, table.schema?.metadata].some(
    metadata => getMetadataValue(metadata, SEMANTIC_TYPE) === 'gaussian-splats'
  );
}

/**
 * Convert a decoded Gaussian splat table into the layer's prepared source columns. Colours come
 * from the spherical harmonic DC terms (higher bands are not rendered); opacities are clamped to
 * the prepared range. The conversion runs once per table, so a table keeps one asset identity.
 */
export function getSplatSourceFromGaussianSplatsTable(table: GaussianSplatsTable): SplatSource {
  const cached = SOURCES.get(table);
  if (cached) return cached;
  const arrowTable = getArrowTable(table);
  if (!arrowTable) throw new Error('Gaussian splat table is not an Arrow table.');
  const count = arrowTable.numRows;
  const column = (name: string): ArrayLike<number> => {
    const values = getColumn(arrowTable, name).toArray();
    if (values.length !== count)
      throw new Error(`Gaussian splat column ${name} has ${values.length} values, not ${count}.`);
    return values;
  };

  const positions = readFixedSizeList(getColumn(arrowTable, 'POSITION'), 3, count);
  const dc = [column('f_dc_0'), column('f_dc_1'), column('f_dc_2')];
  const alpha = column('opacity');
  const scale = [column('scale_0'), column('scale_1'), column('scale_2')];
  const rot = [column('rot_0'), column('rot_1'), column('rot_2'), column('rot_3')];

  const scales = new Float32Array(count * 3);
  const rotations = new Float32Array(count * 4);
  const colors = new Uint8Array(count * 4);
  const opacities = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    for (let axis = 0; axis < 3; axis++) {
      scales[i * 3 + axis] = scale[axis][i];
      colors[i * 4 + axis] = Math.round(255 * Math.min(1, Math.max(0, 0.5 + SH_C0 * dc[axis][i])));
    }
    colors[i * 4 + 3] = 255;
    const length = Math.hypot(rot[0][i], rot[1][i], rot[2][i], rot[3][i]) || 1;
    for (let component = 0; component < 4; component++)
      rotations[i * 4 + component] = rot[component][i] / length;
    opacities[i] = Math.min(1, Math.max(0, alpha[i]));
  }

  const source = {positions, scales, rotations, colors, opacities};
  SOURCES.set(table, source);
  return source;
}

/** The Arrow table itself, unwrapped from a loaders.gl `arrow-table` wrapper; null for anything else. */
function getArrowTable(input: unknown): GaussianArrowTable | null {
  if (!input || typeof input !== 'object') return null;
  const wrapper = input as {shape?: unknown; data?: unknown};
  const table = (wrapper.shape === 'arrow-table' ? wrapper.data : input) as
    | Partial<GaussianArrowTable>
    | null
    | undefined;
  return table && typeof table.getChild === 'function' && typeof table.numRows === 'number'
    ? (table as GaussianArrowTable)
    : null;
}

function getMetadataValue(metadata: GaussianMetadata | undefined, key: string): string | undefined {
  if (!metadata) return undefined;
  return typeof metadata.get === 'function'
    ? (metadata as Map<string, string>).get(key)
    : (metadata as Record<string, string>)[key];
}

function getColumn(table: GaussianArrowTable, name: string): GaussianColumn {
  const vector = table.getChild(name);
  if (!vector) throw new Error(`Gaussian splat table is missing its ${name} column.`);
  return vector;
}

/** Flatten a fixed-size list column (one or more Arrow chunks) into interleaved floats. */
function readFixedSizeList(vector: GaussianColumn, size: number, count: number): Float32Array {
  const out = new Float32Array(count * size);
  let written = 0;
  for (const chunk of vector.data ?? []) {
    const values = chunk.children[0]?.values;
    const length = chunk.length * size;
    if (!values || values.length < length || written + length > out.length)
      throw new Error('Gaussian splat POSITION must contain three values per row.');
    // Arrow slices the child value buffer along with the list. Start from that buffer's first value.
    for (let i = 0; i < length; i++) out[written + i] = values[i];
    written += length;
  }
  if (written !== count * size)
    throw new Error(`Gaussian splat POSITION has ${written / size} rows, not ${count}.`);
  return out;
}
