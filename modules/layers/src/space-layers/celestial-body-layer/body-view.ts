// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {OrbitViewport, type Viewport} from '@deck.gl/core';
import type {NumberArray3} from '@math.gl/core/matrix';
import type {BodyRadii} from './clip-distances';

/** A body in the scene. */
export type BodyPlacement = {
  position: Readonly<NumberArray3>;
  radii: BodyRadii;
  /** Rotation from body-fixed axes to scene axes, 3 x 3, column-major. */
  orientation: readonly number[];
};

/**
 * The camera in the space of a body. In this space the body is a sphere with radius 1 at the
 * origin, and its pole is +Z. The ray through a pixel is `camera + t * direction`, where `t` is the
 * distance along the view axis in equatorial radii.
 */
export type BodyView = {
  camera: NumberArray3;
  /** Direction through the center of clip space, and its change per unit of clip x and clip y. */
  center: NumberArray3;
  right: NumberArray3;
  up: NumberArray3;
  /**
   * The window depth of a point on a ray is `depthRange[0] - depthRange[1] / t`. The last two values
   * are the near and the far distance.
   */
  depthRange: [number, number, number, number];
};

/**
 * Calculates the camera relative to a body in float64. The results are small enough for float32,
 * also when the body and the camera are far from the scene center.
 *
 * Returns `null` for a view that is not a perspective `OrbitView`.
 */
export function getBodyView(viewport: Viewport, body: BodyPlacement): BodyView | null {
  const {projectionMatrix: projection, viewMatrix: view, cameraPosition} = viewport;
  if (!(viewport instanceof OrbitViewport) || projection[15] !== 0) {
    return null;
  }
  const {position, radii, orientation} = body;
  const {equatorialRadius, polarRadius} = radii;
  const poleScale = equatorialRadius / polarRadius;

  /** Scene vector to body space, without the division by the equatorial radius. */
  const toBody = (x: number, y: number, z: number): NumberArray3 => [
    orientation[0] * x + orientation[1] * y + orientation[2] * z,
    orientation[3] * x + orientation[4] * y + orientation[5] * z,
    (orientation[6] * x + orientation[7] * y + orientation[8] * z) * poleScale
  ];
  const camera = toBody(
    (cameraPosition[0] - position[0]) / equatorialRadius,
    (cameraPosition[1] - position[1]) / equatorialRadius,
    (cameraPosition[2] - position[2]) / equatorialRadius
  );

  // The view matrix is a rotation and a uniform scale from metres to view units.
  const unitsPerMeter = Math.hypot(view[0], view[1], view[2]);
  const unitsPerRadius = unitsPerMeter * equatorialRadius;
  const eyeToBody = (x: number, y: number, z: number): NumberArray3 =>
    toBody(
      (view[0] * x + view[1] * y + view[2] * z) / unitsPerMeter,
      (view[4] * x + view[5] * y + view[6] * z) / unitsPerMeter,
      (view[8] * x + view[9] * y + view[10] * z) / unitsPerMeter
    );

  return {
    camera,
    center: eyeToBody(projection[8] / projection[0], projection[9] / projection[5], -1),
    right: eyeToBody(1 / projection[0], 0, 0),
    up: eyeToBody(0, 1 / projection[5], 0),
    depthRange: [
      0.5 - 0.5 * projection[10],
      (-0.5 * projection[14]) / unitsPerRadius,
      projection[14] / (projection[10] - 1) / unitsPerRadius,
      projection[14] / (projection[10] + 1) / unitsPerRadius
    ]
  };
}
