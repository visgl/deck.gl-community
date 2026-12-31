// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {OrbitView} from '@deck.gl/core';
import {expect, test} from 'vitest';
import {getOrbitCamera} from './scene';

test.each([
  {camera: [7e6, 0, 0], target: [0, 0, 0], fovy: 50},
  {camera: [3e6, -5e6, 4e6], target: [1e6, 2e6, -3e6], fovy: 10},
  {camera: [3.7e8, 2e7, -1e7], target: [3.844e8, 0, 0], fovy: 50}
] as const)('the view state puts the camera at $camera', ({camera, target, fovy}) => {
  const viewState = getOrbitCamera({camera: [...camera], target: [...target], height: 800, fovy});
  const viewport = new OrbitView({fovy}).makeViewport({width: 600, height: 800, viewState})!;
  const distance = Math.hypot(...camera.map((x, i) => x - target[i]));
  const error = Math.hypot(...camera.map((x, i) => x - viewport.cameraPosition[i]));
  expect(error / distance).toBeLessThan(1e-9);
});
