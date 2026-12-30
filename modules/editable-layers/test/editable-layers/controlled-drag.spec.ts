// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {LayerManager, OrthographicViewport} from '@deck.gl/core';
import {NullDevice} from '@luma.gl/core/test-utils';
import {expect, onTestFinished, test, vi} from 'vitest';
import {EditableGeoJsonLayer} from '../../src/editable-layers/editable-geojson-layer';
import {TranslateMode} from '../../src/edit-modes/translate-mode';
import {DuplicateMode} from '../../src/edit-modes/duplicate-mode';
import {ExtrudeMode} from '../../src/edit-modes/extrude-mode';
import {
  createPointFeature,
  createFeatureCollectionProps,
  createStartDraggingEvent
} from '../edit-modes/test-utils';

function pan(type: string, dx: number) {
  return {
    type,
    offsetCenter: {x: 100 + dx, y: 100},
    deltaX: dx,
    deltaY: 0,
    srcEvent: {buttons: type === 'panend' ? 0 : 1},
    stopImmediatePropagation: vi.fn()
  } as any;
}

function mount(hit: boolean) {
  const events = {on: vi.fn(), off: vi.fn(), emit: vi.fn()};
  const device = new NullDevice({});
  const manager = new LayerManager(device, {
    viewport: new OrthographicViewport({width: 200, height: 200}),
    deck: {
      getEventManager: () => events,
      getView: () => ({controller: true}),
      pickObjectAsync: async ({x}: {x: number}) =>
        hit && x < 170 ? {index: 0, object: createPointFeature()} : null
    } as any
  });
  onTestFinished(() => {
    manager.finalize();
    device.destroy();
  });
  const data = {type: 'FeatureCollection', features: [createPointFeature()]};
  const layer = new EditableGeoJsonLayer({
    id: 'controlled',
    coordinateSystem: 'cartesian',
    mode: TranslateMode,
    data,
    selectedFeatureIndexes: [0]
  });
  return {manager, layer, events};
}

test.each([
  'wrapper',
  'JSON copy',
  'paused copy',
  'replacement',
  'saving',
  'rejection',
  'declined'
])('translation continues after a controlled edit (%s)', async change => {
  const {manager, layer} = mount(true);
  const errors = vi.fn(() => true);
  const edits: string[] = [];
  let current = layer.clone({
    onError: errors,
    onEdit: ({updatedData, editType}) => {
      edits.push(editType);
      if (editType === 'cancelFeature') return;
      if (change === 'declined' && edits.length === 1) return Promise.reject(new Error('declined'));
      const data =
        change === 'wrapper'
          ? {...updatedData}
          : change === 'JSON copy'
            ? JSON.parse(JSON.stringify(updatedData))
            : updatedData;
      current = current.clone({data});
      if (change === 'saving' && edits.length === 1) {
        // React commits local data while a background request is still pending.
        setTimeout(() => manager.setLayers([current]), 0);
        return new Promise<void>(() => {});
      }
      manager.setLayers([current]);
      if (change === 'rejection' && edits.length === 1) {
        return Promise.reject(new Error('save failed'));
      }
    }
  });
  manager.setLayers([current]);
  const queue = current.state._editableLayerState.inputQueue;
  current._onpanstart(pan('panstart', 2));
  current._onpanmove(pan('panmove', 10));
  if (change === 'paused copy' || change === 'replacement') {
    // Input can drain while the pointer is down. A parent rerender may copy the
    // accepted edit again before the next physical sample.
    await queue.whenIdle();
    const data = JSON.parse(JSON.stringify(current.props.data));
    if (change === 'replacement') data.features[0].geometry.coordinates = [90, 90];
    current = current.clone({data});
    manager.setLayers([current]);
  }
  current._onpanend(pan('panend', 60));
  await queue.whenIdle();
  if (change === 'replacement') {
    expect(edits).toEqual(['translating', 'cancelFeature']);
    expect(current.props.data.features[0].geometry.coordinates).toEqual([90, 90]);
    return;
  }
  expect(edits).toEqual(['translating', 'translated']);
  expect(current.props.data.features[0].geometry.coordinates[0]).toBeCloseTo(61);
  expect(errors).toHaveBeenCalledTimes(change === 'rejection' || change === 'declined' ? 1 : 0);
});

test.each([
  'wrapper',
  'JSON'
])('queued input follows the accepted drag through a %s copy', async copy => {
  const {manager, layer, events} = mount(true);
  let current = layer.clone({
    onEdit: ({updatedData}) => {
      const data = copy === 'wrapper' ? {...updatedData} : JSON.parse(JSON.stringify(updatedData));
      current = current.clone({data});
      manager.setLayers([current]);
    }
  });
  manager.setLayers([current]);
  const hover = vi.spyOn(current.state.mode, 'handlePointerMove');
  const queue = current.state._editableLayerState.inputQueue;
  current._onpanstart(pan('panstart', 2));
  current._onpanmove(pan('panmove', 10));
  current._onpanend(pan('panend', 60));
  // These arrive before either the intermediate or the final edit has rendered.
  current._onpointermove(pan('pointermove', 80));
  current._onpanstart({...pan('panstart', 82), deltaX: 2});
  current._onpanend({...pan('panend', 96), deltaX: 16});
  await queue.whenIdle();
  expect.soft(hover.mock.calls[0][1].selectedIndexes).toEqual([0]);
  expect(events.emit.mock.calls.map(([event]) => event.type)).toEqual(['panstart', 'panend']);
});

test.each([
  {Mode: DuplicateMode},
  {Mode: ExtrudeMode}
])('$Mode.name returns an empty drag to the controller', async ({Mode}) => {
  const {manager, layer, events} = mount(false);
  const current = layer.clone({mode: Mode});
  manager.setLayers([current]);
  current._onpanstart(pan('panstart', 2));
  current._onpanmove(pan('panmove', 10));
  current._onpanend(pan('panend', 60));
  await current.state._editableLayerState.inputQueue.whenIdle();
  expect(events.emit.mock.calls.map(([event]) => event.type)).toEqual([
    'panstart',
    'panmove',
    'panend'
  ]);
});

test('extrusion starts at the pressed edge even if the first move is off the handle', () => {
  const mode = new ExtrudeMode();
  const props = createFeatureCollectionProps({selectedIndexes: [2]});
  const event = createStartDraggingEvent([3, 2], [1, 0]);
  event.pointerDownPicks = [
    {
      index: 0,
      isGuide: true,
      object: {
        properties: {
          guideType: 'editHandle',
          editHandleType: 'intermediate',
          featureIndex: 2,
          positionIndexes: [0, 1]
        }
      }
    }
  ];
  mode.handleStartDragging(event, props);
  expect(props.onEdit).toHaveBeenCalledWith(expect.objectContaining({editType: 'startExtruding'}));
});
