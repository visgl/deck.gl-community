// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import type {ShaderModule} from '@luma.gl/shaders';

/*
 * The shaders calculate the part of the disc of the Sun that the disc of a caster covers. The CPU
 * form is `getSunVisibleFraction` in math.gl. This form is different for two reasons:
 *
 * - WGSL permits an error of 7e-5 for asin and acos. From the Earth, the radius of the Sun is
 *   465e-5 rad. Thus small angles come from a series.
 * - The overlap of two discs is the sum of two circle segments. For a caster that is much larger
 *   than the Sun, the usual formula subtracts two large areas.
 *
 * The parts that the casters cover are added. This is exact when their discs do not overlap in front
 * of the Sun. When they overlap, the shadow is too dark.
 */

const UNIFORMS_GLSL = /* glsl */ `layout(std140) uniform bodyLightUniforms {
  vec4 sun;
  vec4 options;
  vec4 caster0;
  vec4 caster1;
  vec4 caster2;
  vec4 caster3;
} bodyLight;`;

const FUNCTIONS_GLSL = /* glsl */ `
const float BODY_LIGHT_PI = 3.14159265;

// asin with a small relative error for small angles.
float bodyLight_getAngle(float sine) {
  if (sine > 0.2) return asin(min(sine, 1.0));
  float s = sine * sine;
  return sine * (1.0 + s * (1.0 / 6.0 + s * (3.0 / 40.0 + s * (15.0 / 336.0))));
}

// Area between the chord and the arc of a unit circle, for half of the arc angle from 0 to PI.
float bodyLight_getSegment(float sine, float cosine) {
  if (sine > 0.2) return acos(clamp(cosine, -1.0, 1.0)) - sine * cosine;
  float angle = bodyLight_getAngle(sine);
  float s = angle * angle;
  float area = angle * s * (2.0 / 3.0 - s * (2.0 / 15.0 - s * (4.0 / 315.0)));
  return cosine > 0.0 ? area : BODY_LIGHT_PI - area;
}

// Part of a disc with radius 1 that a disc with radius r covers. The distance of the centers is d.
float bodyLight_getDiscCoveredPart(float r, float d) {
  if (d >= 1.0 + r) return 0.0;
  if (d <= abs(1.0 - r)) return min(1.0, r * r);
  float product = (1.0 + r - d) * (1.0 + (d - r)) * (r + d - 1.0) * (1.0 + r + d);
  float halfChord = sqrt(max(0.0, product)) / (2.0 * d);
  float sunSegment = bodyLight_getSegment(halfChord, (1.0 + (d - r) * (d + r)) / (2.0 * d));
  float casterSegment =
    bodyLight_getSegment(halfChord / r, ((d - 1.0) * (d + 1.0) + r * r) / (2.0 * d * r));
  return clamp((sunSegment + r * r * casterSegment) / BODY_LIGHT_PI, 0.0, 1.0);
}

float bodyLight_getCoveredPart(vec3 point, vec3 toSun, vec4 caster) {
  vec3 toCaster = caster.xyz - point;
  float sunDistance = length(toSun);
  float casterDistance = length(toCaster);
  if (caster.w <= 0.0 || casterDistance >= sunDistance) return 0.0;
  if (casterDistance <= caster.w) return 1.0;
  vec3 sunDirection = toSun / sunDistance;
  vec3 casterDirection = toCaster / casterDistance;
  float separation = bodyLight_getAngle(length(cross(sunDirection, casterDirection)));
  if (dot(sunDirection, casterDirection) < 0.0) separation = BODY_LIGHT_PI - separation;
  float sunAngle = bodyLight_getAngle(bodyLight.sun.w / sunDistance);
  float casterAngle = bodyLight_getAngle(caster.w / casterDistance);
  return bodyLight_getDiscCoveredPart(casterAngle / sunAngle, separation / sunAngle);
}

// Factor for an sRGB colour at a point of the unit sphere. The polar axis of the body is shorter.
float bodyLight_getFactor(vec3 spherePoint) {
  if (bodyLight.options.x == 0.0) return 1.0;
  float poleScale = bodyLight.options.z;
  vec3 point = vec3(spherePoint.xy, spherePoint.z / poleScale);
  vec3 normal = normalize(vec3(spherePoint.xy, spherePoint.z * poleScale));
  vec3 toSun = bodyLight.sun.xyz - point;
  float light = max(0.0, dot(normal, normalize(toSun)));
  if (light > 0.0) {
    float covered = 0.0;
    covered += bodyLight_getCoveredPart(point, toSun, bodyLight.caster0);
    covered += bodyLight_getCoveredPart(point, toSun, bodyLight.caster1);
    covered += bodyLight_getCoveredPart(point, toSun, bodyLight.caster2);
    covered += bodyLight_getCoveredPart(point, toSun, bodyLight.caster3);
    light *= max(0.0, 1.0 - covered);
  }
  return pow(mix(light, 1.0, bodyLight.options.y), 1.0 / 2.2);
}`;

const SOURCE_WGSL = /* wgsl */ `struct bodyLightUniforms {
  sun: vec4f,
  options: vec4f,
  caster0: vec4f,
  caster1: vec4f,
  caster2: vec4f,
  caster3: vec4f,
};
@group(3) @binding(auto) var<uniform> bodyLight: bodyLightUniforms;

const BODY_LIGHT_PI: f32 = 3.14159265;

// asin with a small relative error for small angles.
fn bodyLight_getAngle(sine: f32) -> f32 {
  if (sine > 0.2) { return asin(min(sine, 1.0)); }
  let s = sine * sine;
  return sine * (1.0 + s * (1.0 / 6.0 + s * (3.0 / 40.0 + s * (15.0 / 336.0))));
}

// Area between the chord and the arc of a unit circle, for half of the arc angle from 0 to PI.
fn bodyLight_getSegment(sine: f32, cosine: f32) -> f32 {
  if (sine > 0.2) { return acos(clamp(cosine, -1.0, 1.0)) - sine * cosine; }
  let angle = bodyLight_getAngle(sine);
  let s = angle * angle;
  let area = angle * s * (2.0 / 3.0 - s * (2.0 / 15.0 - s * (4.0 / 315.0)));
  return select(BODY_LIGHT_PI - area, area, cosine > 0.0);
}

// Part of a disc with radius 1 that a disc with radius r covers. The distance of the centers is d.
fn bodyLight_getDiscCoveredPart(r: f32, d: f32) -> f32 {
  if (d >= 1.0 + r) { return 0.0; }
  if (d <= abs(1.0 - r)) { return min(1.0, r * r); }
  let product = (1.0 + r - d) * (1.0 + (d - r)) * (r + d - 1.0) * (1.0 + r + d);
  let halfChord = sqrt(max(0.0, product)) / (2.0 * d);
  let sunSegment = bodyLight_getSegment(halfChord, (1.0 + (d - r) * (d + r)) / (2.0 * d));
  let casterSegment =
    bodyLight_getSegment(halfChord / r, ((d - 1.0) * (d + 1.0) + r * r) / (2.0 * d * r));
  return clamp((sunSegment + r * r * casterSegment) / BODY_LIGHT_PI, 0.0, 1.0);
}

fn bodyLight_getCoveredPart(point: vec3f, toSun: vec3f, caster: vec4f) -> f32 {
  let toCaster = caster.xyz - point;
  let sunDistance = length(toSun);
  let casterDistance = length(toCaster);
  if (caster.w <= 0.0 || casterDistance >= sunDistance) { return 0.0; }
  if (casterDistance <= caster.w) { return 1.0; }
  let sunDirection = toSun / sunDistance;
  let casterDirection = toCaster / casterDistance;
  var separation = bodyLight_getAngle(length(cross(sunDirection, casterDirection)));
  if (dot(sunDirection, casterDirection) < 0.0) { separation = BODY_LIGHT_PI - separation; }
  let sunAngle = bodyLight_getAngle(bodyLight.sun.w / sunDistance);
  let casterAngle = bodyLight_getAngle(caster.w / casterDistance);
  return bodyLight_getDiscCoveredPart(casterAngle / sunAngle, separation / sunAngle);
}

// Factor for an sRGB colour at a point of the unit sphere. The polar axis of the body is shorter.
fn bodyLight_getFactor(spherePoint: vec3f) -> f32 {
  if (bodyLight.options.x == 0.0) { return 1.0; }
  let poleScale = bodyLight.options.z;
  let point = vec3f(spherePoint.xy, spherePoint.z / poleScale);
  let normal = normalize(vec3f(spherePoint.xy, spherePoint.z * poleScale));
  let toSun = bodyLight.sun.xyz - point;
  var light = max(0.0, dot(normal, normalize(toSun)));
  if (light > 0.0) {
    var covered = 0.0;
    covered += bodyLight_getCoveredPart(point, toSun, bodyLight.caster0);
    covered += bodyLight_getCoveredPart(point, toSun, bodyLight.caster1);
    covered += bodyLight_getCoveredPart(point, toSun, bodyLight.caster2);
    covered += bodyLight_getCoveredPart(point, toSun, bodyLight.caster3);
    light *= max(0.0, 1.0 - covered);
  }
  return pow(mix(light, 1.0, bodyLight.options.y), 1.0 / 2.2);
}`;

/** The light at a point of a body. The uniforms come from `getBodyLight`. */
export const bodyLight = {
  name: 'bodyLight',
  uniformTypes: {
    sun: 'vec4<f32>',
    options: 'vec4<f32>',
    caster0: 'vec4<f32>',
    caster1: 'vec4<f32>',
    caster2: 'vec4<f32>',
    caster3: 'vec4<f32>'
  },
  source: SOURCE_WGSL,
  vs: '',
  fs: UNIFORMS_GLSL + FUNCTIONS_GLSL
} as const satisfies ShaderModule;
