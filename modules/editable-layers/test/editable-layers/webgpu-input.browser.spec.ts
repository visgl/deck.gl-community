// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {Deck, OrthographicView} from '@deck.gl/core';
import {expect, test} from 'vitest';
import {requireWebGPUAdapter} from '../../../layers/test/common-layers/webgpu-test-utils';
import {DrawPolygonMode} from '../../src/edit-modes/draw-polygon-mode';
import {DrawRectangleMode} from '../../src/edit-modes/draw-rectangle-mode';
import {TransformMode} from '../../src/edit-modes/transform-mode';
import {TranslateMode} from '../../src/edit-modes/translate-mode';
import {ModifyMode} from '../../src/edit-modes/modify-mode';
import {EditableGeoJsonLayer} from '../../src/editable-layers/editable-geojson-layer';
import type {Polygon, SimpleFeatureCollection} from '../../src/utils/geojson-types';

function createPointerDispatcher(
  canvas: HTMLCanvasElement,
  pointerType: 'mouse' | 'touch' = 'mouse'
) {
  return (type: string, x: number, y: number, detail = 1) => {
    const bounds = canvas.getBoundingClientRect();
    const init = {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      pointerType,
      isPrimary: true,
      button: type === 'pointermove' ? -1 : 0,
      buttons: type === 'pointerdown' || type === 'pointermove' ? 1 : 0,
      clientX: bounds.left + x,
      clientY: bounds.top + y,
      detail
    };
    const event = type.startsWith('pointer')
      ? new PointerEvent(type, init)
      : new MouseEvent(type, init);
    canvas.dispatchEvent(event);
  };
}

test.for(['webgl', 'webgpu'] as const)(
  '%s draws and drags a polygon vertex without moving the camera',
  {timeout: 60000},
  async (deviceType, {skip}) => {
    if (deviceType === 'webgpu') await requireWebGPUAdapter(skip);
    const parent = document.createElement('div');
    parent.style.cssText = 'width:256px;height:256px';
    document.body.append(parent);
    const edits: string[] = [];
    const errors: Error[] = [];
    let data: SimpleFeatureCollection = {type: 'FeatureCollection', features: []};
    let mode:
      | typeof DrawPolygonMode
      | typeof ModifyMode
      | typeof TranslateMode
      | typeof DrawRectangleMode = DrawPolygonMode;
    const makeLayer = () =>
      new EditableGeoJsonLayer({
        id: 'edit',
        mode,
        coordinateSystem: 'cartesian',
        data,
        modeConfig: mode === DrawRectangleMode ? {dragToDraw: true} : undefined,
        selectedFeatureIndexes: data.features.length && mode !== DrawRectangleMode ? [0] : [],
        onEdit: action => {
          edits.push(action.editType);
          data = action.updatedData;
          deck.setProps({layers: [makeLayer()]});
        }
      });
    let backend: string | undefined;
    const deck = new Deck({
      parent,
      width: 256,
      height: 256,
      useDevicePixels: 1,
      deviceProps: {type: deviceType},
      pickAsync: 'async',
      views: new OrthographicView(),
      initialViewState: {target: [0, 0, 0], zoom: 0},
      controller: {doubleClickZoom: false},
      layers: [makeLayer()],
      onAfterRender: ({device}) => {
        backend = device.type;
      },
      onError: error => errors.push(error)
    });
    try {
      await expect.poll(() => backend, {timeout: 15000}).toBe(deviceType);
      const canvas = deck.getCanvas()!;
      const send = createPointerDispatcher(canvas);

      // No delays between clicks. The completion event must not overtake the last vertex.
      for (const [x, y] of [
        [48, 48],
        [192, 48],
        [192, 192]
      ]) {
        send('pointerdown', x, y);
        send('pointerup', x, y);
        send('click', x, y);
      }
      send('click', 192, 192, 2);
      send('dblclick', 192, 192, 2);
      await expect.poll(() => data.features.length, {timeout: 10000}).toBe(1);
      expect(edits.filter(type => type === 'addFeature')).toHaveLength(1);
      const ring = () => (data.features[0].geometry as Polygon).coordinates[0];
      expect(ring()).toEqual([
        [-80, -80],
        [64, -80],
        [64, 64],
        [-80, -80]
      ]);

      mode = ModifyMode;
      deck.setProps({layers: [makeLayer()]});
      const pickHandle = async () =>
        (await deck.pickObjectAsync({x: 48, y: 48, layerIds: ['edit-guides-points']}))?.object
          ?.properties.guideType;
      await expect.poll(pickHandle, {timeout: 10000}).toBe('editHandle');
      // Start without hover. The first recognized pan is already away from the pressed vertex.
      send('pointerdown', 48, 48);
      send('pointermove', 80, 64);
      send('pointermove', 94, 75);
      send('pointerup', 96, 80);
      send('click', 96, 80);
      await expect.poll(() => edits, {timeout: 15000}).toContain('finishMovePosition');
      expect(ring()[0]).toEqual([-32, -48]);
      expect(ring()[3]).toEqual(ring()[0]);
      expect(deck.getViewports()[0].project([0, 0])).toEqual([128, 128]);
      mode = TranslateMode;
      const translateLayer = makeLayer();
      deck.setProps({layers: [translateLayer]});
      await expect
        .poll(() => translateLayer.state?.mode, {timeout: 10000})
        .toBeInstanceOf(TranslateMode);
      const touch = createPointerDispatcher(canvas, 'touch');
      touch('pointerdown', 160, 100);
      touch('pointermove', 180, 110);
      touch('pointermove', 184, 115);
      touch('pointerup', 190, 120);
      await expect.poll(() => edits, {timeout: 15000}).toContain('translated');
      expect(ring()[0][0]).toBeCloseTo(-2);
      expect(ring()[0][1]).toBeCloseTo(-28);

      // Submit two drags before the first edit reaches Deck's next layer update.
      mode = DrawRectangleMode;
      data = {type: 'FeatureCollection', features: []};
      const rectangles = makeLayer();
      deck.setProps({layers: [rectangles]});
      await expect.poll(() => rectangles.state?.mode).toBeInstanceOf(DrawRectangleMode);
      for (const x of [40, 72]) {
        send('pointerdown', x, 40);
        send('pointermove', x + 20, 60);
        send('pointermove', x + 40, 80);
        send('pointerup', x + 60, 100);
      }
      await expect.poll(() => data.features.length, {timeout: 15000}).toBe(2);
      expect(data.features.map(f => (f.geometry as Polygon).coordinates[0][2])).toEqual([
        [-28, -28],
        [4, -28]
      ]);
      expect(deck.getViewports()[0].project([0, 0])).toEqual([128, 128]);
      expect(errors).toEqual([]);
    } finally {
      deck.finalize();
      parent.remove();
    }
  }
);

test.for(['webgl', 'webgpu'] as const)(
  '%s touch transforms honor the pressed handle over a filled polygon',
  {timeout: 60000},
  async (deviceType, {skip}) => {
    if (deviceType === 'webgpu') await requireWebGPUAdapter(skip);
    const parent = document.createElement('div');
    parent.style.cssText = 'width:256px;height:256px';
    document.body.append(parent);
    const edits: string[] = [];
    const errors: Error[] = [];
    const layer = new EditableGeoJsonLayer({
      id: 'transform',
      mode: TransformMode,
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
                  [-0.01, -0.01],
                  [0.01, -0.01],
                  [0.01, 0.01],
                  [-0.01, 0.01],
                  [-0.01, -0.01]
                ]
              ]
            }
          }
        ]
      },
      selectedFeatureIndexes: [0],
      onEdit: action => edits.push(action.editType)
    });
    let backend: string | undefined;
    const deck = new Deck({
      parent,
      width: 256,
      height: 256,
      useDevicePixels: 1,
      deviceProps: {type: deviceType},
      pickAsync: 'async',
      initialViewState: {longitude: 0, latitude: 0, zoom: 12},
      controller: true,
      layers: [layer],
      onAfterRender: ({device}) => {
        backend = device.type;
      },
      onError: error => errors.push(error)
    });
    try {
      await expect.poll(() => backend, {timeout: 15000}).toBe(deviceType);
      const canvas = deck.getCanvas()!;
      const send = createPointerDispatcher(canvas, 'touch');
      for (const handle of ['scale', 'rotate']) {
        const guide = layer
          .getActiveMode()
          .getGuides(layer.getModeProps(layer.props))
          .features.find(
            feature =>
              feature.properties?.guideType === 'editHandle' &&
              feature.properties.editHandleType === handle
          );
        if (guide?.geometry.type !== 'Point') throw new Error(`Missing ${handle} handle`);
        const [x, y] = deck.getViewports()[0].project(guide.geometry.coordinates);
        await expect
          .poll(
            async () =>
              (
                await deck.pickObjectAsync({
                  x,
                  y,
                  radius: 2,
                  layerIds: ['transform-guides-points']
                })
              )?.object?.properties.editHandleType,
            {timeout: 10000}
          )
          .toBe(handle);
        send('pointerdown', x, y);
        send('pointermove', x + 18, y);
        send('pointermove', x + 24, y);
        send('pointerup', x + 30, y);
        await expect.poll(() => edits, {timeout: 15000}).toContain(`${handle}d`);
      }
      expect(edits.filter(type => type.endsWith('ed'))).toEqual(['scaled', 'rotated']);
      expect(edits).not.toContain('translating');
      const [cx, cy] = deck.getViewports()[0].project([0, 0]);
      expect(cx).toBeCloseTo(128);
      expect(cy).toBeCloseTo(128);
      expect(errors).toEqual([]);
    } finally {
      deck.finalize();
      parent.remove();
    }
  }
);

// Both fills cover x=78..178. A press five pixels outside still hits the front one.
// Until Deck supports async deep picks, WebGL can also hit the selected fill behind it.
test.for([
  {type: 'webgl', x: 73, selected: 1},
  {type: 'webgpu', x: 73, selected: 1},
  {type: 'webgl', x: 128, selected: 0}
] as const)(
  '$type translates selected fill $selected at x=$x and pans empty space',
  {timeout: 30000},
  async ({type, x, selected}, {skip}) => {
    if (type === 'webgpu') await requireWebGPUAdapter(skip);
    const parent = document.createElement('div');
    parent.style.cssText = 'width:256px;height:256px';
    document.body.append(parent);
    const geometry: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [-50, -50],
          [50, -50],
          [50, 50],
          [-50, 50],
          [-50, -50]
        ]
      ]
    };
    const data: SimpleFeatureCollection = {
      type: 'FeatureCollection',
      features: [0, 1].map(index => ({type: 'Feature', properties: {index}, geometry}))
    };
    const translations: SimpleFeatureCollection[] = [];
    let centerAtEdit: number[] | undefined;
    const layer = new EditableGeoJsonLayer({
      id: 'fills',
      coordinateSystem: 'cartesian',
      data,
      mode: TranslateMode,
      selectedFeatureIndexes: [selected],
      pickingDepth: 5,
      pickingRadius: 10,
      filled: true,
      stroked: false,
      onEdit: action => {
        if (action.editType === 'translated') {
          centerAtEdit = deck.getViewports()[0].project([0, 0]);
          translations.push(action.updatedData);
          deck.setProps({layers: [other, layer.clone({data: {...action.updatedData}})]});
        }
      }
    });
    // The first editor misses this press. The second gets a chance before the view pans.
    const other = layer.clone({
      id: 'other',
      data: {
        ...data,
        features: [{...data.features[0], geometry: {type: 'Point', coordinates: [90, 0]}}]
      },
      selectedFeatureIndexes: [0],
      onEdit: () => {
        throw new Error('Unexpected edit of the other layer');
      }
    });
    const deck = new Deck({
      parent,
      width: 256,
      height: 256,
      useDevicePixels: 1,
      views: new OrthographicView({controller: true}),
      initialViewState: {target: [0, 0, 0], zoom: 0},
      layers: [other, layer],
      deviceProps: {type},
      pickAsync: 'async'
    });
    try {
      await expect.poll(() => layer.state?.mode, {timeout: 10000}).toBeInstanceOf(TranslateMode);
      expect(layer.context.device.type).toBe(type);
      await expect
        .poll(
          async () =>
            (await deck.pickObjectAsync({x, y: 128, radius: 10}))?.object?.properties.index,
          {timeout: 10000}
        )
        .toBe(1);
      expect(await deck.pickObjectAsync({x: 20, y: 28, radius: 10})).toBeNull();
      const send = createPointerDispatcher(deck.getCanvas()!);
      send('pointerdown', x, 128);
      send('pointermove', x + 12, 128);
      send('pointermove', x + 37, 128);
      send('pointerup', x + 37, 128);

      // Start a background pan before the first pick resolves. The camera must
      // not move until the editor has received the original press.
      send('pointerdown', 20, 28);
      send('pointermove', 35, 28);
      send('pointermove', 60, 28);
      send('pointerup', 70, 28);
      await expect.poll(() => translations.length, {timeout: 10000}).toBe(1);
      await expect
        .poll(() => deck.getViewports()[0].project([0, 0])[0], {timeout: 5000})
        .toBeGreaterThan(128);
      expect(centerAtEdit).toEqual([128, 128]);
      expect(translations).toHaveLength(1);
      expect(translations[0].features[selected].geometry).not.toEqual(geometry);
      expect(translations[0].features[1 - selected].geometry).toEqual(geometry);
    } finally {
      deck.finalize();
      parent.remove();
    }
  }
);
