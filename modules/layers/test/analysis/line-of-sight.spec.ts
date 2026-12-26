// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {describe, expect, it} from 'vitest';
import {getLineOfSight} from '../../src/analysis';

const RADIUS = 6371008.8;
/** Degrees of longitude for a distance in meters on the equator. */
const toDegrees = (meters: number) => (meters / RADIUS) * (180 / Math.PI);
/** A ridge on the equator, `height` meters high, from 4,900 m to 5,100 m. */
const ridge = (height: number) => (longitude: number) =>
  Math.abs(longitude - toDegrees(5000)) <= toDegrees(100) ? height : 0;

describe('getLineOfSight', () => {
  it('sees a target over flat ground and not behind a ridge', () => {
    const observer = [0, 0, 20] as const;
    const targets = [
      [toDegrees(2000), 0, 20],
      [toDegrees(10000), 0, 20],
      [toDegrees(10000), 0, 200]
    ] as const;
    const results = getLineOfSight({observer, targets, getElevation: ridge(50)});
    expect(results.map(({status}) => status)).toEqual(['visible', 'hidden', 'visible']);
    expect(results[0].distance).toBeCloseTo(2000, 3);
    const [longitude, latitude, height] = results[1].obstruction!;
    expect(longitude).toBeGreaterThanOrEqual(toDegrees(4900));
    expect(longitude).toBeLessThanOrEqual(toDegrees(4930));
    expect(latitude).toBeCloseTo(0, 9);
    expect(height).toBe(50);
    expect(results[1].clearance).toBeLessThan(-30);
    expect(results[2].obstruction).toBeNull();
  });

  it('agrees with a straight line in 3D for any direction', () => {
    const toVector = (longitude: number, latitude: number, height: number) => {
      const [lambda, phi] = [longitude, latitude].map(value => (value * Math.PI) / 180);
      const r = RADIUS + height;
      return [
        r * Math.cos(phi) * Math.cos(lambda),
        r * Math.cos(phi) * Math.sin(lambda),
        r * Math.sin(phi)
      ];
    };
    const observer = [7, 45, 1500] as const;
    for (const target of [
      [8, 45.5, 300],
      [6.2, 44, 4000],
      [7, 46, 10]
    ] as const) {
      const [{profile}] = getLineOfSight({
        observer,
        targets: [target],
        getElevation: () => 0,
        sampleDistance: 5000,
        includeProfile: true
      });
      const start = toVector(...observer);
      const end = toVector(...target);
      const segment = end.map((value, axis) => value - start[axis]);
      const length = Math.hypot(...segment);
      for (const {longitude, latitude, lineHeight} of profile!) {
        // The distance of the sample from the 3D line between the two points.
        const offset = toVector(longitude, latitude, lineHeight).map((v, axis) => v - start[axis]);
        const along = offset.reduce((sum, v, axis) => sum + (v * segment[axis]) / length, 0);
        const across = Math.sqrt(Math.max(0, Math.hypot(...offset) ** 2 - along ** 2));
        expect(across).toBeLessThan(0.1);
      }
    }
  });

  it('hides a target below the horizon, and refraction shows more', () => {
    // The horizon of two points 10 m above the sea is at 2 * sqrt(2 * R * 10 m) = 22.6 km.
    const observer = [0, 0, 10] as const;
    const targets = [22000, 23000, 27000].map(
      distance => [toDegrees(distance), 0, 10] as [number, number, number]
    );
    const test = (earthRadiusFactor?: number) =>
      getLineOfSight({observer, targets, getElevation: () => 0, earthRadiusFactor}).map(
        ({status}) => status
      );
    expect(test()).toEqual(['visible', 'hidden', 'hidden']);
    // With 4/3 of the radius, the horizon is at 26.1 km.
    expect(test(4 / 3)).toEqual(['visible', 'visible', 'hidden']);
    expect(test(Infinity)).toEqual(['visible', 'visible', 'visible']);
  });

  it('does not report a target as visible when terrain is missing', () => {
    const getElevation = (longitude: number) => (longitude > toDegrees(6000) ? null : 0);
    const observer = [0, 0, 20] as const;
    const targets = [[toDegrees(10000), 0, 20]] as const;
    const [open] = getLineOfSight({observer, targets, getElevation});
    expect(open.status).toBe('unknown');
    // A known ridge still hides the target.
    const [hidden] = getLineOfSight({
      observer,
      targets,
      getElevation: longitude => (longitude > toDegrees(6000) ? null : ridge(50)(longitude))
    });
    expect(hidden.status).toBe('hidden');
    const [noGround] = getLineOfSight({observer, targets, getElevation, heightReference: 'ground'});
    expect(noGround).toMatchObject({status: 'unknown', clearance: null, obstruction: null});
  });

  it('measures heights from the ground', () => {
    const getElevation = () => 1000;
    const targets = [[toDegrees(1000), 0, 2]] as const;
    const test = (heightReference?: 'ground') =>
      getLineOfSight({observer: [0, 0, 2], targets, getElevation, heightReference})[0].status;
    expect(test('ground')).toBe('visible');
    expect(test()).toBe('hidden');
  });

  it('gives a profile across the antimeridian from the observer to the target', () => {
    const [{profile, distance}] = getLineOfSight({
      observer: [179.99, 10, 100],
      targets: [[-179.99, 10, 50]],
      getElevation: () => 5,
      sampleDistance: 500,
      includeProfile: true
    });
    expect(distance).toBeLessThan(2300);
    expect(profile![0]).toMatchObject({longitude: 179.99, distance: 0, lineHeight: 100});
    expect(profile!.at(-1)).toMatchObject({longitude: -179.99, distance, lineHeight: 50});
    expect(profile!.every(({longitude}) => Math.abs(longitude) >= 179.98)).toBe(true);
    for (let index = 1; index < profile!.length; index++) {
      const step = profile![index].distance - profile![index - 1].distance;
      expect(step).toBeGreaterThan(0);
      expect(step).toBeLessThanOrEqual(500);
    }
  });

  it('accepts a target at the position of the observer, and rejects bad options', () => {
    const observer = [3, 4, 10] as const;
    const options = {observer, targets: [observer], getElevation: () => 0};
    expect(getLineOfSight(options)[0]).toMatchObject({
      status: 'visible',
      distance: 0,
      clearance: 10
    });
    expect(() => getLineOfSight({...options, sampleDistance: 0})).toThrow('sampleDistance');
    expect(() => getLineOfSight({...options, earthRadiusFactor: 0})).toThrow('earthRadiusFactor');
  });
});
