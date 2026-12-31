// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import type {NumberArray3} from '@math.gl/core/matrix';
import type {BodyPlacement} from './body-view';

/** The Sun as the light of a scene. */
export type SunLight = {
  /** Center of the Sun relative to the scene center, m. */
  position: Readonly<NumberArray3>;
  /** Radius of the Sun, m. */
  radius: number;
  /**
   * Light that reaches each point of the body, also at night and in a total eclipse, from 0 to 1.
   * Full sunlight is 1. The default is 0.
   */
  ambient?: number;
};

/** A sphere that can hide the Sun, for example the Moon in a solar eclipse. */
export type BodyCaster = {
  /** Center relative to the center of the body that receives the shadow, m. */
  position: Readonly<NumberArray3>;
  /** m */
  radius: number;
};

/** The number of casters that the shaders use. */
export const MAX_CASTER_COUNT = 4;

type Vector4 = [x: number, y: number, z: number, w: number];

/**
 * The Sun and the casters relative to a body, in its body-fixed axes and in units of its equatorial
 * radius. The fourth component is the radius. A caster with the radius 0 does not exist.
 */
export type BodyLight = {
  sun: Vector4;
  /** 1 when there is a light, ambient light, equatorial radius / polar radius, not used. */
  options: Vector4;
  caster0: Vector4;
  caster1: Vector4;
  caster2: Vector4;
  caster3: Vector4;
};

/** Calculates the uniforms of the light in float64. The results are small enough for float32. */
export function getBodyLight(
  {position, radii, orientation}: BodyPlacement,
  light: SunLight | null,
  casters: readonly BodyCaster[] | null
): BodyLight {
  const {equatorialRadius, polarRadius} = radii;
  const getSphere = (x: number, y: number, z: number, radius: number): Vector4 => [
    (orientation[0] * x + orientation[1] * y + orientation[2] * z) / equatorialRadius,
    (orientation[3] * x + orientation[4] * y + orientation[5] * z) / equatorialRadius,
    (orientation[6] * x + orientation[7] * y + orientation[8] * z) / equatorialRadius,
    radius / equatorialRadius
  ];
  const getCaster = (index: number): Vector4 => {
    const caster = casters?.[index];
    return caster ? getSphere(...caster.position, caster.radius) : [0, 0, 0, 0];
  };
  return {
    sun: light
      ? getSphere(
          light.position[0] - position[0],
          light.position[1] - position[1],
          light.position[2] - position[2],
          light.radius
        )
      : [0, 0, 0, 0],
    options: [light ? 1 : 0, light?.ambient ?? 0, equatorialRadius / polarRadius, 0],
    caster0: getCaster(0),
    caster1: getCaster(1),
    caster2: getCaster(2),
    caster3: getCaster(3)
  };
}
