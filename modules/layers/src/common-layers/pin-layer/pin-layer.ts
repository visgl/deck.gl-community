// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {CompositeLayer, _GlobeViewport as GlobeViewport} from '@deck.gl/core';
import {SimpleMeshLayer} from '@deck.gl/mesh-layers';
import type {
  AccessorContext,
  AccessorFunction,
  CompositeLayerProps,
  Position,
  UpdateParameters
} from '@deck.gl/core';

/** Radius and height of each ring from the steel point to the beveled plastic cap. */
const PROFILE = [
  // Point and exposed shaft
  [0, 0],
  [0.038, 0.08],
  [0.052, 0.16],
  [0.052, 0.81],
  // Underside and flared plastic base
  [0.06, 0.82],
  [0.44, 0.82],
  [0.485, 0.83],
  [0.5, 0.87],
  [0.485, 0.96],
  [0.44, 1.04],
  [0.36, 1.11],
  [0.26, 1.15],
  // Narrow grip
  [0.235, 1.19],
  [0.225, 1.34],
  [0.21, 1.76],
  [0.23, 1.81],
  // Cap with rounded edges and a flat top
  [0.34, 1.82],
  [0.39, 1.85],
  [0.405, 1.89],
  [0.405, 2.0],
  [0.385, 2.04],
  [0.34, 2.06],
  [0.28, 2.06],
  [0, 2.06]
];

/** Height at which the steel point meets the plastic body. */
const BODY_BASE = 0.82;

/** Normalized vertex colors for the steel point and matte red body. */
const STEEL_COLOR = [0.55, 0.53, 0.49];
const PLASTIC_COLOR = [0.68, 0.21, 0.17];

/** Connects successive rings, omitting degenerate triangles at the tip and cap center. */
function createPinIndices(sides: number): Uint16Array {
  const indices: number[] = [];
  for (let ring = 1; ring < PROFILE.length; ring++) {
    for (let side = 0; side < sides; side++) {
      const lower = (ring - 1) * sides + side;
      const lowerNext = (ring - 1) * sides + ((side + 1) % sides);
      if (ring > 1) {
        indices.push(lower, lowerNext, lower + sides);
      }
      if (ring < PROFILE.length - 1) {
        indices.push(lowerNext, lowerNext + sides, lower + sides);
      }
    }
  }
  return new Uint16Array(indices);
}

/** Builds a mesh by revolving the pin profile around its vertical axis. */
function createPinMesh() {
  const sides = 24;
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];

  for (const [ring, [radius, height]] of PROFILE.entries()) {
    const [previousRadius, previousHeight] = PROFILE[Math.max(0, ring - 1)];
    const [nextRadius, nextHeight] = PROFILE[Math.min(PROFILE.length - 1, ring + 1)];
    const dr = nextRadius - previousRadius;
    const dz = nextHeight - previousHeight;
    const length = Math.hypot(dr, dz);
    const color = height < BODY_BASE ? STEEL_COLOR : PLASTIC_COLOR;

    for (let side = 0; side < sides; side++) {
      const angle = (side / sides) * 2 * Math.PI;
      const x = Math.cos(angle);
      const y = Math.sin(angle);
      positions.push(radius * x, radius * y, height);
      colors.push(...color);
      normals.push((dz * x) / length, (dz * y) / length, -dr / length);
    }
  }

  return {
    attributes: {
      POSITION: {size: 3, value: new Float32Array(positions)},
      NORMAL: {size: 3, value: new Float32Array(normals)},
      COLOR_0: {size: 3, value: new Float32Array(colors)}
    },
    indices: {size: 1, value: createPinIndices(sides)}
  };
}

/** Geometry shared by all pin instances. */
const PIN_MESH = createPinMesh();

/** Properties for geographic pushpins. */
export type PinLayerProps<DataT = unknown> = CompositeLayerProps & {
  /** One row per pin. */
  data: readonly DataT[];
  /** Returns the longitude, latitude, and optional altitude of the pin tip. */
  getPosition: AccessorFunction<DataT, Position>;
};

/** Draws shaded 3D pins with a nominal screen width of 24 pixels. */
export class PinLayer<DataT = unknown> extends CompositeLayer<PinLayerProps<DataT>> {
  /** Name used by deck.gl to identify this layer type. */
  static layerName = 'PinLayer';

  /** Resizes the mesh when the camera scale changes. */
  shouldUpdateState({changeFlags}: UpdateParameters<this>): boolean {
    return changeFlags.propsOrDataChanged || changeFlags.viewportChanged;
  }

  /** Instantiates the shared pin mesh at each geographic anchor. */
  renderLayers() {
    const {data, getPosition, updateTriggers} = this.props;
    const {viewport} = this.context;
    const isGlobe = viewport instanceof GlobeViewport;
    const visibleData = isGlobe ? this.filterGlobePins(viewport) : data;

    const subLayerProps = this.getSubLayerProps({
      id: 'mesh',
      updateTriggers: {getPosition: updateTriggers?.getPosition}
    });

    return new SimpleMeshLayer(subLayerProps, {
      data: visibleData,
      coordinateSystem: 'lnglat',
      getPosition: this.getSubLayerAccessor(getPosition),
      mesh: PIN_MESH,
      // The mesh is one unit wide and SimpleMeshLayer sizes it in meters.
      sizeScale: 24 * viewport.metersPerPixel,
      // Local up is radial on the globe. The Mercator tilt exposes the pin tip.
      getOrientation: isGlobe ? [0, 0, 0] : [0, 0, -45],
      getColor: [255, 255, 255],
      material: {ambient: 0.45, diffuse: 0.65, specularColor: [0, 0, 0]}
    });
  }

  private filterGlobePins(viewport: GlobeViewport) {
    const {data, getPosition} = this.props;
    const context: AccessorContext<DataT> = {index: 0, data, target: []};
    const [cameraX, cameraY, cameraZ] = viewport.cameraPosition;
    // The overlaid canvas has no depth buffer shared with the basemap.
    return data.flatMap((object, index) => {
      context.index = index;
      const [longitude, latitude, altitude = 0] = getPosition(object, context);
      const [x, y, z] = viewport.projectPosition([longitude, latitude, altitude]);
      // A point faces the camera when its outward normal points toward the camera.
      const facesCamera = x * (cameraX - x) + y * (cameraY - y) + z * (cameraZ - z) > 0;
      return facesCamera ? [this.getSubLayerRow({}, object, index)] : [];
    });
  }
}
