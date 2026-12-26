// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

/** Mean radius of the earth in meters. */
const EARTH_RADIUS = 6371008.8;
const DEGREES_TO_RADIANS = Math.PI / 180;
/** Tolerance in meters, so that rounding does not hide a point that is on the ground. */
const HEIGHT_TOLERANCE = 1e-6;

/** Longitude and latitude in degrees, and a height in meters. */
type Position = [longitude: number, latitude: number, height: number];

/** Options of {@link getLineOfSight}. */
export type LineOfSightOptions = {
  /** The point that looks: longitude, latitude and height in meters. */
  observer: Readonly<Position>;
  /** The points to test: longitude, latitude and height in meters. */
  targets: readonly Readonly<Position>[];
  /**
   * The height of the terrain in meters at a longitude and latitude. Return `null` where the height
   * is not known, for example where a terrain tile is not loaded.
   */
  getElevation: (longitude: number, latitude: number) => number | null;
  /**
   * What the heights of the observer and the targets start from: `sea-level` (the default, the same
   * zero as `getElevation`) or `ground` (the terrain below each point).
   */
  heightReference?: 'sea-level' | 'ground';
  /** Largest distance in meters between two terrain samples. Default 30. */
  sampleDistance?: number;
  /**
   * Factor for the radius of the earth. Default 1: a straight line over a round earth. Refraction
   * bends a ray down, which a larger radius describes: 4/3 is usual for radio, and about 7/6 for
   * light. `Infinity` gives a flat earth, as `MapView` draws it.
   */
  earthRadiusFactor?: number;
  /** Whether each result has the profile of the terrain below the line. Default false. */
  includeProfile?: boolean;
};

/** `unknown`: no known terrain blocks the line, but some heights on it are not known. */
export type LineOfSightStatus = 'visible' | 'hidden' | 'unknown';

/** One sample of the terrain below a line of sight. */
export type LineOfSightProfilePoint = {
  longitude: number;
  latitude: number;
  /** Distance from the observer in meters, along the ground at sea level. */
  distance: number;
  /** Height of the terrain in meters, or `null` where it is not known. */
  elevation: number | null;
  /** Height of the line of sight in meters. */
  lineHeight: number;
};

/** The result for one target. */
export type LineOfSightResult = {
  status: LineOfSightStatus;
  /** Distance to the target in meters, along the ground at sea level. */
  distance: number;
  /**
   * Smallest height in meters of the line above the known terrain. It is negative when the terrain
   * blocks the line, and `null` when no height is known.
   */
  clearance: number | null;
  /** The first terrain sample above the line, seen from the observer. `null` if there is none. */
  obstruction: Position | null;
  /** The terrain samples from the observer to the target, with `includeProfile`. */
  profile?: LineOfSightProfilePoint[];
};

/**
 * Tests which targets an observer sees over a terrain. For each target it samples the terrain
 * along the great circle, and compares it with the height of the line of sight. Only the terrain
 * blocks the view: buildings and trees count only if `getElevation` includes them. A peak that is
 * narrower than `sampleDistance` can be missed.
 * @returns One result for each target, in the same order.
 * @experimental
 */
export function getLineOfSight(options: LineOfSightOptions): LineOfSightResult[] {
  const {sampleDistance = 30, earthRadiusFactor = 1} = options;
  if (!(sampleDistance > 0)) {
    throw new Error('getLineOfSight: sampleDistance must be more than 0');
  }
  if (!(earthRadiusFactor > 0)) {
    throw new Error('getLineOfSight: earthRadiusFactor must be more than 0');
  }
  return options.targets.map(target => testTarget(options, target));
}

function testTarget(options: LineOfSightOptions, target: Readonly<Position>): LineOfSightResult {
  const {observer, getElevation, sampleDistance = 30, earthRadiusFactor = 1} = options;
  const path = getGreatCircle(observer, target);
  const distance = path.angle * EARTH_RADIUS;
  const profile: LineOfSightProfilePoint[] | undefined = options.includeProfile ? [] : undefined;

  const isAboveGround = options.heightReference === 'ground';
  const observerGround = isAboveGround ? getElevation(observer[0], observer[1]) : 0;
  const targetGround = isAboveGround ? getElevation(target[0], target[1]) : 0;
  if (observerGround === null || targetGround === null) {
    // Without the height of both ends there is no line to test.
    return {
      status: 'unknown',
      distance,
      clearance: null,
      obstruction: null,
      ...(profile && {profile})
    };
  }
  const startHeight = observerGround + observer[2];
  const endHeight = targetGround + target[2];

  let clearance: number | null = null;
  let obstruction: Position | null = null;
  let isTerrainKnown = true;
  const sampleCount = Math.max(1, Math.ceil(distance / sampleDistance));
  for (let index = 0; index <= sampleCount; index++) {
    const fraction = index / sampleCount;
    const [longitude, latitude] = path.getPosition(fraction);
    const elevation = getElevation(longitude, latitude);
    const lineHeight = getLineHeight(
      startHeight,
      endHeight,
      fraction,
      distance,
      EARTH_RADIUS * earthRadiusFactor
    );
    profile?.push({longitude, latitude, distance: distance * fraction, elevation, lineHeight});
    if (elevation === null) {
      isTerrainKnown = false;
      continue;
    }
    clearance = Math.min(clearance ?? Infinity, lineHeight - elevation);
    if (!obstruction && lineHeight - elevation < -HEIGHT_TOLERANCE) {
      obstruction = [longitude, latitude, elevation];
    }
  }
  const openStatus = isTerrainKnown ? 'visible' : 'unknown';
  return {
    status: obstruction ? 'hidden' : openStatus,
    distance,
    clearance,
    obstruction,
    ...(profile && {profile})
  };
}

/**
 * The height above a round earth of the straight line between two heights. In polar coordinates
 * around the center of the earth, the inverse radius of a straight line is a sum of two sines.
 */
function getLineHeight(
  startHeight: number,
  endHeight: number,
  fraction: number,
  distance: number,
  radius: number
): number {
  if (fraction === 0) {
    return startHeight;
  }
  if (fraction === 1) {
    return endHeight;
  }
  const angle = distance / radius;
  if (angle < 1e-9) {
    return startHeight + (endHeight - startHeight) * fraction;
  }
  if (angle >= Math.PI) {
    // The earth is between the two points.
    return -radius;
  }
  const inverseRadius =
    (Math.sin(angle * (1 - fraction)) / (radius + startHeight) +
      Math.sin(angle * fraction) / (radius + endHeight)) /
    Math.sin(angle);
  return 1 / inverseRadius - radius;
}

/** The shortest path between two points on a sphere. */
function getGreatCircle(start: Readonly<Position>, end: Readonly<Position>) {
  const from = getUnitVector(start);
  const to = getUnitVector(end);
  const cross = [
    from[1] * to[2] - from[2] * to[1],
    from[2] * to[0] - from[0] * to[2],
    from[0] * to[1] - from[1] * to[0]
  ];
  const dot = from[0] * to[0] + from[1] * to[1] + from[2] * to[2];
  // Unlike an arc cosine, this is precise for points that are close together.
  const angle = Math.atan2(Math.hypot(...cross), dot);
  const sine = Math.sin(angle);

  function getPosition(fraction: number): [number, number] {
    if (fraction === 0 || sine < 1e-12) {
      return [start[0], start[1]];
    }
    if (fraction === 1) {
      return [end[0], end[1]];
    }
    const fromWeight = Math.sin(angle * (1 - fraction)) / sine;
    const toWeight = Math.sin(angle * fraction) / sine;
    const x = from[0] * fromWeight + to[0] * toWeight;
    const y = from[1] * fromWeight + to[1] * toWeight;
    const z = from[2] * fromWeight + to[2] * toWeight;
    return [
      Math.atan2(y, x) / DEGREES_TO_RADIANS,
      Math.atan2(z, Math.hypot(x, y)) / DEGREES_TO_RADIANS
    ];
  }

  return {angle, getPosition};
}

function getUnitVector([longitude, latitude]: Readonly<Position>): [number, number, number] {
  const lambda = longitude * DEGREES_TO_RADIANS;
  const phi = latitude * DEGREES_TO_RADIANS;
  return [Math.cos(phi) * Math.cos(lambda), Math.cos(phi) * Math.sin(lambda), Math.sin(phi)];
}
