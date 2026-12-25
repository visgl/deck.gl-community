// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {expect, test} from 'vitest';
import {isNearGeometry} from '../../src/editable-layers/press-hit-test';
import type {Position, SimpleGeometry} from '../../src/utils/geojson-types';

const near = (geometry: SimpleGeometry, screen: Position, filled = true, stroked = true) =>
  isNearGeometry(geometry, screen, 2, ([x, y]) => [2 * x, 2 * y], filled, stroked);

test('WebGPU press routing checks projected point and line distances, including endpoints', () => {
  const points: SimpleGeometry = {
    type: 'MultiPoint',
    coordinates: [
      [2, 2],
      [10, 10]
    ]
  };
  const paths: SimpleGeometry = {
    type: 'MultiLineString',
    coordinates: [
      [
        [0, 0],
        [10, 0],
        [10, 0]
      ]
    ]
  };
  expect(near(points, [22, 20])).toBe(true);
  expect(near(points, [23, 20])).toBe(false);
  expect(near(paths, [12, 2])).toBe(true);
  expect(near(paths, [23, 0])).toBe(false);
});

test('WebGPU press routing respects polygon holes, fills and strokes', () => {
  const polygon: SimpleGeometry = {
    type: 'Polygon',
    coordinates: [
      [
        [0, 0],
        [20, 0],
        [20, 20],
        [0, 20],
        [0, 0]
      ],
      [
        [5, 5],
        [15, 5],
        [15, 15],
        [5, 15],
        [5, 5]
      ]
    ]
  };
  expect(near(polygon, [20, 20])).toBe(false);
  expect(near(polygon, [5, 5])).toBe(true);
  expect(near(polygon, [5, 5], false)).toBe(false);
  expect(near(polygon, [41, 5], false)).toBe(true);
  expect(near(polygon, [41, 5], true, false)).toBe(false);
});
