// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {log, OrbitView} from '@deck.gl/core';
import {Matrix4, type NumberArray3} from '@math.gl/core/matrix';
import {afterEach, describe, expect, test, vi} from 'vitest';
import {
  CelestialBodyLayer,
  getClipDistances,
  type BodyRadii,
  type CelestialBodyLayerProps
} from '@deck.gl-community/layers/space-layers/celestial-body-layer';
import {DEVICE_TYPES, render, skipWithoutAdapter} from './render';
import {EARTH, getExactLight, getOrbitCamera, MOON} from './scene';

const width = 400;
const height = 300;
const SUN_RADIUS = 695700e3;
const AU = 149597870700;
const SATURN = {equatorialRadius: 60268000, polarRadius: 54364000};
const IO = {equatorialRadius: 1829400, polarRadius: 1815700};
const COLOR: [number, number, number] = [255, 180, 90];

/** The scene center is not the body, so that the test also checks the subtraction in float64. */
const POSITION: NumberArray3 = [1.2e11, -0.9e11, 2e10];
/** Direction of the Sun, and two directions that are perpendicular to it. */
const SUN: NumberArray3 = [0.6, -0.64, 0.48];
const SIDE: NumberArray3 = [0.8, 0.48, -0.36];
const TOP: NumberArray3 = [0, 0.6, 0.8];

const m = new Matrix4().rotateZ(0.7).rotateX(0.873).rotateZ(1.9);
const orientation = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];

/** A vector with components along the Sun direction, to the side and to the top. */
const getVector = (sun: number, side: number, top: number) =>
  SUN.map((value, i) => value * sun + SIDE[i] * side + TOP[i] * top) as NumberArray3;
const add = (a: NumberArray3, b: NumberArray3) => a.map((value, i) => value + b[i]) as NumberArray3;

type Case = {
  name: string;
  radii: BodyRadii;
  sunDistance: number;
  casters: {position: NumberArray3; radius: number}[];
  /** Camera relative to the body, in radii: toward the Sun, side, top. */
  camera: [number, number, number];
  fovy?: number;
  ambient?: number;
  /** The picture must contain points with less light and with more light than these values. */
  darkest: number;
  brightest: number;
};

const CASES: Case[] = [
  {
    name: 'total solar eclipse',
    radii: EARTH,
    sunDistance: AU,
    casters: [{position: getVector(3.6e8, 1.5e6, 1e6), radius: 1737400}],
    camera: [3, 1, 0.5],
    darkest: 0,
    brightest: 0.8
  },
  {
    name: 'annular solar eclipse',
    radii: EARTH,
    sunDistance: AU,
    casters: [{position: getVector(4.05e8, -1.5e6, 1e6), radius: 1737400}],
    camera: [3, -1, 0.5],
    darkest: 0.2,
    brightest: 0.8
  },
  {
    name: 'partial lunar eclipse',
    radii: MOON,
    sunDistance: AU,
    casters: [{position: getVector(3.8e8, 5e6, 2.5e6), radius: 6459000}],
    camera: [4, 0.2, 0.1],
    darkest: 0,
    brightest: 0.3
  },
  {
    name: 'partial lunar eclipse from the distance of the Earth',
    radii: MOON,
    sunDistance: AU,
    casters: [{position: getVector(3.8e8, 5e6, 2.5e6), radius: 6459000}],
    camera: [218, 1, 0.5],
    fovy: 0.8,
    darkest: 0,
    brightest: 0.3
  },
  {
    name: 'edge of the shadow of Jupiter on Io',
    radii: IO,
    sunDistance: 5.2 * AU,
    casters: [{position: getVector(4.2e8, 6.99e7, 0), radius: 69911000}],
    camera: [4, 0.2, 0.1],
    darkest: 0,
    brightest: 0.8
  },
  {
    name: 'flattened body with a terminator',
    radii: SATURN,
    sunDistance: 9.5 * AU,
    casters: [],
    camera: [1.5, 3, 1],
    darkest: 0,
    brightest: 0.8
  },
  {
    name: 'two casters with ambient light',
    radii: EARTH,
    sunDistance: AU,
    casters: [
      {position: getVector(3.6e8, 2.5e6, 0), radius: 1737400},
      {position: getVector(3.9e8, -2.5e6, 1e6), radius: 1737400}
    ],
    camera: [3, 1, 0.5],
    ambient: 0.1,
    darkest: 0,
    brightest: 0.8
  }
];

function getScene({radii, camera, sunDistance, casters, fovy = 50, ambient}: Case) {
  const [sun, side, top] = camera.map(value => value * radii.equatorialRadius);
  const viewState = getOrbitCamera({
    camera: add(POSITION, getVector(sun, side, top)),
    target: POSITION,
    height,
    fovy
  });
  const bodies = [{position: POSITION, radii}];
  const view = new OrbitView({fovy, ...getClipDistances({viewState, height, fovy, bodies})});
  const props: CelestialBodyLayerProps = {
    id: 'body',
    position: POSITION,
    radii,
    orientation,
    color: COLOR,
    light: {position: add(POSITION, getVector(sunDistance, 0, 0)), radius: SUN_RADIUS, ambient},
    casters
  };
  return {view, viewState, props};
}

/** The largest difference of two images, 0 to 255. A text difference of two images is very slow. */
const getDifference = (a: ImageData, b: ImageData) =>
  a.data.reduce((largest, value, i) => Math.max(largest, Math.abs(value - b.data[i])), 0);

afterEach(() => vi.restoreAllMocks());

describe.each(DEVICE_TYPES)('light of CelestialBodyLayer on %s', type => {
  skipWithoutAdapter(type);

  test.each(CASES)('agrees with the calculation in float64: $name', async options => {
    const {view, viewState, props} = getScene(options);
    const layers = [new CelestialBodyLayer(props)];
    const image = await render({type, width, height, view, viewState, layers});
    const exact = getExactLight(view.makeViewport({width, height, viewState})!, {
      ...options,
      position: POSITION,
      orientation,
      light: props.light!
    });

    const ambient = options.ambient ?? 0;
    let largest = 0;
    let count = 0;
    let [darkest, brightest] = [1, 0];
    exact.forEach((light, i) => {
      // Only pixels that are two pixels from the edge of the body.
      if ([0, -2, 2, -2 * width, 2 * width].some(offset => !(exact[i + offset]! >= 0))) return;
      count++;
      darkest = Math.min(darkest, light);
      brightest = Math.max(brightest, light);
      const factor = (ambient + (1 - ambient) * light) ** (1 / 2.2);
      COLOR.forEach((value, channel) => {
        largest = Math.max(largest, Math.abs(image.data[i * 4 + channel] - value * factor));
      });
      expect(image.data[i * 4 + 3]).toBe(255);
    });
    expect(count).toBeGreaterThan(8000);
    expect(darkest).toBeLessThanOrEqual(options.darkest);
    expect(brightest).toBeGreaterThan(options.brightest);
    // The measured value is 0.52 on both device types. 0.5 is the rounding to 8 bits.
    expect(largest).toBeLessThanOrEqual(1);
  });

  test('a caster behind the body, or behind the Sun, has no effect', async () => {
    const {view, viewState, props} = getScene(CASES[0]);
    const draw = async (casters: CelestialBodyLayerProps['casters']) => {
      const layers = [new CelestialBodyLayer({...props, casters})];
      return render({type, width, height, view, viewState, layers});
    };
    const without = await draw(null);
    const behindBody = await draw([{position: getVector(-3.8e8, 0, 0), radius: 1737400}]);
    expect(getDifference(behindBody, without)).toBe(0);
    const behindSun = await draw([{position: getVector(1.5 * AU, 0, 0), radius: 7e8}]);
    expect(getDifference(behindSun, without)).toBe(0);
  });

  test('warns once when there are more than four casters, and uses the first four', async () => {
    const warn = vi.spyOn(log, 'warn');
    const {view, viewState, props} = getScene(CASES[0]);
    const none = {position: getVector(3.6e8, 5e7, 0), radius: 1737400};
    const [moon] = CASES[0].casters;
    const draw = async (casters: CelestialBodyLayerProps['casters']) => {
      const layers = [new CelestialBodyLayer({...props, casters})];
      return render({type, width, height, view, viewState, layers});
    };
    const fourth = await draw([none, none, none, moon]);
    expect(warn.mock.calls.filter(([message]) => /casters/.test(String(message)))).toHaveLength(0);
    const fifth = await draw([none, none, none, none, moon]);
    expect(warn.mock.calls.filter(([message]) => /casters/.test(String(message)))).toHaveLength(1);
    expect(getDifference(fourth, await draw([moon]))).toBe(0);
    expect(getDifference(fifth, await draw(null))).toBe(0);
    expect(getDifference(fourth, fifth)).toBeGreaterThan(100);
  });
});
