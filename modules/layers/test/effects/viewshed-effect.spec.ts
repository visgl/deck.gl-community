// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {
  _GlobeViewport as GlobeViewport,
  OrbitViewport,
  project,
  type ProjectUniforms,
  WebMercatorViewport
} from '@deck.gl/core';
import {expect, test} from 'vitest';
import {
  getCountColors,
  type ViewshedObserver
} from '../../src/effects/viewshed-effect/viewshed-effect';
import {
  getFramePosition,
  getLayerFrameProps,
  getLocalAxes,
  getObserverCone,
  getViewshedFrame,
  isFaceInCone
} from '../../src/effects/viewshed-effect/viewshed-frame';

const mercator = (longitude: number, latitude: number) =>
  new WebMercatorViewport({width: 800, height: 600, longitude, latitude, zoom: 16});

test('ViewshedEffect#frame positions are meters from the first observer', () => {
  const viewport = mercator(-74, 40.7);
  const frame = getViewshedFrame(viewport, [-74, 40.7, 150]);
  const [x0, y0, z0] = getFramePosition(viewport, frame, [-74, 40.7, 150]);
  expect(Math.abs(x0)).toBeLessThan(1e-6);
  expect(Math.abs(y0)).toBeLessThan(1e-6);
  expect(z0).toBeCloseTo(150, 3);
  // 0.001 degree of latitude is about 111 m north (+y)
  const [x1, y1] = getFramePosition(viewport, frame, [-74, 40.701, 0]);
  expect(Math.abs(x1)).toBeLessThan(1e-6);
  expect(y1).toBeGreaterThan(110);
  expect(y1).toBeLessThan(113);
  // 0.001 degree of longitude is about 84 m east (+x) at this latitude
  const [x2] = getFramePosition(viewport, frame, [-73.999, 40.7, 0]);
  expect(x2).toBeGreaterThan(83);
  expect(x2).toBeLessThan(86);
  const axes = getLocalAxes(viewport, [-74, 40.7, 0]);
  expect(axes.east[0]).toBeCloseTo(1, 6);
  expect(axes.north[1]).toBeCloseTo(1, 6);
  expect(axes.up[2]).toBeCloseTo(1, 6);
});

test('ViewshedEffect#frame does not move with the camera', () => {
  const observer: [number, number, number] = [-74, 40.7, 20];
  const a = mercator(-74, 40.7);
  const b = mercator(-73.995, 40.703);
  const frameA = getViewshedFrame(a, observer);
  const frameB = getViewshedFrame(b, observer);
  expect(frameB.commonOrigin).toEqual(frameA.commonOrigin);
  expect(frameB.unitsPerMeter).toBe(frameA.unitsPerMeter);
  // The layer offset makes up for the different layer origins of the two cameras.
  const point: [number, number, number] = [-73.998, 40.701, 0];
  const results = [a, b].map(viewport => {
    const projectProps = {viewport, coordinateSystem: 'lnglat' as const};
    const props = getLayerFrameProps(projectProps, frameA);
    expect(props.commonOrigin.every(value => value === Math.fround(value))).toBe(true);
    // The shader position is relative to the 64-bit layer origin. Then it does
    // (position + layerOrigin32 - commonOrigin) / unitsPerMeter + originOffset.
    const layerOrigin = (project.getUniforms(projectProps) as ProjectUniforms).commonOrigin;
    const common = viewport.projectPosition(point);
    return [0, 1, 2].map(
      i =>
        (common[i] - layerOrigin[i] + Math.fround(layerOrigin[i]) - props.commonOrigin[i]) /
          props.unitsPerMeter +
        props.originOffset[i]
    );
  });
  const expected = getFramePosition(a, frameA, point);
  for (const meters of results) {
    expect(meters[0]).toBeCloseTo(expected[0], 3);
    expect(meters[1]).toBeCloseTo(expected[1], 3);
  }
});

test('ViewshedEffect#frame in a non-geospatial view', () => {
  const viewport = new OrbitViewport({width: 800, height: 600, target: [10, 0, 0], zoom: 0});
  const frame = getViewshedFrame(viewport, [10, 5, 2]);
  const position = getFramePosition(viewport, frame, [12, 5, 2]);
  position.forEach((value, i) => expect(value).toBeCloseTo([2, 0, 2][i], 6));
});

test('ViewshedEffect#frame on a globe has orthonormal local axes', () => {
  const viewport = new GlobeViewport({
    width: 800,
    height: 600,
    longitude: -74,
    latitude: 40.7,
    zoom: 15
  });
  const frame = getViewshedFrame(viewport, [-74, 40.7, 0]);
  const axes = getLocalAxes(viewport, [-74, 40.7, 0]);
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  for (const axis of [axes.east, axes.north, axes.up]) expect(dot(axis, axis)).toBeCloseTo(1, 6);
  expect(dot(axes.east, axes.north)).toBeCloseTo(0, 6);
  expect(dot(axes.east, axes.up)).toBeCloseTo(0, 6);
  // A point 100 m north is about 100 m along `north`.
  const north = getFramePosition(viewport, frame, [-74, 40.7009, 0]);
  expect(dot(north, axes.north)).toBeGreaterThan(99);
  expect(dot(north, axes.north)).toBeLessThan(101);
  // 10 m up is 10 m along `up`
  const up = getFramePosition(viewport, frame, [-74, 40.7, 10]);
  expect(dot(up, axes.up)).toBeCloseTo(10, 2);
});

test('ViewshedEffect#view cones on a globe use the axes at each observer', () => {
  const viewport = new GlobeViewport({
    width: 800,
    height: 600,
    longitude: 0,
    latitude: 0,
    zoom: 4
  });
  const first: [number, number, number] = [0, 0, 0];
  const second: [number, number, number] = [90, 0, 0];
  const frame = getViewshedFrame(viewport, first);
  const above = getFramePosition(viewport, frame, [90, 0, 1000]);
  const ground = getFramePosition(viewport, frame, second);
  const cone = getObserverCone(viewport, {position: second, elevation: 90, fieldOfView: 30});
  [0, 1, 2].forEach(i => expect(cone[i]).toBeCloseTo((above[i] - ground[i]) / 1000, 3));
  // A quarter turn along the equator: up at the second observer is east at the first one.
  const {east} = getLocalAxes(viewport, first);
  [0, 1, 2].forEach(i => expect(cone[i]).toBeCloseTo(east[i], 6));
});

test('ViewshedEffect#view cone', () => {
  const viewport = mercator(-74, 40.7);
  const all = getObserverCone(viewport, {position: [-74, 40.7, 0]});
  expect(all[3]).toBe(-2);
  const east = getObserverCone(viewport, {position: [-74, 40.7, 0], azimuth: 90, fieldOfView: 60});
  expect(east[0]).toBeCloseTo(1, 6);
  expect(east[3]).toBeCloseTo(Math.cos(Math.PI / 6), 6);
  const up = getObserverCone(viewport, {position: [-74, 40.7, 0], elevation: 90, fieldOfView: 30});
  expect(up[2]).toBeCloseTo(1, 6);
  // A 60 degree cone to the east stays inside the +X face.
  expect(isFaceInCone('+X', east)).toBe(true);
  expect(isFaceInCone('-X', east)).toBe(false);
  expect(isFaceInCone('+Y', east)).toBe(false);
  // A 120 degree cone reaches into the neighbour faces.
  const wide = getObserverCone(viewport, {position: [-74, 40.7, 0], azimuth: 90, fieldOfView: 120});
  expect(isFaceInCone('+Y', wide)).toBe(true);
  expect(isFaceInCone('-X', wide)).toBe(false);
  // A 30 degree cone straight up touches only +Z
  expect(isFaceInCone('+Z', up)).toBe(true);
  expect(isFaceInCone('-Z', up)).toBe(false);
  expect(isFaceInCone('+X', up)).toBe(false);
  expect(isFaceInCone('-X', all)).toBe(true);
});

test('ViewshedEffect#count colors', () => {
  const observer: ViewshedObserver = {position: [0, 0, 0]};
  const single = getCountColors({observers: [observer], visibleColor: [0, 1, 0, 1]});
  expect(single).toHaveLength(5);
  expect(single[1]).toEqual([0, 1, 0, 1]);
  expect(single[4]).toEqual([0, 1, 0, 1]);
  const several = getCountColors({observers: [observer, observer]});
  expect(several[1]).not.toEqual(several[2]);
  const custom = getCountColors({
    observers: [observer, observer],
    countColors: [
      [1, 0, 0, 1],
      [0, 0, 1, 1]
    ]
  });
  expect(custom[0]).toEqual([1, 0, 0, 1]);
  expect(custom[3]).toEqual([0, 0, 1, 1]);
});
