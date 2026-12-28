// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {Deck, MapView, type Layer} from '@deck.gl/core';
import {Buffer, luma, Texture, type Device} from '@luma.gl/core';
import {webgl2Adapter} from '@luma.gl/core/webgl';
import {webgpuAdapter} from '@luma.gl/core/webgpu';
import {expect, it} from 'vitest';

import {BlockLayer, FlameTrailLayer} from '../../src/common-layers';
import {GeometryLayer} from '../../src/common-layers/dependency-arrow-layer/geometry-layer';
import {
  FlowParticleLayer,
  GlowPointLayer,
  SketchEdgeLayer,
  WaterSurfaceLayer
} from '../../src/effect-layers';
import {SplatLayer} from '../../src/splat-layers';
import {GrassLayer, TreeLayer} from '../../src/vegetation-layers';
import {WindTriangleLayer} from '../../src/wind-layers/wind-layer/wind-triangle-layer';
import {WindParticleLayer} from '../../src/wind-layers/wind-simulation';
import {requireWebGPUAdapter} from './webgpu-test-utils';

/** Width and height of the canvas in CSS pixels. */
const SIZE = 100;
/** Altitude of the surface that each layer draws at the view center, in meters. */
const ALTITUDE = 100;
/** Allowed difference between the picked and the drawn height, in meters. */
const TOLERANCE = 2;
/** Center of the view. Layers use meter offsets from this origin. */
const ORIGIN: [number, number, number] = [-122.4, 37.75, 0];
const PROPS = {
  id: 'depth',
  coordinateSystem: 'meter-offsets',
  coordinateOrigin: ORIGIN,
  pickable: true
} as const;
/** State of one motionless particle at the center of its field: x, y, age, generation. */
const PARTICLE = new Float32Array([0.5, 0.5, 1, 1]);

type Backend = 'webgl' | 'webgpu';
type DepthPickingCase = {
  name: string;
  /** Height of the drawn geometry above `ALTITUDE`, in meters. Defaults to a flat surface. */
  thickness?: number;
  /** Defaults to both backends. */
  backends?: readonly Backend[];
  createLayer: (device: Device) => Layer;
};

const CASES: DepthPickingCase[] = [
  {
    name: 'BlockLayer',
    createLayer: () =>
      new BlockLayer({
        ...PROPS,
        data: [[-50, -50, ALTITUDE]],
        sizeUnits: 'meters',
        getPosition: position => position,
        getSize: [100, 100]
      })
  },
  {
    name: 'GeometryLayer',
    createLayer: () =>
      new GeometryLayer({
        ...PROPS,
        data: [0],
        getSourcePosition: [-50, 0, ALTITUDE],
        getTargetPosition: [50, 0, ALTITUDE],
        getPositionRatio: 0.5,
        getPickingColor: [1, 0, 0],
        markerAnchor: 'center',
        sizeUnits: 'pixels',
        getSize: [60, 60]
      })
  },
  {
    name: 'FlameTrailLayer',
    thickness: 60,
    createLayer: () =>
      new FlameTrailLayer({
        ...PROPS,
        data: [0],
        getPath: () => [
          [-60, 0, ALTITUDE],
          [60, 0, ALTITUDE]
        ],
        getTimestamps: () => [0, 10],
        currentTime: 8,
        trailLength: 100,
        getWidth: 20
      })
  },
  {
    name: 'SplatLayer',
    createLayer: () =>
      new SplatLayer({
        ...PROPS,
        data: [
          {
            position: [0, 0, 0],
            splats: {
              positions: new Float32Array([0, 0, ALTITUDE]),
              scales: new Float32Array([20, 20, 0.1]),
              rotations: new Float32Array([1, 0, 0, 0]),
              colors: new Uint8Array([255, 255, 255, 255]),
              opacities: new Float32Array([0.95])
            }
          }
        ]
      })
  },
  {
    name: 'WindTriangleLayer',
    createLayer: () =>
      new WindTriangleLayer({
        ...PROPS,
        data: [0],
        getFirstPosition: [-60, -40, ALTITUDE],
        getSecondPosition: [60, -40, ALTITUDE],
        getThirdPosition: [0, 60, ALTITUDE]
      })
  },
  {
    name: 'WindParticleLayer',
    // This layer reads storage buffers, which WebGL2 does not have.
    backends: ['webgpu'],
    createLayer: device => {
      const state = device.createBuffer({
        data: PARTICLE,
        usage: Buffer.STORAGE | Buffer.COPY_DST
      });
      return new WindParticleLayer({
        ...PROPS,
        simulation: {
          output: state,
          previous: state,
          simulation: {particleCount: 1},
          field: {field: {bounds: [-50, -50, 50, 50]}}
        } as unknown as WindParticleLayer['props']['simulation'],
        altitude: ALTITUDE,
        widthPixels: 20
      });
    }
  },
  {
    name: 'FlowParticleLayer',
    createLayer: device => {
      const texture = device.createTexture({
        width: 1,
        height: 1,
        format: 'rgba32float',
        usage: Texture.SAMPLE | Texture.COPY_DST,
        data: PARTICLE
      });
      return new FlowParticleLayer({
        ...PROPS,
        particles: {
          texture,
          previousTexture: texture,
          stateDeltaTime: 1
        } as unknown as FlowParticleLayer['props']['particles'],
        particleCount: 1,
        bounds: [-50, -50, 50, 50],
        altitude: ALTITUDE,
        widthPixels: 20
      });
    }
  },
  {
    name: 'GlowPointLayer',
    createLayer: device =>
      new GlowPointLayer({
        ...PROPS,
        points: device.createBuffer(new Float32Array([0, 0, ALTITUDE, 1, 1, 1, 1, 0])),
        pointCount: 1,
        pickingRadiusPixels: 10
      })
  },
  {
    name: 'SketchEdgeLayer',
    createLayer: device =>
      new SketchEdgeLayer({
        ...PROPS,
        segments: device.createBuffer(new Float32Array([-50, 0, ALTITUDE, 50, 0, ALTITUDE, 0, 0])),
        segmentCount: 1,
        style: {width: 20, sketch: 0}
      })
  },
  {
    name: 'WaterSurfaceLayer',
    createLayer: device =>
      new WaterSurfaceLayer({
        ...PROPS,
        positions: device.createBuffer(
          new Float32Array([-60, -40, ALTITUDE, 60, -40, ALTITUDE, 0, 60, ALTITUDE])
        ),
        vertexCount: 3
      })
  },
  {
    name: 'GrassLayer',
    thickness: 1,
    createLayer: () =>
      new GrassLayer({
        ...PROPS,
        data: [0],
        getPosition: [0, 0, ALTITUDE],
        getSize: [40, 40],
        getHeight: 0.5,
        getBladeWidth: 20,
        bladesPerPatch: 256
      })
  },
  {
    name: 'TreeLayer',
    thickness: 30,
    createLayer: () =>
      new TreeLayer({
        ...PROPS,
        data: [0],
        getTree: () => ({
          position: [0, 0, ALTITUDE],
          height: 30,
          crownRadius: 25
        })
      })
  }
];

it.for(
  CASES.flatMap(({backends = ['webgl', 'webgpu'], ...testCase}) =>
    backends.map(backend => ({...testCase, backend}))
  )
)(
  '$name picks the drawn height on $backend',
  async ({backend, thickness = 0, createLayer}, {skip}) => {
    if (backend === 'webgpu') await requireWebGPUAdapter(skip);
    const parent = document.createElement('div');
    document.body.append(parent);
    const device = await luma.createDevice({
      type: backend,
      adapters: [webgl2Adapter, webgpuAdapter],
      createCanvasContext: {container: parent, width: SIZE, height: SIZE, useDevicePixels: false}
    });
    const errors: string[] = [];
    const deck = new Deck({
      device,
      parent,
      width: SIZE,
      height: SIZE,
      useDevicePixels: false,
      views: new MapView(),
      initialViewState: {longitude: ORIGIN[0], latitude: ORIGIN[1], zoom: 15},
      layers: [createLayer(device)],
      onError: error => errors.push(error.message)
    });
    const pickCenter = () =>
      deck.pickObjectAsync({x: SIZE / 2, y: SIZE / 2, radius: 4, unproject3D: true});
    try {
      await expect.poll(() => deck.isInitialized, {timeout: 20_000}).toBe(true);
      // WebGPU pipelines and layer data load asynchronously, so the first picks can be empty.
      await expect.poll(async () => (await pickCenter())?.index, {timeout: 20_000}).toBe(0);
      const height = (await pickCenter())!.coordinate![2];
      expect(height).toBeGreaterThan(ALTITUDE - TOLERANCE);
      expect(height).toBeLessThan(ALTITUDE + thickness + TOLERANCE);
      expect(errors).toEqual([]);
    } finally {
      deck.finalize();
      device.destroy();
      parent.remove();
    }
  },
  60_000
);
