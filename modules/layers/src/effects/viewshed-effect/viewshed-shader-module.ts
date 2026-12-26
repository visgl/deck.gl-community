// deck.gl
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {project} from '@deck.gl/core';
import {
  shadow,
  type ShaderModule,
  type ShaderModuleUniformValue,
  type ShaderPlugin
} from '@luma.gl/shaders';

/** Most observers in one viewshed. luma.gl's `shadow` module has four point-light slots. */
export const MAX_VIEWSHED_OBSERVERS = 4;

type Vec4 = [number, number, number, number];

/** Uniforms of the viewshed casters and of the receiver tint. */
export type ViewshedModuleProps = {
  /** 1 when the layer draws into a depth map of an observer. */
  caster?: number;
  /** View-projection matrix of the depth map, from frame meters. */
  matrix?: ShaderModuleUniformValue;
  /** Common position that shader positions are relative to. */
  commonOrigin?: readonly number[];
  /** Common units per meter in the frame of the observers. */
  unitsPerMeter?: number;
  /** Offset in meters from `commonOrigin` to the frame of the observers. */
  originOffset?: readonly number[];
  /**
   * Frame origin as `[longitude, latitude, 0]`. In the globe projection, the shader projects it
   * with the same 32-bit math as the vertices of `lnglat` layers. The error of that projection can
   * be hundreds of meters. It is then the same for the observers and for the geometry.
   */
  originLngLat?: readonly number[];
  /** 1 when viewshed maps are bound for this draw. */
  enabled?: number;
  /**
   * Tint by the number of observers that see the surface: index 0 for none, index `n` for `n`.
   * Normalized RGBA. Alpha is the tint strength.
   */
  countColors?: readonly Vec4[];
  /** View cone of each observer: direction xyz in the map frame, cosine of the half angle. */
  cones?: readonly Vec4[];
};

type ViewshedUniforms = {
  caster: number;
  enabled: number;
  matrix: ShaderModuleUniformValue;
  commonOrigin: ShaderModuleUniformValue;
  unitsPerMeter: number;
  originOffset: ShaderModuleUniformValue;
  originLngLat: ShaderModuleUniformValue;
  countColors: ShaderModuleUniformValue;
  cones: ShaderModuleUniformValue;
};

const SOURCE_WGSL = /* wgsl */ `
struct ViewshedUniforms {
  caster: i32,
  enabled: i32,
  matrix: mat4x4f,
  commonOrigin: vec3f,
  unitsPerMeter: f32,
  originOffset: vec3f,
  originLngLat: vec3f,
  countColors: array<vec4f, ${MAX_VIEWSHED_OBSERVERS + 1}>,
  cones: array<vec4f, ${MAX_VIEWSHED_OBSERVERS}>,
};
@group(0) @binding(auto) var<uniform> viewshed: ViewshedUniforms;

// Common position of a vertex to meters from the frame origin
fn viewshed_getFramePosition(position: vec3f) -> vec3f {
  if (project.projectionMode == PROJECTION_MODE_GLOBE &&
    project.coordinateFrame == COORDINATE_SYSTEM_GEODETIC) {
    let origin = project_globe_(viewshed.originLngLat);
    return (position + (project.commonOrigin - origin)) / viewshed.unitsPerMeter;
  }
  let layerOrigin = select(project.commonOrigin, vec3f(0.0),
    project.projectionMode == PROJECTION_MODE_GLOBE_METER_OFFSETS);
  return (position + (layerOrigin - viewshed.commonOrigin)) / viewshed.unitsPerMeter +
    viewshed.originOffset;
}

// Tints a surface at a frame position by the number of observers that see it. Observers whose range
// or cone does not include the surface do not count. Surfaces that no observer covers keep their color.
fn viewshed_filterColor(color: vec3f, position: vec3f, surfaceNormal: vec3f) -> vec3f {
  if (viewshed.enabled == 0 || viewshed.caster != 0) { return color; }
  let normal = select(vec3f(0.0, 0.0, 1.0), surfaceNormal, dot(surfaceNormal, surfaceNormal) > 0.0);
  var covered = 0;
  var seen = 0.0;
  for (var index = 0; index < shadow.pointLightCount; index++) {
    let light = shadow.pointLights[index];
    let fromObserver = position - light.position;
    let distanceToObserver = length(fromObserver);
    let cone = viewshed.cones[index];
    if (distanceToObserver < light.range && distanceToObserver > light.nearPlane &&
        dot(fromObserver / distanceToObserver, cone.xyz) >= cone.w) {
      covered++;
      seen += shadow_getPointFactor(index, position, normal);
    }
  }
  if (covered == 0) { return color; }
  let lower = i32(floor(seen));
  let upper = min(lower + 1, ${MAX_VIEWSHED_OBSERVERS});
  let tint = mix(viewshed.countColors[lower], viewshed.countColors[upper], seen - f32(lower));
  return mix(color, tint.rgb, tint.a);
}
`;

const UNIFORMS_GLSL = /* glsl */ `
// Layers read MODULE_SHADOW as deck.gl's deprecated shadow module and then use its uniforms. Here
// luma.gl's shadow module defines it, which has different uniforms.
#undef MODULE_SHADOW
layout(std140) uniform viewshedUniforms {
  highp int caster;
  highp int enabled;
  mat4 matrix;
  vec3 commonOrigin;
  float unitsPerMeter;
  vec3 originOffset;
  vec3 originLngLat;
  vec4 countColors[${MAX_VIEWSHED_OBSERVERS + 1}];
  vec4 cones[${MAX_VIEWSHED_OBSERVERS}];
} viewshed;
`;

// Vertex stage only: the fragment stage of the project module does not define project_globe_
const VERTEX_GLSL = /* glsl */ `
${UNIFORMS_GLSL}
// Common position of a vertex to meters from the frame origin
vec3 viewshed_getFramePosition(vec3 position) {
  if (project.projectionMode == PROJECTION_MODE_GLOBE &&
    project.coordinateFrame == COORDINATE_SYSTEM_GEODETIC) {
    vec3 origin = project_globe_(viewshed.originLngLat);
    return (position + (project.commonOrigin - origin)) / viewshed.unitsPerMeter;
  }
  vec3 layerOrigin = project.projectionMode == PROJECTION_MODE_GLOBE_METER_OFFSETS
    ? vec3(0.0) : project.commonOrigin;
  return (position + (layerOrigin - viewshed.commonOrigin)) / viewshed.unitsPerMeter +
    viewshed.originOffset;
}
`;

// GLSL port of `viewshed_filterColor` in {@link SOURCE_WGSL}
const FRAGMENT_GLSL = /* glsl */ `
${UNIFORMS_GLSL}
vec3 viewshed_filterColor(vec3 color, vec3 position, vec3 surfaceNormal) {
  if (viewshed.enabled == 0 || viewshed.caster != 0) return color;
  vec3 normal = dot(surfaceNormal, surfaceNormal) > 0.0 ? surfaceNormal : vec3(0.0, 0.0, 1.0);
  int covered = 0;
  float seen = 0.0;
  for (int index = 0; index < ${MAX_VIEWSHED_OBSERVERS}; index++) {
    if (index >= shadow.pointLightCount) break;
    vec3 fromObserver = position - shadow.pointLights[index].position;
    float distanceToObserver = length(fromObserver);
    vec4 cone = viewshed.cones[index];
    if (distanceToObserver < shadow.pointLights[index].range &&
        distanceToObserver > shadow.pointLights[index].nearPlane &&
        dot(fromObserver / distanceToObserver, cone.xyz) >= cone.w) {
      covered++;
      seen += shadow_getPointFactor(index, position, normal);
    }
  }
  if (covered == 0) return color;
  int lower = int(floor(seen));
  int upper = min(lower + 1, ${MAX_VIEWSHED_OBSERVERS});
  vec4 tint = mix(viewshed.countColors[lower], viewshed.countColors[upper], seen - float(lower));
  return mix(color, tint.rgb, tint.a);
}
`;

const DEFAULT_COLORS: Vec4[] = [
  [0.9, 0.1, 0.1, 0.45],
  [0.1, 0.9, 0.3, 0.55],
  [0.1, 0.9, 0.3, 0.55],
  [0.1, 0.9, 0.3, 0.55],
  [0.1, 0.9, 0.3, 0.55]
];

/**
 * Common-space adapter for luma.gl's `shadow` module. Casters draw into the point-light maps that
 * `ShadowMapRenderer` owns. Receivers read those maps and tint their pixels.
 */
export const viewshed = {
  name: 'viewshed',
  source: SOURCE_WGSL,
  vs: VERTEX_GLSL,
  fs: FRAGMENT_GLSL,
  dependencies: [project, shadow],
  uniformTypes: {
    caster: 'i32',
    enabled: 'i32',
    matrix: 'mat4x4<f32>',
    commonOrigin: 'vec3<f32>',
    unitsPerMeter: 'f32',
    originOffset: 'vec3<f32>',
    originLngLat: 'vec3<f32>',
    countColors: ['vec4<f32>', MAX_VIEWSHED_OBSERVERS + 1],
    cones: ['vec4<f32>', MAX_VIEWSHED_OBSERVERS]
  },
  defaultUniforms: {
    caster: 0,
    enabled: 0,
    matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    commonOrigin: [0, 0, 0],
    unitsPerMeter: 0,
    originOffset: [0, 0, 0],
    originLngLat: [0, 0, 0],
    countColors: DEFAULT_COLORS,
    cones: [
      [0, 0, 1, -2],
      [0, 0, 1, -2],
      [0, 0, 1, -2],
      [0, 0, 1, -2]
    ]
  }
} as const satisfies ShaderModule<ViewshedModuleProps, ViewshedUniforms>;

const RECEIVER_WGSL = /* wgsl */ `
if (viewshed_position.w > 0.0) {
  let tinted = viewshed_filterColor((*color).rgb, viewshed_position.xyz, viewshed_normal);
  (*color) = vec4f(tinted, (*color).a);
}
`;

const RECEIVER_GLSL = /* glsl */ `
if (viewshed_position.w > 0.0) {
  color.rgb = viewshed_filterColor(color.rgb, viewshed_position.xyz, viewshed_normal);
}
`;

/**
 * Records the frame position for receivers, and moves casters into the depth map view.
 * Common positions are relative to `project.commonOrigin`, except in globe meter offsets, where
 * `project_position` returns them absolute. The effect sets `commonOrigin` to the 32-bit layer
 * origin and computes `originOffset` in 64-bit JavaScript, so that the frame keeps its precision
 * when the camera moves.
 */
const CASTER_WGSL = /* wgsl */ `
if (geometry.position.w != 0.0 && viewshed.unitsPerMeter > 0.0) {
  viewshed_position = vec4f(viewshed_getFramePosition(geometry.position.xyz), 1.0);
  viewshed_normal = geometry.normal;
}
if (viewshed.caster != 0) {
  // Vertices without a common-space position must not cast in camera clip space.
  if (viewshed_position.w > 0.0) {
    *position = viewshed.matrix * viewshed_position;
  } else {
    *position = vec4f(0.0, 0.0, 2.0, 1.0);
  }
}
`;

/** GLSL port of {@link CASTER_WGSL}. */
const CASTER_GLSL = /* glsl */ `
if (geometry.position.w != 0.0 && viewshed.unitsPerMeter > 0.0) {
  viewshed_position = vec4(viewshed_getFramePosition(geometry.position.xyz), 1.0);
  viewshed_normal = geometry.normal;
}
if (viewshed.caster != 0) {
  // Vertices without a common-space position must not cast in camera clip space.
  if (viewshed_position.w > 0.0) {
    position = viewshed.matrix * viewshed_position;
    // Shadow matrices output WebGPU's [0, 1] clip depth, which receivers compare against.
    // WebGL maps [-1, 1] to the depth buffer, so remap to store the same depth.
    position.z = position.z * 2.0 - position.w;
  } else {
    position = vec4(0.0, 0.0, 2.0, 1.0);
  }
}
`;

/** Adds the viewshed depth maps and the tint to every layer, on WebGPU and WebGL2. */
export const viewshedPlugin: ShaderPlugin = {
  name: 'viewshed',
  module: viewshed,
  interStageVariables: {
    viewshed_position: {type: 'vec4<f32>'},
    viewshed_normal: {type: 'vec3<f32>'}
  },
  injections: {
    'wgsl:vs:DECKGL_FILTER_GL_POSITION': CASTER_WGSL,
    'glsl:vs:DECKGL_FILTER_GL_POSITION': CASTER_GLSL,
    'wgsl:fs:DECKGL_FILTER_COLOR': RECEIVER_WGSL,
    'glsl:fs:DECKGL_FILTER_COLOR': RECEIVER_GLSL
  }
};
