// deck.gl
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {project, type ProjectProps, type ProjectUniforms, type Viewport} from '@deck.gl/core';
import type {PointShadowFace, PointShadowLight} from '@luma.gl/engine/lighting';

type Vec3 = [number, number, number];

/** One viewpoint of a {@link ViewshedEffect}. */
export type ViewshedObserver = {
  /**
   * Position: `[longitude, latitude, altitude in meters]` in geospatial views, or world
   * coordinates in non-geospatial views. The altitude is above the ellipsoid, not above ground.
   */
  position: Readonly<[number, number, number]>;
  /** Distance in meters beyond which the observer does not see. Default: the effect `range`. */
  range?: number;
  /** View direction in degrees clockwise from north (+y). Default 0. */
  azimuth?: number;
  /** View direction in degrees above the horizon. Default 0. */
  elevation?: number;
  /**
   * Full angle in degrees of the view cone around the view direction. 360 or more (default)
   * sees in all directions.
   */
  fieldOfView?: number;
};

/**
 * Local frame that the six-face maps are drawn in: meters from `commonOrigin`, with the
 * common-space axes. It depends only on the first observer, not on the camera, so the maps stay
 * valid while the camera moves.
 */
export type ViewshedFrame = {
  /** Common position of the first observer at altitude 0, in 64-bit JavaScript numbers. */
  commonOrigin: Vec3;
  /** `[longitude, latitude, 0]` of the first observer. The shader uses it on a globe. */
  originLngLat: Vec3;
  /** Common units per meter at the first observer. */
  unitsPerMeter: number;
};

/** Unit vectors of east, north and up at one position, in frame coordinates. */
export type LocalAxes = {east: Vec3; north: Vec3; up: Vec3};

/** Value of `PROJECTION_MODE_GLOBE_METER_OFFSETS` in the shaders of the `project` module. */
const GLOBE_METER_OFFSETS = 6;

/** Half of the diagonal angle of one cube face, `atan(sqrt(2))`, in radians. */
const CUBE_FACE_HALF_DIAGONAL = Math.atan(Math.SQRT2);

const FACE_AXES: Record<PointShadowFace, Vec3> = {
  '+X': [1, 0, 0],
  '-X': [-1, 0, 0],
  '+Y': [0, 1, 0],
  '-Y': [0, -1, 0],
  '+Z': [0, 0, 1],
  '-Z': [0, 0, -1]
};

/** Returns the frame that is anchored at `anchor`, the position of the first observer. */
export function getViewshedFrame(
  viewport: Viewport,
  anchor: Readonly<[number, number, number]>
): ViewshedFrame {
  const [x, y] = anchor;
  const commonOrigin = viewport.projectPosition([x, y, 0]);
  const unitsPerMeter = viewport.isGeospatial
    ? viewport.getDistanceScales([x, y]).unitsPerMeter[2]
    : viewport.getDistanceScales().unitsPerMeter[2];
  return {commonOrigin: commonOrigin as Vec3, originLngLat: [x, y, 0], unitsPerMeter};
}

/** Returns the local axes at `position`. On a globe, they are different at each position. */
export function getLocalAxes(
  viewport: Viewport,
  position: Readonly<[number, number, number]>
): LocalAxes {
  const [x, y] = position;
  const origin = viewport.projectPosition([x, y, 0]);
  // Finite differences give the local axes in any projection, also on a globe.
  const step = viewport.isGeospatial ? 1e-4 : 1;
  const getOffset = (target: number[]): Vec3 => {
    const common = viewport.projectPosition(target);
    return [0, 1, 2].map(i => common[i] - origin[i]) as Vec3;
  };
  const up = normalize(getOffset([x, y, 1]));
  const north = normalize(orthogonalize(getOffset([x, y + step, 0]), up));
  return {east: normalize(cross(north, up)), north, up};
}

/** Returns `position` in the frame: meters from the frame origin. */
export function getFramePosition(
  viewport: Viewport,
  frame: ViewshedFrame,
  position: Readonly<[number, number, number]>
): Vec3 {
  const common = viewport.projectPosition([...position]);
  return [0, 1, 2].map(i => (common[i] - frame.commonOrigin[i]) / frame.unitsPerMeter) as Vec3;
}

/**
 * Returns the view direction of an observer in the frame, and the cosine of the half cone angle.
 * The cosine is -2 for an observer that sees in all directions.
 */
export function getObserverCone(
  viewport: Viewport,
  observer: ViewshedObserver
): [number, number, number, number] {
  const {east, north, up} = getLocalAxes(viewport, observer.position);
  const fieldOfView = observer.fieldOfView ?? 360;
  const azimuth = ((observer.azimuth ?? 0) * Math.PI) / 180;
  const elevation = ((observer.elevation ?? 0) * Math.PI) / 180;
  const horizontal = Math.cos(elevation);
  const direction = [0, 1, 2].map(
    i =>
      horizontal * (Math.sin(azimuth) * east[i] + Math.cos(azimuth) * north[i]) +
      Math.sin(elevation) * up[i]
  );
  const cosHalfAngle = fieldOfView >= 360 ? -2 : Math.cos(((fieldOfView / 2) * Math.PI) / 180);
  return [direction[0], direction[1], direction[2], cosHalfAngle];
}

/** Returns true if any direction of the cube face can be inside the cone. */
export function isFaceInCone(
  face: PointShadowFace,
  cone: Readonly<[number, number, number, number]>
): boolean {
  if (cone[3] <= -1) return true;
  const axis = FACE_AXES[face];
  const cosine = axis[0] * cone[0] + axis[1] * cone[1] + axis[2] * cone[2];
  const angle = Math.acos(Math.max(-1, Math.min(1, cosine)));
  return angle <= Math.acos(cone[3]) + CUBE_FACE_HALF_DIAGONAL;
}

/** Settings of the luma.gl point light that stands for one observer. */
export function getObserverLight(
  viewport: Viewport,
  frame: ViewshedFrame,
  observer: ViewshedObserver,
  defaults: {range: number; nearPlane: number; normalBias: number}
): PointShadowLight {
  // Raster depth bias keeps luma.gl defaults. Zero bias gives acne on slopes.
  return {
    position: getFramePosition(viewport, frame, observer.position),
    range: observer.range ?? defaults.range,
    nearPlane: defaults.nearPlane,
    sourceRadius: 0,
    normalBias: defaults.normalBias,
    strength: 1
  };
}

/**
 * Returns the `viewshed` module props that put the positions of one layer into the frame. The
 * shader subtracts `commonOrigin` from the layer origin in 32-bit floats. Here that difference is
 * zero, and the real difference goes into `originOffset`, computed with 64-bit numbers.
 */
export function getLayerFrameProps(
  projectProps: ProjectProps,
  frame: ViewshedFrame
): {commonOrigin: Vec3; unitsPerMeter: number; originOffset: Vec3; originLngLat: Vec3} {
  const uniforms = project.getUniforms(projectProps) as ProjectUniforms;
  // In globe meter offsets the shader positions are absolute. See `viewshedPlugin`.
  const layerOrigin: Readonly<Vec3> =
    uniforms.projectionMode === GLOBE_METER_OFFSETS ? [0, 0, 0] : uniforms.commonOrigin;
  return {
    commonOrigin: layerOrigin.map(Math.fround) as Vec3,
    unitsPerMeter: frame.unitsPerMeter,
    originOffset: layerOrigin.map(
      (value, i) => (value - frame.commonOrigin[i]) / frame.unitsPerMeter
    ) as Vec3,
    originLngLat: frame.originLngLat
  };
}

function normalize(vector: Vec3): Vec3 {
  const length = Math.hypot(...vector) || 1;
  return vector.map(value => value / length) as Vec3;
}

function orthogonalize(vector: Vec3, axis: Vec3): Vec3 {
  const projection = vector[0] * axis[0] + vector[1] * axis[1] + vector[2] * axis[2];
  return vector.map((value, i) => value - projection * axis[i]) as Vec3;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
