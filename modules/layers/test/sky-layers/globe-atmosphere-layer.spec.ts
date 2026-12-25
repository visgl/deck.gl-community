// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {GlobeViewport, WebMercatorViewport} from '@deck.gl/core';
import {expect, test} from 'vitest';
import {
  createSkyObserver,
  getSunPosition,
  getSkyDirection,
  skyDirectionToGlobe
} from '@math.gl/earth/sun';
import {
  SkyLayer,
  AtmosphereLayer,
  GlobeAtmosphereLayer,
  getGlobeAtmosphereStrength
} from '../../src/sky-layers/index';

test('globe atmosphere night is strong from space and gone near the ground', () => {
  const at = (altitude: number) => getGlobeAtmosphereStrength(altitude, {});
  expect(at(20_000_000)).toEqual({night: 0.85, limb: 1});
  expect(at(12_000_000).night).toBeCloseTo(0.85, 6);
  expect(at(5_000_000).night).toBeGreaterThan(0);
  expect(at(5_000_000).night).toBeLessThan(0.85);
  expect(at(1_500_000).night).toBe(0);
  expect(at(1_500_000).limb).toBe(1);
  expect(at(500_000).limb).toBeGreaterThan(0);
  expect(at(120_000)).toEqual({night: 0, limb: 0});
  expect(at(100)).toEqual({night: 0, limb: 0});
});

test('globe atmosphere fades are configurable', () => {
  expect(getGlobeAtmosphereStrength(100, {nightFade: [0, 0]}).night).toBe(0.85);
  expect(getGlobeAtmosphereStrength(2e7, {nightDarkness: 0}).night).toBe(0);
  expect(getGlobeAtmosphereStrength(2e7, {nightDarkness: 4}).night).toBe(1);
  expect(getGlobeAtmosphereStrength(2e7, {intensity: 2}).limb).toBe(2);
  expect(getGlobeAtmosphereStrength(5e5, {limbFade: [0, 1e5]}).limb).toBe(1);
});

test('the limb fade starts no lower than a tall shell, so it does not cut off at the boundary', () => {
  for (const height of [400_000, 1_000_000]) {
    // The camera enters the shell at `height`, where the shader turns the limb off.
    expect(getGlobeAtmosphereStrength(height, {height}).limb, `height ${height}`).toBe(0);
    expect(getGlobeAtmosphereStrength(height + 830_000, {height}).limb).toBe(1);
    const middle = getGlobeAtmosphereStrength(height + 415_000, {height}).limb;
    expect(middle).toBeGreaterThan(0);
    expect(middle).toBeLessThan(1);
  }
  // The default 32 km shell keeps the documented fade.
  expect(getGlobeAtmosphereStrength(120_000, {height: 32_000}).limb).toBe(0);
  expect(getGlobeAtmosphereStrength(950_000, {height: 32_000}).limb).toBe(1);
});

test('SkyLayer selects a globe atmosphere lit by the real sun, drawn last', () => {
  const timestamp = Date.UTC(2026, 9, 4, 13);
  const layer = new SkyLayer({id: 'sky', timestamp});
  layer.context = {
    viewport: new GlobeViewport({width: 800, height: 600, longitude: 20, latitude: 20, zoom: 0})
  } as any;
  const children = layer.renderLayers().filter(Boolean);
  const atmosphere = children.at(-1)!;
  expect(atmosphere).toBeInstanceOf(GlobeAtmosphereLayer);
  expect((atmosphere as GlobeAtmosphereLayer).props.haloHeight).toBe(100_000);
  expect(children.some(child => child instanceof AtmosphereLayer)).toBe(false);

  const observer = createSkyObserver({longitude: 20, latitude: 20});
  const sun = getSunPosition(timestamp, observer.latitude, observer.longitude);
  const expected = skyDirectionToGlobe(getSkyDirection(sun.altitude, sun.azimuth), observer);
  const direction = (atmosphere as GlobeAtmosphereLayer).props.sunDirection!;
  for (let component = 0; component < 3; component++) {
    expect(direction[component]).toBeCloseTo(expected[component], 6);
  }
});

test('SkyLayer atmosphere options reach the globe layer and can be turned off', () => {
  const viewport = new GlobeViewport({width: 800, height: 600, zoom: 0});
  const tuned = new SkyLayer({
    id: 'sky',
    atmosphere: {nightDarkness: 0.5, nightFade: [0, 0], haloHeight: 1.6e6}
  });
  tuned.context = {viewport} as any;
  const globe = tuned
    .renderLayers()
    .find((child): child is GlobeAtmosphereLayer => child instanceof GlobeAtmosphereLayer)!;
  expect(globe.props.nightDarkness).toBe(0.5);
  expect(globe.props.nightFade).toEqual([0, 0]);
  expect(globe.props.haloHeight).toBe(1.6e6);
  expect(globe.props.height, 'the halo does not move the shell').toBe(32000);

  const lit = new SkyLayer({id: 'sky', atmosphere: {sunDirection: [1, 0, 0], haloHeight: 0}});
  lit.context = {viewport} as any;
  const litGlobe = lit
    .renderLayers()
    .find((child): child is GlobeAtmosphereLayer => child instanceof GlobeAtmosphereLayer)!;
  expect(litGlobe.props.haloHeight, 'the halo can be disabled independently').toBe(0);
  expect(litGlobe.props.sunDirection, 'an explicit sun overrides the computed one').toEqual([
    1, 0, 0
  ]);

  const disabled = new SkyLayer({id: 'sky', atmosphere: false});
  disabled.context = {viewport} as any;
  expect(disabled.renderLayers().some(child => child instanceof GlobeAtmosphereLayer)).toBe(false);

  const off = new SkyLayer({id: 'sky', atmosphere: {enabled: 0}});
  off.context = {viewport} as any;
  expect(
    off.renderLayers().some(child => child instanceof GlobeAtmosphereLayer),
    '`enabled: 0` turns the globe atmosphere off'
  ).toBe(false);

  const map = new SkyLayer({id: 'sky'});
  map.context = {
    viewport: new WebMercatorViewport({width: 800, height: 600, zoom: 12, pitch: 60})
  } as any;
  const mapChildren = map.renderLayers();
  expect(mapChildren.some(child => child instanceof AtmosphereLayer)).toBe(true);
  expect(mapChildren.some(child => child instanceof GlobeAtmosphereLayer)).toBe(false);
});
