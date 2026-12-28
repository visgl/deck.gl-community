// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {OrbitView, type OrbitViewState} from '@deck.gl/core';
import type {NumberArray3} from '@math.gl/core/matrix';
import {getBodyRadii, getSunVisibleFraction} from '@math.gl/earth/celestial';
import {AstroTime} from 'astronomy-engine';
import {describe, expect, test} from 'vitest';
import {
  BODY_IDS,
  createOrbitPath,
  EVENTS,
  FOVY,
  getBodies,
  getEventCamera,
  getMarkers,
  getStartCamera,
  getZoomLimits,
  NEAR_POINT_COUNT,
  sortBodiesByDistance,
  type SceneBody
} from './scene';
import {getOrientation, getPosition, getShadowCaster, type BodyId} from './positions';

const time = new AstroTime(new Date('2026-12-27T12:00:00Z'));
const size = {width: 1280, height: 800};

const subtract = (a: readonly number[], b: readonly number[]) => a.map((value, i) => value - b[i]);
const dot = (a: readonly number[], b: readonly number[]) =>
  a.reduce((sum, value, i) => sum + value * b[i], 0);
const getAngle = (a: readonly number[], b: readonly number[]) =>
  (Math.acos(dot(a, b) / Math.hypot(...a) / Math.hypot(...b)) * 180) / Math.PI;
const getBody = (bodies: SceneBody[], id: BodyId) => bodies.find(body => body.id === id)!;
const getViewport = (viewState: OrbitViewState, {width, height} = size) =>
  new OrbitView({orbitAxis: 'Z', fovy: FOVY}).makeViewport({width, height, viewState})!;

describe('positions', () => {
  test('the distances are those of the real bodies', () => {
    expect(Math.hypot(...getPosition('earth', 'sun', time)) / 1.496e11).toBeCloseTo(0.983, 2);
    const distance = Math.hypot(...getPosition('moon', 'earth', time));
    expect(distance).toBeGreaterThan(3.56e8);
    expect(distance).toBeLessThan(4.07e8);
  });

  test('the horizontal plane is that of the orbit of the Earth', () => {
    const position = getPosition('earth', 'sun', time);
    expect(Math.abs(position[2])).toBeLessThan(1e-4 * Math.hypot(...position));
  });

  test('the orientation of the Earth has the correct tilt, season and time of day', () => {
    const solstice = new AstroTime(new Date('2026-06-21T12:00:00Z'));
    const matrix = getOrientation('earth', solstice);
    const [greenwich, , pole] = [0, 3, 6].map(start => matrix.slice(start, start + 3));
    const sun = getPosition('sun', 'earth', solstice);
    expect(getAngle(pole, [0, 0, 1])).toBeCloseTo(23.44, 1);
    // The Sun is above the Tropic of Cancer, and near the meridian of Greenwich at 12:00 UTC.
    expect(getAngle(pole, sun)).toBeCloseTo(90 - 23.44, 1);
    expect(getAngle(greenwich, sun)).toBeCloseTo(23.44, 0);
  });

  test('the shadow caster is behind its geometric position by the light time', () => {
    const caster = getShadowCaster('moon', 'earth', time);
    const offset = Math.hypot(...subtract(caster.position, getPosition('moon', 'earth', time)));
    expect(offset).toBeGreaterThan(33e3);
    expect(offset).toBeLessThan(43e3);
    expect(caster.radius).toBeCloseTo(1737400, -3);
    expect(getShadowCaster('earth', 'moon', time).radius).toBeCloseTo(6371e3 + 88e3, -3);
  });
});

describe('getBodies', () => {
  test.each(BODY_IDS)('puts %s at the center and keeps the distances', target => {
    const bodies = getBodies({time, target});
    expect(bodies.map(body => body.id).sort()).toEqual([...BODY_IDS].sort());
    expect(getBody(bodies, target).position).toEqual([0, 0, 0]);
    const offset = subtract(getBody(bodies, 'moon').position, getBody(bodies, 'earth').position);
    const expected = getPosition('moon', 'earth', time);
    offset.forEach((value, i) => expect(Math.abs(value - expected[i])).toBeLessThan(1e-3));
  });

  test('gives light to the Earth and the Moon, but not to the Sun', () => {
    const bodies = getBodies({time, target: 'moon'});
    const sun = getBody(bodies, 'sun');
    expect(sun.light).toBeNull();
    expect(getBody(bodies, 'earth').light!.position).toEqual(sun.position);
    expect(getBody(bodies, 'moon').light!.position).toEqual(sun.position);
    expect(getBody(bodies, 'earth').casters).toHaveLength(1);
    expect(getBody(bodies, 'moon').casters).toHaveLength(1);
  });
});

describe('createOrbitPath', () => {
  const options = {body: 'earth', center: 'sun', period: 365.25636, count: 180} as const;
  const getEarth = (days: number) => getPosition('earth', 'sun', time.AddDays(days));

  test('ends exactly at the body, and starts one period before', () => {
    const path = createOrbitPath(options)(time);
    expect(path).toHaveLength((options.count + NEAR_POINT_COUNT + 1) * 3);
    expect([...path.slice(-3)]).toEqual(getEarth(0));
    // The first point is on the time grid, at most one step after the start of the period.
    const step = options.period / options.count;
    const speed = 30.3e3 * 86400;
    expect(Math.hypot(...subtract([...path.slice(0, 3)], getEarth(-options.period)))).toBeLessThan(
      speed * step
    );
  });

  test('the points between are on the orbit', () => {
    const path = createOrbitPath(options)(time);
    for (let i = 0; i < path.length; i += 3) {
      const distance = Math.hypot(...path.subarray(i, i + 3));
      expect(distance).toBeGreaterThan(1.47e11);
      expect(distance).toBeLessThan(1.522e11);
    }
  });

  test('the segments become short near the body', () => {
    const path = createOrbitPath(options)(time);
    const lengths = Array.from({length: path.length / 3 - 1}, (_, i) =>
      Math.hypot(
        ...subtract([...path.slice(i * 3, i * 3 + 3)], [...path.slice(i * 3 + 3, i * 3 + 6)])
      )
    );
    expect(lengths.at(-1)).toBeGreaterThan(0);
    // The Earth is larger than the last segment. The other segments of the orbit are 5e9 m long.
    expect(lengths.at(-1)).toBeLessThan(6.378e6);
    for (let i = options.count; i < lengths.length; i++) {
      expect(lengths[i]).toBeLessThan(lengths[i - 1] * 1.01);
    }
  });

  test('the points that it keeps do not change the result', () => {
    const getPath = createOrbitPath(options);
    for (const days of [0, 0.3, 40, 2000, -3000, 1.7]) {
      const other = time.AddDays(days);
      expect(getPath(other)).toEqual(createOrbitPath(options)(other));
    }
  });
});

describe('cameras', () => {
  const sizes = [size, {width: 375, height: 420}, {width: 375, height: 667}];

  test.each(['earth', 'moon'] as const)('the start camera shows the day side of %s', target => {
    const bodies = getBodies({time, target});
    const {cameraPosition} = getViewport(getStartCamera(target, bodies, size));
    expect(getAngle(cameraPosition, getBody(bodies, 'sun').position)).toBeLessThan(45);
  });

  test.each(sizes)('the start cameras show the full target at $width x $height', viewSize => {
    for (const target of BODY_IDS) {
      const bodies = getBodies({time, target});
      const viewport = getViewport(getStartCamera(target, bodies, viewSize), viewSize);
      const points =
        target === 'sun'
          ? createOrbitPath({body: 'earth', center: 'sun', period: 365.25636, count: 90})(time)
          : null;
      const marker = getMarkers(viewport, bodies).find(({id}) => id === target)!;
      expect(marker.x).toBeCloseTo(viewSize.width / 2, 3);
      expect(marker.y).toBeCloseTo(viewSize.height / 2, 3);
      expect(marker.radius).toBeLessThan(Math.min(viewSize.width, viewSize.height) / 2);
      for (let i = 0; points && i < points.length; i += 3) {
        const [x, y] = viewport.project([...points.subarray(i, i + 3)]);
        expect(x).toBeGreaterThan(0);
        expect(x).toBeLessThan(viewSize.width);
        expect(y).toBeGreaterThan(0);
        expect(y).toBeLessThan(viewSize.height);
      }
    }
  });

  test.each(BODY_IDS)('the zoom limits keep the camera outside of %s', target => {
    const {minZoom, maxZoom} = getZoomLimits(target, size.height);
    const getDistance = (zoom: number) =>
      Math.hypot(...getViewport({target: [0, 0, 0], zoom}).cameraPosition);
    const radius = getBodyRadii(target).equatorialRadius;
    expect(getDistance(maxZoom)).toBeGreaterThan(radius * 1.05);
    expect(getDistance(maxZoom)).toBeLessThan(radius * 1.5);
    expect(getDistance(minZoom)).toBeGreaterThan(5e11);
    const {zoom} = getStartCamera(target, getBodies({time, target}), {width: 375, height: 667});
    expect(zoom).toBeGreaterThan(getZoomLimits(target, 667).minZoom);
    expect(zoom).toBeLessThan(getZoomLimits(target, 667).maxZoom);
  });
});

describe('events', () => {
  /** The part of the Sun that is visible at the points of a body that the camera sees. */
  function getVisibleParts(id: string, smallestCosine = 0.5) {
    const event = EVENTS.find(item => item.id === id)!;
    const eventTime = new AstroTime(new Date(event.date));
    const bodies = getBodies({time: eventTime, target: event.target});
    const camera = getViewport(getEventCamera(event, bodies, size)).cameraPosition;
    const {radii, light, casters} = getBody(bodies, event.target);
    const parts: number[] = [];
    for (let i = 0; i < 20000; i++) {
      // Equal areas on the sphere.
      const z = 1 - (2 * i + 1) / 20000;
      const angle = i * 2.399963;
      const normal: NumberArray3 = [
        Math.sqrt(1 - z * z) * Math.cos(angle),
        Math.sqrt(1 - z * z) * Math.sin(angle),
        z
      ];
      const point = normal.map(value => value * radii.polarRadius) as NumberArray3;
      // Only points that are well inside the visible disc and on the day side.
      if (
        dot(normal, subtract(camera, point)) <
        smallestCosine * Math.hypot(...subtract(camera, point))
      )
        continue;
      if (dot(normal, light!.position) < 0) continue;
      const [caster] = casters!;
      parts.push(
        getSunVisibleFraction(point, light!.position, light!.radius, {
          center: caster.position,
          radius: caster.radius
        })
      );
    }
    return parts;
  }

  test('the solar eclipse shows the shadow of the Moon in the middle of the Earth', () => {
    const parts = getVisibleParts('solar-eclipse');
    expect(Math.min(...parts)).toBeLessThan(0.05);
    // The darkest points are within 20 degrees of the middle.
    expect(Math.min(...getVisibleParts('solar-eclipse', 0.94))).toBeLessThan(0.05);
    expect(Math.max(...parts)).toBe(1);
  });

  test('the lunar eclipse shows a Moon that is partly in the shadow', () => {
    const parts = getVisibleParts('lunar-eclipse');
    // Less than the ambient light.
    const darkPart = parts.filter(part => part < 0.02).length / parts.length;
    expect(darkPart).toBeGreaterThan(0.1);
    expect(darkPart).toBeLessThan(0.5);
    // The bright part is in the penumbra. With 15% of the light, a pixel has 42% of its brightness.
    expect(parts.filter(part => part > 0.15).length / parts.length).toBeGreaterThan(0.4);
  });
});

test('sortBodiesByDistance puts the nearest body last', () => {
  const bodies = getBodies({time, target: 'earth'});
  const camera = getBody(bodies, 'moon').position.map(value => value * 1.1);
  expect(sortBodiesByDistance(bodies, camera).map(body => body.id)).toEqual([
    'sun',
    'earth',
    'moon'
  ]);
  expect(sortBodiesByDistance(bodies, [1e7, 0, 0]).map(body => body.id)).toEqual([
    'sun',
    'moon',
    'earth'
  ]);
});

describe('getMarkers', () => {
  const makeBodies = (moon: NumberArray3): SceneBody[] =>
    (['earth', 'moon'] as const).map(id => ({
      id,
      position: id === 'moon' ? moon : [0, 0, 0],
      radii: getBodyRadii(id),
      orientation: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      light: null,
      casters: null
    }));
  // The camera is at y = -1e8.
  const CAMERA_DISTANCE_UNITS = 0.5 / Math.tan((FOVY * Math.PI) / 360);
  const zoom = Math.log2(CAMERA_DISTANCE_UNITS * size.height) - Math.log2(1e8);
  const viewport = getViewport({target: [0, 0, 0], zoom, rotationX: 0, rotationOrbit: 0});
  const getMoon = (position: NumberArray3) =>
    getMarkers(viewport, makeBodies(position)).find(({id}) => id === 'moon')!;

  test('the camera of this test is where the other tests expect it', () => {
    expect(viewport.cameraPosition[1]).toBeCloseTo(-1e8, -2);
  });

  test('gives the position and the apparent radius in pixels', () => {
    const {x, y, radius, isVisible} = getMoon([2e7, 0, 0]);
    expect(isVisible).toBe(true);
    expect([x, y]).toEqual(viewport.project([2e7, 0, 0]).slice(0, 2));
    const edge = viewport.project([2e7, 0, 1737400])[1];
    expect(Math.abs(radius - Math.abs(edge - y))).toBeLessThan(0.5);
  });

  test('a body is not visible behind a nearer body or behind the camera', () => {
    expect(getMoon([0, 3e8, 0]).isVisible).toBe(false);
    expect(getMoon([3e7, 3e8, 0]).isVisible).toBe(true);
    expect(getMoon([0, -5e7, 0]).isVisible).toBe(true);
    expect(getMoon([0, -3e8, 0]).isVisible).toBe(false);
  });

  test('a body beside the view has no marker', () => {
    const metersPerPixel = 1e8 / (CAMERA_DISTANCE_UNITS * size.height);
    const getX = (pixels: number) => (size.width / 2 + pixels) * metersPerPixel;
    expect(getMoon([getX(-5), 0, 0]).isVisible).toBe(true);
    expect(getMoon([getX(5), 0, 0]).isVisible).toBe(true);
    expect(getMoon([getX(100), 0, 0]).isVisible).toBe(false);
    expect(getMoon([-getX(100), 0, 0]).isVisible).toBe(false);
    expect(getMoon([0, 0, getX(100)]).isVisible).toBe(false);
  });

  test('a small body that is too near to the marker of a larger body has no marker', () => {
    const farZoom = zoom - 12;
    const farViewport = getViewport({
      target: [0, 0, 0],
      zoom: farZoom,
      rotationX: 0,
      rotationOrbit: 0
    });
    const getVisible = (moon: NumberArray3) =>
      getMarkers(farViewport, makeBodies(moon))
        .filter(({isVisible}) => isVisible)
        .map(({id}) => id);
    const [x] = farViewport.project([1e9, 0, 0]);
    const metersPerPixel = 1e9 / (x - size.width / 2);
    expect(getVisible([8 * metersPerPixel, 0, 0])).toEqual(['earth']);
    expect(getVisible([20 * metersPerPixel, 0, 0])).toEqual(['earth', 'moon']);
    // The Moon in front of a large Earth keeps its marker.
    expect(getMoon([1e4, -5e7, 0]).isVisible).toBe(true);
  });
});
