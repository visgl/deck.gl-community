// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {Deck, OrthographicView, type Layer} from '@deck.gl/core';
import {Buffer, luma, Texture, type Device} from '@luma.gl/core';
import {webgl2Adapter} from '@luma.gl/core/webgl';
import {webgpuAdapter} from '@luma.gl/core/webgpu';
import * as arrow from 'apache-arrow';
import {describe, expect, inject, it} from 'vitest';
import {requireWebGPUAdapter} from './webgpu-test-utils';

import {
  HorizonGraphLayer,
  MultiHorizonGraphLayer,
  TimelineLayer,
  VerticalGridLayer
} from '../../src/timeline-layers';
import {BlockLayer, FastTextLayer} from '../../src/common-layers';
import {TimeDeltaLayer} from '../../src/timeline-layers';
import {EditableGeoJsonLayer, ModifyMode} from '../../../editable-layers/src';
import {EdgeArrowLayer} from '../../../graph-layers/src/layers/edge-layers/edge-arrow-layer';
import {PathEdgeLayer} from '../../../graph-layers/src/layers/edge-layers/path-edge-layer';
import {RoundedRectangleLayer} from '../../../graph-layers/src/layers/node-layers/rounded-rectangle-layer';
import {
  DependencyArrowLayer,
  FlameTrailLayer,
  PathDirection,
  PathMarkerLayer,
  PathOutlineLayer
} from '../../src';
import {SkyboxLayer} from '../../src/sky-layers';
import {SplatLayer} from '../../src/source-layers';
import {WindTriangleLayer} from '../../src/wind-layers/wind-layer/wind-triangle-layer';
import {GeometryLayer} from '../../src/common-layers/dependency-arrow-layer/geometry-layer';

type NativeGpuError = {error?: {message?: string}};
type NativeGpuDevice = {
  addEventListener: (type: 'uncapturederror', listener: (event: NativeGpuError) => void) => void;
  removeEventListener: (type: 'uncapturederror', listener: (event: NativeGpuError) => void) => void;
  queue: {onSubmittedWorkDone: () => Promise<void>};
};

function createPortableLayers() {
  const nodeStylesheet = {
    getDeckGLAccessor: (name: string) =>
      ({
        getCornerRadius: () => 4,
        getFillColor: () => [34, 197, 94, 255],
        getHeight: () => 12,
        getLineColor: () => [20, 83, 45, 255],
        getLineWidth: () => 1,
        getWidth: () => 24
      })[name],
    getDeckGLAccessors: () => ({
      getFillColor: () => [34, 197, 94, 255],
      getLineColor: () => [20, 83, 45, 255],
      getLineWidth: () => 1
    }),
    getDeckGLAccessorUpdateTrigger: () => 0,
    getDeckGLUpdateTriggers: () => ({})
  };
  const edgeStylesheet = {
    getDeckGLAccessors: () => ({
      getColor: () => [225, 29, 72, 255],
      getOffset: () => [0, 0],
      getSize: () => 5
    }),
    getDeckGLUpdateTriggers: () => ({})
  };

  return [
    new FlameTrailLayer({
      id: 'webgpu-test-flame',
      coordinateSystem: 'cartesian',
      data: [
        {
          path: [
            [-25, -40, 0],
            [25, -40, 5]
          ],
          timestamps: [0, 100]
        }
      ],
      getPath: d => d.path,
      getTimestamps: d => d.timestamps,
      currentTime: 75,
      getWidth: 5,
      widthUnits: 'pixels'
    }),
    new SkyboxLayer({id: 'webgpu-test-skybox', cubemap: null}),
    new BlockLayer({
      id: 'webgpu-test-block',
      coordinateSystem: 'cartesian',
      data: [{position: [-20, -20, 0], size: [30, 20]}],
      sizeUnits: 'common',
      getPosition: datum => datum.position,
      getSize: datum => datum.size,
      getFillColor: [37, 99, 235, 255],
      getLineColor: [15, 23, 42, 255],
      pickable: true
    }),
    new FastTextLayer({
      id: 'webgpu-test-fast-text-bitmap',
      coordinateSystem: 'cartesian',
      data: [{text: 'GPU', position: [-20, -8]}],
      characterSet: 'GPU',
      fontSettings: {sdf: false, fontSize: 32},
      size: 14,
      getColor: [255, 255, 255, 255]
    }),
    new FastTextLayer({
      id: 'webgpu-test-fast-text-sdf',
      coordinateSystem: 'cartesian',
      data: [{text: 'SDF', position: [5, -8]}],
      characterSet: 'SDF',
      fontSettings: {sdf: true, fontSize: 32},
      size: 14,
      getColor: [15, 23, 42, 255]
    }),
    new GeometryLayer({
      id: 'webgpu-test-marker',
      coordinateSystem: 'cartesian',
      data: [{source: [-25, 10, 0], target: [25, 10, 0]}],
      getSourcePosition: datum => datum.source,
      getTargetPosition: datum => datum.target,
      getColor: [16, 185, 129, 255],
      getSize: [10, 6],
      pickable: true
    }),
    new TimeDeltaLayer({
      id: 'webgpu-test-time-delta',
      coordinateSystem: 'cartesian',
      header: true,
      startTimeMs: -15,
      endTimeMs: 15,
      y: -25,
      color: [15, 23, 42, 255]
    }),
    new VerticalGridLayer({
      id: 'webgpu-test-vertical-grid',
      coordinateSystem: 'cartesian',
      xMin: -30,
      xMax: 30,
      yMin: -30,
      yMax: 30,
      tickCount: 4
    }),
    new PathOutlineLayer({
      id: 'webgpu-test-dashed-outline',
      coordinateSystem: 'cartesian',
      data: [
        {
          path: [
            [-28, 34],
            [-8, 28],
            [10, 35]
          ]
        }
      ],
      getPath: datum => datum.path,
      getColor: [14, 165, 233, 255],
      getOutlineColor: [15, 23, 42, 255],
      getWidth: 4,
      getDashArray: [3, 2],
      widthUnits: 'pixels',
      outlineWidthScale: 1.6,
      pickable: true
    }),
    new PathMarkerLayer({
      id: 'webgpu-test-path-markers',
      coordinateSystem: 'cartesian',
      data: [
        {
          path: [
            [-28, 40],
            [0, 45],
            [28, 38]
          ],
          direction: PathDirection.FORWARD
        }
      ],
      getPath: datum => datum.path,
      getDirection: datum => datum.direction,
      getColor: [124, 58, 237, 255],
      getMarkerColor: [124, 58, 237, 255],
      getMarkerPercentages: () => [0.5],
      getWidth: 3,
      getDashArray: [4, 2],
      widthUnits: 'pixels',
      sizeScale: 8,
      pickable: true
    }),
    new DependencyArrowLayer({
      id: 'webgpu-test-path-dependency',
      coordinateSystem: 'cartesian',
      data: [
        {
          path: [
            [-28, 24],
            [0, 18],
            [28, 24]
          ]
        }
      ],
      mode: 'path',
      getPath: datum => datum.path,
      getColor: [239, 68, 68, 255],
      getWidth: 3,
      markerSizeScale: 8,
      outlineWidthScale: 1.5,
      pickable: true
    }),
    new DependencyArrowLayer({
      id: 'webgpu-test-arc-dependency',
      coordinateSystem: 'cartesian',
      data: [
        {
          path: [
            [-25, 5],
            [25, 5]
          ]
        }
      ],
      mode: 'arc',
      getPath: datum => datum.path,
      getColor: [245, 158, 11, 255],
      getWidth: 2,
      getArcHeight: 8,
      markerSizeScale: 7,
      pickable: true
    }),
    new RoundedRectangleLayer({
      id: 'webgpu-test-rounded-graph-node',
      coordinateSystem: 'cartesian',
      data: [{position: [-12, -36, 0]}],
      getPosition: datum => datum.position,
      stylesheet: nodeStylesheet,
      pickable: true
    }),
    new PathEdgeLayer({
      id: 'webgpu-test-graph-path-edge',
      coordinateSystem: 'cartesian',
      data: [
        {
          layout: {
            sourcePosition: [-28, -52, 0],
            controlPoints: [[0, -45, 0]],
            targetPosition: [28, -52, 0]
          }
        }
      ],
      getLayoutInfo: datum => datum.layout,
      getColor: [59, 130, 246, 255],
      getWidth: 3,
      widthUnits: 'pixels',
      pickable: true
    }),
    new EdgeArrowLayer({
      id: 'webgpu-test-graph-edge-arrow',
      coordinateSystem: 'cartesian',
      data: [
        {
          directed: true,
          layout: {
            sourcePosition: [-28, -52, 0],
            targetPosition: [28, -52, 0]
          }
        }
      ],
      getLayoutInfo: datum => datum.layout,
      stylesheet: edgeStylesheet,
      pickable: true
    }),
    new TimelineLayer({
      id: 'webgpu-test-timeline',
      coordinateSystem: 'cartesian',
      data: [
        {
          id: 'track',
          clips: [
            {
              id: 'clip-a',
              startMs: 0,
              endMs: 450,
              color: [14, 165, 233, 255]
            },
            {
              id: 'clip-b',
              startMs: 520,
              endMs: 900,
              color: [168, 85, 247, 255]
            }
          ]
        }
      ],
      timelineStart: 0,
      timelineEnd: 1000,
      currentTimeMs: 500,
      x: -30,
      y: -12,
      width: 60,
      trackHeight: 10,
      trackSpacing: 2,
      showAxis: false,
      showClipLabels: false,
      showTrackLabels: false,
      showScrubber: true,
      pickable: true
    }),
    new EditableGeoJsonLayer({
      id: 'webgpu-test-editable-geojson',
      coordinateSystem: 'cartesian',
      data: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [4, -34],
                  [28, -34],
                  [28, -22],
                  [4, -22],
                  [4, -34]
                ]
              ]
            }
          },
          {
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'LineString',
              coordinates: [
                [-28, -20],
                [-18, -12],
                [-6, -18]
              ]
            }
          }
        ]
      },
      mode: ModifyMode,
      selectedFeatureIndexes: [0],
      pickingLineWidthExtraPixels: 6,
      getFillColor: [8, 145, 178, 120],
      getLineColor: [14, 116, 144, 255],
      getLineWidth: 2,
      onEdit: () => {},
      pickable: true
    }),
    new HorizonGraphLayer({
      id: 'webgpu-test-horizon',
      coordinateSystem: 'cartesian',
      data: new Float32Array([0, 25, -25, 50, -50, 100]),
      x: -30,
      y: 15,
      width: 60,
      height: 15,
      yAxisScale: 100,
      bands: 2
    }),
    new MultiHorizonGraphLayer({
      id: 'webgpu-test-multi-horizon',
      coordinateSystem: 'cartesian',
      data: [
        {values: new Float32Array([0, 25, -25, 50]), scale: 100},
        {values: new Float32Array([50, -50, 25, 0]), scale: 100}
      ],
      getSeries: datum => datum.values,
      getScale: datum => datum.scale,
      x: -30,
      y: -5,
      width: 60,
      height: 18,
      dividerWidth: 2,
      bands: 2
    })
  ];
}

class BackendTestDeck extends Deck<OrthographicView> {
  pause(): void {
    this.animationLoop?.stop();
  }
  resume(): void {
    this.layerManager?.setNeedsRedraw('waiting for WebGPU pipelines and layer data');
    this.animationLoop?.start();
  }
  getPendingLayers(): string[] {
    return (
      this.layerManager
        ?.getLayers()
        .filter(
          layer =>
            !layer.isLoaded ||
            (this.device.type === 'webgpu' &&
              layer.getModels().some(model => model.pipeline.isPending))
        )
        .map(layer => layer.id) ?? []
    );
  }
}

async function renderPortableLayers(type: 'webgl' | 'webgpu'): Promise<void> {
  const parent = document.createElement('div');
  parent.style.width = '128px';
  parent.style.height = '128px';
  document.body.append(parent);

  let device: Device | undefined;
  let deck: BackendTestDeck | undefined;
  let nativeDevice: NativeGpuDevice | undefined;
  const validationErrors: string[] = [];
  const captureValidationError = (event: NativeGpuError): void => {
    validationErrors.push(event.error?.message ?? 'Unknown WebGPU validation error.');
  };

  try {
    device = await luma.createDevice({
      type,
      adapters: [webgl2Adapter, webgpuAdapter],
      createCanvasContext: {container: parent, width: 128, height: 128, useDevicePixels: false}
    });
    if (type === 'webgpu') {
      nativeDevice = (device as Device & {handle?: NativeGpuDevice}).handle;
      nativeDevice?.addEventListener('uncapturederror', captureValidationError);
    }

    await new Promise<void>((resolve, reject) => {
      let finished = false;
      const finish = (error?: Error) => {
        finished = true;
        window.clearTimeout(timeout);
        if (error) reject(error);
        else resolve();
      };
      const timeout = window.setTimeout(
        () => {
          finish(
            new Error(
              `Timed out rendering ${type}; pending layers: ${deck?.getPendingLayers().join(', ')}.`
            )
          );
        },
        inject('requireWebGPU') ? 50_000 : 10_000
      );

      deck = new BackendTestDeck({
        device,
        parent,
        width: 128,
        height: 128,
        useDevicePixels: false,
        views: new OrthographicView({id: 'webgpu-layer-test', flipY: false}),
        initialViewState: {target: [0, 0, 0], zoom: 0},
        layers: createPortableLayers(),
        onAfterRender: async () => {
          // Do not queue animated frames faster than a software GPU can finish them.
          deck!.pause();
          try {
            const renderedWithPendingLayers = deck!.getPendingLayers().length > 0;
            device!.submit();
            await nativeDevice?.queue.onSubmittedWorkDone();
            if (finished) return;
            if (renderedWithPendingLayers || deck!.getPendingLayers().length) deck!.resume();
            else finish();
          } catch (error) {
            finish(error as Error);
          }
        },
        onError: finish
      });
    });

    await nativeDevice?.queue.onSubmittedWorkDone();
    expect(device.type).toBe(type);
    expect(validationErrors).toEqual([]);
  } finally {
    deck?.pause();
    await nativeDevice?.queue.onSubmittedWorkDone();
    nativeDevice?.removeEventListener('uncapturederror', captureValidationError);
    deck?.finalize();
    device?.destroy();
    parent.remove();
  }
}

describe('community graphics backend compatibility', () => {
  it('renders custom shaders, paths, polygons, graph, timeline, and editing on WebGL2', async () => {
    await renderPortableLayers('webgl');
  }, 60_000);

  it('renders custom shaders, paths, polygons, graph, timeline, and editing on WebGPU', async ({
    skip
  }) => {
    await requireWebGPUAdapter(skip);

    await renderPortableLayers('webgpu');
  }, 60_000);
});

const PICKING_CANVAS_SIZE = 64;
const LEFT = 16;
const RIGHT = 48;
const MIDDLE = 32;

/** Each layer draws item 0 in the left half of the canvas and item 1 in the right half. */
const PICKING_CASES = [
  {
    name: 'BlockLayer',
    backends: ['webgl', 'webgpu'],
    createLayer: () =>
      new BlockLayer({
        id: 'blocks',
        data: [-24, 8],
        sizeUnits: 'pixels',
        getPosition: x => [x, -8, 0],
        getSize: [16, 16],
        getFillColor: [255, 0, 0, 255],
        pickable: true
      })
  },
  {
    name: 'WindTriangleLayer',
    backends: ['webgl', 'webgpu'],
    createLayer: () =>
      new WindTriangleLayer<number>({
        id: 'triangles',
        data: [-16, 16],
        getFirstPosition: x => [x - 12, -12, 0],
        getSecondPosition: x => [x + 12, -12, 0],
        getThirdPosition: x => [x, 12, 0],
        getColor: [255, 0, 0, 255],
        pickable: true
      })
  },
  {
    name: 'GeometryLayer',
    backends: ['webgl', 'webgpu'],
    createLayer: () =>
      new GeometryLayer<number>({
        id: 'markers',
        data: [-16, 16],
        getSourcePosition: x => [x - 8, 0, 0],
        getTargetPosition: x => [x + 8, 0, 0],
        getPositionRatio: 0.5,
        getPickingColor: (_, {index}) => [index + 1, 0, 0],
        markerAnchor: 'center',
        sizeUnits: 'pixels',
        getSize: [16, 16],
        getColor: [255, 0, 0, 255],
        pickable: true
      })
  },
  {
    // The WebGPU shader of this layer has no picking pass.
    name: 'SplatLayer',
    backends: ['webgl'],
    createLayer: () =>
      new SplatLayer({
        id: 'splats',
        data: arrow.tableFromArrays({
          POSITION: [
            [-16, 0, 0],
            [16, 0, 0]
          ],
          opacity: [10, 10],
          scale_0: [1, 1],
          scale_1: [1, 1],
          scale_2: [1, 1],
          rot_0: [1, 1],
          rot_1: [0, 0],
          rot_2: [0, 0],
          rot_3: [0, 0]
        }),
        sizeUnits: 'pixels',
        getColor: [255, 0, 0, 255],
        pickable: true
      })
  }
] as const satisfies {
  name: string;
  backends: readonly ('webgl' | 'webgpu')[];
  createLayer: () => Layer;
}[];

it.for(
  PICKING_CASES.flatMap(({name, backends, createLayer}) =>
    backends.map(backend => ({name, backend, createLayer}))
  )
)(
  '$name draws, picks and highlights each instance on $backend',
  async ({backend, createLayer}, {skip}) => {
    if (backend === 'webgpu') await requireWebGPUAdapter(skip);
    const parent = document.createElement('div');
    parent.style.cssText = `width:${PICKING_CANVAS_SIZE}px;height:${PICKING_CANVAS_SIZE}px`;
    document.body.append(parent);
    const device = await luma.createDevice({
      type: backend,
      adapters: [webgl2Adapter, webgpuAdapter],
      createCanvasContext: {
        container: parent,
        width: PICKING_CANVAS_SIZE,
        height: PICKING_CANVAS_SIZE,
        useDevicePixels: false
      }
    });
    const texture = device.createTexture({
      width: PICKING_CANVAS_SIZE,
      height: PICKING_CANVAS_SIZE,
      format: 'rgba8unorm',
      usage: Texture.RENDER | Texture.COPY_SRC
    });
    const framebuffer = device.createFramebuffer({
      width: PICKING_CANVAS_SIZE,
      height: PICKING_CANVAS_SIZE,
      colorAttachments: [texture],
      depthStencilAttachment: 'depth24plus'
    });
    const errors: string[] = [];
    const deck = new Deck({
      device,
      parent,
      width: PICKING_CANVAS_SIZE,
      height: PICKING_CANVAS_SIZE,
      useDevicePixels: false,
      _framebuffer: framebuffer,
      views: new OrthographicView({id: 'main', flipY: false}),
      initialViewState: {target: [0, 0, 0], zoom: 0},
      layers: [createLayer()],
      onError: error => errors.push(error.message)
    });
    /** Reads the red channel at canvas columns of the middle row. */
    async function readRed(columns: number[]): Promise<number[]> {
      const layout = texture.computeMemoryLayout();
      const output = device.createBuffer({
        byteLength: layout.byteLength,
        usage: Buffer.COPY_DST | Buffer.MAP_READ
      });
      try {
        deck.redraw('instance picking test');
        texture.readBuffer({}, output);
        device.submit();
        const pixels = await output.readAsync();
        return columns.map(column => pixels[MIDDLE * layout.bytesPerRow + column * 4]);
      } finally {
        output.destroy();
      }
    }

    try {
      // WebGPU pipelines compile asynchronously, so the first frames can be empty.
      await expect
        .poll(async () => Math.min(...(await readRed([LEFT, RIGHT]))), {timeout: 20_000})
        .toBeGreaterThan(100);
      expect(await readRed([MIDDLE])).toEqual([0]);
      expect((await deck.pickObjectAsync({x: LEFT, y: MIDDLE}))?.index).toBe(0);
      expect((await deck.pickObjectAsync({x: RIGHT, y: MIDDLE}))?.index).toBe(1);
      expect(await deck.pickObjectAsync({x: MIDDLE, y: MIDDLE})).toBeNull();

      const highlighted = {highlightedObjectIndex: 1, highlightColor: [0, 0, 255, 255]};
      deck.setProps({layers: [createLayer().clone(highlighted)]});
      await expect.poll(async () => (await readRed([RIGHT]))[0], {timeout: 20_000}).toBe(0);
      expect((await readRed([LEFT]))[0]).toBeGreaterThan(100);
      expect(errors).toEqual([]);
    } finally {
      deck.finalize();
      framebuffer.destroy();
      texture.destroy();
      device.destroy();
      parent.remove();
    }
  },
  60_000
);
