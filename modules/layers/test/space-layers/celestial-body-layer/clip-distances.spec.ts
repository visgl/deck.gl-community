// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {OrbitView} from '@deck.gl/core';
import {expect, test} from 'vitest';
import {getClipDistances} from '@deck.gl-community/layers/space-layers/celestial-body-layer';
import {EARTH, MOON, MOON_DISTANCE, getOrbitCamera} from './scene';

const earth = {position: [0, 0, 0] as [number, number, number], radii: EARTH};
const moon = {position: [MOON_DISTANCE, 0, 0] as [number, number, number], radii: MOON};
const height = 800;
const isPowerOfTwo = (value: number) => Number.isInteger(Math.log2(value));

/** The size of one OrbitView unit in metres. */
const getUnit = (viewState: {zoom: number}) => height / 2 ** viewState.zoom;

function getCameraAbove(altitude: number, fovy = 50) {
  const camera: [number, number, number] = [0, -(EARTH.equatorialRadius + altitude), 0];
  return getOrbitCamera({camera, target: [0, 0, 0], height, fovy});
}

test('near is 721 km for a camera 6,000 km above the Earth', () => {
  const viewState = getCameraAbove(6e6);
  const {near} = getClipDistances({viewState, height, bodies: [earth, moon]});
  expect(Math.abs(near * getUnit(viewState) - 721e3)).toBeLessThan(1e3);
});

test('near and far are powers of two', () => {
  for (const altitude of [1e3, 4e5, 6e6, 4e8]) {
    const viewState = getCameraAbove(altitude);
    const {near, far} = getClipDistances({viewState, height, bodies: [earth, moon]});
    expect(isPowerOfTwo(near)).toBe(true);
    expect(isPowerOfTwo(far)).toBe(true);
    expect(near * getUnit(viewState)).toBeLessThanOrEqual(altitude / 2);
  }
});

test('far is behind the farthest body and the farthest point', () => {
  const viewState = getCameraAbove(4e5);
  const unit = getUnit(viewState);
  const withoutPoints = getClipDistances({viewState, height, bodies: [earth, moon]});
  expect(withoutPoints.far * unit).toBeGreaterThan(MOON_DISTANCE + MOON.equatorialRadius);
  const points = [new Float64Array([0, 0, 0, 0, 1.5e11, 0])];
  const withPoints = getClipDistances({viewState, height, bodies: [earth, moon], points});
  expect(withPoints.far * unit).toBeGreaterThan(1.5e11);
  expect(withPoints.near).toBe(withoutPoints.near);
});

test('far is not less than the deck.gl default', () => {
  const viewState = getCameraAbove(6e6);
  expect(getClipDistances({viewState, height, bodies: [earth]}).far).toBe(1024);
});

test('the limit of near is the same part of the target distance for each field of view', () => {
  const distance = EARTH.equatorialRadius + 4e8;
  const parts = [50, 10].map(fovy => {
    const viewState = getCameraAbove(4e8, fovy);
    const {near} = getClipDistances({viewState, height, fovy, bodies: [earth]});
    return (near * getUnit(viewState)) / distance;
  });
  // Rounding down to a power of two can take away up to one half.
  for (const part of parts) {
    expect(part).toBeLessThanOrEqual(0.0933);
    expect(part).toBeGreaterThan(0.0466);
  }
});

test('a gap in a path does not change the range', () => {
  const viewState = getCameraAbove(6e6);
  const options = {viewState, height, bodies: [earth]};
  const path = [0, 0, 4e8, NaN, NaN, NaN, 0, 0, 5e8];
  const expected = getClipDistances({...options, points: [[0, 0, 4e8, 0, 0, 5e8]]});
  expect(getClipDistances({...options, points: [path]})).toEqual(expected);
  expect(getClipDistances({...options, points: [path.slice(3)]})).toEqual(expected);
});

test('no bodies give the default range', () => {
  const viewState = getCameraAbove(6e6);
  expect(getClipDistances({viewState, height, bodies: []})).toEqual({near: 0.0625, far: 1024});
});

test('near stays in front of the nearest surface when the target is far away', () => {
  const altitude = 1e5;
  const viewState = getOrbitCamera({
    camera: [0, -(EARTH.equatorialRadius + altitude), 0],
    target: [0, 1.5e11, 0],
    height
  });
  const {near} = getClipDistances({viewState, height, bodies: [earth]});
  expect(near).toBeGreaterThan(0);
  expect(near * getUnit(viewState)).toBeLessThanOrEqual(altitude / 2);
});

test('near stays in front of a body near the edge of a wide view', () => {
  const [width, viewHeight, fovy] = [2000, 800, 90];
  const viewState = {target: [0, 50, 0] as [number, number, number], zoom: 3};
  const body = {
    position: [6.4, 2.8, 0] as [number, number, number],
    radii: {equatorialRadius: 0.1, polarRadius: 0.1}
  };
  const viewport = new OrbitView({fovy}).makeViewport({width, height: viewHeight, viewState})!;
  const [x] = viewport.project(body.position);
  expect(x).toBeGreaterThan(1900);
  expect(x).toBeLessThan(width);

  const {near} = getClipDistances({viewState, width, height: viewHeight, fovy, bodies: [body]});
  // The camera looks along the Y axis.
  const depth = body.position[1] - 0.1 - viewport.cameraPosition[1];
  expect((near * viewHeight) / 2 ** viewState.zoom).toBeLessThanOrEqual(depth);
});

test('near stays in front of a body near the edge of a view with padding', () => {
  const [width, viewHeight, fovy] = [2000, 800, 90];
  const padding = {left: 800};
  const viewState = {target: [0, 50, 0] as [number, number, number], zoom: 3};
  const body = {
    position: [-8.9, 2.8, 0] as [number, number, number],
    radii: {equatorialRadius: 0.1, polarRadius: 0.1}
  };
  const view = new OrbitView({fovy, padding});
  const viewport = view.makeViewport({width, height: viewHeight, viewState})!;
  const [x] = viewport.project(body.position);
  expect(x).toBeGreaterThan(0);
  expect(x).toBeLessThan(200);

  const options = {viewState, width, height: viewHeight, fovy, bodies: [body]};
  const {near} = getClipDistances({...options, padding});
  const depth = body.position[1] - 0.1 - viewport.cameraPosition[1];
  expect((near * viewHeight) / 2 ** viewState.zoom).toBeLessThanOrEqual(depth);
});

test('a camera inside a body gives a positive near value', () => {
  const viewState = getCameraAbove(-1e6);
  const {near, far} = getClipDistances({viewState, height, bodies: [earth]});
  expect(near).toBe(2 ** -20);
  expect(Number.isFinite(far)).toBe(true);
});

test('a camera on the surface of a body gives values that the view can use', () => {
  const viewState = getOrbitCamera({camera: [0, -1e7, 0], target: [0, 0, 0], height});
  const {cameraPosition} = new OrbitView().makeViewport({width: height, height, viewState})!;
  // The nearest number below the distance of the camera.
  const radius = Math.hypot(...cameraPosition) * (1 - 2 ** -53);
  const body = {
    position: [0, 0, 0] as [number, number, number],
    radii: {equatorialRadius: radius, polarRadius: radius}
  };
  const {near, far} = getClipDistances({viewState, height, bodies: [body]});
  const viewport = new OrbitView({near, far}).makeViewport({width: height, height, viewState})!;
  const [x, y] = viewport.project(viewport.unproject([100, 200]));
  expect(Math.hypot(x - 100, y - 200)).toBeLessThan(1);
});

test('a camera inside a body still sees a second body', () => {
  const viewState = getOrbitCamera({camera: [0, 0, 0], target: [0, 1.5e11, 0], height});
  const around = {
    position: [0, 0, 0] as [number, number, number],
    radii: {equatorialRadius: 10, polarRadius: 10}
  };
  const second = {
    position: [0, 1e5, 0] as [number, number, number],
    radii: {equatorialRadius: 1e3, polarRadius: 1e3}
  };
  const {near} = getClipDistances({viewState, height, bodies: [around, second]});
  expect(near * getUnit(viewState)).toBeLessThan(9.9e4);
  expect(near).toBe(getClipDistances({viewState, height, bodies: [second]}).near);
});

test('near is half of the altitude above the pole of a flattened body', () => {
  const saturn = {equatorialRadius: 60268000, polarRadius: 54364000};
  const altitude = 3e6;
  const viewState = getOrbitCamera({
    camera: [0, 0, saturn.polarRadius + altitude],
    target: [0, 0, 0],
    height
  });
  const expected = 2 ** Math.floor(Math.log2(altitude / 2 / getUnit(viewState)));
  const position: [number, number, number] = [0, 0, 0];
  expect(getClipDistances({viewState, height, bodies: [{position, radii: saturn}]}).near).toBe(
    expected
  );

  // With the pole along X, the same camera is above the equator, and inside the body.
  const orientation = [0, 1, 0, 0, 0, 1, 1, 0, 0];
  const {near} = getClipDistances({
    viewState,
    height,
    bodies: [{position, radii: saturn, orientation}]
  });
  expect(near).toBe(2 ** -20);
});

test('the orbit axis changes the camera position', () => {
  const viewState = {target: [0, 0, 0] as [number, number, number], zoom: -16, rotationX: 0};
  const cameraPosition = new OrbitView({orbitAxis: 'Y'}).makeViewport({
    width: height,
    height,
    viewState
  })!.cameraPosition;
  // The camera with axis Y is 1,000 km from this small body. The camera with axis Z is far from it.
  const position = [...cameraPosition] as [number, number, number];
  position[0] += 1e6;
  const bodies = [{position, radii: {equatorialRadius: 1e3, polarRadius: 1e3}}];
  const {near} = getClipDistances({viewState, height, bodies, orbitAxis: 'Y'});
  expect(near * getUnit(viewState)).toBeLessThanOrEqual(0.5e6);
  expect(near * getUnit(viewState)).toBeGreaterThan(0.2e6);
});
