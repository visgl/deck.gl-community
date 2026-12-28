// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import type {ShaderModule} from '@luma.gl/shaders';

const UNIFORMS_GLSL = /* glsl */ `layout(std140) uniform celestialBodyUniforms {
  vec3 camera;
  vec3 center;
  vec3 right;
  vec3 up;
  vec4 depthRange;
  float poleScale;
  float opacity;
  float tangentLengthSquared;
  vec4 color;
  vec4 bounds;
} celestialBody;`;

export const celestialBody = {
  name: 'celestialBody',
  uniformTypes: {
    camera: 'vec3<f32>',
    center: 'vec3<f32>',
    right: 'vec3<f32>',
    up: 'vec3<f32>',
    depthRange: 'vec4<f32>',
    poleScale: 'f32',
    opacity: 'f32',
    tangentLengthSquared: 'f32',
    color: 'vec4<f32>',
    bounds: 'vec4<f32>'
  },
  source: /* wgsl */ `struct celestialBodyUniforms {
  camera: vec3f,
  center: vec3f,
  right: vec3f,
  up: vec3f,
  depthRange: vec4f,
  poleScale: f32,
  opacity: f32,
  tangentLengthSquared: f32,
  color: vec4f,
  bounds: vec4f,
};
@group(3) @binding(auto) var<uniform> celestialBody: celestialBodyUniforms;
@group(3) @binding(auto) var bodyTexture: texture_2d<f32>;
@group(3) @binding(auto) var bodyTextureSampler: sampler;

// The color is premultiplied.
fn celestialBody_getSurfaceColor(spherePoint: vec3f) -> vec4f {
  let normal = normalize(vec3f(spherePoint.xy, spherePoint.z * celestialBody.poleScale));
  let pixelAngle = max(length(dpdx(normal)), length(dpdy(normal)));
  let level = log2(max(pixelAngle, 1e-9) * f32(textureDimensions(bodyTexture).y) / 3.14159265);
  let distanceToAxis = length(normal.xy);
  let longitude = select(0.0, atan2(normal.y, normal.x), distanceToAxis > 0.0);
  let latitude = atan2(normal.z, distanceToAxis);
  let coordinates = vec2f(0.5 + longitude / (2.0 * 3.14159265), 0.5 - latitude / 3.14159265);
  let image = textureSampleLevel(bodyTexture, bodyTextureSampler, coordinates, level);
  let color = celestialBody.color;
  return mix(vec4f(color.rgb * color.a, color.a), vec4f(image.rgb, 1.0), image.a);
}`,
  vs: UNIFORMS_GLSL,
  fs: `${UNIFORMS_GLSL}
uniform sampler2D bodyTexture;

// The color is premultiplied.
vec4 celestialBody_getSurfaceColor(vec3 spherePoint) {
  vec3 normal = normalize(vec3(spherePoint.xy, spherePoint.z * celestialBody.poleScale));
  float pixelAngle = max(length(dFdx(normal)), length(dFdy(normal)));
  float level = log2(max(pixelAngle, 1e-9) * float(textureSize(bodyTexture, 0).y) / 3.14159265);
  float distanceToAxis = length(normal.xy);
  float longitude = distanceToAxis > 0.0 ? atan(normal.y, normal.x) : 0.0;
  float latitude = atan(normal.z, distanceToAxis);
  vec2 coordinates = vec2(0.5 + longitude / (2.0 * 3.14159265), 0.5 - latitude / 3.14159265);
  vec4 image = textureLod(bodyTexture, coordinates, level);
  vec4 color = celestialBody.color;
  return mix(vec4(color.rgb * color.a, color.a), vec4(image.rgb, 1.0), image.a);
}`
} as const satisfies ShaderModule;

/*
 * The vertex shaders make a rectangle around the body, so that a small body costs little.
 *
 * Both fragment shaders do the same steps:
 * 1. Find the point of the ray that is nearest to the center of the unit sphere. The usual
 *    quadratic formula subtracts two large squares and is not accurate for a far body in float32.
 * 2. Get the coverage of the pixel from the distance of that point to the sphere, in pixels. The body
 *    can show as an ellipse with the radii a and b. The sum of this value over all pixels is
 *    PI (a b + (a / b + b / a) / 24). A factor makes the sum equal to the area of the body. If a
 *    radius is less than half a pixel, the outline uses half a pixel. Thus a small body does not
 *    disappear between the centers of the pixels.
 * 3. Go back along the ray to the surface, and write the depth of that point. The distance comes
 *    from the squared length of the tangent from the camera to the sphere. That value is exact also
 *    for a camera a short distance above the surface. On the outer half pixel of the edge, the ray does not touch the sphere, and the nearest point gives the depth.
 *    A point outside `near` and `far` is not visible, as for a mesh.
 * 4. Get the point for the color and the light. It is the middle of the part of the pixel that the
 *    body covers. For a very small body, this is the center of its disc.
 * 5. Get the color from the image at the longitude and latitude of that point. The mipmap level comes
 *    from the angle between the normals of adjacent pixels. The derivatives of the image coordinates
 *    are too large at longitude 180° and at the poles, and give the mean color of the image there.
 * 6. Multiply the color by the light at that point.
 *
 * For picking, a pixel is part of the body when the ray through its center hits the body. The color
 * is that of object 0. The CPU calculates the longitude and latitude, see `body-picking.ts`.
 */

export const VERTEX_SHADER = /* glsl */ `#version 300 es
out vec3 direction;
void main() {
  vec4 bounds = celestialBody.bounds;
  vec2 corner = vec2(gl_VertexID % 2 == 0 ? bounds.x : bounds.z, gl_VertexID < 2 ? bounds.y : bounds.w);
  gl_Position = vec4(corner, 0.0, 1.0);
  direction = celestialBody.center + corner.x * celestialBody.right + corner.y * celestialBody.up;
}`;

export const FRAGMENT_SHADER = /* glsl */ `#version 300 es
precision highp float;
in vec3 direction;
out vec4 fragColor;

float getCoverage(vec3 point, vec3 alongX, vec3 alongY, float pixelSize) {
  float distanceToCenter = length(point);
  vec3 normal = cross(alongX, alongY);
  float pixelArea = length(normal);
  // The longer radius of the ellipse divided by the shorter radius.
  float middle = 0.5 * (dot(alongX, alongX) + dot(alongY, alongY)) / pixelArea;
  float ratio = middle + sqrt(max(0.0, middle * middle - 1.0));
  // 1 / radius², for the shorter and the longer radius in pixels.
  vec2 inverse = vec2(pixelArea * ratio, pixelArea / ratio);
  vec2 limited = min(inverse, vec2(4.0));
  if (inverse.x > 4.0) {
    // Position of the pixel relative to the center of the body, in pixels.
    vec2 position = vec2(dot(cross(point, alongY), normal), dot(cross(alongX, point), normal)) / pixelArea / pixelArea;
    // The matrix of the outline is a * (matrix of the ellipse) + b * (identity matrix).
    float a = ratio > 1.0001 ? (limited.x - limited.y) / (inverse.x - inverse.y) : 0.0;
    float b = limited.y - a * inverse.y;
    vec2 gradient = a * vec2(dot(point, alongX), dot(point, alongY)) + b * position;
    distanceToCenter = sqrt(max(0.0, dot(position, gradient)));
    pixelSize = distanceToCenter > 0.0 ? length(gradient) / distanceToCenter : 2.0;
  }
  float coverage = clamp(0.5 + (1.0 - distanceToCenter) / pixelSize, 0.0, 1.0);
  return coverage * sqrt(limited.x / inverse.x * limited.y / inverse.y) / (1.0 + (limited.x + limited.y) / 24.0);
}

void main() {
  float lengthSquared = dot(direction, direction);
  float nearest = -dot(celestialBody.camera, direction) / lengthSquared;
  vec3 point = celestialBody.camera + nearest * direction;
  float distanceToCenter = length(point);
  vec3 alongX = dFdx(point);
  vec3 alongY = dFdy(point);
  float pixelArea = length(cross(alongX, alongY));
  // Size of a pixel in the direction away from the center.
  float pixelSize = distanceToCenter > 0.0
    ? length(vec2(dot(point, alongX), dot(point, alongY))) / distanceToCenter
    : sqrt(pixelArea);
  float radius = 1.0 / sqrt(pixelArea);
  float coverage = getCoverage(point, alongX, alongY, pixelSize);
  float halfChord = sqrt(max(0.0, 1.0 - distanceToCenter * distanceToCenter) / lengthSquared);

  float inner = clamp(distanceToCenter - 0.5 * pixelSize, -1.0, 1.0);
  float outer = min(distanceToCenter + 0.5 * pixelSize, 1.0);
  float middle = 0.5 * (inner + outer) * min(1.0, 2.0 * radius);
  vec3 middlePoint = distanceToCenter > 0.0 ? point * (middle / distanceToCenter) : point;
  float middleChord = sqrt(max(0.0, 1.0 - middle * middle) / lengthSquared);
  vec3 spherePoint = normalize(middlePoint - middleChord * direction);
  vec4 surfaceColor = celestialBody_getSurfaceColor(spherePoint);
  if (nearest <= 0.0 || coverage <= 0.0) discard;

  float viewDistance = halfChord > 0.0
    ? celestialBody.tangentLengthSquared / (lengthSquared * (nearest + halfChord))
    : nearest;
  if (viewDistance < celestialBody.depthRange.z || viewDistance > celestialBody.depthRange.w) discard;
  gl_FragDepth = clamp(celestialBody.depthRange.x - celestialBody.depthRange.y / viewDistance, 0.0, 1.0);
  if (picking.isActive > 0.5) {
    if (distanceToCenter > 1.0 || picking.isAttribute > 0.5 || picking.disabledPickingIndexCount > 0.5) discard;
    fragColor = vec4(1.0 / 255.0, 0.0, 0.0, 1.0);
    return;
  }
  if (surfaceColor.a <= 0.0) discard;
  float light = bodyLight_getFactor(spherePoint);
  fragColor = vec4(surfaceColor.rgb * light, surfaceColor.a) * (celestialBody.opacity * coverage);
}`;

export const SOURCE = /* wgsl */ `
struct CelestialBodyVertex {
  @builtin(position) position: vec4f,
  @location(0) direction: vec3f,
};
struct CelestialBodyFragment {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
};

@vertex fn vertexMain(@builtin(vertex_index) index: u32) -> CelestialBodyVertex {
  let bounds = celestialBody.bounds;
  let corner = vec2f(select(bounds.z, bounds.x, index % 2u == 0u), select(bounds.w, bounds.y, index < 2u));
  var output: CelestialBodyVertex;
  output.position = vec4f(corner, 0.0, 1.0);
  output.direction = celestialBody.center + corner.x * celestialBody.right + corner.y * celestialBody.up;
  return output;
}

fn getCoverage(point: vec3f, alongX: vec3f, alongY: vec3f, pixelSize: f32) -> f32 {
  var distanceToCenter = length(point);
  var size = pixelSize;
  let normal = cross(alongX, alongY);
  let pixelArea = length(normal);
  // The longer radius of the ellipse divided by the shorter radius.
  let middle = 0.5 * (dot(alongX, alongX) + dot(alongY, alongY)) / pixelArea;
  let ratio = middle + sqrt(max(0.0, middle * middle - 1.0));
  // 1 / radius², for the shorter and the longer radius in pixels.
  let inverse = vec2f(pixelArea * ratio, pixelArea / ratio);
  let limited = min(inverse, vec2f(4.0));
  if (inverse.x > 4.0) {
    // Position of the pixel relative to the center of the body, in pixels.
    let position = vec2f(dot(cross(point, alongY), normal), dot(cross(alongX, point), normal)) / pixelArea / pixelArea;
    // The matrix of the outline is a * (matrix of the ellipse) + b * (identity matrix).
    let a = select(0.0, (limited.x - limited.y) / (inverse.x - inverse.y), ratio > 1.0001);
    let b = limited.y - a * inverse.y;
    let gradient = a * vec2f(dot(point, alongX), dot(point, alongY)) + b * position;
    distanceToCenter = sqrt(max(0.0, dot(position, gradient)));
    size = select(2.0, length(gradient) / distanceToCenter, distanceToCenter > 0.0);
  }
  let coverage = clamp(0.5 + (1.0 - distanceToCenter) / size, 0.0, 1.0);
  return coverage * sqrt(limited.x / inverse.x * limited.y / inverse.y) / (1.0 + (limited.x + limited.y) / 24.0);
}

@fragment fn fragmentMain(input: CelestialBodyVertex) -> CelestialBodyFragment {
  let direction = input.direction;
  let lengthSquared = dot(direction, direction);
  let nearest = -dot(celestialBody.camera, direction) / lengthSquared;
  let point = celestialBody.camera + nearest * direction;
  let distanceToCenter = length(point);
  let alongX = dpdx(point);
  let alongY = dpdy(point);
  let pixelArea = length(cross(alongX, alongY));
  // Size of a pixel in the direction away from the center.
  let pixelSize = select(
    sqrt(pixelArea),
    length(vec2f(dot(point, alongX), dot(point, alongY))) / distanceToCenter,
    distanceToCenter > 0.0
  );
  let radius = 1.0 / sqrt(pixelArea);
  let coverage = getCoverage(point, alongX, alongY, pixelSize);
  let halfChord = sqrt(max(0.0, 1.0 - distanceToCenter * distanceToCenter) / lengthSquared);

  let inner = clamp(distanceToCenter - 0.5 * pixelSize, -1.0, 1.0);
  let outer = min(distanceToCenter + 0.5 * pixelSize, 1.0);
  let middle = 0.5 * (inner + outer) * min(1.0, 2.0 * radius);
  let middlePoint = select(point, point * (middle / distanceToCenter), distanceToCenter > 0.0);
  let middleChord = sqrt(max(0.0, 1.0 - middle * middle) / lengthSquared);
  let spherePoint = normalize(middlePoint - middleChord * direction);
  let surfaceColor = celestialBody_getSurfaceColor(spherePoint);
  if (nearest <= 0.0 || coverage <= 0.0) { discard; }

  let viewDistance = select(
    nearest,
    celestialBody.tangentLengthSquared / (lengthSquared * (nearest + halfChord)),
    halfChord > 0.0
  );
  if (viewDistance < celestialBody.depthRange.z || viewDistance > celestialBody.depthRange.w) { discard; }
  var output: CelestialBodyFragment;
  output.depth = clamp(celestialBody.depthRange.x - celestialBody.depthRange.y / viewDistance, 0.0, 1.0);
  if (picking.isActive > 0.5) {
    if (distanceToCenter > 1.0 || picking.isAttribute > 0.5 || picking.disabledPickingIndexCount > 0.5) { discard; }
    output.color = vec4f(1.0 / 255.0, 0.0, 0.0, 1.0);
    return output;
  }
  if (surfaceColor.a <= 0.0) { discard; }
  let light = bodyLight_getFactor(spherePoint);
  output.color = vec4f(surfaceColor.rgb * light, surfaceColor.a) * (celestialBody.opacity * coverage);
  return output;
}`;
