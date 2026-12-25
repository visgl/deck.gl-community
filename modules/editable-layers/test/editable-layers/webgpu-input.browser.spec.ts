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

test('WebGPU draws and drags a polygon vertex without moving the camera', async ({skip}) => {
  await requireWebGPUAdapter(skip);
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
    deviceProps: {type: 'webgpu'},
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
    await expect.poll(() => backend, {timeout: 15000}).toBe('webgpu');
    const canvas = deck.getCanvas()!;
    const bounds = canvas.getBoundingClientRect();
    const send = (type: string, x: number, y: number, detail = 1) => {
      const init = {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        pointerType: mode === TranslateMode ? 'touch' : 'mouse',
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
    expect(ring()).toHaveLength(4);
    expect(ring()[0]).toEqual([-80, -80]);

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
    send('pointerdown', 160, 100);
    send('pointermove', 180, 110);
    send('pointermove', 184, 115);
    send('pointerup', 190, 120);
    await expect.poll(() => edits, {timeout: 15000}).toContain('translated');
    expect(ring()[0][0]).toBeCloseTo(-2);
    expect(ring()[0][1]).toBeCloseTo(-28);

    // Submit two drags before the first edit reaches Deck's next layer update.
    mode = DrawRectangleMode;
    data = {type: 'FeatureCollection', features: []};
    const rectangles = makeLayer();
    deck.setProps({layers: [rectangles]});
    await expect.poll(() => rectangles.state?.mode).toBeInstanceOf(DrawRectangleMode);
    for (const x of [40, 160]) {
      send('pointerdown', x, 40);
      send('pointermove', x + 20, 60);
      send('pointermove', x + 40, 80);
      send('pointerup', x + 60, 100);
    }
    await expect.poll(() => data.features.length, {timeout: 15000}).toBe(2);
    expect(data.features.map(f => (f.geometry as Polygon).coordinates[0][2])).toEqual([
      [-28, -28],
      [92, -28]
    ]);
    expect(deck.getViewports()[0].project([0, 0])).toEqual([128, 128]);
    expect(errors).toEqual([]);
  } finally {
    deck.finalize();
    parent.remove();
  }
}, 60000);

test('WebGPU touch transforms honor the pressed handle over a filled polygon', async ({skip}) => {
  await requireWebGPUAdapter(skip);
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
    deviceProps: {type: 'webgpu'},
    initialViewState: {longitude: 0, latitude: 0, zoom: 12},
    controller: true,
    layers: [layer],
    onAfterRender: ({device}) => {
      backend = device.type;
    },
    onError: error => errors.push(error)
  });
  try {
    await expect.poll(() => backend, {timeout: 15000}).toBe('webgpu');
    const canvas = deck.getCanvas()!;
    const bounds = canvas.getBoundingClientRect();
    for (const handle of ['scale', 'rotate']) {
      const guide = layer
        .getActiveMode()
        .getGuides(layer.getModeProps(layer.props))
        .features.find(feature => feature.properties?.editHandleType === handle);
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
      const send = (type: string, dx: number) =>
        canvas.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            isPrimary: true,
            pointerId: 1,
            pointerType: 'touch',
            buttons: type === 'pointerup' ? 0 : 1,
            button: type === 'pointermove' ? -1 : 0,
            clientX: bounds.left + x + dx,
            clientY: bounds.top + y
          })
        );
      send('pointerdown', 0);
      send('pointermove', 18);
      send('pointermove', 24);
      send('pointerup', 30);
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
}, 60000);
