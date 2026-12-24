// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors
import {Deck, MapView, WebMercatorViewport, type MapViewState} from '@deck.gl/core';
import {Model} from '@luma.gl/engine';
import {webgl2Adapter} from '@luma.gl/core/webgl';
import {expect, it, vi} from 'vitest';
import {TreeLayer, type TreeCharacteristics, type TreeSpec, type TreeType} from '../../../src';
import {TreePhotorealLeafLayer} from '../../../src/vegetation-layers/tree-layer/tree-photoreal-leaf-layer';
import {TreeShellLayer} from '../../../src/vegetation-layers/tree-layer/tree-shell-layer';

type FrameSample = {
  phase: 'settled' | 'rotate' | 'zoom';
  draws: number;
  destroyed: number;
  canopyInstances: number;
};

const STAGE_WIDTH = 800;
const STAGE_HEIGHT = 600;
// Each morphology has one active canopy tier, with fine and macro blades available near the camera.
const MAX_MIXED_CANOPY_PASSES = 64;

const SPECIES: TreeType[] = [
  'pine',
  'oak',
  'palm',
  'birch',
  'cherry',
  'banyan',
  'mangrove',
  'citrus'
];
const DIMENSIONS: Record<TreeType, Pick<TreeSpec, 'height' | 'crownRadius' | 'trunkRadius'>> = {
  pine: {height: 14.5, crownRadius: 2.8, trunkRadius: 0.29},
  oak: {height: 10.5, crownRadius: 3.6, trunkRadius: 0.32},
  palm: {height: 11.5, crownRadius: 3, trunkRadius: 0.22},
  birch: {height: 9.5, crownRadius: 2.3, trunkRadius: 0.17},
  cherry: {height: 7.2, crownRadius: 3.1, trunkRadius: 0.2},
  banyan: {height: 11, crownRadius: 4.8, trunkRadius: 0.38},
  mangrove: {height: 8.5, crownRadius: 3.5, trunkRadius: 0.25},
  citrus: {height: 5.6, crownRadius: 2.5, trunkRadius: 0.16}
};
// Two shared morphology batches per species, as a varied production grove would author them.
const MORPHOLOGIES: TreeCharacteristics[] = [
  {
    seed: 19,
    crownSpread: 0.94,
    crownDepth: 0.94,
    crownAsymmetry: 0.78,
    branchDensity: 0.5,
    leafDensity: 0.25
  },
  {
    seed: 73,
    crownSpread: 1.1,
    crownDepth: 1.08,
    crownAsymmetry: 1.2,
    branchDensity: 0.5,
    leafDensity: 0.25
  }
];
const SPACING = 1.6;

// A dense 4x4 arrangement keeps every species and morphology batch inside one close camera
// frustum without asking a software adapter to rasterize a production-scale forest.
const forest: TreeSpec[] = SPECIES.flatMap((species, speciesIndex) =>
  MORPHOLOGIES.map((characteristics, profileIndex) => {
    const cell = speciesIndex * 2 + profileIndex;
    return {
      position: [((cell % 4) - 1.5) * SPACING, (Math.floor(cell / 4) - 1.5) * SPACING, 0],
      species,
      ...DIMENSIONS[species],
      characteristics,
      season: 'summer'
    };
  })
);

const MAP_ORIGIN = new WebMercatorViewport({width: 1, height: 1});
const METER_ZOOM = Math.log2(1 / MAP_ORIGIN.distanceScales.unitsPerMeter[0]);
const [longitude, latitude] = MAP_ORIGIN.addMetersToLngLat([0, 0], [0, 0]);
const VIEW_STATE: MapViewState = {
  longitude,
  latitude,
  position: [0, 0, 3],
  pitch: 60,
  bearing: 24,
  zoom: METER_ZOOM + Math.log2(STAGE_WIDTH / 12)
};
const GL_DRAW_CALLS = [
  'drawArrays',
  'drawElements',
  'drawArraysInstanced',
  'drawElementsInstanced',
  'drawRangeElements'
] as const;

it('keeps mixed canopy passes bounded without destroying models during camera refinement', async () => {
  const parent = document.createElement('div');
  parent.style.cssText = `width:${STAGE_WIDTH}px;height:${STAGE_HEIGHT}px`;
  document.body.append(parent);
  const samples: FrameSample[] = [];
  const errors: string[] = [];
  let frames = 0;
  let draws = 0;
  let destroyed = 0;
  let phase: FrameSample['phase'] = 'settled';
  const isCanopyModel = (id: string) =>
    id.includes('-canopy-') || id.includes('-photoreal-leaves-');
  const originalDraw = Model.prototype.draw;
  const draw = vi.spyOn(Model.prototype, 'draw').mockImplementation(function (pass) {
    if (isCanopyModel(this.id)) draws++;
    return originalDraw.call(this, pass);
  });
  const originalDestroy = Model.prototype.destroy;
  const destroy = vi.spyOn(Model.prototype, 'destroy').mockImplementation(function () {
    if (isCanopyModel(this.id)) destroyed++;
    return originalDestroy.call(this);
  });
  // Only the passes are measured, so models still bind and link but rasterize nothing. The grove
  // submits about 8 million vertices a frame, which takes minutes on CI's software rasterizer.
  const glDraws = GL_DRAW_CALLS.map(name =>
    vi.spyOn(WebGL2RenderingContext.prototype, name).mockImplementation(() => {})
  );
  const trees = new TreeLayer<TreeSpec>({
    id: 'mixed-trees',
    data: forest,
    coordinateSystem: 'meter-offsets',
    coordinateOrigin: [0, 0, 0]
  });
  const deck: Deck<MapView> = new Deck({
    parent,
    width: STAGE_WIDTH,
    height: STAGE_HEIGHT,
    useDevicePixels: false,
    _animate: true,
    deviceProps: {type: 'webgl', adapters: [webgl2Adapter]},
    views: new MapView({id: 'mixed-trees', nearZMultiplier: 0.02, altitude: 3}),
    viewState: VIEW_STATE,
    layers: [trees],
    onError: error => errors.push(error.message),
    onBeforeRender() {
      draws = 0;
      destroyed = 0;
    },
    onAfterRender() {
      // Skip the first frame, which uploads every template.
      if (++frames === 1) return;
      const canopyInstances = deck
        .layerManager!.getLayers()
        .reduce(
          (sum, layer) =>
            sum +
            (layer.props.visible &&
            (layer instanceof TreePhotorealLeafLayer || layer instanceof TreeShellLayer)
              ? layer.getNumInstances()
              : 0),
          0
        );
      samples.push({phase, draws, destroyed, canopyInstances});
      if (samples.length === 3) deck['animationLoop']?.stop();
      else if (samples.length === 1) {
        phase = 'rotate';
        deck.setProps({viewState: {...VIEW_STATE, bearing: 30, pitch: 35}});
      } else {
        phase = 'zoom';
        deck.setProps({
          viewState: {...VIEW_STATE, bearing: 60, pitch: 55, zoom: VIEW_STATE.zoom + 0.35}
        });
      }
    }
  });
  try {
    await expect.poll(() => samples.length, {timeout: 120_000}).toBe(3);
    expect(errors).toEqual([]);
    expect(samples.map(sample => sample.phase)).toEqual(['settled', 'rotate', 'zoom']);
    expect(samples.every(sample => sample.canopyInstances > 0)).toBe(true);
    expect(
      samples.every(sample => sample.draws > 0 && sample.draws <= MAX_MIXED_CANOPY_PASSES)
    ).toBe(true);
    expect(samples.every(sample => sample.destroyed === 0)).toBe(true);
  } finally {
    deck.finalize();
    parent.remove();
    draw.mockRestore();
    destroy.mockRestore();
    for (const glDraw of glDraws) glDraw.mockRestore();
  }
}, 180_000);
