// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {GlobeViewport, LayerExtension, log} from '@deck.gl/core';
import type {Layer, Viewport} from '@deck.gl/core';
import {slicePlugin} from './shader-module';
import type {SliceModuleProps} from './shader-module';

const MAX_PLANES = 4;

type Vec3 = [number, number, number];

/** A cutting plane in a local east/north/up frame at `sliceOrigin`. */
export type SlicePlane = {
  /** Direction of the removed side, in east, north and up components. It does not need unit length. */
  normal: Readonly<[number, number, number]>;
  /**
   * Signed distance of the plane from `sliceOrigin` along `normal`, in meters
   * (world units for non-geospatial views).
   * @default 0
   */
  offset?: number;
};

export type SliceExtensionProps = {
  /**
   * Up to 4 planes. A fragment is removed when it is beyond any plane, on the side `normal` points to.
   * An empty list draws the layer without cuts.
   * @default []
   */
  slicePlanes?: Readonly<SlicePlane[]>;
  /**
   * Reference point of the planes: `[lng, lat, z]` in geospatial views, or a world position in
   * non-geospatial views.
   * @default [0, 0, 0]
   */
  sliceOrigin?: Readonly<[number, number, number]>;
};

const defaultProps = {
  slicePlanes: [],
  sliceOrigin: [0, 0, 0]
};

/**
 * Cuts 3D layers with planes in any direction, for example a horizontal cut through a building
 * or a vertical section through a point cloud.
 *
 * Supports `MapView`, `GlobeView` and non-geospatial views, on WebGL2 and WebGPU.
 */
export class SliceExtension extends LayerExtension {
  static defaultProps = defaultProps;
  static extensionName = 'SliceExtension';

  getShaders() {
    return {plugins: [slicePlugin]};
  }

  draw(this: Layer<Required<SliceExtensionProps>>): void {
    this.setShaderModuleProps({
      slice: getSliceModuleProps(this.context.viewport, this.props)
    });
  }
}

/**
 * Move the planes from the slice origin to the shader reference point, in 64-bit math.
 *
 * The shader measures positions in meters from the reference point, along the common-space axes.
 * The reference point is the viewport center, or the slice origin in `GlobeView`.
 * In `MapView` and non-geospatial views these axes are east, north and up. In `GlobeView` they are
 * the axes of the globe, so each normal is turned from the east/north/up frame at `sliceOrigin`
 * into globe axes. Planes are flat: in `GlobeView` a horizontal plane is the tangent plane at
 * `sliceOrigin`, and it does not follow the curve of the earth.
 */
export function getSliceModuleProps(
  viewport: Viewport,
  {slicePlanes, sliceOrigin}: Required<SliceExtensionProps>
): SliceModuleProps {
  if (slicePlanes.length > MAX_PLANES) {
    log.warn(`SliceExtension: only the first ${MAX_PLANES} slicePlanes are used`)();
  }
  const isGlobe = viewport instanceof GlobeViewport;
  const unitsPerMeter = viewport.getDistanceScales().unitsPerMeter as Vec3;
  const originCommon = viewport.projectPosition([...sliceOrigin]);
  // In the globe projection, positions are not relative to the viewport center, so the planes stay
  // at the slice origin. Elsewhere, move them to the viewport center to keep float32 precision.
  const commonOrigin = isGlobe ? originCommon : (viewport.center as Vec3);
  // Slice origin relative to the reference point, in meters
  const delta = [0, 1, 2].map(i => (originCommon[i] - (commonOrigin[i] || 0)) / unitsPerMeter[i]);
  const toCommonAxes = isGlobe ? getGlobeEastNorthUp(originCommon) : null;

  const planes: [number, number, number, number][] = [];
  for (const {normal, offset = 0} of slicePlanes.slice(0, MAX_PLANES)) {
    const length = Math.hypot(normal[0], normal[1], normal[2]);
    if (!(length > 0)) {
      log.warn('SliceExtension: a plane with a zero normal is ignored')();
      continue; // eslint-disable-line no-continue
    }
    const enu: Vec3 = [normal[0] / length, normal[1] / length, normal[2] / length];
    const n = toCommonAxes ? rotate(toCommonAxes, enu) : enu;
    planes.push([n[0], n[1], n[2], offset + n[0] * delta[0] + n[1] * delta[1] + n[2] * delta[2]]);
  }
  const unused: [number, number, number, number] = [0, 0, 1, 0];

  return {
    commonOrigin: [commonOrigin[0] || 0, commonOrigin[1] || 0, commonOrigin[2] || 0],
    unitsPerMeter,
    planeCount: planes.length,
    plane0: planes[0] || unused,
    plane1: planes[1] || unused,
    plane2: planes[2] || unused,
    plane3: planes[3] || unused,
    originLngLat: [sliceOrigin[0], sliceOrigin[1], sliceOrigin[2] || 0]
  };
}

/**
 * East, north and up unit vectors, in globe common axes, at a globe common position.
 * Same frame as `project_get_orientation_matrix` in the deck.gl project shader module.
 */
export function getGlobeEastNorthUp(position: number[]): [Vec3, Vec3, Vec3] {
  const length = Math.hypot(position[0], position[1], position[2]) || 1;
  const up: Vec3 = [position[0] / length, position[1] / length, position[2] / length];
  const horizontal = Math.hypot(up[0], up[1]);
  const east: Vec3 = horizontal > 0 ? [-up[1] / horizontal, up[0] / horizontal, 0] : [1, 0, 0];
  const north: Vec3 = [
    up[1] * east[2] - up[2] * east[1],
    up[2] * east[0] - up[0] * east[2],
    up[0] * east[1] - up[1] * east[0]
  ];
  return [east, north, up];
}

function rotate([east, north, up]: [Vec3, Vec3, Vec3], v: Vec3): Vec3 {
  return [0, 1, 2].map(i => east[i] * v[0] + north[i] * v[1] + up[i] * v[2]) as Vec3;
}
