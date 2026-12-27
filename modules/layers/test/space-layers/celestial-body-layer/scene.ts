// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import type {OrbitViewState, Viewport} from '@deck.gl/core';
import type {NumberArray3} from '@math.gl/core/matrix';
import {getSunVisibleFraction} from '@math.gl/earth/celestial';
import type {BodyRadii} from '@deck.gl-community/layers/space-layers/celestial-body-layer';

/** IAU 2015 radii, m. */
export const EARTH = {equatorialRadius: 6378136.6, polarRadius: 6356751.9};
export const MOON = {equatorialRadius: 1737400, polarRadius: 1737400};
/** Mean distance between the centers of the Earth and the Moon, m. */
export const MOON_DISTANCE = 384.4e6;

const DEGREES = 180 / Math.PI;

/** Returns the `OrbitView` state (orbit axis Z) that puts the camera at a given position. */
export function getOrbitCamera(options: {
  camera: NumberArray3;
  target: NumberArray3;
  height: number;
  fovy?: number;
}): OrbitViewState {
  const {camera, target, height, fovy = 50} = options;
  const offset = camera.map((value, i) => value - target[i]);
  const distance = Math.hypot(...offset);
  const focalDistance = 0.5 / Math.tan(fovy / 2 / DEGREES);
  return {
    target,
    zoom: Math.log2((focalDistance * height) / distance),
    rotationX: Math.asin(offset[2] / distance) * DEGREES,
    rotationOrbit: Math.atan2(-offset[0], -offset[1]) * DEGREES
  };
}

export type Body = {position: NumberArray3; radii: BodyRadii; orientation?: readonly number[]};

/** Rotates a scene vector to the body-fixed axes and divides it by the radii. */
function toUnitSphere(vector: readonly number[], {radii, orientation}: Body): NumberArray3 {
  const [x, y, z] = vector;
  const m = orientation ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];
  return [
    (m[0] * x + m[1] * y + m[2] * z) / radii.equatorialRadius,
    (m[3] * x + m[4] * y + m[5] * z) / radii.equatorialRadius,
    (m[6] * x + m[7] * y + m[8] * z) / radii.polarRadius
  ];
}

/**
 * Returns the parameter of the first hit of `origin + t * direction` (t > 0) on the outside of a
 * body, or `Infinity`. This is the textbook quadratic in float64, and not the method of the layer.
 */
export function getHitParameter(
  origin: readonly number[],
  direction: readonly number[],
  body: Body
): number {
  const o = toUnitSphere(
    origin.map((value, i) => value - body.position[i]),
    body
  );
  const d = toUnitSphere(direction, body);
  const a = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  const b = o[0] * d[0] + o[1] * d[1] + o[2] * d[2];
  const c = o[0] * o[0] + o[1] * o[1] + o[2] * o[2] - 1;
  const discriminant = b * b - a * c;
  if (discriminant < 0 || c < 0) {
    return Infinity;
  }
  const t = (-b - Math.sqrt(discriminant)) / a;
  return t > 0 ? t : Infinity;
}

/** Returns a function that gives the ray through a point of the canvas, in pixels. */
function getRays(viewport: Viewport): (x: number, y: number) => number[] {
  const {width, height, cameraPosition} = viewport;
  const unproject = (x: number, y: number) =>
    viewport.unproject([x, y, -1]).map((value, i) => value - cameraPosition[i]);
  // The rays to the near plane are linear in x and y.
  const corner = unproject(0, 0);
  const alongX = unproject(width, 0).map((value, i) => (value - corner[i]) / width);
  const alongY = unproject(0, height).map((value, i) => (value - corner[i]) / height);
  return (x, y) => corner.map((value, i) => value + alongX[i] * x + alongY[i] * y);
}

/** The part of each pixel that a body covers, from 4 x 4 rays per pixel. */
export function getExactCoverage(viewport: Viewport, body: Body): Float64Array {
  const {width, height, cameraPosition} = viewport;
  const getRay = getRays(viewport);
  const coverage = new Float64Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let hits = 0;
      for (let sample = 0; sample < 16; sample++) {
        const u = x + ((sample % 4) + 0.5) / 4;
        const v = y + (Math.floor(sample / 4) + 0.5) / 4;
        hits += getHitParameter(cameraPosition, getRay(u, v), body) < Infinity ? 1 : 0;
      }
      coverage[y * width + x] = hits / 16;
    }
  }
  return coverage;
}

/**
 * Calls a function for each pixel whose center shows the body. The point is relative to the center of
 * the body, m. The normal is that of the ellipsoid. Both are in scene axes.
 */
export function forEachSurfacePixel(
  viewport: Viewport,
  body: Body,
  callback: (index: number, point: NumberArray3, normal: NumberArray3) => void
): void {
  const {width, height, cameraPosition} = viewport;
  const {position, radii, orientation} = body;
  const pole = orientation ? orientation.slice(6, 9) : [0, 0, 1];
  // The normal is the gradient of (x² + y²) / a² + z² / c².
  const stretch = (radii.equatorialRadius / radii.polarRadius) ** 2 - 1;
  const getRay = getRays(viewport);
  for (let i = 0; i < width * height; i++) {
    const ray = getRay((i % width) + 0.5, Math.floor(i / width) + 0.5);
    const t = getHitParameter(cameraPosition, ray, body);
    if (t === Infinity) continue;
    const point = ray.map(
      (value, axis) => cameraPosition[axis] - position[axis] + t * value
    ) as NumberArray3;
    callback(i, point, normalize(add(point, pole, stretch * dot(point, pole))));
  }
}

/** The normal of the ellipsoid at each pixel, in body-fixed axes, or `undefined` beside the body. */
export function getExactNormals(viewport: Viewport, body: Body): (NumberArray3 | undefined)[] {
  const m = body.orientation ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const normals: (NumberArray3 | undefined)[] = Array(viewport.width * viewport.height).fill(
    undefined
  );
  forEachSurfacePixel(viewport, body, (i, _, normal) => {
    normals[i] = [
      dot(m.slice(0, 3), normal),
      dot(m.slice(3, 6), normal),
      dot(m.slice(6, 9), normal)
    ];
  });
  return normals;
}

/** The normal at a position of the canvas in pixels, in body-fixed axes, or `undefined`. */
export function getExactNormal(viewport: Viewport, body: Body, x: number, y: number) {
  const {cameraPosition} = viewport;
  const {radii, position} = body;
  const ray = getRays(viewport)(x, y);
  const t = getHitParameter(cameraPosition, ray, body);
  if (t === Infinity) return undefined;
  const point = toUnitSphere(
    ray.map((value, i) => cameraPosition[i] - position[i] + t * value),
    body
  );
  return normalize([point[0], point[1], (point[2] * radii.equatorialRadius) / radii.polarRadius]);
}

/** The outward normal at a longitude and a geodetic latitude, in body-fixed axes. */
export function getNormal([longitude, latitude]: readonly number[]): NumberArray3 {
  const [lng, lat] = [longitude / DEGREES, latitude / DEGREES];
  return [Math.cos(lat) * Math.cos(lng), Math.cos(lat) * Math.sin(lng), Math.sin(lat)];
}

/** The surface point at a longitude and a geodetic latitude, in scene axes, m. */
export function getSurfacePosition(lngLat: readonly number[], body: Body): NumberArray3 {
  const {equatorialRadius: a, polarRadius: c} = body.radii;
  const m = body.orientation ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const [x, y, z] = getNormal(lngLat);
  const scale = 1 / Math.hypot(a * Math.hypot(x, y), c * z);
  const point = [a * a * x * scale, a * a * y * scale, c * c * z * scale];
  return body.position.map(
    (value, i) => value + m[i] * point[0] + m[i + 3] * point[1] + m[i + 6] * point[2]
  ) as NumberArray3;
}

/**
 * The linear light at the point that the center of each pixel shows, from 0 to 1, or NaN beside the
 * body. It is the cosine of the Sun angle, multiplied by the visible part of the Sun. The covered
 * parts of two casters add up only when their discs do not overlap, so an overlap is an error.
 */
export function getExactLight(
  viewport: Viewport,
  options: Body & {
    light: {position: Readonly<NumberArray3>; radius: number};
    casters: {position: NumberArray3; radius: number}[];
  }
): Float64Array {
  const {position, light, casters} = options;
  const sun = light.position.map((value, i) => value - position[i]);
  const result = new Float64Array(viewport.width * viewport.height).fill(NaN);
  forEachSurfacePixel(viewport, options, (i, point, normal) => {
    const cosine = dot(normal, normalize(add(sun, point, -1)));
    result[i] = 0;
    if (cosine <= 0) return;
    const covering = casters
      .map(({position: center, radius}) => {
        const visible = getSunVisibleFraction(point, sun, light.radius, {center, radius});
        const offset = add(center, point, -1);
        return {
          covered: 1 - visible,
          direction: normalize(offset),
          angle: Math.asin(Math.min(1, radius / Math.hypot(...offset)))
        };
      })
      .filter(({covered}) => covered > 0);
    if (covering.length > 2) throw new Error('The reference accepts two casters at one point');
    if (covering.length === 2) {
      const [a, b] = covering;
      if (Math.acos(dot(a.direction, b.direction)) < a.angle + b.angle) {
        throw new Error('The casters overlap in front of the Sun');
      }
    }
    result[i] = cosine * (1 - covering.reduce((sum, {covered}) => sum + covered, 0));
  });
  return result;
}

type SceneBody = {position: NumberArray3; radii: BodyRadii};
type Orbit = {id: string; points: Float64Array};

export type LimbScene = {
  viewState: OrbitViewState;
  near: SceneBody;
  far: SceneBody;
  orbits: Orbit[];
};

const add = (a: readonly number[], b: readonly number[], scale = 1): NumberArray3 => [
  a[0] + b[0] * scale,
  a[1] + b[1] * scale,
  a[2] + b[2] * scale
];
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const normalize = (a: readonly number[]): NumberArray3 => add([0, 0, 0], a, 1 / Math.hypot(...a));
const cross = (a: readonly number[], b: readonly number[]): NumberArray3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
];

/** Both distances along a ray to a sphere at the origin, near one first. */
function getSphereDistances(
  origin: NumberArray3,
  direction: NumberArray3,
  radius: number
): [number, number] {
  const b = dot(origin, direction);
  const root = Math.sqrt(b * b - dot(origin, origin) + radius * radius);
  return [-b - root, -b + root];
}

/** A circular orbit through `point`. Its plane makes an angle of 30° with the plane of the view. */
function getOrbit(
  center: NumberArray3,
  point: NumberArray3,
  side: NumberArray3,
  pointCount: number
) {
  const radius = Math.hypot(...point);
  const first = normalize(point);
  const inPlane = normalize(cross(side, first));
  const second = add(add([0, 0, 0], inPlane, Math.cos(30 / DEGREES)), side, Math.sin(30 / DEGREES));
  const points = new Float64Array((pointCount + 1) * 3);
  for (let i = 0; i <= pointCount; i++) {
    const angle = ((i % pointCount) / pointCount) * 2 * Math.PI;
    const offset = add(add([0, 0, 0], first, Math.cos(angle)), second, Math.sin(angle));
    points.set(add(center, offset, radius), i * 3);
  }
  return points;
}

/** A straight path from `start` to `end`. */
function getLine(start: NumberArray3, end: NumberArray3, segmentCount: number) {
  const points = new Float64Array((segmentCount + 1) * 3);
  for (let i = 0; i <= segmentCount; i++) {
    const part = i / segmentCount;
    points.set(
      start.map((value, axis) => value * (1 - part) + end[axis] * part),
      i * 3
    );
  }
  return points;
}

/**
 * A camera that looks at the limb of a near body, with a far body 2° outside the limb. Two orbits
 * of the near body go through the view: one in front of the limb and one behind it. The far body
 * has one low orbit. A straight path goes out of each body through the surface that the camera
 * sees. Only these paths show if the written depth is the depth of the surface.
 */
export function getLimbScene(options: {
  near: BodyRadii;
  far: BodyRadii;
  altitude: number;
  nearOrbitAltitude: number;
  farOrbitAltitude: number;
  height: number;
  fovy: number;
}): LimbScene {
  const {near, far, altitude, nearOrbitAltitude, farOrbitAltitude, height, fovy} = options;
  const zenith = normalize([0.48, -0.6, 0.64]);
  const side = normalize(cross(zenith, [0, 0, 1]));
  const forward = cross(side, zenith);
  const radius = near.equatorialRadius;
  const camera = add([0, 0, 0], zenith, radius + altitude);
  const limbAngle = Math.asin(radius / (radius + altitude));
  /** Direction at an angle outside the limb. */
  const getDirection = (degrees: number) => {
    const angle = limbAngle + degrees / DEGREES;
    return add(add([0, 0, 0], zenith, -Math.cos(angle)), forward, Math.sin(angle));
  };
  const getPoint = (direction: NumberArray3, distance: number) => add(camera, direction, distance);

  const farDirection = getDirection(2);
  const farPosition = getPoint(
    farDirection,
    getSphereDistances(camera, farDirection, MOON_DISTANCE)[1]
  );
  const limb = getDirection(0);
  const frontAltitude = Math.min(nearOrbitAltitude, 0.3 * altitude);
  const front = getPoint(limb, getSphereDistances(camera, limb, radius + frontAltitude)[0]);
  const behind = getPoint(limb, getSphereDistances(camera, limb, radius + nearOrbitAltitude)[1]);
  const farPoint = add([0, 0, 0], side, far.equatorialRadius + farOrbitAltitude);
  const pointCount = 720;
  const hitDirection = getDirection(-2);
  const hit = getPoint(hitDirection, getSphereDistances(camera, hitDirection, radius)[0]);
  /** From the center of the far body to a surface point 40° from the direction of the camera. */
  const farNormal = add(
    add([0, 0, 0], farDirection, -Math.cos(40 / DEGREES)),
    side,
    Math.sin(40 / DEGREES)
  );
  const getFarPoint = (part: number) => add(farPosition, farNormal, far.equatorialRadius * part);
  return {
    viewState: getOrbitCamera({
      camera,
      target: getPoint(getDirection(1), Math.sqrt(altitude * (2 * radius + altitude))),
      height,
      fovy
    }),
    near: {position: [0, 0, 0], radii: near},
    far: {position: farPosition, radii: far},
    orbits: [
      {id: 'near-front', points: getOrbit([0, 0, 0], front, side, pointCount)},
      {id: 'near-behind', points: getOrbit([0, 0, 0], behind, side, pointCount)},
      {id: 'far', points: getOrbit(farPosition, farPoint, cross(side, farDirection), pointCount)},
      {
        id: 'near-through',
        points: getLine(add([0, 0, 0], hit, 0.98), add([0, 0, 0], hit, 1.02), 100)
      },
      {id: 'far-through', points: getLine(getFarPoint(0.1), getFarPoint(2), 50)}
    ]
  };
}
