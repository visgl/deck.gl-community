// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import type {NumberArray3} from '@math.gl/core/matrix';
import type {BodyView} from './body-view';

const DEGREES = 180 / Math.PI;

/**
 * Returns the point of the unit sphere that the ray through a point of clip space hits first, or
 * `null`, also when `near` or `far` cuts that point off. The shader does the same calculation in
 * float32.
 */
export function getSurfacePoint(view: BodyView, clipX: number, clipY: number): NumberArray3 | null {
  const {camera, center, right, up, depthRange} = view;
  if (Math.hypot(...camera) <= 1) {
    return null;
  }
  const direction = center.map((value, i) => value + clipX * right[i] + clipY * up[i]);
  const lengthSquared = direction.reduce((sum, value) => sum + value * value, 0);
  const nearest = -direction.reduce((sum, value, i) => sum + value * camera[i], 0) / lengthSquared;
  const point = camera.map((value, i) => value + nearest * direction[i]);
  const remainder = 1 - point.reduce((sum, value) => sum + value * value, 0);
  if (nearest <= 0 || remainder < 0) {
    return null;
  }
  const halfChord = Math.sqrt(remainder / lengthSquared);
  const viewDistance = nearest - halfChord;
  if (viewDistance < depthRange[2] || viewDistance > depthRange[3]) {
    return null;
  }
  return point.map((value, i) => value - halfChord * direction[i]) as NumberArray3;
}

/**
 * Returns the longitude (-180 to 180, east is positive) and the geodetic latitude of a point of the
 * unit sphere, degrees.
 * @param poleScale - Equatorial radius / polar radius.
 */
export function getLngLat([x, y, z]: NumberArray3, poleScale: number): [number, number] {
  return [Math.atan2(y, x) * DEGREES, Math.atan2(z * poleScale, Math.hypot(x, y)) * DEGREES];
}
