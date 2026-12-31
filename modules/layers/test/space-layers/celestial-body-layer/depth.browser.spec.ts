// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {OrbitView, type Viewport} from '@deck.gl/core';
import {PathLayer} from '@deck.gl/layers';
import {describe, expect, test} from 'vitest';
import {
  CelestialBodyLayer,
  getClipDistances
} from '@deck.gl-community/layers/space-layers/celestial-body-layer';
import {DEVICE_TYPES, render, skipWithoutAdapter} from './render';
import {
  EARTH,
  getHitParameter,
  getLimbScene,
  getOrbitCamera,
  MOON,
  MOON_DISTANCE,
  type LimbScene
} from './scene';

const width = 800;
const height = 800;
const fovy = 10;
const LINE_WIDTH = 3;
/**
 * PathLayer multiplies the pixel width of a billboard path by the camera distance in view units
 * (deck.gl 10.0.0-rc.2 and 10.0.0). This factor removes the error.
 */
const PATH_WIDTH_FACTOR = 2 * Math.tan((fovy * Math.PI) / 360);
const SAMPLES_PER_SEGMENT = 50;

/** `largestDistance` is the limit for `OrbitResult.farthest`, pixels. */
const SCENES = [
  {
    name: '400 km above the Earth',
    // One depth step at the Moon is 88 km, and the orbit is 100 km above the Moon. The largest value
    // is 2.75 on a software GPU, and less than 1 on a hardware GPU.
    largestDistance: 3,
    scene: {near: EARTH, far: MOON, altitude: 4e5, nearOrbitAltitude: 4e5, farOrbitAltitude: 1e5}
  },
  {
    name: '6,000 km above the Earth',
    largestDistance: 1,
    scene: {near: EARTH, far: MOON, altitude: 6e6, nearOrbitAltitude: 4e5, farOrbitAltitude: 1e5}
  },
  {
    name: '3,000 km above the Moon',
    largestDistance: 1,
    scene: {near: MOON, far: EARTH, altitude: 3e6, nearOrbitAltitude: 1e5, farOrbitAltitude: 4e5}
  }
];

function getLayers({near, far, orbits}: LimbScene) {
  return [
    new CelestialBodyLayer({id: 'near', ...near, color: [0, 70, 160]}),
    new CelestialBodyLayer({id: 'far', ...far, color: [150, 150, 150]}),
    ...orbits.map(
      ({id, points}) =>
        new PathLayer<Float64Array>({
          id,
          data: [points],
          getPath: path => path,
          positionFormat: 'XYZ',
          getColor: id === 'near-front' ? [255, 230, 0] : [255, 90, 0],
          getWidth: LINE_WIDTH * PATH_WIDTH_FACTOR,
          widthUnits: 'pixels',
          billboard: true,
          // The line covers the pixel at its free end.
          capRounded: true,
          // The default moves each layer nearer by 100 depth steps per layer index. One step at the
          // Moon is 88 km in the first scene.
          autoDepthBias: false
        })
    )
  ];
}

const isOrbitColor = (data: Uint8ClampedArray, i: number) => data[i] > 200 && data[i + 2] < 60;

/** `farthest` is the distance of a wrong pixel from the nearest correct change, pixels. */
type OrbitResult = {
  visible: number;
  hidden: number;
  skipped: number;
  wrong: number;
  farthest: number;
};

/** Compares the pixel at each point of each orbit with a float64 calculation. */
function checkOrbits(image: ImageData, viewport: Viewport, {near, far, orbits}: LimbScene) {
  const camera = viewport.cameraPosition;
  /** True when a body is between the camera and the end of the ray. */
  const isHidden = (ray: readonly number[]) =>
    getHitParameter(camera, ray, near) < 1 || getHitParameter(camera, ray, far) < 1;
  const getRay = (point: readonly number[]) => point.map((value, i) => value - camera[i]);

  const points = orbits.flatMap(({id, points: list}) => {
    const inView = [];
    for (let i = 0; i < (list.length / 3 - 1) * SAMPLES_PER_SEGMENT; i++) {
      const start = Math.floor(i / SAMPLES_PER_SEGMENT) * 3;
      const part = (i % SAMPLES_PER_SEGMENT) / SAMPLES_PER_SEGMENT;
      const position = [0, 1, 2].map(
        axis => list[start + axis] * (1 - part) + list[start + 3 + axis] * part
      );
      const [x, y, depth] = viewport.project(position);
      if (depth > -1 && depth < 1 && x >= 0 && x < width && y >= 0 && y < height) {
        inView.push({id, position, x, y, depth, hidden: isHidden(getRay(position))});
      }
    }
    return inView;
  });

  // Pixels that a visible part of an orbit covers. A hidden point there proves nothing.
  const covered = new Uint8Array(width * height);
  const reach = LINE_WIDTH / 2 + 0.75;
  for (const {x, y, hidden} of points) {
    if (hidden) continue;
    for (let row = Math.floor(y - reach); row <= y + reach; row++) {
      for (let column = Math.floor(x - reach); column <= x + reach; column++) {
        const isInView = row >= 0 && row < height && column >= 0 && column < width;
        if (isInView && Math.hypot(column + 0.5 - x, row + 0.5 - y) <= reach) {
          covered[row * width + column] = 1;
        }
      }
    }
  }

  const changes = points.filter(
    (point, i) => i > 0 && points[i - 1].id === point.id && points[i - 1].hidden !== point.hidden
  );
  const results: Record<string, OrbitResult> = {};
  for (const {id, x, y, depth, hidden} of points) {
    results[id] ||= {visible: 0, hidden: 0, skipped: 0, wrong: 0, farthest: 0};
    const result = results[id];
    const pixel = Math.floor(y) * width + Math.floor(x);
    if (hidden && covered[pixel]) {
      result.skipped++;
      continue;
    }
    result[hidden ? 'hidden' : 'visible']++;
    if (isOrbitColor(image.data, pixel * 4) !== hidden) continue;
    result.wrong++;
    // The distance on the screen to the nearest place where the exact answer changes: along the
    // path, or beside the point at the same depth.
    let distance = Math.min(
      ...changes
        .filter(change => change.id === id)
        .map(change => Math.hypot(change.x - x, change.y - y))
    );
    for (let radius = 0.25; radius <= 8 && radius < distance; radius += 0.25) {
      for (let step = 0; step < 16; step++) {
        const angle = (step / 16) * 2 * Math.PI;
        const offset = [x + radius * Math.cos(angle), y + radius * Math.sin(angle), depth];
        if (isHidden(getRay(viewport.unproject(offset))) !== hidden) distance = radius;
      }
    }
    result.farthest = Math.max(result.farthest, distance);
  }
  return results;
}

describe.each(DEVICE_TYPES)('depth on %s', type => {
  skipWithoutAdapter(type);

  describe.each(SCENES)('$name', ({scene: options, largestDistance}) => {
    test.each([
      {order: 'bodies first', reverse: false},
      {order: 'orbits first', reverse: true}
    ])('orbits and bodies hide each other, $order', async ({reverse}) => {
      const scene = getLimbScene({...options, height, fovy});
      const {viewState, near, far, orbits} = scene;
      const clip = getClipDistances({
        viewState,
        height,
        fovy,
        bodies: [near, far],
        points: orbits.map(orbit => orbit.points)
      });
      const view = new OrbitView({fovy, ...clip});
      const layers = getLayers(scene);
      if (reverse) layers.reverse();
      const image = await render({type, width, height, view, viewState, layers});

      const results = checkOrbits(image, view.makeViewport({width, height, viewState})!, scene);
      expect(results['near-front'].visible).toBeGreaterThan(100);
      expect(results['near-behind'].hidden).toBeGreaterThan(100);
      expect(results.far.visible).toBeGreaterThan(1000);
      expect(results.far.hidden).toBeGreaterThan(1000);
      for (const id of ['near-through', 'far-through']) {
        expect(results[id].visible).toBeGreaterThan(100);
        expect(results[id].hidden).toBeGreaterThan(100);
      }
      for (const result of Object.values(results)) {
        expect(result.skipped).toBeLessThan(0.3 * (result.hidden + result.skipped) + 1);
        expect(result.farthest).toBeLessThanOrEqual(largestDistance);
      }
    });
  });

  test('layers from far to near give no gap at the edge of the nearer body', async () => {
    const viewState = getOrbitCamera({
      camera: [MOON_DISTANCE + 2.5e8, 0, 0],
      target: [MOON_DISTANCE, 0, 0],
      height,
      fovy: 2
    });
    const earth = {position: [0, 0, 0] as [number, number, number], radii: EARTH};
    const moon = {position: [MOON_DISTANCE, 0, 0] as [number, number, number], radii: MOON};
    const clip = getClipDistances({viewState, height, fovy: 2, bodies: [earth, moon]});
    const view = new OrbitView({fovy: 2, ...clip});
    const layers = [
      new CelestialBodyLayer({id: 'earth', ...earth, color: [0, 70, 160]}),
      new CelestialBodyLayer({id: 'moon', ...moon, color: [150, 150, 150]})
    ];
    const image = await render({type, width, height, view, viewState, layers});
    // The Earth fills this square, and the square contains the full edge of the Moon.
    let transparent = 0;
    for (let row = 260; row < 540; row++) {
      for (let column = 260; column < 540; column++) {
        if (image.data[(row * width + column) * 4 + 3] < 255) transparent++;
      }
    }
    expect(transparent).toBe(0);
  });

  test.each([
    false,
    true
  ])('the nearer body covers the farther body, reverse order: %s', async reverse => {
    const viewState = getOrbitCamera({
      camera: [MOON_DISTANCE + 2e7, 0, 0],
      target: [MOON_DISTANCE, 0, 0],
      height,
      fovy
    });
    const earth = {position: [0, 0, 0] as [number, number, number], radii: EARTH};
    const moon = {position: [MOON_DISTANCE, 0, 0] as [number, number, number], radii: MOON};
    const view = new OrbitView({
      fovy,
      ...getClipDistances({viewState, height, fovy, bodies: [earth, moon]})
    });
    const layers = [
      new CelestialBodyLayer({id: 'moon', ...moon, color: [150, 150, 150]}),
      new CelestialBodyLayer({id: 'earth', ...earth, color: [0, 70, 160]})
    ];
    if (reverse) layers.reverse();
    const image = await render({type, width, height, view, viewState, layers});
    const center = ((height / 2) * width + width / 2) * 4;
    expect([...image.data.subarray(center, center + 4)]).toEqual([150, 150, 150, 255]);
  });
});
