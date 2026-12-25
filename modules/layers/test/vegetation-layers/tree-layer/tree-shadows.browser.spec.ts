import {createTreeFixture, renderTreeFixtures} from './tree-browser-frame-reader';
// deck.gl-community
// SPDX-License-Identifier: MIT
import {
  AmbientLight,
  Deck,
  DirectionalLight,
  LightingEffect,
  MapView,
  type CoordinateSystem,
  type Layer
} from '@deck.gl/core';
import {MapLibreOverlay} from '@deck.gl/maplibre';
import {SolidPolygonLayer} from '@deck.gl/layers';
import {SimpleMeshLayer} from '@deck.gl/mesh-layers';
import {CubeGeometry} from '@luma.gl/engine';
import {webgl2Adapter} from '@luma.gl/core/webgl';
import maplibre from 'maplibre-gl';
import {describe, expect, it} from 'vitest';
import {SelectionPulseExtension, SplatLayer, TreeLayer, type TreeSpec} from '../../../src';

const SIZE = 256;
const CUBE = new CubeGeometry();
/** Top-down at the equator: about 0.15 m per pixel, so a 4 m crown spans ~50 px. */
const VIEW_STATE = {longitude: 0, latitude: 0, zoom: 19, pitch: 0, bearing: 0};
/** The sun shines east and down at 45°: shadows fall east (right) of each tree. */
const SUN_DIRECTION: [number, number, number] = [1, 0, -1];

type Rect = {x0: number; y0: number; x1: number; y1: number};
/** Ground east of the crown, inside its shadow; ground west of it, in sunlight. */
const SHADOW: Rect = {x0: 166, y0: 112, x1: 206, y1: 144};
const SHADOW_AREA = (SHADOW.x1 - SHADOW.x0) * (SHADOW.y1 - SHADOW.y0);
const SUNLIT: Rect = {x0: 40, y0: 112, x1: 80, y1: 144};
/** The crown as seen from above. */
const CROWN: Rect = {x0: 112, y0: 112, x1: 144, y1: 144};

const OAK: TreeSpec = {
  species: 'oak',
  position: [0, 0, 0],
  height: 10,
  crownRadius: 4,
  trunkRadius: 0.35,
  crop: {count: 12, droppedCount: 6, radius: 0.08, color: [220, 60, 30, 255]}
};

function lighting(shadow: boolean, ambientIntensity = 0.6) {
  return new LightingEffect({
    ambient: new AmbientLight({intensity: ambientIntensity}),
    sun: new DirectionalLight({direction: SUN_DIRECTION, intensity: 0.8, castShadows: shadow})
  });
}

/** A lit SimpleMeshLayer ground plane that receives shadows. */
function ground(coordinateSystem: CoordinateSystem = 'meter-offsets') {
  return new SimpleMeshLayer({
    id: 'ground',
    data: [{}],
    mesh: CUBE,
    coordinateSystem,
    coordinateOrigin: [0, 0, 0],
    getPosition: [0, 0, -0.05],
    getScale: [40, 40, 0.05],
    getColor: [230, 230, 230, 255],
    material: {ambient: 0.6, diffuse: 0.6, shininess: 1, specularColor: [0, 0, 0]},
    // deck.gl 9.4's lit SimpleMeshLayer filters color before lighting, so its own shadow-map
    // depth is shaded and the plane would shadow itself. A ground plane only needs to receive.
    shadowEnabled: false
  } as any);
}

/** An unlit slab west of and above the crown: under SUN_DIRECTION its shadow covers the tree. */
function occluder(shadowEnabled: boolean) {
  return new SimpleMeshLayer({
    id: 'occluder',
    data: [{}],
    mesh: CUBE,
    coordinateSystem: 'meter-offsets',
    coordinateOrigin: [0, 0, 0],
    getPosition: [-10, 0, 17],
    getScale: [5, 8, 0.2],
    getColor: [90, 90, 200, 255],
    material: {unlit: true},
    shadowEnabled
  } as any);
}

class CanopyOnlyTreeLayer extends TreeLayer<TreeSpec> {
  static layerName = 'CanopyOnlyTreeLayer';
  filterSubLayer({layer}) {
    return layer.id.includes('canopy');
  }
}
class WoodOnlyTreeLayer extends TreeLayer<TreeSpec> {
  static layerName = 'WoodOnlyTreeLayer';
  filterSubLayer({layer}) {
    return !layer.id.includes('canopy');
  }
}

function trees(props: Record<string, unknown> = {}, Type: typeof TreeLayer = TreeLayer) {
  return createTreeFixture(Type<TreeSpec>, {
    id: 'trees',
    data: [OAK],
    getTree: (row: TreeSpec) => row,
    coordinateSystem: 'meter-offsets',
    coordinateOrigin: [0, 0, 0],
    windStrength: 0,
    pickable: true,
    ...props
  });
}

function mount() {
  const parent = document.createElement('div');
  parent.style.cssText = `width:${SIZE}px;height:${SIZE}px`;
  document.body.append(parent);
  let pixels = new Uint8Array(),
    frames = 0;
  const errors: string[] = [];
  const deck = new Deck({
    parent,
    width: SIZE,
    height: SIZE,
    useDevicePixels: false,
    _animate: true,
    deviceProps: {type: 'webgl', adapters: [webgl2Adapter]},
    views: new MapView(),
    initialViewState: VIEW_STATE,
    effects: [lighting(true)],
    layers: [],
    onError: error => errors.push(error.message),
    onAfterRender({device}) {
      const gl = device.handle as WebGL2RenderingContext;
      pixels = new Uint8Array(SIZE * SIZE * 4);
      gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      frames++;
    }
  });
  return {
    deck,
    errors,
    /** Layers from `setProps` apply on a later animation frame than an immediate redraw. */
    async render(layers: Layer[]) {
      renderTreeFixtures(deck, layers);
      const before = frames;
      await expect.poll(() => frames, {timeout: 30000}).toBeGreaterThan(before + 5);
      return pixels;
    },
    cleanup() {
      deck.finalize();
      parent.remove();
    }
  };
}

/** Mean RGB of the pixels in a rectangle with nonzero alpha; y grows downward. */
function brightness(pixels: Uint8Array, {x0, y0, x1, y1}: Rect) {
  let sum = 0,
    count = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const offset = ((SIZE - 1 - y) * SIZE + x) * 4;
      if (pixels[offset + 3] === 0) continue;
      sum += (pixels[offset] + pixels[offset + 1] + pixels[offset + 2]) / 3;
      count++;
    }
  return count ? sum / count : 0;
}

/** Pixels in a rectangle at least 30% darker in `shadowed` than in `lit`. */
function countDarkened(shadowed: Uint8Array, lit: Uint8Array, {x0, y0, x1, y1}: Rect) {
  let count = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const offset = ((SIZE - 1 - y) * SIZE + x) * 4;
      const value = (pixels: Uint8Array) =>
        pixels[offset] + pixels[offset + 1] + pixels[offset + 2];
      if (value(shadowed) < value(lit) * 0.7) count++;
    }
  return count;
}

describe('TreeLayer deck.gl shadows (WebGL2)', () => {
  it.each([
    ['metre offsets', 'meter-offsets'],
    ['longitude/latitude', 'lnglat']
  ] as const)(
    'casts a tree shadow onto a SimpleMeshLayer ground in %s',
    async (_, coordinateSystem) => {
      const scene = mount();
      try {
        const make = (shadowEnabled: boolean) => [
          ground(coordinateSystem),
          trees({coordinateSystem, shadowEnabled})
        ];
        const shadowed = await scene.render(make(true));
        const lit = await scene.render(make(false));
        expect(scene.errors).toEqual([]);
        // The sunlit ground is unchanged; the ground east of the tree loses the direct sun.
        expect(Math.abs(brightness(shadowed, SUNLIT) - brightness(lit, SUNLIT))).toBeLessThan(2);
        expect(brightness(shadowed, SHADOW)).toBeLessThan(brightness(lit, SHADOW) * 0.6);
      } finally {
        scene.cleanup();
      }
    },
    60000
  );

  it('casts canopy shadows that follow optical coverage, and sparse wood shadows', async () => {
    const scene = mount();
    try {
      const canopy = (props: Record<string, unknown>) =>
        scene.render([ground(), trees(props, CanopyOnlyTreeLayer)]);
      const lit = await canopy({shadowEnabled: false});
      const coverage = (weight: number) =>
        canopy({getCoverageWeight: weight, updateTriggers: {getCoverageWeight: weight}});
      const full = await coverage(1);
      const partial = await coverage(0.25);
      const none = await coverage(0);
      const wood = await scene.render([ground(), trees({}, WoodOnlyTreeLayer)]);
      const woodLit = await scene.render([
        ground(),
        trees({shadowEnabled: false}, WoodOnlyTreeLayer)
      ]);
      expect(scene.errors).toEqual([]);
      expect(brightness(full, SHADOW)).toBeLessThan(brightness(lit, SHADOW) * 0.6);
      expect(countDarkened(full, lit, SHADOW)).toBeGreaterThan(SHADOW_AREA * 0.5);
      expect(countDarkened(partial, lit, SHADOW)).toBeGreaterThan(0);
      expect(countDarkened(partial, lit, SHADOW)).toBeLessThan(
        countDarkened(full, lit, SHADOW) * 0.9
      );
      expect(countDarkened(none, lit, SHADOW)).toBe(0);
      // The bole and branch lattice cast a sparse shadow: some ground, not all of it, darkens.
      const region = {x0: 128, y0: 96, x1: 232, y1: 160};
      const woodShadow = countDarkened(wood, woodLit, region);
      expect(woodShadow).toBeGreaterThan(40);
      expect(woodShadow).toBeLessThan(countDarkened(full, lit, region));
    } finally {
      scene.cleanup();
    }
  }, 60000);

  it('keeps a sunlit crown as bright as without shadows: crowns do not shadow themselves', async () => {
    const scene = mount();
    try {
      // Weighted transparency averages leaves through the crown, so leaf-by-leaf self-shadowing
      // would darken its sunlit side with its shaded interior.
      const casting = await scene.render([trees()]);
      const receiving = await scene.render([trees({shadowEnabled: false})]);
      expect(scene.errors).toEqual([]);
      expect(brightness(receiving, CROWN)).toBeGreaterThan(0);
      expect(brightness(casting, CROWN)).toBeGreaterThan(brightness(receiving, CROWN) * 0.95);
    } finally {
      scene.cleanup();
    }
  }, 60000);

  it('keeps every crown of a mixed grove lit: later sub-layers do not shadow themselves', async () => {
    // deck.gl offsets each layer's depth by its stack index, also in its shadow pass. Species
    // groups give many wood, crop and canopy sub-layers, and a pitched view deepens the light's
    // depth range; trees stand in north-south lines so the western sun cannot shade one with another.
    const species = ['oak', 'citrus', 'pine', 'birch', 'banyan', 'palm', 'cherry', 'mangrove'];
    const metre = 1 / 111320;
    const grove = species.flatMap((name, column) =>
      [0, 1, 2].map(
        (row): TreeSpec => ({
          species: name as TreeSpec['species'],
          position: [(column - 3.5) * 9 * metre, (row - 1) * 30 * metre, 0],
          height: 8,
          crownRadius: 3,
          trunkRadius: 0.3,
          crop: name === 'citrus' ? OAK.crop : undefined
        })
      )
    );
    const scene = mount();
    scene.deck.setProps({viewState: {...VIEW_STATE, zoom: 18.2, pitch: 55}});
    try {
      const all = {x0: 0, y0: 0, x1: SIZE, y1: SIZE};
      const make = (shadowEnabled: boolean) =>
        trees({data: grove, coordinateSystem: 'lnglat', shadowEnabled});
      const casting = await scene.render([make(true)]);
      const receiving = await scene.render([make(false)]);
      expect(scene.errors).toEqual([]);
      expect(brightness(receiving, all)).toBeGreaterThan(0);
      expect(brightness(casting, all)).toBeGreaterThan(brightness(receiving, all) * 0.9);
    } finally {
      scene.cleanup();
    }
  }, 60000);

  it.each([
    ['canopy', {}],
    ['winter wood', {getSeason: 'winter'}]
  ] as const)(
    'receives shadows on the %s',
    async (_, props) => {
      const scene = mount();
      try {
        const shadowed = await scene.render([occluder(true), trees(props)]);
        const lit = await scene.render([occluder(false), trees(props)]);
        expect(scene.errors).toEqual([]);
        expect(brightness(lit, CROWN)).toBeGreaterThan(0);
        expect(brightness(shadowed, CROWN)).toBeLessThan(brightness(lit, CROWN) * 0.8);
      } finally {
        scene.cleanup();
      }
    },
    60000
  );

  it('keeps picking and autoHighlight, and highlights do not reach the shadow map', async () => {
    const scene = mount();
    try {
      const plain = await scene.render([ground(), trees({autoHighlight: true})]);
      expect(scene.deck.pickObject({x: 128, y: 128})?.object).toBe(OAK);
      const highlighted = await scene.render([
        ground(),
        trees({autoHighlight: true, highlightedObjectIndex: 0, highlightColor: [255, 0, 0, 255]})
      ]);
      expect(scene.errors).toEqual([]);
      expect(Math.abs(brightness(highlighted, CROWN) - brightness(plain, CROWN))).toBeGreaterThan(
        5
      );
      expect(Math.abs(brightness(highlighted, SHADOW) - brightness(plain, SHADOW))).toBeLessThan(1);
      expect(scene.deck.pickObject({x: 128, y: 128})?.object).toBe(OAK);
    } finally {
      scene.cleanup();
    }
  }, 60000);

  it('moves canopy and wood shadows with the wind', async () => {
    const scene = mount();
    try {
      const wind = (windTime: number) => trees({windStrength: 0.15, windTime});
      const calm = await scene.render([ground(), wind(0)]);
      const gust = await scene.render([ground(), wind(0.9)]);
      const lit = await scene.render([ground(), trees({shadowEnabled: false})]);
      expect(scene.errors).toEqual([]);
      expect(brightness(gust, SHADOW)).toBeLessThan(brightness(lit, SHADOW) * 0.7);
      const region = {x0: 120, y0: 80, x1: 240, y1: 176};
      // Bending the crown moves its shadow: some ground changes between the two wind phases.
      expect(countDarkened(gust, calm, region) + countDarkened(calm, gust, region)).toBeGreaterThan(
        20
      );
    } finally {
      scene.cleanup();
    }
  }, 60000);

  it('casts and receives the same shadows while a SelectionPulseExtension pulses', async () => {
    const scene = mount();
    try {
      // deck.gl initializes extensions with the layer, so the tree carries it from its first
      // render. A steady full-strength white tint makes the pulse maximal in every frame.
      const extensions = [new SelectionPulseExtension()];
      const pulse = (selected: boolean) => ({
        extensions,
        getSelected: selected,
        updateTriggers: {getSelected: selected},
        pulseColor: [255, 255, 255],
        pulseStrength: 1,
        pulsePeriod: 0
      });
      const still = await scene.render([ground(), trees(pulse(false))]);
      const pulsing = await scene.render([ground(), trees(pulse(true))]);
      expect(brightness(pulsing, CROWN)).toBeGreaterThan(brightness(still, CROWN) + 20);
      // The pulse changes colors only; the shadow pass writes the same depth.
      expect(Math.abs(brightness(pulsing, SHADOW) - brightness(still, SHADOW))).toBeLessThan(1);
      // Isolate direct light on the white pulsed receiver. At the default exposure the
      // filmic curve compresses the visible contrast even when the slab blocks the sun.
      scene.deck.setProps({effects: [lighting(true, 0.15)]});
      const occludedPulse = await scene.render([occluder(true), trees(pulse(true))]);
      const sunlitPulse = await scene.render([occluder(false), trees(pulse(true))]);
      expect(brightness(occludedPulse, CROWN)).toBeLessThan(brightness(sunlitPulse, CROWN) * 0.85);
      expect(scene.errors).toEqual([]);
    } finally {
      scene.cleanup();
    }
  }, 60000);

  it.each([
    'weighted',
    'sorted'
  ] as const)('casts %s SplatLayer Gaussians and keeps them pickable', async transparency => {
    const scene = mount();
    try {
      const count = 64;
      const source = {
        positions: new Float32Array(
          Array.from({length: count}, (_, i) => [
            Math.cos(i * 2.4) * 2.5 * Math.sqrt(i / count),
            Math.sin(i * 2.4) * 2.5 * Math.sqrt(i / count),
            (i % 4) * 0.4
          ]).flat()
        ),
        scales: new Float32Array(Array.from({length: count}, () => [0.9, 0.9, 0.4]).flat()),
        rotations: new Float32Array(Array.from({length: count}, () => [1, 0, 0, 0]).flat()),
        colors: new Uint8Array(Array.from({length: count}, () => [40, 140, 40, 255]).flat()),
        opacities: new Float32Array(count).fill(0.8)
      };
      const owner = {position: [0, 0, 0]};
      const splats = (shadowEnabled: boolean) =>
        new SplatLayer({
          id: `splats-${transparency}`,
          data: [owner],
          getSource: source,
          transparency,
          coordinateSystem: 'meter-offsets',
          coordinateOrigin: [0, 0, 0],
          getTranslation: [0, 0, 6],
          pickable: true,
          shadowEnabled
        });
      const region = {x0: 150, y0: 112, x1: 190, y1: 144};
      const lit = await scene.render([ground(), splats(false)]);
      const shadowed = await scene.render([ground(), splats(true)]);
      expect(scene.errors).toEqual([]);
      expect(brightness(shadowed, region)).toBeLessThan(brightness(lit, region) * 0.7);
      expect(scene.deck.pickObject({x: 128, y: 128})?.object).toBe(owner);
    } finally {
      scene.cleanup();
    }
  }, 60000);
});

/** A transparent ground: it draws only the shadows falling on it, over the basemap. */
function shadowCatcher() {
  const half = 40 / 111320;
  return new SolidPolygonLayer({
    id: 'shadow-catcher',
    data: [
      [
        [-half, -half],
        [half, -half],
        [half, half],
        [-half, half]
      ]
    ],
    getPolygon: (polygon: number[][]) => polygon,
    getFillColor: [0, 0, 0, 0],
    shadowEnabled: false
  } as any);
}

/** Renders the trees over a receiver in an interleaved MapLibre map, with and without casting. */
async function renderInterleavedShadows(receiver: () => any) {
  const container = document.createElement('div');
  container.style.cssText = `width:${SIZE}px;height:${SIZE}px;position:relative`;
  document.body.append(container);
  const map = new maplibre.Map({
    container,
    style: {
      version: 8,
      sources: {},
      layers: [{id: 'background', type: 'background', paint: {'background-color': '#a89c6c'}}]
    },
    center: [VIEW_STATE.longitude, VIEW_STATE.latitude],
    zoom: VIEW_STATE.zoom,
    pixelRatio: 1,
    fadeDuration: 0
  });
  const errors: string[] = [];
  let pixels = new Uint8Array(),
    frames = 0;
  const overlay = new MapLibreOverlay({
    interleaved: true,
    effects: [lighting(true)],
    onError: error => errors.push(error.message),
    onAfterRender({device}) {
      const gl = device.handle as WebGL2RenderingContext;
      pixels = new Uint8Array(SIZE * SIZE * 4);
      gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      frames++;
    }
  });
  const render = async (shadowEnabled: boolean) => {
    // deck.gl draws shadow maps per interleaved layer group; the ground shares the trees' group.
    overlay.setProps({
      layers: [receiver(), trees({coordinateSystem: 'lnglat', shadowEnabled})]
    });
    const before = frames;
    await expect
      .poll(
        () => {
          map.triggerRepaint();
          return frames;
        },
        {timeout: 30000}
      )
      .toBeGreaterThan(before + 5);
    return pixels;
  };
  try {
    map.addControl(overlay);
    await new Promise(resolve => map.once('load', resolve));
    const shadowed = await render(true);
    const lit = await render(false);
    return {errors, lit: brightness(lit, SHADOW), shadowed: brightness(shadowed, SHADOW)};
  } finally {
    map.remove();
    container.remove();
  }
}

it('casts tree shadows onto a SimpleMeshLayer ground in an interleaved MapLibre map', async () => {
  const {errors, lit, shadowed} = await renderInterleavedShadows(() => ground('lnglat'));
  expect(errors).toEqual([]);
  expect(lit).toBeGreaterThan(100);
  expect(shadowed).toBeLessThan(lit * 0.6);
}, 60000);

// deck.gl 10 keeps a receiver's alpha when it tints it for shadow, so a transparent layer cannot
// show the shadows on it: https://github.com/visgl/deck.gl/issues/11826. When that is fixed this
// test fails, and it.fails can go.
it.fails('casts tree shadows onto a transparent shadow catcher over the basemap in an interleaved MapLibre map', async () => {
  // Only the missing shadow may count as the expected failure. A broken or hung setup returns
  // before the runner's timeout, which it.fails reports as a failure.
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>(resolve => {
    deadline = setTimeout(() => resolve(null), 90000);
  });
  const result = await Promise.race([
    renderInterleavedShadows(shadowCatcher).catch(() => null),
    timeout
  ]);
  clearTimeout(deadline);
  if (!result || result.errors.length || result.lit <= 100) return;
  expect(result.shadowed).toBeLessThan(result.lit * 0.6);
}, 120000);
