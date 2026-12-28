// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {FirstPersonView, log, OrbitView} from '@deck.gl/core';
import {Matrix4, type NumberArray3} from '@math.gl/core/matrix';
import {afterEach, describe, expect, test, vi} from 'vitest';
import {
  CelestialBodyLayer,
  getClipDistances,
  type BodyRadii,
  type CelestialBodyLayerProps
} from '@deck.gl-community/layers/space-layers/celestial-body-layer';
import {DEVICE_TYPES, render, skipWithoutAdapter} from './render';
import {EARTH, getExactCoverage, getOrbitCamera, MOON, MOON_DISTANCE} from './scene';

const width = 400;
const height = 300;
const SATURN = {equatorialRadius: 60268000, polarRadius: 54364000};
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** A body-fixed frame with its pole 50° from the scene pole. */
function getTiltedOrientation(): number[] {
  const m = new Matrix4().rotateZ(0.7).rotateX(0.873).rotateZ(1.9);
  return [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
}

function getScene(options: {
  radii: BodyRadii;
  camera: NumberArray3;
  target?: NumberArray3;
  fovy?: number;
}) {
  const {radii, camera, target = [0, 0, 0], fovy = 50} = options;
  const viewState = getOrbitCamera({camera, target, height, fovy});
  const bodies = [{position: [0, 0, 0] as NumberArray3, radii}];
  const view = new OrbitView({fovy, ...getClipDistances({viewState, height, fovy, bodies})});
  return {view, viewState};
}

const isEmpty = (image: ImageData) => image.data.every(value => value === 0);

afterEach(() => vi.restoreAllMocks());

describe.each(DEVICE_TYPES)('CelestialBodyLayer on %s', type => {
  skipWithoutAdapter(type);

  test.each([
    {
      name: 'sphere at the view center',
      radii: EARTH,
      orientation: IDENTITY,
      camera: [0, -2.5e7, 0],
      target: [0, 0, 0]
    },
    {
      name: 'sphere beside the view center',
      radii: EARTH,
      orientation: IDENTITY,
      camera: [1e6, -2.5e7, 3e6],
      target: [5e6, 0, 2e6]
    },
    {
      name: 'flattened body with a tilted axis',
      radii: SATURN,
      orientation: getTiltedOrientation(),
      camera: [1.2e8, -1.8e8, 6e7],
      target: [0, 0, 0]
    },
    {
      name: 'horizon from 400 km',
      radii: EARTH,
      orientation: IDENTITY,
      camera: [0, -6778136.6, 0],
      target: [2.2e6, -6.1e6, 0]
    }
  ])('the outline agrees with the exact calculation: $name', async ({
    radii,
    orientation,
    camera,
    target
  }) => {
    const {view, viewState} = getScene({
      radii,
      camera: camera as NumberArray3,
      target: target as NumberArray3
    });
    const layer = new CelestialBodyLayer({
      id: 'body',
      position: [0, 0, 0],
      radii,
      orientation,
      color: [255, 0, 0]
    });
    const image = await render({type, width, height, view, viewState, layers: [layer]});
    const viewport = view.makeViewport({width, height, viewState})!;
    const exact = getExactCoverage(viewport, {position: [0, 0, 0], radii, orientation});
    let largest = 0;
    let covered = 0;
    for (let i = 0; i < exact.length; i++) {
      const coverage = image.data[i * 4 + 3] / 255;
      largest = Math.max(largest, Math.abs(coverage - exact[i]));
      covered += coverage;
    }
    expect(covered).toBeGreaterThan(5000);
    expect(covered).toBeLessThan(width * height - 5000);
    // The design permits 0.5. The measured value is 0.11 on both device types.
    expect(largest).toBeLessThanOrEqual(0.2);
    // A pixel that is at least three pixels from the edge has the layer color.
    const inside =
      exact.findIndex((_, i) =>
        [0, -3, 3, -3 * width, 3 * width].every(offset => exact[i + offset] === 1)
      ) * 4;
    expect([...image.data.subarray(inside, inside + 4)]).toEqual([255, 0, 0, 255]);
  });

  test('the outline of a far body agrees with the exact calculation in a scene around the Sun', async () => {
    const fovy = 1;
    const earth: NumberArray3 = [1.2e11, -0.9e11, 0];
    const position: NumberArray3 = [
      earth[0] + 0.6 * MOON_DISTANCE,
      earth[1],
      earth[2] + 0.8 * MOON_DISTANCE
    ];
    const viewState = getOrbitCamera({camera: earth, target: position, height, fovy});
    const bodies = [{position, radii: MOON}];
    const view = new OrbitView({fovy, ...getClipDistances({viewState, height, fovy, bodies})});
    const layer = new CelestialBodyLayer({id: 'moon', position, radii: MOON});
    const image = await render({type, width, height, view, viewState, layers: [layer]});
    const exact = getExactCoverage(view.makeViewport({width, height, viewState})!, bodies[0]);
    const largest = exact.reduce(
      (value, coverage, i) => Math.max(value, Math.abs(coverage - image.data[i * 4 + 3] / 255)),
      0
    );
    expect(exact.filter(coverage => coverage === 1).length).toBeGreaterThan(15000);
    expect(largest).toBeLessThanOrEqual(0.2);
  });

  /** 60 bodies with a radius in pixels. Their centers have different positions in their pixels. */
  const drawSmallBodies = async (
    radius: number,
    props: Partial<CelestialBodyLayerProps> = {},
    polarRadius = radius
  ) => {
    const fovy = 2;
    const viewState = getOrbitCamera({camera: [0, -1e9, 0], target: [0, 0, 0], height, fovy});
    const pixel = (2e9 * Math.tan(Math.PI / 180)) / height;
    const radii = {equatorialRadius: radius * pixel, polarRadius: polarRadius * pixel};
    const bodies = Array.from({length: 60}, (_, i) => ({
      radii,
      position: [
        ((i % 10) * 36 - 162 + ((i * 0.618) % 1)) * pixel,
        0,
        (Math.floor(i / 10) * 40 - 100 + ((i * 0.414) % 1)) * pixel
      ] as NumberArray3
    }));
    const view = new OrbitView({fovy, ...getClipDistances({viewState, height, fovy, bodies})});
    const layers = bodies.map(
      (body, i) => new CelestialBodyLayer({id: `body-${i}`, ...body, ...props})
    );
    const {data} = await render({type, width, height, view, viewState, layers});
    let [alpha, red] = [0, 0];
    let [darkest, lightest] = [255, 0];
    const areas = bodies.map(() => 0);
    const centers = bodies.map(({position}) => [
      width / 2 + position[0] / pixel,
      height / 2 - position[2] / pixel
    ]);
    for (let i = 0; i < data.length; i += 4) {
      alpha += data[i + 3] / 255;
      if (data[i + 3] > 0) {
        const [x, y] = [((i / 4) % width) + 0.5, Math.floor(i / 4 / width) + 0.5];
        areas[centers.findIndex(([left, top]) => Math.hypot(x - left, y - top) < 15)] +=
          data[i + 3] / 255;
      }
      red += (data[i] * data[i + 3]) / 255 ** 2;
      // The color of a pixel with a small alpha value is not accurate.
      if (data[i + 3] > 64) {
        darkest = Math.min(darkest, data[i]);
        lightest = Math.max(lightest, data[i]);
      }
    }
    return {area: alpha / bodies.length, areas, brightness: red / alpha, darkest, lightest};
  };

  test.each([
    0.15, 0.3, 0.5, 1, 2, 4
  ])('a body with a radius of %f pixels has the correct total coverage', async radius => {
    const {area} = await drawSmallBodies(radius);
    expect(Math.abs(area / (Math.PI * radius * radius) - 1)).toBeLessThan(0.02);
  });

  // A sphere near the edge of a wide view also shows as an ellipse.
  test.each([
    [0.4, 0.2],
    [0.8, 0.4],
    [0.3, 0.6],
    [2, 0.3],
    [2, 1]
  ])('an ellipse with radii of %f and %f pixels has the correct total coverage', async (a, b) => {
    const {area, areas} = await drawSmallBodies(a, {}, b);
    expect(Math.abs(area / (Math.PI * a * b) - 1)).toBeLessThan(0.03);
    // The area also depends on the place of the body in its pixel. A calculation gives 0.83 to 1.12
    // for these ellipses, and 0.93 to 1.12 for a circle.
    expect(Math.min(...areas) / (Math.PI * a * b)).toBeGreaterThan(0.8);
    expect(Math.max(...areas) / (Math.PI * a * b)).toBeLessThan(1.15);
  });

  test.each([
    {place: 'the center of a pixel', offset: 0.5},
    {place: 'the corner of four pixels', offset: 0}
  ])('a body smaller than a pixel is visible at $place', async ({offset}) => {
    const fovy = 2;
    const radius = 0.3;
    const pixel = (2e9 * Math.tan(Math.PI / 180)) / height;
    const viewState = getOrbitCamera({camera: [0, -1e9, 0], target: [0, 0, 0], height, fovy});
    const body = {
      position: [offset * pixel, 0, offset * pixel] as NumberArray3,
      radii: {equatorialRadius: radius * pixel, polarRadius: radius * pixel}
    };
    const clipDistances = getClipDistances({viewState, height, fovy, bodies: [body]});
    const view = new OrbitView({fovy, ...clipDistances});
    const layers = [new CelestialBodyLayer({id: 'body', ...body})];
    const {data} = await render({type, width, height, view, viewState, layers});
    const area = data.reduce((sum, value, i) => (i % 4 === 3 ? sum + value / 255 : sum), 0);
    expect(Math.abs(area / (Math.PI * radius * radius) - 1)).toBeLessThan(0.15);
  });

  test('the light of a small body is approximate, and depends on the direction of the Sun', async () => {
    const getBrightness = async (y: number) =>
      (await drawSmallBodies(0.4, {light: {position: [0, y, 0], radius: 7e8}})).brightness;
    // The mean light of a full disc is 2/3, which is 0.83 in sRGB. The light of the middle is 1.
    const fullBrightness = await getBrightness(-1.5e11);
    expect(fullBrightness).toBeGreaterThan(0.83);
    expect(fullBrightness).toBeLessThan(0.95);
    expect(await getBrightness(1.5e11)).toBeLessThan(0.05);
  });

  test('a small body shows the mean color of its image, not the color of one point', async () => {
    const image = new ImageData(2048, 1024);
    for (let i = 0; i < 2048 * 1024; i++) {
      const isWhite = ((i % 2048) + Math.floor(i / 2048)) % 2;
      image.data.set(isWhite ? [255, 255, 255, 255] : [0, 0, 0, 255], i * 4);
    }
    const {darkest, lightest} = await drawSmallBodies(0.4, {image});
    expect(darkest).toBeGreaterThan(118);
    expect(lightest).toBeLessThan(138);
  });

  test('the opacity is that of the other deck.gl layers', async () => {
    const {view, viewState} = getScene({radii: EARTH, camera: [0, -2.5e7, 0]});
    const layer = new CelestialBodyLayer({
      id: 'body',
      position: [0, 0, 0],
      radii: EARTH,
      opacity: 0.5
    });
    const image = await render({type, width, height, view, viewState, layers: [layer]});
    const alpha = image.data[((height / 2) * width + width / 2) * 4 + 3];
    expect(Math.abs(alpha - 255 * 0.5 ** (1 / 2.2))).toBeLessThanOrEqual(1);
  });

  test.each([
    ['far to near', false],
    ['near to far', true]
  ])('the limb of a near body cuts a far body, layers from %s', async (_, isReversed) => {
    const fovy = 2;
    const camera: NumberArray3 = [0, 0, EARTH.equatorialRadius + 4e5];
    // The direction of the limb of a sphere with the polar radius, which the camera sees below it.
    const limb = Math.asin(EARTH.equatorialRadius / camera[2]);
    const toPoint = (distance: number): NumberArray3 => [
      distance * Math.sin(limb),
      0,
      camera[2] - distance * Math.cos(limb)
    ];
    const viewState = getOrbitCamera({camera, target: toPoint(2.3e6), height, fovy});
    const near = {position: [0, 0, 0] as NumberArray3, radii: EARTH};
    const far = {position: toPoint(MOON_DISTANCE), radii: MOON};
    const view = new OrbitView({
      fovy,
      ...getClipDistances({viewState, height, fovy, bodies: [near, far]})
    });
    const layers = [
      new CelestialBodyLayer({id: 'far', ...far, color: [255, 0, 0]}),
      new CelestialBodyLayer({id: 'near', ...near, color: [0, 255, 0]})
    ];
    if (isReversed) layers.reverse();
    const image = await render({type, width, height, view, viewState, layers});

    const viewport = view.makeViewport({width, height, viewState})!;
    const [nearPart, farPart] = [near, far].map(body => getExactCoverage(viewport, body));
    const counts: Record<string, number> = {};
    for (let y = 2; y < height - 2; y++) {
      for (let x = 2; x < width - 2; x++) {
        const i = y * width + x;
        const getContent = (k: number) =>
          nearPart[k] === 1
            ? '0,255,0,255'
            : nearPart[k] > 0
              ? 'edge'
              : farPart[k] === 1
                ? '255,0,0,255'
                : farPart[k] > 0
                  ? 'edge'
                  : '0,0,0,0';
        const content = getContent(i);
        if (
          content === 'edge' ||
          [-2, 2, -2 * width, 2 * width].some(offset => getContent(i + offset) !== content)
        )
          continue;
        counts[content] = (counts[content] ?? 0) + 1;
        const pixel = String(image.data.subarray(i * 4, i * 4 + 4));
        if (pixel !== content) throw new Error(`Pixel ${x}, ${y} is ${pixel}, not ${content}`);
      }
    }
    expect(Object.keys(counts).sort()).toEqual(['0,0,0,0', '0,255,0,255', '255,0,0,255']);
    expect(Math.min(...Object.values(counts))).toBeGreaterThan(1000);
  });

  test('a camera just above the surface sees the body', async () => {
    const {view, viewState} = getScene({
      radii: EARTH,
      camera: [0, -(EARTH.equatorialRadius + 0.25), 0]
    });
    const layer = new CelestialBodyLayer({id: 'body', position: [0, 0, 0], radii: EARTH});
    const image = await render({type, width, height, view, viewState, layers: [layer]});
    expect(image.data.filter((alpha, i) => i % 4 === 3 && alpha < 255)).toHaveLength(0);
  });

  test('a camera inside the body sees nothing', async () => {
    const {view, viewState} = getScene({radii: EARTH, camera: [0, -3e6, 0]});
    const layer = new CelestialBodyLayer({id: 'body', position: [0, 0, 0], radii: EARTH});
    expect(isEmpty(await render({type, width, height, view, viewState, layers: [layer]}))).toBe(
      true
    );
  });

  test.each([
    {name: 'between near and far', near: 0.5, far: 5, isVisible: true},
    {name: 'behind far', near: 0.1, far: 0.5, isVisible: false},
    {name: 'before near', near: 1.5, far: 5, isVisible: false}
  ])('a body $name: visible $isVisible', async ({near, far, isVisible}) => {
    const viewState = getOrbitCamera({camera: [0, -2.5e7, 0], target: [0, 0, 0], height});
    const view = new OrbitView({near, far});
    const layers = [new CelestialBodyLayer({id: 'body', position: [0, 0, 0], radii: EARTH})];
    const image = await render({type, width, height, view, viewState, layers});
    expect(isEmpty(image)).toBe(!isVisible);
  });

  test.each([
    {name: 'an orthographic', view: new OrbitView({orthographic: true})},
    {name: 'a Cartesian first-person', view: new FirstPersonView() as unknown as OrbitView}
  ])('$name view draws nothing and warns once', async ({view}) => {
    const warn = vi.spyOn(log, 'warn');
    const camera = [0, -2.5e7, 0] as NumberArray3;
    const viewState = {
      ...getOrbitCamera({camera, target: [0, 0, 0], height}),
      position: camera,
      bearing: 0,
      pitch: 0
    };
    const layers = [new CelestialBodyLayer({id: 'body', position: [0, 0, 0], radii: EARTH})];
    const image = await render({type, width, height, view, viewState, layers});
    expect(isEmpty(image)).toBe(true);
    const warnings = warn.mock.calls.filter(([message]) => /OrbitView/.test(String(message)));
    expect(warnings).toHaveLength(1);
  });
});
