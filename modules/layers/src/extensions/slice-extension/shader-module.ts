// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import type {ShaderModule, ShaderPlugin} from '@luma.gl/shaders';
import {project} from '@deck.gl/core';

/** Uniforms of the `slice` shader module. */
export type SliceModuleProps = {
  /**
   * Common-space reference point. Positions are measured from it. It is the viewport center, or
   * the slice origin in `GlobeView`.
   */
  commonOrigin: [number, number, number];
  /** Common units per meter on each axis at the reference point. */
  unitsPerMeter: [number, number, number];
  /** Number of active planes, 0 to 4. */
  planeCount: number;
  /** Each plane: unit normal (east, north, up) and the signed distance from the reference point, in meters. */
  plane0: [number, number, number, number];
  plane1: [number, number, number, number];
  plane2: [number, number, number, number];
  plane3: [number, number, number, number];
  /**
   * The slice origin as `[lng, lat, z]`. In the globe projection, the shader projects it with the
   * same float32 math as the vertices of `lnglat` layers. Then the error of the GPU projection,
   * which can be hundreds of meters at zoom 12 and lower, is the same for the origin and the
   * geometry, and the cut stays where the geometry is drawn.
   */
  originLngLat: [number, number, number];
};

const glsl = /* glsl */ `\
layout(std140) uniform sliceUniforms {
  vec3 commonOrigin;
  vec3 unitsPerMeter;
  // highp: the default int precision differs between the vertex and fragment stages, and a
  // block member must have the same precision in both, or the program does not link.
  highp int planeCount;
  vec4 plane0;
  vec4 plane1;
  vec4 plane2;
  vec4 plane3;
  vec3 originLngLat;
} slice;

// True when the position (meters from the reference point) is on the removed side of a plane.
bool slice_isCut(vec3 position) {
  vec4 planes[4] = vec4[4](slice.plane0, slice.plane1, slice.plane2, slice.plane3);
  for (int i = 0; i < 4; i++) {
    if (i >= slice.planeCount) break;
    if (dot(planes[i].xyz, position) > planes[i].w) return true;
  }
  return false;
}
`;

// Vertex stage only: the fragment stage of the project module does not define project_globe_
const glslVertex = /* glsl */ `\
${glsl}
// Reference point of the planes in common space
vec3 slice_getCommonOrigin() {
  if (project.projectionMode == PROJECTION_MODE_GLOBE &&
    project.coordinateFrame == COORDINATE_SYSTEM_GEODETIC) {
    return project_globe_(slice.originLngLat);
  }
  return slice.commonOrigin;
}
`;

const wgsl = /* wgsl */ `\
struct SliceUniforms {
  commonOrigin: vec3<f32>,
  unitsPerMeter: vec3<f32>,
  planeCount: i32,
  plane0: vec4<f32>,
  plane1: vec4<f32>,
  plane2: vec4<f32>,
  plane3: vec4<f32>,
  originLngLat: vec3<f32>,
};

@group(2) @binding(auto) var<uniform> slice: SliceUniforms;

// Reference point of the planes in common space
fn slice_getCommonOrigin() -> vec3<f32> {
  if (project.projectionMode == PROJECTION_MODE_GLOBE &&
    project.coordinateFrame == COORDINATE_SYSTEM_GEODETIC) {
    return project_globe_(slice.originLngLat);
  }
  return slice.commonOrigin;
}

fn slice_getPlane(index: i32) -> vec4<f32> {
  switch index {
    case 0: { return slice.plane0; }
    case 1: { return slice.plane1; }
    case 2: { return slice.plane2; }
    default: { return slice.plane3; }
  }
}

// True when the position (meters from the reference point) is on the removed side of a plane.
fn slice_isCut(position: vec3<f32>) -> bool {
  for (var i = 0; i < 4; i++) {
    if (i >= slice.planeCount) { break; }
    let plane = slice_getPlane(i);
    if (dot(plane.xyz, position) > plane.w) { return true; }
  }
  return false;
}
`;

export const sliceModule = {
  name: 'slice',
  dependencies: [project],
  vs: glslVertex,
  fs: glsl,
  source: wgsl,
  uniformTypes: {
    commonOrigin: 'vec3<f32>',
    unitsPerMeter: 'vec3<f32>',
    planeCount: 'i32',
    plane0: 'vec4<f32>',
    plane1: 'vec4<f32>',
    plane2: 'vec4<f32>',
    plane3: 'vec4<f32>',
    originLngLat: 'vec3<f32>'
  }
} as const satisfies ShaderModule<SliceModuleProps>;

/**
 * Measures each vertex in meters from the reference point and discards fragments on the
 * removed side of a plane. Common positions are relative to `project.commonOrigin`, except in
 * globe meter offsets, where they are absolute (same convention as the shadow map plugin).
 */
export const slicePlugin: ShaderPlugin = {
  name: 'slice',
  module: sliceModule,
  interStageVariables: {slice_position: {type: 'vec3<f32>'}},
  injections: {
    'glsl:vs:DECKGL_FILTER_GL_POSITION': `
vec3 slice_layerOrigin = project.projectionMode == PROJECTION_MODE_GLOBE_METER_OFFSETS
  ? vec3(0.0) : project.commonOrigin;
slice_position = (geometry.position.xyz + (slice_layerOrigin - slice_getCommonOrigin())) / slice.unitsPerMeter;
`,
    'glsl:fs:DECKGL_FILTER_COLOR': 'if (slice_isCut(slice_position)) discard;',
    'wgsl:vs:DECKGL_FILTER_GL_POSITION': `
let slice_layerOrigin = select(project.commonOrigin, vec3f(0.0),
  project.projectionMode == PROJECTION_MODE_GLOBE_METER_OFFSETS);
slice_position = (geometry.position.xyz + (slice_layerOrigin - slice_getCommonOrigin())) / slice.unitsPerMeter;
`,
    'wgsl:fs:DECKGL_FILTER_COLOR': 'if (slice_isCut(slice_position)) { discard; }'
  }
};
