// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {
  type CompositeLayer,
  Deck,
  GlobeView,
  type Layer,
  LayerManager,
  MapView,
  OrbitView,
  WebMercatorViewport
} from '@deck.gl/core';
import {ColumnLayer, PolygonLayer, SolidPolygonLayer} from '@deck.gl/layers';
import {ViewshedEffect} from '@deck.gl-community/layers/effects';
import {FogExtension} from '@deck.gl-community/layers/extensions';
import {Buffer, type Device, type Framebuffer, luma, Texture} from '@luma.gl/core';
import {getTestDevice} from '@luma.gl/core/test-utils';
import {type WebGLDevice, webgl2Adapter} from '@luma.gl/core/webgl';
import {type WebGPUDevice, webgpuAdapter} from '@luma.gl/core/webgpu';
import {afterEach, beforeEach, describe, expect, it, test} from 'vitest';
import {requireWebGPUAdapter} from '../common-layers/webgpu-test-utils';
import {SplatLayer, TreeLayer, type TreeSpec} from '../../src';
import {
  AtmosphereLayer,
  CloudLayer,
  MoonLayer,
  StarfieldLayer,
  SunLayer
} from '../../src/sky-layers';
import {CasterSceneTracker} from '../../src/effects/viewshed-effect/viewshed-effect';

test('ViewshedEffect#scene tracker', async () => {
  const trackerDevice = await getTestDevice('webgl');
  const viewport = new WebMercatorViewport({
    width: 800,
    height: 600,
    longitude: -74,
    latitude: 40.7,
    zoom: 16
  });
  const layerManager = new LayerManager(trackerDevice!, {viewport});
  const data = [
    {
      polygon: [
        [-74, 40.7],
        [-74.001, 40.7],
        [-74.001, 40.701]
      ],
      height: 10
    }
  ];
  let polygonReads = 0;
  const makeLayer = (height = 10, extra = {}) =>
    new SolidPolygonLayer({
      id: 'buildings',
      data,
      extruded: true,
      getPolygon: d => {
        polygonReads++;
        return d.polygon;
      },
      getElevation: height,
      ...extra
    });
  const tracker = new CasterSceneTracker();
  layerManager.setLayers([makeLayer()]);
  expect(tracker.update(layerManager.getLayers()), 'first frame').toBe(true);
  expect(tracker.update(layerManager.getLayers()), 'same layers').toBe(false);
  layerManager.setLayers([makeLayer()]);
  expect(tracker.update(layerManager.getLayers()), 'new layer with the same props').toBe(false);
  layerManager.setLayers([makeLayer(20)]);
  expect(tracker.update(layerManager.getLayers()), 'changed prop').toBe(true);
  layerManager.setLayers([makeLayer(20, {shadowEnabled: false})]);
  expect(tracker.update(layerManager.getLayers()), 'caster removed').toBe(true);
  expect(tracker.update(layerManager.getLayers()), 'no casters').toBe(false);
  const trigger = (value: number) => ({updateTriggers: {getPolygon: value}});
  layerManager.setLayers([makeLayer(20, trigger(1))]);
  expect(tracker.update(layerManager.getLayers()), 'caster added').toBe(true);
  layerManager.setLayers([makeLayer(20, trigger(1))]);
  expect(tracker.update(layerManager.getLayers()), 'same update trigger').toBe(false);
  layerManager.setLayers([makeLayer(20, trigger(2))]);
  expect(tracker.update(layerManager.getLayers()), 'new update trigger').toBe(true);
  const triggerList = (...values: number[]) => ({updateTriggers: {getPolygon: values}});
  layerManager.setLayers([makeLayer(20, triggerList(1, 2))]);
  expect(tracker.update(layerManager.getLayers()), 'trigger is a list').toBe(true);
  layerManager.setLayers([makeLayer(20, triggerList(1))]);
  expect(tracker.update(layerManager.getLayers()), 'shorter trigger list').toBe(true);
  // deck.gl does not update a layer when a trigger name is removed, so the maps stay correct.
  const readsBefore = polygonReads;
  expect(readsBefore).toBeGreaterThan(0);
  layerManager.setLayers([makeLayer(20)]);
  expect(polygonReads, 'deck.gl keeps the geometry').toBe(readsBefore);
  expect(tracker.update(layerManager.getLayers()), 'removed trigger name').toBe(false);
  layerManager.setLayers([makeLayer(20, trigger(2))]);
  expect(tracker.update(layerManager.getLayers()), 'trigger name added').toBe(true);
  layerManager.setLayers([makeLayer(20, {...trigger(2), extensions: [new FogExtension()]})]);
  expect(tracker.update(layerManager.getLayers()), 'extension added').toBe(true);
  layerManager.setLayers([makeLayer(20, {...trigger(2), extensions: [new FogExtension()]})]);
  expect(tracker.update(layerManager.getLayers()), 'equal extension').toBe(false);
  layerManager.finalize();
});

// ---- Rendered checks on WebGL2 and WebGPU ----

const SIZE = 256;
const HIDDEN: [number, number, number, number] = [1, 0, 0, 1];
const VISIBLE: [number, number, number, number] = [0, 1, 0, 1];
/** A wall east of the observer: x 20..30, y -40..40, 50 high. */
const WALL = {min: [20, -40, 0], max: [30, 40, 50]};
const OBSERVER: [number, number, number] = [-40, 0, 10];

const square = (min: number[], max: number[]) => [
  [min[0], min[1]],
  [max[0], min[1]],
  [max[0], max[1]],
  [min[0], max[1]]
];
// Constant data: layers that are created again with the same data do not change.
const GROUND_DATA = [square([-120, -120], [120, 120])];
const WALL_DATA = [square(WALL.min, WALL.max)];

let deck: Deck | undefined;
let container: HTMLDivElement | undefined;
let device: Device | undefined;
let framebuffer: Framebuffer | undefined;
let colorTexture: Texture | undefined;
const validationErrors: string[] = [];

function makeLayers(wallHeight = WALL.max[2]) {
  return [
    new SolidPolygonLayer({
      id: 'ground',
      data: GROUND_DATA,
      coordinateSystem: 'cartesian',
      getPolygon: d => d,
      getFillColor: [128, 128, 128]
    }),
    new SolidPolygonLayer({
      id: 'wall',
      data: WALL_DATA,
      coordinateSystem: 'cartesian',
      extruded: true,
      getPolygon: d => d,
      getElevation: wallHeight,
      getFillColor: [128, 128, 128]
    })
  ];
}

/** CPU line of sight: true if the segment from the eye to the target misses the wall box. */
function lineOfSight(eye: number[], target: number[]): boolean {
  let near = 0;
  let far = 1;
  for (let i = 0; i < 3; i++) {
    const delta = target[i] - eye[i];
    if (Math.abs(delta) < 1e-9) {
      if (eye[i] < WALL.min[i] || eye[i] > WALL.max[i]) return true;
      continue;
    }
    let t0 = (WALL.min[i] - eye[i]) / delta;
    let t1 = (WALL.max[i] - eye[i]) / delta;
    if (t0 > t1) [t0, t1] = [t1, t0];
    near = Math.max(near, t0);
    far = Math.min(far, t1);
    if (near > far) return true;
  }
  return far < 1e-6;
}

async function readFrame(): Promise<Uint8Array> {
  if (device!.type === 'webgl') {
    const gl = (device as WebGLDevice).gl;
    const pixels = new Uint8Array(SIZE * SIZE * 4);
    gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return pixels;
  }
  device!.submit();
  const buffer = device!.createBuffer({
    byteLength: SIZE * SIZE * 4,
    usage: Buffer.COPY_DST | Buffer.MAP_READ
  });
  try {
    const encoder = device!.createCommandEncoder();
    encoder.copyTextureToBuffer({
      sourceTexture: colorTexture!,
      destinationBuffer: buffer,
      bytesPerRow: SIZE * 4,
      width: SIZE,
      height: SIZE
    });
    device!.submit(encoder.finish());
    const data = await buffer.readAsync();
    const pixels = new Uint8Array(data.length);
    // Normalize the texture origin to WebGL's bottom-left pixel.
    for (let y = 0; y < SIZE; y++) {
      pixels.set(data.subarray(y * SIZE * 4, (y + 1) * SIZE * 4), (SIZE - 1 - y) * SIZE * 4);
    }
    return pixels;
  } finally {
    buffer.destroy();
  }
}

function withSubLayers(layers: Layer[]): Layer[] {
  return layers.flatMap(layer =>
    layer.isComposite
      ? [layer, ...withSubLayers((layer as unknown as CompositeLayer).getSubLayers())]
      : [layer]
  );
}

/** Renders until the layers and pipelines are ready, then reads the frame. */
function renderFrame(
  effect: ViewshedEffect | null,
  layers: Layer[] = makeLayers(),
  rotationOrbit = 0,
  geoView?: {view: MapView | GlobeView; viewState: Record<string, number>}
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    let frames = 0;
    let captured = false;
    const onAfterRender = () => {
      if (captured || !device) return;
      device.submit();
      const done =
        device!.type === 'webgpu'
          ? (device as WebGPUDevice).handle.queue.onSubmittedWorkDone()
          : Promise.resolve();
      done.then(() => {
        if (captured || !device) return;
        const pending = withSubLayers(layers).some(
          layer =>
            !layer.isLoaded ||
            (device!.type === 'webgpu' && layer.getModels().some(model => model.pipeline.isPending))
        );
        if (pending || frames++ < 2) return;
        captured = true;
        readFrame().then(resolve, reject);
      }, reject);
    };
    const viewState = geoView?.viewState ?? {
      target: [0, 0, 0],
      zoom: 0,
      rotationX: 90,
      rotationOrbit
    };
    if (deck) {
      deck.setProps({
        layers,
        effects: effect ? [effect] : [],
        viewState,
        onAfterRender,
        onError: reject
      });
    } else {
      deck = new Deck({
        device,
        _framebuffer: device!.type === 'webgpu' ? framebuffer : undefined,
        parent: container,
        width: SIZE,
        height: SIZE,
        useDevicePixels: false,
        _animate: true,
        views: geoView?.view ?? new OrbitView({orbitAxis: 'Z', orthographic: true}),
        viewState,
        layers,
        effects: effect ? [effect] : [],
        onAfterRender,
        onError: reject
      });
    }
  });
}

/** Projects a scene point to a pixel. The default scene uses the points as positions. */
type ToPixel = (point: number[]) => number[];
const toScenePixel: ToPixel = ([x, y]) => deck!.getViewports()[0].project([x, y, 0]);

/** Returns the pixel color under a ground point. */
function pixelAt(pixels: Uint8Array, point: number[], toPixel = toScenePixel): number[] {
  const [x, y] = toPixel(point);
  const i = ((SIZE - 1 - Math.round(y)) * SIZE + Math.round(x)) * 4;
  return [pixels[i], pixels[i + 1], pixels[i + 2]];
}

/** Returns the center pixel of the blue marker. */
function findMarker(pixels: Uint8Array): number[] {
  let count = 0;
  const sum = [0, 0];
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i] < 50 && pixels[i + 1] < 50 && pixels[i + 2] > 200) {
      count++;
      sum[0] += (i / 4) % SIZE;
      sum[1] += SIZE - 1 - Math.floor(i / 4 / SIZE);
    }
  }
  expect(count, 'marker pixels').toBeGreaterThan(20);
  return sum.map(value => value / count);
}

function classify([r, g, b]: number[]): 'visible' | 'hidden' | string {
  if (r > 150 && g < 80 && b < 80) return 'hidden';
  if (g > 150 && r < 80 && b < 80) return 'visible';
  return `untinted ${r},${g},${b}`;
}

/** Ground samples on a 4-unit grid, without the wall and the cells next to shadow edges. */
function groundSamples(eye: number[], range: number) {
  const samples: {point: number[]; visible: boolean}[] = [];
  for (let x = -100; x <= 100; x += 4) {
    for (let y = -100; y <= 100; y += 4) {
      const point = [x + 1, y + 1, 0];
      const distance = Math.hypot(point[0] - eye[0], point[1] - eye[1], eye[2]);
      if (distance > range - 3 || distance < 3) continue;
      if (x + 1 > WALL.min[0] - 2 && x + 1 < WALL.max[0] + 2 && Math.abs(y + 1) < WALL.max[1] + 2) {
        continue;
      }
      const visible = lineOfSight(eye, point);
      const boundary = [
        [2, 0],
        [-2, 0],
        [0, 2],
        [0, -2]
      ].some(([dx, dy]) => lineOfSight(eye, [point[0] + dx, point[1] + dy, 0]) !== visible);
      if (!boundary) samples.push({point, visible});
    }
  }
  return samples;
}

/** Compares the tint with the CPU line of sight at every sample. */
function expectAgreement(
  pixels: Uint8Array,
  samples: ReturnType<typeof groundSamples>,
  toPixel?: ToPixel
) {
  let agree = 0;
  let compared = 0;
  for (const sample of samples) {
    const gpu = classify(pixelAt(pixels, sample.point, toPixel));
    if (gpu !== 'visible' && gpu !== 'hidden') continue;
    compared++;
    if ((gpu === 'visible') === sample.visible) agree++;
  }
  expect(samples.filter(sample => !sample.visible).length, 'hidden samples').toBeGreaterThan(50);
  expect(compared / samples.length, 'tinted samples').toBeGreaterThan(0.98);
  expect(agree / compared, 'agreement').toBeGreaterThanOrEqual(0.99);
}

const ORIGIN = [-74.01, 40.71];
const METERS_PER_DEGREE_LAT = 111319.49;
const METERS_PER_DEGREE_LNG = METERS_PER_DEGREE_LAT * Math.cos((ORIGIN[1] * Math.PI) / 180);

/** GlobeView uses a GlobeViewport at zoom 12 and lower, and a WebMercatorViewport above it. */
const GEO_SCENES = [
  {name: 'MapView', view: () => new MapView(), zoom: 16, scale: 1},
  {name: 'GlobeView at zoom 16 (Web Mercator)', view: () => new GlobeView(), zoom: 16, scale: 1},
  {name: 'GlobeView at zoom 12 (globe)', view: () => new GlobeView(), zoom: 12, scale: 16}
];

/** Local meters times `scale` around ORIGIN to a geospatial position. */
const toGeoPosition =
  (scale = 1) =>
  ([x, y, z = 0]: number[]): [number, number, number] => [
    ORIGIN[0] + (x * scale) / METERS_PER_DEGREE_LNG,
    ORIGIN[1] + (y * scale) / METERS_PER_DEGREE_LAT,
    z * scale
  ];

const MARKER_CENTER = [-76, -76];
const MARKER_DATA = [square([-80, -80], [-72, -72])];

function makeGeoLayers(toPosition: (point: number[]) => number[], scale: number) {
  const toPolygons = (data: number[][][]) => data.map(polygon => polygon.map(toPosition));
  return [
    new SolidPolygonLayer({
      id: 'ground',
      data: toPolygons(GROUND_DATA),
      getPolygon: d => d,
      getFillColor: [128, 128, 128]
    }),
    new SolidPolygonLayer({
      id: 'wall',
      data: toPolygons(WALL_DATA),
      extruded: true,
      getPolygon: d => d,
      getElevation: WALL.max[2] * scale,
      getFillColor: [128, 128, 128]
    }),
    new SolidPolygonLayer<number[][], {shadowEnabled: boolean; viewshedEnabled: boolean}>({
      id: 'marker',
      data: toPolygons(MARKER_DATA),
      getPolygon: d => d,
      getFillColor: [0, 0, 255],
      parameters: {depthCompare: 'always'},
      shadowEnabled: false,
      viewshedEnabled: false
    })
  ];
}

describe.each(['webgl', 'webgpu'] as const)('ViewshedEffect %s rendering', {
  timeout: 120000
}, backend => {
  beforeEach(async ({skip}) => {
    if (backend === 'webgpu') await requireWebGPUAdapter(skip);
    container = document.createElement('div');
    container.style.cssText = `width: ${SIZE}px; height: ${SIZE}px`;
    document.body.appendChild(container);
    device = await luma.createDevice({
      type: backend,
      adapters: [webgl2Adapter, webgpuAdapter],
      createCanvasContext: {container, width: SIZE, height: SIZE, useDevicePixels: false}
    });
    if (backend === 'webgpu') {
      (device as WebGPUDevice).handle.addEventListener('uncapturederror', event => {
        validationErrors.push(event.error.message);
      });
    }
    colorTexture = device.createTexture({
      width: SIZE,
      height: SIZE,
      format: 'rgba8unorm',
      usage: Texture.RENDER_ATTACHMENT | Texture.COPY_SRC
    });
    framebuffer = device.createFramebuffer({
      width: SIZE,
      height: SIZE,
      colorAttachments: [colorTexture],
      depthStencilAttachment: 'depth24plus'
    });
  });

  afterEach(async () => {
    if (device?.type === 'webgpu')
      await (device as WebGPUDevice).handle.queue.onSubmittedWorkDone();
    deck?.finalize();
    framebuffer?.destroy();
    colorTexture?.destroy();
    device?.destroy();
    if (device?.type === 'webgl') {
      (device as WebGLDevice).gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
    container?.remove();
    deck = undefined;
    device = undefined;
    expect(validationErrors.splice(0)).toEqual([]);
  });

  it('agrees with a CPU line of sight on at least 99% of ground samples', async () => {
    const range = 150;
    const effect = new ViewshedEffect({
      observers: [{position: OBSERVER}],
      range,
      mapSize: 512,
      hiddenColor: HIDDEN,
      visibleColor: VISIBLE
    });
    const pixels = await renderFrame(effect);
    expectAgreement(pixels, groundSamples(OBSERVER, range));
    // Out of range: no tint
    expect(classify(pixelAt(pixels, [100, 100, 0]))).toMatch(/^untinted/);
  });

  it.each(GEO_SCENES)('agrees with a CPU line of sight in $name', async ({view, zoom, scale}) => {
    // The orbit scene in local meters times `scale`, around ORIGIN.
    const toPosition = toGeoPosition(scale);
    const layers = makeGeoLayers(toPosition, scale);
    const effect = new ViewshedEffect({
      observers: [{position: toPosition(OBSERVER)}],
      range: 150 * scale,
      nearPlane: scale,
      normalBias: 0.5 * scale,
      mapSize: 512,
      hiddenColor: HIDDEN,
      visibleColor: VISIBLE
    });
    const viewState = {longitude: ORIGIN[0], latitude: ORIGIN[1], zoom};
    const pixels = await renderFrame(effect, layers, 0, {view: view(), viewState});
    // A perspective camera above the origin: leave out the ground that the wall covers.
    const unitsPerPixel = (METERS_PER_DEGREE_LNG * 360) / (512 * 2 ** zoom) / scale;
    const camera = [0, 0, 1.5 * SIZE * unitsPerPixel];
    const samples = groundSamples(OBSERVER, 150).filter(
      ({point: [x, y]}) =>
        Math.max(Math.abs(x), Math.abs(y)) < 0.35 * SIZE * unitsPerPixel &&
        [-3, 0, 3].every(dx => [-3, 0, 3].every(dy => lineOfSight(camera, [x + dx, y + dy, 0])))
    );
    // On a globe, the GPU draws all geometry some pixels away from the CPU projection (32-bit
    // trigonometry). The marker has no tint and measures that offset.
    const project = (point: number[]) => deck!.getViewports()[0].project(toPosition(point));
    const marker = findMarker(pixels);
    const expected = project(MARKER_CENTER);
    expectAgreement(pixels, samples, point => {
      const [x, y] = project(point);
      return [x + marker[0] - expected[0], y + marker[1] - expected[1]];
    });
  });

  it('keeps the maps until the observer or a casting layer changes', async () => {
    const effect = new ViewshedEffect({
      observers: [{position: OBSERVER}],
      range: 150,
      mapSize: 256
    });
    await renderFrame(effect);
    const {mapRenders} = effect.stats;
    expect(mapRenders).toBeGreaterThan(0);
    // The camera turns, the layers are created again with the same props: use the cache.
    await renderFrame(effect, makeLayers(), 30);
    expect(effect.stats.mapRenders, 'camera move').toBe(mapRenders);
    expect(effect.stats.cacheHits).toBeGreaterThan(0);
    // A taller wall must draw the maps again.
    await renderFrame(effect, makeLayers(60), 30);
    expect(effect.stats.mapRenders, 'wall changed').toBeGreaterThan(mapRenders);
    const afterWall = effect.stats.mapRenders;
    effect.setProps({...effect.props, observers: [{position: [-40, 10, 10]}]});
    await renderFrame(effect, makeLayers(60), 30);
    expect(effect.stats.mapRenders, 'observer moved').toBeGreaterThan(afterWall);
    const afterMove = effect.stats.mapRenders;
    effect.setProps({...effect.props, cacheMaps: false});
    await renderFrame(effect, makeLayers(60), 30);
    expect(effect.stats.mapRenders, 'cache off').toBeGreaterThan(afterMove);
  });

  it('draws the maps again when the layer filter adds or removes a casting layer', async () => {
    const effect = new ViewshedEffect({
      observers: [{position: OBSERVER}],
      range: 150,
      mapSize: 256
    });
    /** A ground point behind the wall. */
    const behindWall = [60, 0];
    const isVisible = (pixels: Uint8Array) => {
      const [red, green] = pixelAt(pixels, behindWall);
      return green > red;
    };
    expect(isVisible(await renderFrame(effect)), 'the wall blocks the view').toBe(false);
    const {mapRenders} = effect.stats;
    deck!.setProps({layerFilter: ({layer}) => layer.id !== 'wall'});
    expect(isVisible(await renderFrame(effect)), 'the filter removes the wall').toBe(true);
    const afterFilter = effect.stats.mapRenders;
    expect(afterFilter).toBeGreaterThan(mapRenders);
    // A new filter function with the same result keeps the maps.
    deck!.setProps({layerFilter: ({layer}) => layer.id !== 'wall'});
    await renderFrame(effect);
    expect(effect.stats.mapRenders, 'same casting layers').toBe(afterFilter);
    deck!.setProps({layerFilter: null});
    expect(isVisible(await renderFrame(effect)), 'the wall is back').toBe(false);
  });

  it('draws the layers without a tint after the effect is removed', async () => {
    const effect = new ViewshedEffect({
      observers: [{position: OBSERVER}],
      range: 150,
      mapSize: 256,
      hiddenColor: HIDDEN,
      visibleColor: VISIBLE
    });
    const point = [0, 0, 0];
    expect(classify(pixelAt(await renderFrame(effect), point))).toBe('visible');
    expect(classify(pixelAt(await renderFrame(null), point))).toMatch(/^untinted/);
    // The same instance works again. afterEach checks that WebGPU reported no errors.
    expect(classify(pixelAt(await renderFrame(effect), point))).toBe('visible');
  });

  it('limits the view to the spot cone', async () => {
    // Looking east with a 60 degree cone: the ground behind the observer is not tinted.
    const effect = new ViewshedEffect({
      observers: [{position: OBSERVER, azimuth: 90, elevation: -10, fieldOfView: 60}],
      range: 150,
      mapSize: 256,
      hiddenColor: HIDDEN,
      visibleColor: VISIBLE
    });
    const pixels = await renderFrame(effect);
    expect(classify(pixelAt(pixels, [-80, 0, 0])), 'behind').toMatch(/^untinted/);
    expect(classify(pixelAt(pixels, [-40, 60, 0])), 'to the side').toMatch(/^untinted/);
    expect(classify(pixelAt(pixels, [0, 0, 0])), 'ahead, in front of the wall').toBe('visible');
    expect(classify(pixelAt(pixels, [60, 0, 0])), 'ahead, behind the wall').toBe('hidden');
    // Faces of the cube that the cone cannot reach are not drawn.
    expect(effect.stats.facesSkipped).toBeGreaterThan(0);
  });

  it('colors by the number of observers that see a point', async () => {
    const BOTH: [number, number, number, number] = [0, 0, 1, 1];
    const ONE: [number, number, number, number] = [1, 1, 0, 1];
    const effect = new ViewshedEffect({
      // One observer on each side of the wall
      observers: [{position: OBSERVER}, {position: [90, 0, 10]}],
      range: 150,
      mapSize: 256,
      countColors: [HIDDEN, ONE, BOTH]
    });
    const pixels = await renderFrame(effect);
    const color = (point: number[]) => pixelAt(pixels, point);
    // North of the wall both observers see the ground.
    expect(color([25, 80, 0]), 'both').toEqual([0, 0, 255]);
    // Next to each observer, the wall hides the other one.
    expect(color([0, 0, 0]), 'west only').toEqual([255, 255, 0]);
    expect(color([60, 0, 0]), 'east only').toEqual([255, 255, 0]);
  });

  it('does not change picking', async () => {
    const boxes = [
      square([-60, -20], [-20, 20]),
      square([60, -20], [100, 20]),
      square([60, 80], [100, 110])
    ];
    const columns = [
      [-80, 60, 0],
      [60, 40, 0],
      [0, -80, 0]
    ];
    const makePickable = () => [
      ...makeLayers(),
      new SolidPolygonLayer<number[][]>({
        id: 'boxes',
        data: boxes,
        coordinateSystem: 'cartesian',
        extruded: true,
        getPolygon: d => d,
        getElevation: 2,
        getFillColor: [128, 128, 128],
        pickable: true
      }),
      new ColumnLayer<number[]>({
        id: 'columns',
        data: columns,
        coordinateSystem: 'cartesian',
        diskResolution: 12,
        radius: 10,
        extruded: true,
        getPosition: d => d as [number, number, number],
        getElevation: 4,
        getFillColor: [128, 128, 128],
        pickable: true
      })
    ];
    const targets = [
      ...boxes.map(([[x0, y0], , [x1, y1]]) => [(x0 + x1) / 2, (y0 + y1) / 2]),
      ...columns.map(([x, y]) => [x, y])
    ];
    const pickAll = async () => {
      const picks: (string | null)[] = [];
      for (const target of targets) {
        const [x, y] = toScenePixel(target);
        const pick = await deck!.pickObjectAsync({x, y});
        picks.push(pick && `${pick.layer!.id} ${pick.index}`);
      }
      return picks;
    };
    await renderFrame(null, makePickable());
    const expected = await pickAll();
    expect(expected.slice(0, 3)).toEqual(['boxes 0', 'boxes 1', 'boxes 2']);
    const effect = new ViewshedEffect({
      observers: [{position: OBSERVER}],
      range: 150,
      mapSize: 256,
      hiddenColor: HIDDEN,
      visibleColor: VISIBLE
    });
    const pixels = await renderFrame(effect, makePickable());
    expect(classify(pixelAt(pixels, targets[0])), 'visible box').toBe('visible');
    expect(classify(pixelAt(pixels, targets[1])), 'hidden box').toBe('hidden');
    expect(await pickAll()).toEqual(expected);
    // New maps replace the bound ones before the next frame.
    effect.setProps({...effect.props, mapSize: 128});
    expect(await pickAll()).toEqual(expected);
  });

  it('keeps the color of a composite layer with viewshedEnabled: false', async () => {
    const makePatch = (viewshedEnabled: boolean) =>
      new PolygonLayer<number[][], {viewshedEnabled: boolean}>({
        id: `patch-${viewshedEnabled}`,
        data: WALL_DATA,
        coordinateSystem: 'cartesian',
        extruded: true,
        getPolygon: d => d,
        getElevation: 1,
        getFillColor: [0, 0, 255],
        material: false,
        viewshedEnabled
      });
    const effect = new ViewshedEffect({
      observers: [{position: OBSERVER}],
      range: 150,
      mapSize: 256,
      hiddenColor: HIDDEN,
      visibleColor: VISIBLE
    });
    const [ground] = makeLayers();
    const tinted = await renderFrame(effect, [ground, makePatch(true)]);
    expect(classify(pixelAt(tinted, [25, 0, 0]))).toBe('visible');
    const [nextGround] = makeLayers();
    const kept = await renderFrame(effect, [nextGround, makePatch(false)]);
    expect(pixelAt(kept, [25, 0, 0])).toEqual([0, 0, 255]);
    expect(classify(pixelAt(kept, [-20, 0, 0]))).toBe('visible');
  });

  describe('with layers that have their own shadow shaders', () => {
    const toPosition = toGeoPosition();
    /** West of the tree at mid-crown height, so the ground behind the crown is hidden. */
    const eye = [-15, 0, 12];
    const geoView = {
      view: new MapView(),
      viewState: {longitude: ORIGIN[0], latitude: ORIGIN[1], zoom: 18.5}
    };
    const makeEffect = () =>
      new ViewshedEffect({
        observers: [{position: toPosition(eye)}],
        range: 60,
        mapSize: 1024,
        normalBias: 0.1,
        hiddenColor: HIDDEN,
        visibleColor: VISIBLE
      });
    const makeGround = (extra = {}) =>
      new SolidPolygonLayer<number[][]>({
        id: 'ground',
        data: [square([-40, -40], [40, 40]).map(toPosition)],
        getPolygon: d => d,
        getFillColor: [128, 128, 128],
        ...extra
      });
    /** Share of `state` in the pixels of a rectangle in local meters. */
    const share = (pixels: Uint8Array, min: number[], max: number[], state: string) => {
      const toPixel = (point: number[]) => deck!.getViewports()[0].project(toPosition(point));
      let count = 0;
      let total = 0;
      for (let x = min[0]; x <= max[0]; x += 0.25) {
        for (let y = min[1]; y <= max[1]; y += 0.25) {
          total++;
          if (classify(pixelAt(pixels, [x, y, 0], toPixel)).startsWith(state)) count++;
        }
      }
      return count / total;
    };

    const OAK: TreeSpec = {
      species: 'oak',
      position: toPosition([0, 0, 0]),
      height: 10,
      crownRadius: 4,
      trunkRadius: 0.35
    };
    const makeTrees = (extra = {}) =>
      new TreeLayer<TreeSpec>({
        id: 'trees',
        data: [OAK],
        getTree: (row: TreeSpec) => row,
        ...extra
      });

    it('blocks the view with trees and tints them', async () => {
      const behind = [
        [12, -1, 0],
        [15, 1, 0]
      ];
      const crown = [
        [-2, -2, 0],
        [2, 2, 0]
      ];
      const effect = makeEffect();
      const plain = await renderFrame(null, [makeGround(), makeTrees()], 0, geoView);
      expect(share(plain, crown[0], crown[1], 'untinted'), 'no effect').toBe(1);
      const pixels = await renderFrame(effect, [makeGround(), makeTrees()], 0, geoView);
      expect(share(pixels, behind[0], behind[1], 'hidden'), 'behind the crown').toBeGreaterThan(
        0.7
      );
      expect(share(pixels, [12, 12, 0], [15, 14, 0], 'visible'), 'next to it').toBe(1);
      expect(share(pixels, crown[0], crown[1], 'untinted'), 'tinted crown').toBeLessThan(0.1);
      const open = await renderFrame(
        effect,
        [makeGround(), makeTrees({shadowEnabled: false, viewshedEnabled: false})],
        0,
        geoView
      );
      expect(share(open, behind[0], behind[1], 'visible'), 'no caster').toBe(1);
      expect(share(open, crown[0], crown[1], 'untinted'), 'crown color').toBeGreaterThan(0.6);
    });

    it('shows leaves that face the observer as visible', async () => {
      // The camera and the observer are both west of the tree. Only the tree has the tint.
      const [longitude, latitude] = toPosition([0, 0, 0]);
      const sideView = {
        view: new MapView(),
        viewState: {longitude, latitude, zoom: 19, pitch: 60, bearing: 90}
      };
      // With large texels, leaves hide themselves if the bias does not use their normals.
      const effect = new ViewshedEffect({
        observers: [{position: toPosition([-15, 0, 6])}],
        range: 60,
        mapSize: 128,
        normalBias: 0.5,
        hiddenColor: HIDDEN,
        visibleColor: VISIBLE
      });
      const layers = [makeGround({viewshedEnabled: false}), makeTrees()];
      const pixels = await renderFrame(effect, layers, 0, sideView);
      const count = {visible: 0, hidden: 0};
      for (let i = 0; i < pixels.length; i += 4) {
        const state = classify([pixels[i], pixels[i + 1], pixels[i + 2]]);
        if (state === 'visible' || state === 'hidden') count[state]++;
      }
      expect(count.visible, 'tinted tree').toBeGreaterThan(1000);
      expect(count.hidden / (count.visible + count.hidden), 'hidden share').toBeLessThan(0.28);
    });

    it('draws splats and fog', async () => {
      const splats = new SplatLayer({
        id: 'splats',
        data: [{position: [0, 0, 0]}],
        getSource: {
          positions: new Float32Array([0, 0, 0]),
          scales: new Float32Array([1, 1, 1]),
          rotations: new Float32Array([1, 0, 0, 0]),
          colors: new Uint8Array([255, 255, 255, 255]),
          opacities: new Float32Array([0.8])
        },
        coordinateSystem: 'meter-offsets',
        coordinateOrigin: toPosition([0, 0, 0]),
        getTranslation: [0, 0, 2]
      } as any);
      const ground = makeGround({extensions: [new FogExtension()], fogDensity: 0});
      const pixels = await renderFrame(makeEffect(), [ground, splats], 0, geoView);
      expect(share(pixels, [12, 12, 0], [15, 14, 0], 'visible')).toBe(1);
    });

    it('draws sky layers', async () => {
      const direction: [number, number, number] = [0.3, 0.8, 0.5];
      const sky = [
        new AtmosphereLayer({id: 'atmosphere', sunDirection: direction}),
        new StarfieldLayer({id: 'stars'}),
        new SunLayer({id: 'sun', direction}),
        new MoonLayer({id: 'moon', direction}),
        new CloudLayer({id: 'clouds', sunDirection: direction})
      ];
      const pixels = await renderFrame(makeEffect(), [...sky, makeGround({})], 0, geoView);
      expect(share(pixels, [12, 12, 0], [15, 14, 0], 'visible')).toBe(1);
    });
  });
});
