// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {
  Deck,
  GlobeView,
  type Layer,
  MapView,
  OrbitView,
  type View,
  type Viewport
} from '@deck.gl/core';
import {ScatterplotLayer, SolidPolygonLayer} from '@deck.gl/layers';
import {luma, type Device} from '@luma.gl/core';
import {webgl2Adapter} from '@luma.gl/core/webgl';
import {webgpuAdapter, type WebGPUDevice} from '@luma.gl/core/webgpu';
import {describe, expect, it} from 'vitest';
import {
  SliceExtension,
  type SliceExtensionProps,
  type SlicePlane
} from '@deck.gl-community/layers/extensions';
import {requireWebGPUAdapter} from '../../common-layers/webgpu-test-utils';

type Point = [number, number, number];
type DeviceType = 'webgl' | 'webgpu';

const FILL = 30;
const WIDTH = 240;
const HEIGHT = 120;
/** Pixels around a projected point to search for its dot. Dots are at least 33 pixels apart. */
const SEARCH_RADIUS = 10;

type SceneProps = {
  deviceType: DeviceType;
  rows: Point[];
  view: View;
  initialViewState: Record<string, unknown>;
  coordinateSystem: 'cartesian' | 'lnglat';
  sliceOrigin: Point;
  /** Draws a different layer in place of the dots. */
  makeLayer?: (slicePlanes: SlicePlane[]) => Layer;
};

async function createDevice(deviceType: DeviceType, container: HTMLElement): Promise<Device> {
  return luma.createDevice({
    type: deviceType,
    adapters: [deviceType === 'webgpu' ? webgpuAdapter : webgl2Adapter],
    createCanvasContext: {container, width: WIDTH, height: HEIGHT, useDevicePixels: false}
  });
}

/**
 * Draws one pixel-sized dot per row. After each frame, copies the canvas to a 2D canvas, so that
 * WebGL2 and WebGPU use the same read back. Reads the red channel at each dot.
 */
async function mount({
  deviceType,
  rows,
  view,
  initialViewState,
  coordinateSystem,
  sliceOrigin,
  makeLayer
}: SceneProps) {
  const container = document.createElement('div');
  document.body.append(container);
  const device = await createDevice(deviceType, container);
  const validationErrors: string[] = [];
  if (deviceType === 'webgpu') {
    (device as WebGPUDevice).handle.addEventListener('uncapturederror', event => {
      validationErrors.push(event.error.message);
    });
  }
  const canvas = device.getDefaultCanvasContext().canvas as HTMLCanvasElement;
  const readBack = document.createElement('canvas');
  readBack.width = WIDTH;
  readBack.height = HEIGHT;
  const context2d = readBack.getContext('2d', {willReadFrequently: true})!;

  const extension = new SliceExtension();
  const makeDots = (slicePlanes: SlicePlane[]) =>
    new ScatterplotLayer<Point, SliceExtensionProps>({
      id: 'dots',
      coordinateSystem,
      data: rows,
      getPosition: row => row,
      getRadius: 6,
      radiusUnits: 'pixels',
      // Flat discs. With billboard: true, the deck.gl WGSL ScatterplotLayer adds the pixel offset
      // to geometry.position.xy, and GLSL does not. In the globe projection, the offset then has an
      // up component, and a horizontal plane cuts part of a WebGPU dot.
      billboard: false,
      getFillColor: [FILL, 80, 20],
      pickable: true,
      extensions: [extension],
      sliceOrigin,
      slicePlanes
    });
  const layer = makeLayer || makeDots;
  const errors: string[] = [];
  let frame = 0;
  const deck = new Deck({
    device,
    width: WIDTH,
    height: HEIGHT,
    useDevicePixels: false,
    views: view,
    initialViewState,
    layers: [layer([])],
    onError: error => errors.push(error.message),
    onAfterRender() {
      context2d.clearRect(0, 0, WIDTH, HEIGHT);
      context2d.drawImage(canvas, 0, 0, WIDTH, HEIGHT);
      frame++;
    }
  });
  const points = () => rows.map(row => deck.getViewports()[0].project(row).map(Math.round));

  const scene = {
    errors,
    validationErrors,
    points,
    // In the globe projection at low zoom, the GPU draws a dot some pixels away from the CPU
    // projection (float32 trigonometry). In a window around each point, read the highest red of
    // the most opaque pixels. Edge pixels are partly transparent and their color is not exact.
    colors: () =>
      points().map(([x, y]) => {
        const r = SEARCH_RADIUS;
        const data = context2d.getImageData(x - r, y - r, 2 * r + 1, 2 * r + 1).data;
        let red = 0;
        let alpha = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] > alpha || (data[i + 3] === alpha && data[i] > red)) {
            alpha = data[i + 3];
            red = data[i];
          }
        }
        return red;
      }),
    // Asynchronous picking works on both devices; WebGPU has no synchronous read back
    picks: async () => {
      const objects: (Point | null)[] = [];
      for (const [x, y] of points()) {
        const info = await deck.pickObjectAsync({x, y, radius: SEARCH_RADIUS});
        objects.push((info?.object as Point) ?? null);
      }
      return objects;
    },
    viewport: () => deck.getViewports()[0],
    /** Red, green, blue and alpha of each canvas pixel. */
    image: () => context2d.getImageData(0, 0, WIDTH, HEIGHT).data,
    /** True when the layer is pickable at exactly this pixel. */
    isPicked: async ([x, y]: number[]) => (await deck.pickObjectAsync({x, y}))?.index === 0,
    async render(slicePlanes: SlicePlane[]) {
      const before = frame;
      deck.setProps({layers: [layer(slicePlanes)]});
      await expect.poll(() => frame, {timeout: 20_000}).toBeGreaterThan(before);
      if (deviceType !== 'webgpu') return;
      // WebGPU builds pipelines asynchronously: draw again when every model is ready
      const current = deck.props.layers[0] as Layer;
      await expect
        .poll(
          () => current.getModels().every(model => model.pipeline && !model.pipeline.isPending),
          {timeout: 20_000}
        )
        .toBe(true);
      const ready = frame;
      deck.redraw('slice test');
      await expect.poll(() => frame).toBeGreaterThan(ready);
    },
    finalize() {
      deck.finalize();
      device.destroy();
      container.remove();
    }
  };
  return scene;
}

/** Runs the same steps on a scene and returns the colors and picks after each step. */
async function runSteps(
  props: SceneProps,
  steps: SlicePlane[][]
): Promise<{colors: number[][]; picks: (Point | null)[][]}> {
  const scene = await mount(props);
  const colors: number[][] = [];
  const picks: (Point | null)[][] = [];
  try {
    for (const planes of steps) {
      await scene.render(planes);
      colors.push(scene.colors());
      picks.push(await scene.picks());
    }
    expect(scene.errors).toEqual([]);
    expect(scene.validationErrors).toEqual([]);
  } finally {
    scene.finalize();
  }
  return {colors, picks};
}

const ORIGIN: Point = [-74.01, 40.71, 0];
const METERS_PER_DEGREE_LNG = 111319.49 * Math.cos((40.71 * Math.PI) / 180);
const METERS_PER_DEGREE_LAT = 111319.49;

/**
 * Geospatial scene: dots 40 m west and east, 30 m north, and one 20 m above the origin. `scale`
 * multiplies the horizontal distances, so that the dots stay apart on the screen at low zoom.
 */
function getGeoScene(scale: number): {rows: Point[]; steps: SlicePlane[][]} {
  return {
    rows: [
      [ORIGIN[0] - (40 * scale) / METERS_PER_DEGREE_LNG, ORIGIN[1], 0],
      [ORIGIN[0] + (40 * scale) / METERS_PER_DEGREE_LNG, ORIGIN[1], 0],
      [ORIGIN[0], ORIGIN[1] + (30 * scale) / METERS_PER_DEGREE_LAT, 0],
      [ORIGIN[0], ORIGIN[1], 20]
    ],
    steps: [
      [],
      // East of 30 m
      [{normal: [1, 0, 0], offset: 30 * scale}],
      // North of 20 m
      [{normal: [0, 1, 0], offset: 20 * scale}],
      // Above 10 m
      [{normal: [0, 0, 1], offset: 10}],
      // East of 50 m west: removes all
      [{normal: [1, 0, 0], offset: -50 * scale}]
    ]
  };
}
const NEAR = getGeoScene(1);
// GlobeView uses a GlobeViewport at zoom 12 and lower, and a WebMercatorViewport above zoom 12
const FAR = getGeoScene(64);
const D = FILL;
const GEO_EXPECTED_COLORS = [
  [D, D, D, D],
  [D, 0, D, D],
  [D, D, 0, D],
  [D, D, D, 0],
  [0, 0, 0, 0]
];

// Orbit scene: dots at x = -10 and x = 10, and one 8 units up. No dot is on a plane: a point on a
// plane can fall on either side after float32 rounding.
const ORBIT_ROWS: Point[] = [
  [-10, 0, 0],
  [10, 0, 0],
  [-2, 0, 8]
];
const ORBIT_STEPS: SlicePlane[][] = [
  [],
  [{normal: [1, 0, 0]}],
  [{normal: [1, 0, 0]}, {normal: [0, 0, 1], offset: 4}]
];
const ORBIT_EXPECTED_COLORS = [
  [D, D, D],
  [D, 0, D],
  [D, 0, 0]
];

const SCENES: {
  name: string;
  props: Omit<SceneProps, 'deviceType' | 'view'>;
  view: () => View;
  steps: SlicePlane[][];
  expected: number[][];
}[] = [
  {
    name: 'OrbitView',
    view: () => new OrbitView({orbitAxis: 'Z'}),
    props: {
      rows: ORBIT_ROWS,
      initialViewState: {target: [0, 0, 0], rotationX: 30, rotationOrbit: 20, zoom: 2.5},
      coordinateSystem: 'cartesian',
      sliceOrigin: [0, 0, 0]
    },
    steps: ORBIT_STEPS,
    expected: ORBIT_EXPECTED_COLORS
  },
  {
    name: 'MapView',
    view: () => new MapView(),
    props: {
      rows: NEAR.rows,
      initialViewState: {longitude: ORIGIN[0], latitude: ORIGIN[1], zoom: 16, pitch: 0},
      coordinateSystem: 'lnglat',
      sliceOrigin: ORIGIN
    },
    steps: NEAR.steps,
    expected: GEO_EXPECTED_COLORS
  },
  {
    name: 'GlobeView at zoom 10 (globe projection)',
    view: () => new GlobeView(),
    props: {
      rows: FAR.rows,
      initialViewState: {longitude: ORIGIN[0], latitude: ORIGIN[1], zoom: 10},
      coordinateSystem: 'lnglat',
      sliceOrigin: ORIGIN
    },
    steps: FAR.steps,
    expected: GEO_EXPECTED_COLORS
  },
  {
    name: 'GlobeView at zoom 16 (Web Mercator projection)',
    view: () => new GlobeView(),
    props: {
      rows: NEAR.rows,
      initialViewState: {longitude: ORIGIN[0], latitude: ORIGIN[1], zoom: 16},
      coordinateSystem: 'lnglat',
      sliceOrigin: ORIGIN
    },
    steps: NEAR.steps,
    expected: GEO_EXPECTED_COLORS
  }
];

/** A row is pickable exactly when its dot is drawn. */
function expectedPicks(rows: Point[], colors: number[][]): (Point | null)[][] {
  return colors.map(step => step.map((color, i) => (color ? rows[i] : null)));
}

describe.each(SCENES)('SliceExtension in $name', ({view, props, steps, expected}) => {
  const results: Partial<Record<DeviceType, number[][]>> = {};

  it('cuts drawing and picking on WebGL2', async () => {
    const {colors, picks} = await runSteps({...props, view: view(), deviceType: 'webgl'}, steps);
    expect(colors).toEqual(expected);
    expect(picks, 'A cut dot cannot be picked').toEqual(expectedPicks(props.rows, expected));
    results.webgl = colors;
  }, 120_000);

  it('cuts drawing and picking on WebGPU, with the same result as WebGL2', async ({skip}) => {
    await requireWebGPUAdapter(skip);
    const {colors, picks} = await runSteps({...props, view: view(), deviceType: 'webgpu'}, steps);
    expect(colors).toEqual(expected);
    if (results.webgl) expect(colors).toEqual(results.webgl);
    expect(picks, 'A cut dot cannot be picked').toEqual(expectedPicks(props.rows, expected));
  }, 120_000);
});

/** Half the width and the height of an extruded box with its center at x = 0, y = 0. */
const BOX = {half: 10, height: 12};
/** A tilted plane that goes through the roof and the walls of the box. */
const TILTED: Required<SlicePlane> = {normal: [2, -1, 2], offset: 3};

/** Returns whether a camera ray through a pixel meets a part of the box that `plane` keeps. */
function isBoxDrawn(viewport: Viewport, x: number, y: number, plane: Required<SlicePlane>) {
  const {half, height} = BOX;
  const start = viewport.unproject([x + 0.5, y + 0.5, 0]);
  const end = viewport.unproject([x + 0.5, y + 0.5, 0.9]);
  // Four walls and the roof. An extruded polygon has no floor.
  const faces = [
    [0, -half],
    [0, half],
    [1, -half],
    [1, half],
    [2, height]
  ];
  return faces.some(([axis, value]) => {
    const t = (value - start[axis]) / (end[axis] - start[axis]);
    const point = start.map((component, i) => component + t * (end[i] - component));
    point[axis] = value;
    const isOnFace =
      Math.abs(point[0]) <= half &&
      Math.abs(point[1]) <= half &&
      point[2] >= 0 &&
      point[2] <= height;
    const distance =
      point.reduce((sum, component, i) => sum + component * plane.normal[i], 0) /
      Math.hypot(...plane.normal);
    return isOnFace && distance <= plane.offset;
  });
}

describe('SliceExtension on a 3D surface', () => {
  it.for(['webgl', 'webgpu'] as const)(
    'cuts an extruded polygon at a tilted plane on %s',
    {timeout: 120_000},
    async (deviceType, {skip}) => {
      if (deviceType === 'webgpu') await requireWebGPUAdapter(skip);
      const {half, height} = BOX;
      const extension = new SliceExtension();
      const scene = await mount({
        deviceType,
        rows: [],
        view: new OrbitView({orbitAxis: 'Z'}),
        initialViewState: {target: [0, 0, 6], rotationX: 30, rotationOrbit: 20, zoom: 2},
        coordinateSystem: 'cartesian',
        sliceOrigin: [0, 0, 0],
        makeLayer: slicePlanes =>
          new SolidPolygonLayer<Point[], SliceExtensionProps>({
            id: 'box',
            coordinateSystem: 'cartesian',
            data: [
              [
                [-half, -half, 0],
                [half, -half, 0],
                [half, half, 0],
                [-half, half, 0]
              ]
            ],
            getPolygon: polygon => polygon,
            extruded: true,
            getElevation: height,
            getFillColor: [200, 200, 200],
            pickable: true,
            extensions: [extension],
            sliceOrigin: [0, 0, 0],
            slicePlanes
          })
      });
      try {
        for (const planes of [[], [TILTED]]) {
          await scene.render(planes);
          const viewport = scene.viewport();
          const image = scene.image();
          const plane = planes[0] || {normal: [0, 0, 1], offset: Infinity};
          const drawn = Array.from({length: WIDTH * HEIGHT}, (_, i) =>
            isBoxDrawn(viewport, i % WIDTH, Math.floor(i / WIDTH), plane)
          );
          const inside: number[][] = [];
          const cut: number[][] = [];
          const wrong: number[][] = [];
          for (let y = 1; y < HEIGHT - 1; y++) {
            for (let x = 1; x < WIDTH - 1; x++) {
              const i = y * WIDTH + x;
              // An edge can fall on either side of a pixel center, so skip the pixels at an edge
              const isEdge = [-1, 0, 1].some(dy =>
                [-1, 0, 1].some(dx => drawn[i + dy * WIDTH + dx] !== drawn[i])
              );
              if (isEdge) continue; // eslint-disable-line no-continue
              // The background is black. A WebGPU canvas is opaque, so alpha cannot tell them apart.
              if (image[4 * i] > 30 !== drawn[i]) wrong.push([x, y]);
              if (drawn[i]) inside.push([x, y]);
              else if (isBoxDrawn(viewport, x, y, {normal: [0, 0, 1], offset: Infinity}))
                cut.push([x, y]);
            }
          }
          expect(wrong, `${planes.length} planes`).toEqual([]);
          expect(inside.length, 'pixels of the box').toBeGreaterThan(1000);
          expect(await scene.isPicked(inside[Math.floor(inside.length / 2)])).toBe(true);
          if (planes.length === 0) {
            expect(cut).toEqual([]);
          } else {
            expect(cut.length, 'pixels that the plane removes').toBeGreaterThan(500);
            expect(await scene.isPicked(cut[Math.floor(cut.length / 2)])).toBe(false);
          }
        }
        expect(scene.errors).toEqual([]);
        expect(scene.validationErrors).toEqual([]);
      } finally {
        scene.finalize();
      }
    }
  );
});
