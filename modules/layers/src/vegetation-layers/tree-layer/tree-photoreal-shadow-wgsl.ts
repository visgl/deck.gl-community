// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import type {ShaderModule} from '@luma.gl/shaders';

/** The same shader entry points for a Deck without a shadow effect. */
export const treeUnshadowedWgsl = {
  name: 'treeUnshadowed',
  source: /* wgsl */ `
fn treeIsShadowPass() -> bool { return false; }
fn treeShadowPosition(clip: vec4<f32>, position: vec4<f32>) -> vec4<f32> { return clip; }
fn treeShadowDepth(depth: f32) -> vec4<f32> { return vec4<f32>(0.0); }
fn treeShadowDirect(light: i32, position: vec3<f32>, normal: vec3<f32>) -> f32 { return 1.0; }
fn treeFilterDisplay(display: vec3<f32>, position: vec3<f32>, normal: vec3<f32>) -> vec3<f32> { return display; }
`
} satisfies ShaderModule;

const DECK_SHADOW_MODULES = new WeakMap<ShaderModule, ShaderModule>();

/**
 * The same entry points for deck.gl 10's `LightingEffect` shadows, through the `deckShadowMap`
 * module its shader plugin adds. Tree WGSL has no `DECKGL_FILTER_*` hooks for the plugin, so this
 * does what the plugin does there: casters draw through `deckShadowMap.matrix`. Receivers shadow
 * each directional light's direct term by luma.gl's shadow factor for it, as the deprecated
 * module's seam did, scaled by the alpha of `deckShadowMap.color`.
 * @param deckShadowMap The module of the `deckShadowMap` plugin in the layer's shaders.
 */
export function getTreeDeckShadowWgsl(deckShadowMap: ShaderModule): ShaderModule {
  const cached = DECK_SHADOW_MODULES.get(deckShadowMap);
  if (cached) return cached;
  const module: ShaderModule = {
    name: 'treeDeckShadow',
    dependencies: [deckShadowMap],
    source: /* wgsl */ `
fn treeIsShadowPass() -> bool { return deckShadowMap.caster != 0; }

// A common-space position in the shadow maps' frame: metres around deckShadowMap.commonOrigin.
// w is 0 where no shadow frame is set.
fn treeShadowMetres(position: vec4<f32>) -> vec4<f32> {
  if (position.w == 0.0 || deckShadowMap.unitsPerMeter <= 0.0) { return vec4<f32>(0.0); }
  let layerOrigin = select(project.commonOrigin, vec3<f32>(0.0),
    project.projectionMode == PROJECTION_MODE_GLOBE_METER_OFFSETS);
  let centred = position.xyz + (layerOrigin - deckShadowMap.commonOrigin);
  return vec4<f32>(centred / deckShadowMap.unitsPerMeter, 1.0);
}

fn treeShadowPosition(clip: vec4<f32>, position: vec4<f32>) -> vec4<f32> {
  if (!treeIsShadowPass()) { return clip; }
  let metres = treeShadowMetres(position);
  // A vertex without a common-space position must not cast in camera clip space.
  if (metres.w <= 0.0) { return vec4<f32>(0.0, 0.0, 2.0, 1.0); }
  return deckShadowMap.matrix * metres;
}

// The shadow maps store depth only.
fn treeShadowDepth(depth: f32) -> vec4<f32> { return vec4<f32>(0.0); }

// Shadow slot i belongs to the i-th casting light. Like the deprecated seam, this assumes casting
// lights come before other directional lights, as with a single sun.
fn treeShadowDirect(light: i32, position: vec3<f32>, normal: vec3<f32>) -> f32 {
  let metres = treeShadowMetres(vec4<f32>(position, 1.0));
  if (treeIsShadowPass() || metres.w <= 0.0 || light >= shadow.directionalLightCount) { return 1.0; }
  let viewDepth = -(deckShadowMap.viewMatrix * metres).z;
  let surface = select(vec3<f32>(0.0, 0.0, 1.0), normal, dot(normal, normal) > 0.0);
  let factor = shadow_getDirectionalLightFactor(light, metres.xyz, surface, viewDepth);
  return 1.0 - (1.0 - factor) * deckShadowMap.color.a;
}

fn treeFilterDisplay(display: vec3<f32>, position: vec3<f32>, normal: vec3<f32>) -> vec3<f32> { return display; }
`
  };
  DECK_SHADOW_MODULES.set(deckShadowMap, module);
  return module;
}

const VIEWSHED_MODULES = new WeakMap<ShaderModule, ShaderModule>();

/**
 * The same entry points for `ViewshedEffect`, through the `viewshed` module its shader plugin adds.
 * Casters draw through `viewshed.matrix`. The tint goes on the display color, as in
 * `DECKGL_FILTER_COLOR`, and direct light has no shadow.
 * @param viewshed The module of the `viewshed` plugin in the layer's shaders.
 */
export function getTreeViewshedWgsl(viewshed: ShaderModule): ShaderModule {
  const cached = VIEWSHED_MODULES.get(viewshed);
  if (cached) return cached;
  const module: ShaderModule = {
    name: 'treeViewshed',
    dependencies: [viewshed],
    source: /* wgsl */ `
fn treeIsShadowPass() -> bool { return viewshed.caster != 0; }

fn treeShadowPosition(clip: vec4<f32>, position: vec4<f32>) -> vec4<f32> {
  if (!treeIsShadowPass()) { return clip; }
  // A vertex without a common-space position must not cast in camera clip space.
  if (position.w == 0.0 || viewshed.unitsPerMeter <= 0.0) { return vec4<f32>(0.0, 0.0, 2.0, 1.0); }
  return viewshed.matrix * vec4<f32>(viewshed_getFramePosition(position.xyz), 1.0);
}

// The depth maps store depth only.
fn treeShadowDepth(depth: f32) -> vec4<f32> { return vec4<f32>(0.0); }
fn treeShadowDirect(light: i32, position: vec3<f32>, normal: vec3<f32>) -> f32 { return 1.0; }

fn treeFilterDisplay(display: vec3<f32>, position: vec3<f32>, normal: vec3<f32>) -> vec3<f32> {
  if (viewshed.unitsPerMeter <= 0.0) { return display; }
  return viewshed_filterColor(display, viewshed_getFramePosition(position), normal);
}
`
  };
  VIEWSHED_MODULES.set(viewshed, module);
  return module;
}

const SHADOW_MODULES = new WeakMap<ShaderModule, ShaderModule>();

/** Keep deck's light matrices and render targets, adding WGSL to the tree's instance of its module. */
export function getTreeShadowWgsl(module: ShaderModule): ShaderModule {
  const cached = SHADOW_MODULES.get(module);
  if (cached) return cached;
  const replacement: ShaderModule = {
    name: module.name,
    dependencies: module.dependencies,
    uniformTypes: module.uniformTypes,
    getUniforms: (props, previous) => {
      const {
        shadow_uShadowMap0: _map0,
        shadow_uShadowMap1: _map1,
        ...uniforms
      } = module.getUniforms?.(props, previous) ?? {};
      return {
        ...uniforms,
        drawShadowMap: Number(uniforms.drawShadowMap ?? 0),
        useShadowMap: Number(uniforms.useShadowMap ?? 0)
      };
    },
    source: /* wgsl */ `
struct TreeShadowUniforms {
  drawShadowMap: f32,
  useShadowMap: f32,
  color: vec4<f32>,
  lightId: i32,
  lightCount: f32,
  viewProjectionMatrix0: mat4x4<f32>,
  viewProjectionMatrix1: mat4x4<f32>,
  projectCenter0: vec4<f32>,
  projectCenter1: vec4<f32>,
};

@group(0) @binding(auto) var<uniform> shadow: TreeShadowUniforms;
@group(0) @binding(auto) var treeShadowMap0: texture_2d<f32>;
@group(0) @binding(auto) var treeShadowMap1: texture_2d<f32>;

fn treeIsShadowPass() -> bool { return shadow.drawShadowMap > 0.5; }

fn treeShadowClip(position: vec4<f32>, light: i32) -> vec4<f32> {
  if (light == 0) {
    return project_common_position_to_clipspace_with_projection(position, shadow.viewProjectionMatrix0, shadow.projectCenter0);
  }
  return project_common_position_to_clipspace_with_projection(position, shadow.viewProjectionMatrix1, shadow.projectCenter1);
}

fn treeShadowPosition(clip: vec4<f32>, position: vec4<f32>) -> vec4<f32> {
  if (treeIsShadowPass()) { return treeShadowClip(position, shadow.lightId); }
  return clip;
}

const TREE_DEPTH_SCALE = vec4<f32>(1.0, 255.0, 65025.0, 16581375.0);

fn treeShadowDepth(depth: f32) -> vec4<f32> {
  // Keep the depth write opaque even when a native model inherits color blending.
  // Three base-255 digits retain more precision than the depth16 attachment.
  let packed = u32(clamp(depth, 0.0, 0.99999994) * 16581375.0);
  return vec4<f32>(
    f32(packed / 65025u),
    f32((packed / 255u) % 255u),
    f32(packed % 255u),
    255.0
  ) / 255.0;
}

fn treeShadowTap(map: texture_2d<f32>, cell: vec2<i32>, extent: vec2<i32>, depth: f32) -> f32 {
  let stored = dot(textureLoad(map, clamp(cell, vec2<i32>(0), extent - vec2<i32>(1)), 0), 1.0 / TREE_DEPTH_SCALE);
  return smoothstep(0.0, 0.00002, depth - stored);
}

fn treeShadowRead(map: texture_2d<f32>, clip: vec4<f32>, normal: vec3<f32>, light: mat4x4<f32>) -> f32 {
  let ndc = clip.xyz / clip.w;
  if (clip.w <= 0.0 || any(abs(ndc.xy) > vec2<f32>(1.0)) || ndc.z < 0.0 || ndc.z > 1.0) {
    return 0.0;
  }
  let extent = vec2<i32>(textureDimensions(map));
  let size = vec2<f32>(extent);
  let rowX = vec3<f32>(light[0].x, light[1].x, light[2].x);
  let rowY = -vec3<f32>(light[0].y, light[1].y, light[2].y);
  let rowZ = vec3<f32>(light[0].z, light[1].z, light[2].z);
  let metre = project_size_float(1.0);
  let depthPerMetre = 0.5 * length(rowZ) * metre;
  let texelMetres = 2.0 / max(vec2<f32>(length(rowX), length(rowY)) * size * metre, vec2<f32>(1e-6));
  let facing = dot(normal, normalize(rowZ));
  let slope = -vec2<f32>(dot(normal, normalize(rowX)), dot(normal, normalize(rowY))) *
    (facing / max(facing * facing, 0.26 * 0.26)) * texelMetres * depthPerMetre;
  let depth = ndc.z - 0.035 * depthPerMetre - 0.5 * (abs(slope.x) + abs(slope.y));
  // WebGPU render targets start at the top of the light's clip volume.
  let pixel = size * (vec2<f32>(ndc.x, -ndc.y) * 0.5 + vec2<f32>(0.5)) - vec2<f32>(0.5);
  let cell = vec2<i32>(floor(pixel));
  let weight = fract(pixel);
  let lowest = depth - dot(weight, slope);
  let a = treeShadowTap(map, cell, extent, lowest);
  let b = treeShadowTap(map, cell + vec2<i32>(1, 0), extent, lowest + slope.x);
  let c = treeShadowTap(map, cell + vec2<i32>(0, 1), extent, lowest + slope.y);
  let d = treeShadowTap(map, cell + vec2<i32>(1, 1), extent, lowest + slope.x + slope.y);
  return mix(mix(a, b, weight.x), mix(c, d, weight.x), weight.y);
}

fn treeShadowDirect(light: i32, position: vec3<f32>, normal: vec3<f32>) -> f32 {
  if (shadow.useShadowMap <= 0.5 || light >= i32(shadow.lightCount) || light > 1) { return 1.0; }
  let commonPosition = vec4<f32>(position, 1.0);
  var shade = 0.0;
  if (light == 0) {
    shade = treeShadowRead(treeShadowMap0, treeShadowClip(commonPosition, 0), normal, shadow.viewProjectionMatrix0);
    if (treePhotoreal.shadowHistoryWeight > 0.0) {
      let previous = treeShadowRead(treeShadowMap1, treeShadowClip(commonPosition, 1), normal, shadow.viewProjectionMatrix1);
      shade = mix(shade, previous, treePhotoreal.shadowHistoryWeight);
    }
  } else {
    shade = treeShadowRead(treeShadowMap1, treeShadowClip(commonPosition, 1), normal, shadow.viewProjectionMatrix1);
  }
  return 1.0 - shade * shadow.color.a;
}

fn treeFilterDisplay(display: vec3<f32>, position: vec3<f32>, normal: vec3<f32>) -> vec3<f32> { return display; }

// This module shadows direct light in treeShadowDirect instead.
`
  };
  SHADOW_MODULES.set(module, replacement);
  return replacement;
}
