// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {OrbitView, type OrbitViewProps, type OrbitViewState} from '@deck.gl/core';
import type {NumberArray3} from '@math.gl/core/matrix';

/** Radii of an ellipsoid of revolution, m. This is the shape of `getBodyRadii` in math.gl. */
export type BodyRadii = {
  readonly equatorialRadius: number;
  readonly polarRadius: number;
};

/** The scene for `getClipDistances`. */
export type ClipDistancesOptions = {
  /** The camera. One scene unit is one metre. */
  viewState: OrbitViewState;
  /** Width of the view, pixels. The default is two times the height. */
  width?: number;
  /** Height of the view, pixels. */
  height: number;
  /** Vertical field of view, degrees. The default is that of `OrbitView`. */
  fovy?: number;
  /** The `padding` of the view. */
  padding?: OrbitViewProps['padding'];
  /** The `orbitAxis` of the view. The default is that of `OrbitView`. */
  orbitAxis?: 'Y' | 'Z';
  /** The props of the body layers. Without an orientation, the pole of a body is the Z axis. */
  bodies: readonly {
    position: Readonly<NumberArray3>;
    radii: BodyRadii;
    orientation?: readonly number[];
  }[];
  /** Flat x, y, z lists, for example the points of a path. They extend `far` only. */
  points?: readonly ArrayLike<number>[];
};

/** Largest `near` as a part of the camera distance: the `OrbitView` default of 0.1 at fovy 50. */
const MAXIMUM_NEAR = 0.1 * 2 * Math.tan((25 * Math.PI) / 180);
/** Largest `near` for a camera inside a body, in view units. */
const NEAR_INSIDE_BODY = 2 ** -20;
/**
 * Smallest `near` relative to `far`. With a smaller value, the matrices of the view are not accurate
 * enough to find the position of a pixel.
 */
const MINIMUM_NEAR_PART = 2 ** -44;
/** The `OrbitView` default for `far`. */
const MINIMUM_FAR = 1000;

/**
 * Returns the `near` and `far` props of an `OrbitView` for a solar system scene.
 *
 * `OrbitView` measures these props in units of the view height at the target, not in metres. This
 * function does the conversion. `near` is half of the distance to the nearest body surface, or
 * about 9% of the distance to the target if that is less. It is smaller in a very wide view. Both
 * values are powers of two, so that they do not change in each frame.
 *
 * A point between the camera and `near` is not visible. `points` do not change `near`.
 *
 * Two objects at a distance `z` need a depth difference of a few steps. With a 24-bit depth buffer
 * one step is `z * z / (near * 2 ** 24)`, with `z` and `near` in the same unit.
 */
export function getClipDistances(options: ClipDistancesOptions): {near: number; far: number} {
  const {viewState, height, width = 2 * height, fovy = 50, orbitAxis = 'Z'} = options;
  const {padding, bodies, points = []} = options;
  const viewport = new OrbitView({fovy, orbitAxis, padding}).makeViewport({
    width,
    height,
    viewState
  });
  if (!viewport) {
    throw new RangeError('The height of the view must be more than zero');
  }
  const [cameraX, cameraY, cameraZ] = viewport.cameraPosition;
  const unitsPerMeter = 2 ** viewState.zoom / height;
  const cameraDistance = 0.5 / Math.tan((fovy * Math.PI) / 360);

  let isInsideBody = false;
  let nearest = Infinity;
  let farthest = 0;
  for (const {position, radii, orientation} of bodies) {
    const {equatorialRadius, polarRadius} = radii;
    const offset = [cameraX - position[0], cameraY - position[1], cameraZ - position[2]];
    const distance = Math.hypot(...offset);
    const pole = orientation ? orientation.slice(6, 9) : [0, 0, 1];
    const poleOffset = offset[0] * pole[0] + offset[1] * pole[1] + offset[2] * pole[2];
    // In a space where the body is a unit sphere. The result is exact above the poles, and it is
    // not more than the true distance at other places.
    const scaledDistance = Math.hypot(
      Math.sqrt(Math.max(0, distance * distance - poleOffset * poleOffset)) / equatorialRadius,
      poleOffset / polarRadius
    );
    const surfaceDistance = (scaledDistance - 1) * Math.min(equatorialRadius, polarRadius);
    if (surfaceDistance > 0) {
      nearest = Math.min(nearest, surfaceDistance);
    } else {
      isInsideBody = true;
    }
    farthest = Math.max(farthest, distance + Math.max(equatorialRadius, polarRadius));
  }
  for (const list of points) {
    for (let i = 0; i + 2 < list.length; i += 3) {
      const distance = Math.hypot(list[i] - cameraX, list[i + 1] - cameraY, list[i + 2] - cameraZ);
      // The comparison ignores a NaN, for example from a gap in a path.
      if (distance > farthest) {
        farthest = distance;
      }
    }
  }

  // `near` is a distance along the view axis. In the corner of a wide view, that is a small part of
  // the distance to the camera.
  const {projectionMatrix: projection} = viewport;
  const cornerPart =
    1 /
    Math.hypot(
      1,
      (1 + Math.abs(projection[8])) / projection[0],
      (1 + Math.abs(projection[9])) / projection[5]
    );
  const near = Math.min(
    isInsideBody ? NEAR_INSIDE_BODY : MAXIMUM_NEAR * cameraDistance,
    nearest * unitsPerMeter * Math.min(0.5, cornerPart)
  );
  // The margin keeps the farthest point away from the clipping plane.
  const far = 2 ** Math.ceil(Math.log2(Math.max(MINIMUM_FAR, farthest * unitsPerMeter * 1.01)));
  return {near: Math.max(2 ** Math.floor(Math.log2(near)), far * MINIMUM_NEAR_PART), far};
}
