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

/** A distance that is larger than each distance in a scene, and that float32 can show. */
const UNLIMITED = 1e30;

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
      // The matrix cannot show `far` when it is more than about 2 ** 46 times `near`.
      projection[10] + 1 < -(2 ** -45)
        ? projection[14] / (projection[10] + 1) / unitsPerRadius
        : UNLIMITED
    ]
  };
}

/**
 * Returns the left, bottom, right and top edge of a body in clip space, limited to the view. Returns
 * `null` when the body is not in the view.
 * @param marginX - Added at the left and the right, clip space units.
 * @param marginY - Added at the bottom and the top, clip space units.
 */
export function getClipBounds(
  {camera, center, right, up}: BodyView,
  marginX: number,
  marginY: number
): [number, number, number, number] | null {
  // Normal of the plane through the camera that is parallel to the image, and the distance of the
  // body from that plane in the direction of the view.
  const viewNormal = cross(right, up);
  const isBehind = -dot(viewNormal, camera) * dot(viewNormal, center) < 0;
  const isBeside = dot(viewNormal, camera) ** 2 <= dot(viewNormal, viewNormal);
  if (isBeside) {
    return [-1, -1, 1, 1];
  }
  const rangeX = getTangents(cross(up, center), viewNormal, camera);
  const rangeY = getTangents(cross(center, right), viewNormal, camera);
  const left = Math.max(-1, rangeX[0] - marginX);
  const bottom = Math.max(-1, rangeY[0] - marginY);
  const rightEdge = Math.min(1, rangeX[1] + marginX);
  const top = Math.min(1, rangeY[1] + marginY);
  return isBehind || left >= rightEdge || bottom >= top ? null : [left, bottom, rightEdge, top];
}

/**
 * Moves the edges of `getClipBounds` outward to whole device pixels.
 *
 * A GPU moves each vertex to a grid, for example of 1/16 pixel, but it does not change the values of
 * the vertex. With an edge between two points of the grid, all rays are a part of a pixel beside
 * their position. This is visible in the light at the edge of a body, and in the picks.
 */
export function alignToPixels(
  [left, bottom, right, top]: [number, number, number, number],
  width: number,
  height: number
): [number, number, number, number] {
  const align = (value: number, size: number, round: (pixel: number) => number) =>
    (round(((value + 1) / 2) * size) / size) * 2 - 1;
  return [
    align(left, width, Math.floor),
    align(bottom, height, Math.floor),
    align(right, width, Math.ceil),
    align(top, height, Math.ceil)
  ];
}

/**
 * The planes through the camera with the normal `normal - x * viewNormal` show as straight lines at
 * the clip coordinate `x`. This function returns the two values of `x` where the plane touches the
 * unit sphere: the distance from the plane to the origin is 1.
 */
function getTangents(
  normal: NumberArray3,
  viewNormal: NumberArray3,
  camera: NumberArray3
): [number, number] {
  const a = dot(normal, camera);
  const b = dot(viewNormal, camera);
  const divisor = b * b - dot(viewNormal, viewNormal);
  // This form of the discriminant has no difference of large squares for a far body.
  const difference = normal.map((value, i) => b * value - a * viewNormal[i]) as NumberArray3;
  const normals = cross(normal, viewNormal);
  const root = Math.sqrt(Math.max(0, dot(difference, difference) - dot(normals, normals)));
  const middle = a * b - dot(normal, viewNormal);
  // One of the two values is very large when the camera plane almost touches the sphere. The other
  // value comes from the product of the two, because a difference is not accurate there.
  const larger = middle < 0 ? middle - root : middle + root;
  const values = [(a * a - dot(normal, normal)) / larger, larger / divisor];
  return [Math.min(...values), Math.max(...values)];
}

const dot = (a: NumberArray3, b: NumberArray3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: NumberArray3, b: NumberArray3): NumberArray3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
];
