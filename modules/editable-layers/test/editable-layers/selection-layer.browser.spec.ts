// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {Deck} from '@deck.gl/core';
import type {PickingInfo} from '@deck.gl/core';
import {GeoJsonLayer, PathLayer, ScatterplotLayer} from '@deck.gl/layers';
import {booleanPointInPolygon} from '@turf/boolean-point-in-polygon';
import {expect, test, vi} from 'vitest';
import {requireWebGPUAdapter} from '../../../layers/test/common-layers/webgpu-test-utils';
import {SelectionLayer} from '../../src/editable-layers/selection-layer';
import {EditableGeoJsonLayer} from '../../src/editable-layers/editable-geojson-layer';
import {ViewMode} from '../../src/edit-modes/view-mode';
import {ModifyMode} from '../../src/edit-modes/modify-mode';

const DIAGONAL_LASSO = [
  [
    [-8, -8],
    [8, 8],
    [8, 9],
    [-8, -7],
    [-8, -8]
  ]
];
const CONCAVE_LASSO = [
  [
    [-8, -8],
    [8, -8],
    [8, -6],
    [-6, -6],
    [-6, 8],
    [-8, 8],
    [-8, -8]
  ]
];

test.each([
  {name: 'diagonal', coordinates: DIAGONAL_LASSO, inside: [0, 0.5], outside: [5, -5]},
  {name: 'concave', coordinates: CONCAVE_LASSO, inside: [-7, 0], outside: [0, 0]},
  {
    name: 'pitched diagonal',
    coordinates: DIAGONAL_LASSO,
    inside: [0, 0.5],
    outside: [5, -5],
    pitch: 45,
    bearing: 25
  }
])('$name lasso excludes visible pins far outside its edges', async ({
  coordinates,
  inside,
  outside,
  pitch = 0,
  bearing = 0
}) => {
  const data = [{position: inside}, {position: outside}];
  const points = new ScatterplotLayer({
    id: 'points',
    data,
    getPosition: d => d.position,
    getRadius: 6,
    radiusUnits: 'pixels',
    pickable: true
  });
  const onSelect = vi.fn();
  const selection = new SelectionLayer({
    id: 'selection',
    selectionType: 'polygon',
    layerIds: ['points'],
    onSelect
  });
  const host = document.createElement('div');
  host.style.cssText = 'width:600px;height:600px';
  document.body.append(host);
  const onError = vi.fn();
  const deck = new Deck({
    parent: host,
    deviceProps: {type: 'webgl'},
    width: 600,
    height: 600,
    useDevicePixels: false,
    initialViewState: {longitude: 0, latitude: 0, zoom: 4, pitch, bearing},
    layers: [points, selection],
    onError
  });
  try {
    await vi.waitFor(() => expect(points.isLoaded && selection.isLoaded).toBe(true), {
      timeout: 10000
    });
    expect(
      deck.pickObjects({x: 0, y: 0, width: 600, height: 600, layerIds: ['points']})
    ).toHaveLength(2);
    selection._selectPolygonObjects(coordinates);
    expect(onSelect).toHaveBeenCalledOnce();
    const {pickingInfos} = onSelect.mock.calls[0][0];
    expect(pickingInfos.map(info => info.index)).toEqual([0]);
    expect(pickingInfos[0].object).toBe(data[0]);
    expect(pickingInfos[0].picked).toBe(true);
    expect(selection.state.isSelecting).toBe(false);
    // The mask must not leak into later unrelated picks.
    expect(
      deck.pickObjects({x: 0, y: 0, width: 600, height: 600, layerIds: ['points']})
    ).toHaveLength(2);
    expect(onError).not.toHaveBeenCalled();
  } finally {
    deck.finalize();
    host.remove();
  }
}, 15000);

async function withTarget(
  target,
  run,
  backend: 'webgl' | 'webgpu' = 'webgl',
  selectionType: 'rectangle' | 'polygon' = 'polygon'
) {
  const size = 600;
  const zoom = 4;
  const onSelect = vi.fn();
  const selection = new SelectionLayer({
    id: 'selection',
    selectionType,
    layerIds: [target.id],
    onSelect
  });
  const host = document.createElement('div');
  host.style.cssText = `position:relative;width:${size}px;height:${size}px`;
  document.body.append(host);
  const onError = vi.fn();
  const deck = new Deck({
    parent: host,
    deviceProps: {type: backend},
    width: size,
    height: size,
    useDevicePixels: false,
    initialViewState: {longitude: 0, latitude: 0, zoom},
    layers: [target, selection],
    onError
  });
  try {
    await vi.waitFor(() => expect(target.isLoaded && selection.isLoaded).toBe(true), {
      timeout: 10000
    });
    expect(selection.context.device.type).toBe(backend);
    await run({selection, onSelect, deck, target});
    expect(onError).not.toHaveBeenCalled();
  } finally {
    deck.finalize();
    host.remove();
  }
}

function getSelectionGestures(deck: Deck) {
  const canvas = deck.getCanvas()!;
  const rect = canvas.getBoundingClientRect();
  const clientPoint = (coordinate: number[]) => {
    const [x, y] = deck.getViewports()[0].project(coordinate);
    return {clientX: x + rect.left, clientY: y + rect.top, bubbles: true};
  };
  // Queue each complete lasso before any asynchronous click can resolve.
  const drawLasso = (coordinates: number[][][]) => {
    for (const coordinate of coordinates[0]) {
      canvas.dispatchEvent(new MouseEvent('click', clientPoint(coordinate)));
    }
  };
  const drag = (type: string, coordinate: number[]) => {
    const event = new PointerEvent(type, {
      ...clientPoint(coordinate),
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
      buttons: type === 'pointerup' ? 0 : 1,
      button: type === 'pointermove' ? -1 : 0
    });
    (type === 'pointerdown' ? canvas : window).dispatchEvent(event);
  };
  return {drawLasso, drag};
}

test.for([
  {backend: 'webgl', shape: 'rectangle'},
  {backend: 'webgl', shape: 'polygon'},
  {backend: 'webgpu', shape: 'rectangle'},
  {backend: 'webgpu', shape: 'polygon'}
] as const)(
  '$backend $shape selection geometry recovers all 15 stacked pairs',
  async ({backend, shape}, {skip}) => {
    if (backend === 'webgpu') await requireWebGPUAdapter(skip);

    // #1100 / #1176: 15 separate stacks, two objects apiece, along both arms of the L.
    // Stack 0 sits in the lasso cutout or just outside the rectangle, with its marker
    // overlapping the right edge (0.1 degrees is about 2 pixels at zoom 4).
    const positions: [number, number][] = [shape === 'polygon' ? [0, 0] : [8.1, 0]];
    for (let x = -7; x <= 7; x += 2) positions.push([x, -7]);
    for (let y = -5; y <= 7; y += 2) positions.push([-7, y]);
    const features = positions.flatMap((coordinates, stack) =>
      [0, 1].map(depth => ({
        type: 'Feature' as const,
        geometry: {type: 'Point' as const, coordinates},
        properties: {stack, depth}
      }))
    );
    const target =
      shape === 'rectangle'
        ? new ScatterplotLayer({
            id: 'points',
            data: features,
            getPosition: feature => feature.geometry.coordinates,
            getRadius: 6,
            radiusUnits: 'pixels',
            pickable: true
          })
        : new EditableGeoJsonLayer({
            id: 'editable',
            data: {type: 'FeatureCollection', features},
            mode: ViewMode,
            selectedFeatureIndexes: [],
            pointRadiusMinPixels: 6,
            pickable: true
          });

    await withTarget(
      target,
      async ({deck, onSelect}) => {
        // A single GPU pass sees one member per stack, including the excluded pair.
        const {width, height} = deck.getViewports()[0];
        const visible = await deck.pickObjectsAsync({
          x: 0,
          y: 0,
          width,
          height,
          layerIds: [target.id]
        });
        expect(visible).toHaveLength(positions.length);
        const visibleStacks = new Set(visible.map(info => info.object.properties.stack));
        expect(visibleStacks).toEqual(new Set(positions.keys()));

        const {drawLasso, drag} = getSelectionGestures(deck);
        if (shape === 'polygon') {
          drawLasso(CONCAVE_LASSO);
        } else {
          drag('pointerdown', [-8, -8]);
          drag('pointermove', [-7.6, -7.6]);
          drag('pointermove', [8, 8]);
          drag('pointerup', [8, 8]);
        }
        await expect.poll(() => onSelect.mock.calls.length, {timeout: 15000}).toBe(1);
        const {selection, pickingInfos} = onSelect.mock.calls[0][0];
        expect(selection.type).toBe(shape);

        // Check which stacks were hit independently of how many depths the GPU can pick.
        const picked = new Set(pickingInfos.map(info => info.object));
        expect(picked.size).toBe(pickingInfos.length);
        for (const {object} of visible) {
          expect(picked.has(object)).toBe(shape === 'rectangle' || object.properties.stack !== 0);
        }
        for (const {object, index} of pickingInfos) {
          expect(object).toBe(features[index]);
          if (shape === 'polygon') expect(object.properties.stack).not.toBe(0);
        }

        // Run the documented source-data selection against the actual gesture, preserving indexes.
        const indexes = features.flatMap(({geometry}, index) =>
          booleanPointInPolygon(geometry, selection.geometry) ? [index] : []
        );
        expect(indexes).toEqual(Array.from({length: 30}, (_, i) => i + 2));
      },
      backend,
      shape
    );
  },
  60000
);

test.each([
  'rectangle',
  'polygon'
])('%s selection keeps application guideType properties while excluding rendered edit handles', async selectionType => {
  const feature = {
    type: 'Feature',
    properties: {guideType: 'editHandle'},
    geometry: {type: 'Point', coordinates: [0, 0.5]}
  };
  await withTarget(
    new EditableGeoJsonLayer({
      id: 'editable-points',
      data: {type: 'FeatureCollection', features: [feature]} as any,
      mode: ModifyMode,
      selectedFeatureIndexes: [0],
      getRadius: 24,
      pointRadiusMinPixels: 24,
      getEditHandlePointRadius: 5,
      pickable: true
    }),
    ({selection, onSelect, deck}) => {
      const picks = deck.pickObjects({x: 0, y: 0, width: 600, height: 600}) as PickingInfo<
        typeof feature,
        {isGuide?: boolean}
      >[];
      expect(picks.some(info => info.isGuide)).toBe(true);
      expect(picks.some(info => !info.isGuide && info.object === feature)).toBe(true);
      const coordinates = [
        [
          [-2, -1],
          [2, -1],
          [2, 2],
          [-2, 2],
          [-2, -1]
        ]
      ];
      if (selectionType === 'rectangle') selection._selectRectangleObjects(coordinates);
      else selection._selectPolygonObjects(coordinates);
      const {pickingInfos} = onSelect.mock.calls[0][0];
      expect(pickingInfos).toHaveLength(1);
      expect(pickingInfos[0].object).toBe(feature);
      expect(pickingInfos[0].isGuide).not.toBe(true);
    }
  );
}, 15000);

test('lasso selects a rendered path crossing its edges without any contained vertices', async () => {
  const data = [
    [
      [-10, 0.5],
      [10, 0.5]
    ],
    [
      [4, -5],
      [6, -5]
    ]
  ];
  await withTarget(
    new PathLayer({
      id: 'paths',
      data,
      getPath: path => path,
      getWidth: 4,
      widthUnits: 'pixels',
      pickable: true
    }),
    ({selection, onSelect}) => {
      selection._selectPolygonObjects(DIAGONAL_LASSO);
      expect(onSelect.mock.calls[0][0].pickingInfos.map(info => info.index)).toEqual([0]);
    }
  );
}, 15000);

test('lasso inside a GeoJSON polygon hole does not select the polygon', async () => {
  const data = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-8, -8],
              [8, -8],
              [8, 8],
              [-8, 8],
              [-8, -8]
            ],
            [
              [-2, -2],
              [2, -2],
              [2, 2],
              [-2, 2],
              [-2, -2]
            ]
          ]
        }
      }
    ]
  };
  await withTarget(
    new GeoJsonLayer({id: 'geojson', data, filled: true, stroked: false, pickable: true}),
    ({selection, onSelect}) => {
      selection._selectPolygonObjects([
        [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
          [-1, -1]
        ]
      ]);
      expect(onSelect.mock.calls[0][0].pickingInfos).toEqual([]);
      selection._selectPolygonObjects([
        [
          [3, 3],
          [4, 3],
          [4, 4],
          [3, 4],
          [3, 3]
        ]
      ]);
      expect(onSelect.mock.calls[1][0].pickingInfos.map(info => info.object)).toEqual(
        data.features
      );
    }
  );
}, 15000);

test('lasso supports binary point data and keeps the GPU object index', async () => {
  const data = {
    length: 2,
    attributes: {getPosition: {value: new Float32Array([0, 0.5, 5, -5]), size: 2}}
  };
  await withTarget(
    new ScatterplotLayer({id: 'binary', data, getRadius: 6, radiusUnits: 'pixels', pickable: true}),
    ({selection, onSelect}) => {
      selection._selectPolygonObjects(DIAGONAL_LASSO);
      const {pickingInfos} = onSelect.mock.calls[0][0];
      expect(pickingInfos.map(info => info.index)).toEqual([0]);
      expect(pickingInfos[0].picked).toBe(true);
    }
  );
}, 15000);

test('lasso respects non-pickable targets and does not rescan 10000 point positions', async () => {
  const data = Array.from({length: 10000}, (_, index) => ({
    position: [(index % 100) / 10 - 5, Math.floor(index / 100) / 10 - 5]
  }));
  const getPosition = vi.fn(object => object.position);
  const target = new ScatterplotLayer({
    id: 'many-points',
    data,
    getPosition,
    getRadius: 1,
    radiusUnits: 'pixels',
    pickable: true
  });
  await withTarget(target, ({selection, onSelect, deck}) => {
    getPosition.mockClear();
    const start = performance.now();
    selection._selectPolygonObjects(DIAGONAL_LASSO);
    console.log(
      `10000-point GPU lasso: ${(performance.now() - start).toFixed(1)} ms; position accessor calls: ${getPosition.mock.calls.length}`
    );
    expect(onSelect.mock.calls[0][0].pickingInfos.length).toBeGreaterThan(0);
    expect(getPosition).not.toHaveBeenCalled();
    const blocker = deck
      .layerManager!.getLayers()
      .find(layer => layer.id.endsWith('selection-blocker-fill'))!;
    const blockerModel = blocker.getModels()[0];
    expect(blockerModel).toBeTruthy();
    selection._selectPolygonObjects(DIAGONAL_LASSO);
    expect(
      deck
        .layerManager!.getLayers()
        .find(layer => layer.id === blocker.id)!
        .getModels()[0]
    ).toBe(blockerModel);
    deck.setProps({layers: [target.clone({pickable: false}), selection]});
    deck.layerManager!.updateLayers();
    selection._selectPolygonObjects(DIAGONAL_LASSO);
    expect(onSelect.mock.calls[2][0].pickingInfos).toEqual([]);
  });
}, 15000);

test('completing DrawPolygonMode emits the GPU selection through onEdit', async () => {
  const data = [{position: [0, 0.5]}, {position: [5, -5]}];
  await withTarget(
    new ScatterplotLayer({
      id: 'points',
      data,
      getPosition: object => object.position,
      getRadius: 6,
      radiusUnits: 'pixels',
      pickable: true
    }),
    ({selection, onSelect, deck}) => {
      const viewport = deck.getViewports()[0];
      for (const coordinate of DIAGONAL_LASSO[0]) {
        const editable = deck
          .layerManager!.getLayers()
          .find(layer => layer.id === 'selection-selection-geojson') as any;
        editable.onLayerClick({
          mapCoords: coordinate,
          screenCoords: viewport.project(coordinate),
          picks: [],
          sourceEvent: new MouseEvent('click', {button: 0})
        });
        deck.layerManager!.updateLayers();
      }
      expect(onSelect).toHaveBeenCalledOnce();
      expect(onSelect.mock.calls[0][0].pickingInfos.map(info => info.index)).toEqual([0]);
      expect(selection.state.isSelecting).toBe(false);
    }
  );
}, 15000);

test('WebGPU selects visible pins with rectangle and repeated lasso masks', async ({skip}) => {
  await requireWebGPUAdapter(skip);
  const data = [{position: [0, 0.5]}, {position: [-7, 0]}, {position: [5, -5]}];
  await withTarget(
    new ScatterplotLayer({
      id: 'points',
      data,
      getPosition: object => object.position,
      getRadius: 6,
      radiusUnits: 'pixels',
      pickable: true
    }),
    async ({selection, onSelect, deck, target}) => {
      const syncPick = vi.spyOn(deck, 'pickObjects');
      const results = () =>
        onSelect.mock.calls.map(([{pickingInfos}]) => pickingInfos.map(info => info.object));

      const {drawLasso, drag} = getSelectionGestures(deck);
      drawLasso(DIAGONAL_LASSO);
      expect(onSelect).not.toHaveBeenCalled();
      await expect.poll(results, {timeout: 15000}).toEqual([[data[0]]]);
      expect(selection.state.isSelecting).toBe(false);

      // Both lassos start at the same pixel. An old edit handle would swallow this click.
      drawLasso(CONCAVE_LASSO);
      await expect.poll(results, {timeout: 15000}).toEqual([[data[0]], [data[1]]]);

      const rectangle = selection.clone({selectionType: 'rectangle'});
      deck.setProps({layers: [target, rectangle]});
      deck.layerManager.updateLayers();
      drag('pointerdown', [4, -4]);
      drag('pointermove', [4.4, -4.4]);
      // Only the release position expands the rectangle to include the pin at [5, -5].
      drag('pointermove', [4.5, -4.5]);
      drag('pointerup', [6, -6]);
      await expect.poll(results, {timeout: 15000}).toEqual([[data[0]], [data[1]], [data[2]]]);
      expect(syncPick).not.toHaveBeenCalled();
    },
    'webgpu'
  );
}, 60000);
