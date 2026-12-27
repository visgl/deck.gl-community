// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import type {BodyCaster} from '@deck.gl-community/layers/space-layers/celestial-body-layer';
import type {NumberArray3} from '@math.gl/core/matrix';
import {getBodyFixedFrame, getBodyRadii, JulianDate} from '@math.gl/earth/celestial';
import {
  Body,
  GeoMoonState,
  HelioState,
  KM_PER_AU,
  type AstroTime,
  type StateVector
} from 'astronomy-engine';

export type BodyId = 'sun' | 'earth' | 'moon';

const METERS_PER_AU = KM_PER_AU * 1000;
const SECONDS_PER_DAY = 86400;
/** m/s */
const SPEED_OF_LIGHT = 299792458;
/** The atmosphere makes the shadow of the Earth larger. This height agrees with lunar eclipses. */
const EARTH_ATMOSPHERE_HEIGHT = 88e3;
/** Angle between the equator and the plane of the Earth's orbit at J2000 (IAU 1976), radians. */
const OBLIQUITY = ((84381.448 / 3600) * Math.PI) / 180;
const J2000 = new JulianDate(2451545, 0, 'TT');

/** Rotates a vector from the axes of the equator to those of the Earth's orbit. */
function toEcliptic([x, y, z]: readonly number[]): NumberArray3 {
  const [sin, cos] = [Math.sin(OBLIQUITY), Math.cos(OBLIQUITY)];
  return [x, cos * y + sin * z, cos * z - sin * y];
}

type State = {position: NumberArray3; velocity: NumberArray3};

const toState = ({x, y, z, vx, vy, vz}: StateVector): State => ({
  position: toEcliptic([x, y, z].map(value => value * METERS_PER_AU)),
  velocity: toEcliptic([vx, vy, vz].map(value => (value * METERS_PER_AU) / SECONDS_PER_DAY))
});

const add = (a: NumberArray3, b: NumberArray3, scale = 1) =>
  a.map((value, i) => value + b[i] * scale) as NumberArray3;

/** Position (m) and velocity (m/s) relative to the Sun. */
function getHeliocentricState(body: BodyId, time: AstroTime): State {
  if (body === 'sun') {
    return {position: [0, 0, 0], velocity: [0, 0, 0]};
  }
  const earth = toState(HelioState(Body.Earth, time));
  if (body === 'earth') {
    return earth;
  }
  const moon = toState(GeoMoonState(time));
  return {
    position: add(earth.position, moon.position),
    velocity: add(earth.velocity, moon.velocity)
  };
}

/**
 * Position of a body relative to a center, m. The horizontal plane is that of the Earth's orbit.
 * The directions from Astronomy Engine have errors of about 1 arcminute.
 */
export function getPosition(body: BodyId, center: BodyId, time: AstroTime): NumberArray3 {
  const {position} = getHeliocentricState(body, time);
  return add(position, getHeliocentricState(center, time).position, -1);
}

/** Rotation from body-fixed axes to scene axes, for the `orientation` of `CelestialBodyLayer`. */
export function getOrientation(body: BodyId, time: AstroTime): number[] {
  const frame = getBodyFixedFrame(body, J2000.addSeconds(time.tt * SECONDS_PER_DAY));
  const {rotation} = frame.inverse();
  return [0, 3, 6].flatMap(start => toEcliptic(rotation.slice(start, start + 3)));
}

/**
 * The body that can hide the Sun from a receiver, for the `casters` of `CelestialBodyLayer`.
 *
 * The caster moves while the light goes to the receiver. The function moves it back along its path,
 * which is about 38 km for the Moon and the Earth.
 */
export function getShadowCaster(caster: BodyId, receiver: BodyId, time: AstroTime): BodyCaster {
  const position = getPosition(caster, receiver, time);
  const {velocity} = getHeliocentricState(caster, time);
  const {equatorialRadius, polarRadius} = getBodyRadii(caster);
  return {
    position: add(position, velocity, -Math.hypot(...position) / SPEED_OF_LIGHT),
    radius:
      (2 * equatorialRadius + polarRadius) / 3 + (caster === 'earth' ? EARTH_ATMOSPHERE_HEIGHT : 0)
  };
}
