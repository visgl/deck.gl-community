// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {OrbitView} from '@deck.gl/core';
import type {NumberArray3} from '@math.gl/core/matrix';
import {describe, expect, test} from 'vitest';
import {getSurfacePoint} from '../../../src/space-layers/celestial-body-layer/body-picking';
import {
  alignToPixels,
  getBodyView,
  getClipBounds
} from '../../../src/space-layers/celestial-body-layer/body-view';

const [width, height] = [600, 400];
const SATURN = {equatorialRadius: 60268, polarRadius: 54364};
const TILT = [0.8, 0.6, 0, -0.48, 0.64, 0.6, 0.36, -0.48, 0.8];
// The camera is about 1.07 * 400 / 2 ** zoom from the target.
const viewState = {target: [0, 0, 0] as NumberArray3, zoom: -10, rotationX: 20, rotationOrbit: 30};
const viewport = new OrbitView({near: 0.001, far: 1000}).makeViewport({width, height, viewState})!;
const camera = viewport.cameraPosition;

const getView = (position: NumberArray3) =>
  getBodyView(viewport, {position, radii: SATURN, orientation: TILT})!;

test('a very large far value does not hide the body', () => {
  // The projection matrix has the same value for this far value as for an unlimited view.
  const view = new OrbitView({near: 2 ** -44, far: 2 ** 10});
  const wideViewport = view.makeViewport({width, height, viewState})!;
  expect(wideViewport.projectionMatrix[10]).toBe(-1);
  const body = {position: [0, 0, 0] as NumberArray3, radii: SATURN, orientation: TILT};
  const bodyView = getBodyView(wideViewport, body)!;
  expect(getSurfacePoint(bodyView, 0, 0)).not.toBeNull();
  expect(Number.isFinite(Math.fround(bodyView.depthRange[3]))).toBe(true);
});

test('a far value applies also when float32 cannot show it in the projection matrix', () => {
  const view = new OrbitView({near: 1e-8, far: 0.5});
  const target: NumberArray3 = [0, 0, 0];
  const nearViewport = view.makeViewport({width, height, viewState: {target, zoom: 0}})!;
  expect(Math.fround(nearViewport.projectionMatrix[10])).toBe(-1);
  // `far` is 200 m from the camera, and the target is 429 m from it.
  const radii = {equatorialRadius: 20, polarRadius: 20};
  const orientation = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const bodyView = getBodyView(nearViewport, {position: target, radii, orientation})!;
  expect(bodyView.depthRange[3] * 20).toBeCloseTo(200, 3);
  expect(getSurfacePoint(bodyView, 0, 0)).toBeNull();
});

describe('getClipBounds', () => {
  test.each([
    {name: 'in the middle', position: [0, 0, 0]},
    {name: 'far away', position: camera.map(value => -20 * value)},
    {name: 'at the left edge', position: [-1.6e5, 1e5, 0]},
    {name: 'at the top edge', position: [0, 0, 1.5e5]}
  ])('contains a body $name, and is not larger than necessary', ({position}) => {
    const view = getView(position as NumberArray3);
    const [left, bottom, right, top] = getClipBounds(view, 0, 0)!;
    const found = [Infinity, Infinity, -Infinity, -Infinity];
    const step = 0.002;
    for (let x = -1; x <= 1; x += step) {
      for (let y = -1; y <= 1; y += step) {
        if (getSurfacePoint(view, x, y)) {
          found[0] = Math.min(found[0], x);
          found[1] = Math.min(found[1], y);
          found[2] = Math.max(found[2], x);
          found[3] = Math.max(found[3], y);
        }
      }
    }
    expect(found[0]).toBeLessThan(found[2]);
    [left, bottom, right, top].forEach((value, i) => {
      const excess = i < 2 ? found[i] - value : value - found[i];
      expect(excess).toBeGreaterThan(-1e-9);
      expect(excess).toBeLessThan(2 * step);
    });
  });

  test('adds a margin, and stays in the view', () => {
    const view = getView(camera.map(value => -20 * value) as NumberArray3);
    const exact = getClipBounds(view, 0, 0)!;
    const larger = getClipBounds(view, 0.01, 0.02)!;
    [-0.01, -0.02, 0.01, 0.02].forEach((margin, i) =>
      expect(larger[i] - exact[i]).toBeCloseTo(margin, 12)
    );
    expect(getClipBounds(view, 5, 5)).toEqual([-1, -1, 1, 1]);
  });

  test('a body around the camera plane can be in the full view', () => {
    const beside = camera.map((value, i) => value + [6.1e4, 0, 0][i]) as NumberArray3;
    expect(getClipBounds(getView(beside), 0, 0)).toEqual([-1, -1, 1, 1]);
  });

  test('is exact when the camera plane almost touches the body', () => {
    const view = new OrbitView({fovy: 60, near: 1e-4});
    const wideViewport = view.makeViewport({
      width: 1200,
      height: 800,
      // The distance from the camera to the target is 1.0000000000000002.
      viewState: {target: [0, 0, 0], zoom: 9.436337440135302, rotationX: 0, rotationOrbit: 0}
    })!;
    const body = {
      position: [1.1, 0, 0] as NumberArray3,
      radii: {equatorialRadius: 1, polarRadius: 1},
      orientation: [1, 0, 0, 0, 1, 0, 0, 0, 1]
    };
    const bodyView = getBodyView(wideViewport, body)!;
    let x = -1;
    while (!getSurfacePoint(bodyView, x, 0)) {
      x += 0.001;
    }
    const [left, , right] = getClipBounds(bodyView, 0, 0)!;
    expect(left).toBeLessThanOrEqual(x);
    expect(left).toBeGreaterThan(x - 0.002);
    expect(right).toBe(1);
  });

  test('gives null for a body behind the camera or beside the view', () => {
    const behind = camera.map(value => 3 * value) as NumberArray3;
    expect(getClipBounds(getView(behind), 0, 0)).toBeNull();
    // The second body is in front of the camera, 187 pixels to the right of the view.
    expect(viewport.project([1.5e6, 0, 0])[0]).toBeGreaterThan(width + 180);
    expect(getClipBounds(getView([1.5e6, 0, 0]), 0, 0)).toBeNull();
  });
});

test('alignToPixels moves the edges outward to whole pixels', () => {
  // The view has 200 x 50 pixels. One pixel is 0.01 x 0.04 in clip space.
  const aligned = alignToPixels([-0.503, -0.23, 0.251, 0.5], 200, 50);
  [-0.51, -0.24, 0.26, 0.52].forEach((value, i) => expect(aligned[i]).toBeCloseTo(value, 12));
  // The edges of the view are always the edges of a pixel.
  expect(alignToPixels([-1, -1, 1, 1], 33, 7)).toEqual([-1, -1, 1, 1]);
});
