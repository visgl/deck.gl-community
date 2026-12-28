// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {describe, expect, test} from 'vitest';
import {
  getLngLat,
  getSurfacePoint
} from '../../../src/space-layers/celestial-body-layer/body-picking';
import type {BodyView} from '../../../src/space-layers/celestial-body-layer/body-view';

/** A camera on the +X axis at 3 radii that looks at the center. Clip x is +Y, and clip y is +Z. */
const view: BodyView = {
  camera: [3, 0, 0],
  center: [-1, 0, 0],
  right: [0, 1, 0],
  up: [0, 0, 1],
  depthRange: [1, 1, 0, Infinity]
};

describe('getSurfacePoint', () => {
  test('gives the nearest of the two points on the ray', () => {
    expect(getSurfacePoint(view, 0, 0)).toEqual([1, 0, 0]);
    const point = getSurfacePoint(view, 0.2, -0.1)!;
    expect(Math.hypot(...point)).toBeCloseTo(1, 14);
    expect(point[0]).toBeGreaterThan(0);
    expect(point[1] / (3 - point[0])).toBeCloseTo(0.2, 14);
    expect(point[2] / (3 - point[0])).toBeCloseTo(-0.1, 14);
  });

  test('gives null for a point outside near and far', () => {
    // The surface is at a distance of 2.
    expect(getSurfacePoint({...view, depthRange: [1, 1, 1.9, 2.1]}, 0, 0)).toEqual([1, 0, 0]);
    expect(getSurfacePoint({...view, depthRange: [1, 1, 2.1, 9]}, 0, 0)).toBeNull();
    expect(getSurfacePoint({...view, depthRange: [1, 1, 0.1, 1.9]}, 0, 0)).toBeNull();
  });

  test('gives null beside the body, behind the camera and inside the body', () => {
    // The limb is at an angle of asin(1 / 3).
    const limb = Math.tan(Math.asin(1 / 3));
    expect(getSurfacePoint(view, 0, limb * 0.999)).not.toBeNull();
    expect(getSurfacePoint(view, 0, limb * 1.001)).toBeNull();
    expect(getSurfacePoint({...view, center: [1, 0, 0]}, 0, 0)).toBeNull();
    expect(getSurfacePoint({...view, camera: [0.5, 0, 0]}, 0, 0)).toBeNull();
  });
});

describe('getLngLat', () => {
  test.each([
    [
      [1, 0, 0],
      [0, 0]
    ],
    [
      [0, 1, 0],
      [90, 0]
    ],
    [
      [0, -1, 0],
      [-90, 0]
    ],
    [
      [-1, 0, 0],
      [180, 0]
    ],
    [
      [0, 0, 1],
      [0, 90]
    ],
    [
      [0, 0, -1],
      [0, -90]
    ]
  ])('of %j is %j', (point, lngLat) => {
    expect(getLngLat(point as [number, number, number], 1)).toEqual(lngLat);
  });

  test('gives the geodetic latitude of a flattened body', () => {
    // At the geocentric latitude 45°, tan(geodetic) = (a / c)².
    const [a, c] = [2, 1];
    const point = [1 / a, 0, 1 / c].map(value => value / Math.hypot(1 / a, 1 / c));
    const latitude = getLngLat(point as [number, number, number], a / c)[1];
    expect(latitude).toBeCloseTo((Math.atan(4) * 180) / Math.PI, 12);
  });
});
