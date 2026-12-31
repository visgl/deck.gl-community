// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import type {OrbitViewState, Viewport} from '@deck.gl/core';
import type {
  BodyCaster,
  BodyRadii,
  SunLight
} from '@deck.gl-community/layers/space-layers/celestial-body-layer';
import type {NumberArray3} from '@math.gl/core/matrix';
import {getBodyRadii} from '@math.gl/earth/celestial';
import {AstroTime} from 'astronomy-engine';
import {getOrientation, getPosition, getShadowCaster, type BodyId} from './positions';

/** From the largest to the smallest body. */
export const BODY_IDS = ['sun', 'earth', 'moon'] as const satisfies readonly BodyId[];

/** The parts of the `CelestialBodyLayer` props that depend on the time. */
export type SceneBody = {
  id: BodyId;
  /** Relative to the target, m. */
  position: NumberArray3;
  radii: BodyRadii;
  orientation: number[];
  light: SunLight | null;
  casters: BodyCaster[] | null;
};

export type Size = {width: number; height: number};

/** An eclipse, with the camera that shows it. */
export type SceneEvent = {
  id: string;
  label: string;
  date: string;
  target: BodyId;
  /** The camera is above this longitude and latitude, degrees. */
  above: [longitude: number, latitude: number];
  /** Distance of the camera from the center of the target, m. */
  distance: number;
};

export const EVENTS: readonly SceneEvent[] = [
  {
    id: 'solar-eclipse',
    label: 'Solar eclipse, April 2024',
    date: '2024-04-08T18:18:00Z',
    target: 'earth',
    above: [-98, 27],
    distance: 1.6e7
  },
  {
    id: 'lunar-eclipse',
    label: 'Lunar eclipse, March 2025',
    date: '2025-03-14T05:25:00Z',
    target: 'moon',
    // The side that the Earth sees.
    above: [0, 0],
    distance: 6e6
  }
];

/** Vertical field of view, degrees. */
export const FOVY = 50;
/** Distance of the start camera from the center of the target, m. */
const START_DISTANCES: Record<BodyId, number> = {sun: 5e11, earth: 2.6e7, moon: 7.2e6};
/** Smallest distance between two markers, pixels. */
const MARKER_DISTANCE = 12;
/** A body with a larger apparent radius needs no marker, pixels. */
export const DOT_LIMIT = 3;
const LARGEST_DISTANCE = 1e12;
/** Smallest distance of the camera from the center of the target, in radii. */
const SMALLEST_DISTANCE = 1.2;
const DEGREES = 180 / Math.PI;

/** Returns the bodies with the target at the center of the scene. */
export function getBodies(options: {time: AstroTime; target: BodyId}): SceneBody[] {
  const {time, target} = options;
  const light = {
    position: getPosition('sun', target, time),
    radius: getBodyRadii('sun').equatorialRadius,
    ambient: 0.02
  };
  const hiddenBy: Partial<Record<BodyId, BodyId>> = {earth: 'moon', moon: 'earth'};
  return BODY_IDS.map(id => {
    const caster = hiddenBy[id];
    return {
      id,
      position: getPosition(id, target, time),
      radii: getBodyRadii(id),
      orientation: getOrientation(id, time),
      light: caster ? light : null,
      casters: caster ? [getShadowCaster(caster, id, time)] : null
    };
  });
}

/** Number of additional points between the last point on the time grid and the body. */
export const NEAR_POINT_COUNT = 6;

/**
 * Returns a function that gives the path of a body in the period before a time, as a flat x, y, z
 * list relative to `center`. The last point is the body itself, so that the path goes through it.
 *
 * The other points are on a fixed time grid. The function keeps them, because the calculation of a
 * full path in each frame is too slow for an animation.
 *
 * The last segments become shorter, each a quarter of the one before. A step of the grid can be 200
 * times the distance from the camera to the body. Some GPUs then calculate an incorrect depth, and
 * the line is visible in front of the body that hides it.
 * @param options.period - Length of the path, days.
 */
export function createOrbitPath(options: {
  body: BodyId;
  center: BodyId;
  period: number;
  count: number;
}): (time: AstroTime) => Float64Array {
  const {body, center, period, count} = options;
  const step = period / count;
  let points = new Map<number, NumberArray3>();
  return time => {
    const end = Math.ceil(time.ut / step);
    const result = new Float64Array((count + NEAR_POINT_COUNT + 1) * 3);
    const nextPoints: typeof points = new Map();
    for (let i = 0; i < count; i++) {
      const index = end - count + i;
      const point = points.get(index) ?? getPosition(body, center, new AstroTime(index * step));
      nextPoints.set(index, point);
      result.set(point, i * 3);
    }
    points = nextPoints;
    const lastStep = time.ut - (end - 1) * step;
    for (let i = 1; i <= NEAR_POINT_COUNT; i++) {
      const nearTime = new AstroTime(time.ut - lastStep / 4 ** i);
      result.set(getPosition(body, center, nearTime), (count + i - 1) * 3);
    }
    result.set(getPosition(body, center, time), (count + NEAR_POINT_COUNT) * 3);
    return result;
  };
}

/** Distance from the camera to the target in units of the view height, for `OrbitView`. */
const CAMERA_UNITS = 0.5 / Math.tan(FOVY / 2 / DEGREES);

const getZoom = (distance: number, height: number) => Math.log2((CAMERA_UNITS * height) / distance);

/** Returns the camera at a distance from the center of the target, in a direction from it. */
function getCamera(
  [x, y, z]: NumberArray3,
  distance: number,
  {width, height}: Size
): OrbitViewState {
  // A narrow view needs a larger distance to show the same width.
  const fittedDistance = distance * Math.max(1, height / width);
  return {
    target: [0, 0, 0],
    zoom: getZoom(fittedDistance, height),
    rotationX: Math.atan2(z, Math.hypot(x, y)) * DEGREES,
    rotationOrbit: Math.atan2(-x, -y) * DEGREES
  };
}

/** Shows the orbit of the Earth from above, or the day side of the Earth or the Moon. */
export function getStartCamera(
  target: BodyId,
  bodies: readonly SceneBody[],
  size: Size
): OrbitViewState {
  const reference = bodies.find(({id}) => id === (target === 'sun' ? 'earth' : 'sun'))!.position;
  const azimuth = Math.atan2(reference[1], reference[0]) - 35 / DEGREES;
  const elevation = (target === 'sun' ? 40 : 8) / DEGREES;
  return getCamera(
    [Math.cos(azimuth), Math.sin(azimuth), Math.tan(elevation)],
    START_DISTANCES[target],
    size
  );
}

export function getEventCamera(
  event: SceneEvent,
  bodies: readonly SceneBody[],
  size: Size
): OrbitViewState {
  const {orientation} = bodies.find(({id}) => id === event.target)!;
  const [longitude, latitude] = event.above.map(angle => angle / DEGREES);
  const x = Math.cos(latitude) * Math.cos(longitude);
  const y = Math.cos(latitude) * Math.sin(longitude);
  const z = Math.sin(latitude);
  const direction = [0, 1, 2].map(
    i => orientation[i] * x + orientation[i + 3] * y + orientation[i + 6] * z
  ) as NumberArray3;
  return getCamera(direction, event.distance, size);
}

export function getZoomLimits(target: BodyId, height: number): {minZoom: number; maxZoom: number} {
  return {
    minZoom: getZoom(LARGEST_DISTANCE, height),
    maxZoom: getZoom(getBodyRadii(target).equatorialRadius * SMALLEST_DISTANCE, height)
  };
}

const getDistance = (a: readonly number[], b: readonly number[]) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The body layers need this order. */
export function sortBodiesByDistance(
  bodies: readonly SceneBody[],
  camera: readonly number[]
): SceneBody[] {
  return [...bodies].sort(
    (a, b) => getDistance(b.position, camera) - getDistance(a.position, camera)
  );
}

export type Marker = {
  id: BodyId;
  /** Center of the body on the screen, pixels. */
  x: number;
  y: number;
  /** Apparent radius of the body, pixels. */
  radius: number;
  /**
   * False behind the camera and beside the view, when a nearer body hides the center, and when the
   * body is small and too near to a larger body on the screen.
   */
  isVisible: boolean;
};

export function getMarkers(viewport: Viewport, bodies: readonly SceneBody[]): Marker[] {
  const camera = viewport.cameraPosition;
  const markers = bodies.map(({id, position, radii}) => {
    const [x, y] = viewport.project(position);
    const ray = position.map((value, i) => value - camera[i]);
    const distance = Math.hypot(...ray);
    // The camera looks at the center of the scene.
    const isInFront = -(ray[0] * camera[0] + ray[1] * camera[1] + ray[2] * camera[2]) > 0;
    const isHidden = bodies.some(other => other.id !== id && isRayBlocked(camera, ray, other));
    const radius = (radii.equatorialRadius / distance) * CAMERA_UNITS * viewport.height;
    const markerRadius = Math.max(radius, DOT_LIMIT);
    const isOnScreen =
      Math.abs(x - viewport.width / 2) < viewport.width / 2 + markerRadius &&
      Math.abs(y - viewport.height / 2) < viewport.height / 2 + markerRadius;
    return {id, x, y, radius, isVisible: isInFront && isOnScreen && !isHidden};
  });
  // The bodies are in the order of their size.
  return markers.map((marker, i) => {
    const isTooNear = markers
      .slice(0, i)
      .some(
        ({x, y, isVisible}) => isVisible && Math.hypot(x - marker.x, y - marker.y) < MARKER_DISTANCE
      );
    return isTooNear && marker.radius < DOT_LIMIT ? {...marker, isVisible: false} : marker;
  });
}

/** True when the line from the camera to the end of the ray goes through the body. */
function isRayBlocked(camera: readonly number[], ray: readonly number[], body: SceneBody): boolean {
  const toBody = body.position.map((value, i) => value - camera[i]);
  const lengthSquared = ray[0] ** 2 + ray[1] ** 2 + ray[2] ** 2;
  const nearest = (ray[0] * toBody[0] + ray[1] * toBody[1] + ray[2] * toBody[2]) / lengthSquared;
  if (nearest <= 0 || nearest >= 1) {
    return false;
  }
  return (
    getDistance(
      ray.map(value => value * nearest),
      toBody
    ) < body.radii.equatorialRadius
  );
}
