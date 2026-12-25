// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {Layer, picking, GlobeViewport, type LayerContext, type LayerProps} from '@deck.gl/core';
import type {RenderPass} from '@luma.gl/core';
import {Model} from '@luma.gl/engine';
import type {ShaderModule} from '@luma.gl/shaders';
import type {NumberArray3} from '@math.gl/core/matrix';
import {skyView, SKY_VERTEX_SOURCE, SKY_VERTEX_SHADER} from './sky-view';
import {getGlobeCloudViewUniforms} from './globe-cloud-layer';

/** Props of {@link GlobeAtmosphereLayer}. Distances are in metres. */
export type GlobeAtmosphereLayerProps = LayerProps & {
  /** Globe-centered unit vector toward the sun, as returned by `skyDirectionToGlobe`. */
  sunDirection?: Readonly<NumberArray3>;
  /** Linear RGB color of the sunlit limb and halo. Default `[0.4, 0.65, 1]`. */
  color?: Readonly<NumberArray3>;
  /** Brightness multiplier for the limb and halo. Default `1`. */
  intensity?: number;
  /** Displayed shell height above the planet. Default `32000` (about 1.005 planet radii). */
  height?: number;
  /**
   * Outer height of the halo above the surface. Defaults to `100000` metres, matching the
   * Earth atmosphere in luma.gl. Use `0` for the thin limb alone. The halo fades as the camera
   * descends from 0.3 to 0.02 planet radii above the surface.
   */
  haloHeight?: number;
  /** Planet radius. Default `6371000`. */
  planetRadius?: number;
  /** Fraction of light removed on the night side, from 0 (no night) to 1 (black). Default `0.85`. */
  nightDarkness?: number;
  /**
   * Camera altitudes `[none, full]` over which night shading fades in.
   * Default `[1500000, 12000000]`: no night near the ground, full night from space.
   * Use `[0, 0]` to keep night shading at every altitude that `GlobeView` draws as a globe.
   * Above zoom 12 deck.gl's `GlobeView` switches to a flat Web Mercator viewport, where this
   * layer does not draw, so the night ends there.
   */
  nightFade?: Readonly<[number, number]>;
  /**
   * Camera altitudes `[none, full]` over which the limb glow fades in. Default `[120000, 950000]`.
   * The fade never starts below `height`: from inside the shell there is no limb to see.
   */
  limbFade?: Readonly<[number, number]>;
};

const globeAtmosphere = {
  name: 'globeAtmosphere',
  uniformTypes: {
    sunDirection: 'vec3<f32>',
    shellRadius: 'f32',
    color: 'vec3<f32>',
    night: 'f32',
    limb: 'f32',
    halo: 'f32',
    haloHeight: 'f32'
  },
  source: /* wgsl */ `struct globeAtmosphereUniforms {
    sunDirection: vec3f,
    shellRadius: f32,
    color: vec3f,
    night: f32,
    limb: f32,
    halo: f32,
    haloHeight: f32,
  }; @group(3) @binding(auto) var<uniform> globeAtmosphere: globeAtmosphereUniforms;`,
  vs: /* glsl */ `layout(std140) uniform globeAtmosphereUniforms {
    vec3 sunDirection;
    float shellRadius;
    vec3 color;
    float night;
    float limb;
    float halo;
    float haloHeight;
  } globeAtmosphere;`,
  fs: /* glsl */ `layout(std140) uniform globeAtmosphereUniforms {
    vec3 sunDirection;
    float shellRadius;
    vec3 color;
    float night;
    float limb;
    float halo;
    float haloHeight;
  } globeAtmosphere;`
} as const satisfies ShaderModule;

const BLEND_PARAMETERS = {
  // Night shading must cover the globe and any 3D tiles drawn before this layer.
  depthCompare: 'always',
  depthWriteEnabled: false,
  cullMode: 'none',
  blend: true,
  blendColorSrcFactor: 'one',
  blendColorDstFactor: 'one-minus-src-alpha',
  blendAlphaSrcFactor: 'one',
  blendAlphaDstFactor: 'one-minus-src-alpha'
} as const;

function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge1 <= edge0) return value >= edge1 ? 1 : 0;
  const t = Math.min(Math.max((value - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}

/**
 * Night and limb strengths for a camera altitude in metres. Both are zero near the ground
 * with the default settings. The halo fades independently.
 */
export function getGlobeAtmosphereStrength(
  altitude: number,
  props: Pick<
    GlobeAtmosphereLayerProps,
    'nightDarkness' | 'nightFade' | 'intensity' | 'limbFade' | 'height'
  >
): {night: number; limb: number} {
  const {nightDarkness = 0.85, nightFade = [1.5e6, 1.2e7]} = props;
  const {intensity = 1, limbFade = [1.2e5, 9.5e5], height = 32000} = props;
  // The limb is not drawn from inside the shell, so start its fade at the shell top at the latest,
  // keeping the fade's width, instead of cutting it off at the shell boundary.
  const limbStart = Math.max(limbFade[0], height);
  const limbEnd = limbStart + Math.max(limbFade[1] - limbFade[0], 0);
  return {
    night:
      Math.min(Math.max(nightDarkness, 0), 1) * smoothstep(nightFade[0], nightFade[1], altitude),
    limb: Math.max(intensity, 0) * smoothstep(limbStart, limbEnd, altitude)
  };
}

/**
 * Sunlit atmosphere limb, soft halo and night-side shading for Deck GlobeView.
 * Ray-traces a thin shell per pixel from one full-screen triangle, so zooming only changes
 * uniforms. Draw after the globe surface or 3D tiles: it shades whatever is below it,
 * ignores depth and does not write depth or participate in picking.
 */
export class GlobeAtmosphereLayer extends Layer<GlobeAtmosphereLayerProps> {
  static override layerName = 'GlobeAtmosphereLayer';
  static override defaultProps = {
    sunDirection: {type: 'array', value: [0, -1, 0.3], compare: true},
    color: {type: 'array', value: [0.4, 0.65, 1], compare: true},
    intensity: 1,
    height: 32000,
    haloHeight: 100_000,
    planetRadius: 6371000,
    nightDarkness: 0.85,
    nightFade: {type: 'array', value: [1.5e6, 1.2e7], compare: true},
    limbFade: {type: 'array', value: [1.2e5, 9.5e5], compare: true},
    pickable: false,
    parameters: BLEND_PARAMETERS
  };
  declare state: {model: Model};
  override getAttributeManager() {
    return null;
  }
  override initializeState({device}: LayerContext): void {
    this.setState({
      model: new Model(device, {
        ...this.getShaders({
          source: SOURCE,
          vs: SKY_VERTEX_SHADER,
          fs: FRAGMENT_SHADER,
          modules: [picking, skyView, globeAtmosphere]
        }),
        id: `${this.id}-globe-atmosphere`,
        topology: 'triangle-list',
        vertexCount: 3,
        parameters: BLEND_PARAMETERS
      })
    });
  }
  override getModels(): Model[] {
    return this.state.model ? [this.state.model] : [];
  }
  override draw({renderPass}: {renderPass: RenderPass}): void {
    const viewport = this.context.viewport;
    if (!(viewport instanceof GlobeViewport) || viewport.projectionMatrix[15] !== 0) return;
    const view = getGlobeCloudViewUniforms(viewport);
    const {planetRadius, height, haloHeight, intensity, sunDirection, color} = this.props;
    const altitudeInRadii = Math.hypot(...view.camera) - 1;
    const {night, limb} = getGlobeAtmosphereStrength(altitudeInRadii * planetRadius!, this.props);
    // On Earth the halo finishes fading just before the limb, preserving the near-ground draw skip.
    const halo =
      haloHeight! > 0 ? Math.max(intensity!, 0) * smoothstep(0.02, 0.3, altitudeInRadii) : 0;
    if (night <= 0 && limb <= 0 && halo <= 0) return;
    this.state.model.shaderInputs.setProps({
      skyView: {
        camera: view.camera,
        lowerLeft: view.lowerLeft,
        lowerRight: view.lowerRight,
        upperLeft: view.upperLeft,
        opacity: this.props.opacity
      },
      globeAtmosphere: {
        sunDirection,
        shellRadius: 1 + height! / planetRadius!,
        color,
        night,
        limb,
        halo,
        haloHeight: haloHeight! / planetRadius!
      }
    });
    // Deck applies its own depth defaults to every model just before draw(); this pass must ignore
    // depth to shade 3D tiles, so restore its blend state (a cached pipeline, not a recompile).
    this.state.model.setParameters({...this.state.model.parameters, ...BLEND_PARAMETERS});
    this.state.model.draw(renderPass);
  }
  override finalizeState(context: LayerContext): void {
    this.state.model?.destroy();
    super.finalizeState(context);
  }
}

const SOURCE =
  SKY_VERTEX_SOURCE +
  /* wgsl */ `
// The glow peaks where the ray grazes the planet, even if it misses the thin shell.
fn getHalo(direction: vec3f, projected: f32) -> f32 {
  if (globeAtmosphere.halo <= 0.0) { return 0.0; }
  let closestPoint = skyView.camera + direction * max(0.0, -projected);
  let radius = length(closestPoint);
  var falloff: f32;
  if (radius < 1.0) {
    falloff = 1.0 - sqrt(1.0 - radius * radius);
  } else {
    falloff = max(0.0, 1.0 - (radius - 1.0) / globeAtmosphere.haloHeight);
  }
  let light = smoothstep(-0.6, 0.6, dot(closestPoint, normalize(globeAtmosphere.sunDirection)));
  return clamp(pow(falloff, 4.0) * mix(0.15, 1.0, light) * globeAtmosphere.halo, 0.0, 1.0);
}

fn getShell(direction: vec3f, projected: f32) -> vec4f {
  let camera = skyView.camera;
  let radius = globeAtmosphere.shellRadius;
  let discriminant = projected * projected - dot(camera, camera) + radius * radius;
  if (discriminant <= 0.0) { return vec4f(0.0); }
  let root = sqrt(discriminant);
  if (root - projected <= 0.0) { return vec4f(0.0); }
  var distance = -projected - root;
  var limbScale = globeAtmosphere.limb;
  if (dot(camera, camera) < radius * radius) {
    // Inside the shell every ray starts in the atmosphere: shade only rays that reach the planet.
    let ground = projected * projected - dot(camera, camera) + 1.0;
    if (ground <= 0.0) { return vec4f(0.0); }
    distance = -projected - sqrt(ground);
    if (distance <= 0.0) { return vec4f(0.0); }
    limbScale = 0.0;
  } else if (globeAtmosphere.haloHeight > 0.0 && radius > 1.0) {
    // Fade the limb into the halo between the planet and shell tangents to avoid a hard ring.
    limbScale *= smoothstep(0.0, radius * radius - 1.0, discriminant);
  }
  let normal = normalize(camera + direction * distance);
  let light = smoothstep(-0.15, 0.25, dot(normal, normalize(globeAtmosphere.sunDirection)));
  let facing = clamp(dot(normal, -direction), 0.0, 1.0);
  let limb = light * pow(1.0 - facing, 3.0) * limbScale;
  let night = clamp((1.0 - light) * globeAtmosphere.night, 0.0, 1.0);
  return vec4f(globeAtmosphere.color * limb, night);
}

@fragment fn fragmentMain(input: SkyViewVertex) -> @location(0) vec4f {
  if (picking.isActive > 0.5) { discard; }
  let direction = normalize(input.direction);
  let projected = dot(skyView.camera, direction);
  let shell = getShell(direction, projected);
  let halo = getHalo(direction, projected);
  if (halo == 0.0 && all(shell == vec4f(0.0))) { discard; }
  return (vec4f(globeAtmosphere.color * halo, halo) + shell * (1.0 - halo)) * skyView.opacity;
}`;
const FRAGMENT_SHADER = /* glsl */ `#version 300 es
precision highp float;
in vec3 direction; out vec4 fragColor;
float getHalo(vec3 rayDirection, float projected) {
  if (globeAtmosphere.halo <= 0.0) return 0.0;
  vec3 closestPoint = skyView.camera + rayDirection * max(0.0, -projected);
  float radius = length(closestPoint);
  float falloff = radius < 1.0
    ? 1.0 - sqrt(1.0 - radius * radius)
    : max(0.0, 1.0 - (radius - 1.0) / globeAtmosphere.haloHeight);
  float light = smoothstep(-0.6, 0.6, dot(closestPoint, normalize(globeAtmosphere.sunDirection)));
  return clamp(pow(falloff, 4.0) * mix(0.15, 1.0, light) * globeAtmosphere.halo, 0.0, 1.0);
}

vec4 getShell(vec3 rayDirection, float projected) {
  vec3 camera = skyView.camera;
  float radius = globeAtmosphere.shellRadius;
  float discriminant = projected * projected - dot(camera, camera) + radius * radius;
  if (discriminant <= 0.0) return vec4(0.0);
  float root = sqrt(discriminant);
  if (root - projected <= 0.0) return vec4(0.0);
  float distance = -projected - root;
  float limbScale = globeAtmosphere.limb;
  if (dot(camera, camera) < radius * radius) {
    // Inside the shell every ray starts in the atmosphere: shade only rays that reach the planet.
    float ground = projected * projected - dot(camera, camera) + 1.0;
    if (ground <= 0.0) return vec4(0.0);
    distance = -projected - sqrt(ground);
    if (distance <= 0.0) return vec4(0.0);
    limbScale = 0.0;
  } else if (globeAtmosphere.haloHeight > 0.0 && radius > 1.0) {
    limbScale *= smoothstep(0.0, radius * radius - 1.0, discriminant);
  }
  vec3 normal = normalize(camera + rayDirection * distance);
  float light = smoothstep(-0.15, 0.25, dot(normal, normalize(globeAtmosphere.sunDirection)));
  float facing = clamp(dot(normal, -rayDirection), 0.0, 1.0);
  float limb = light * pow(1.0 - facing, 3.0) * limbScale;
  float night = clamp((1.0 - light) * globeAtmosphere.night, 0.0, 1.0);
  return vec4(globeAtmosphere.color * limb, night);
}

void main() {
  if (picking.isActive > 0.5) discard;
  vec3 rayDirection = normalize(direction);
  float projected = dot(skyView.camera, rayDirection);
  vec4 shell = getShell(rayDirection, projected);
  float halo = getHalo(rayDirection, projected);
  if (halo == 0.0 && shell == vec4(0.0)) discard;
  fragColor = (vec4(globeAtmosphere.color * halo, halo) + shell * (1.0 - halo)) * skyView.opacity;
}`;
