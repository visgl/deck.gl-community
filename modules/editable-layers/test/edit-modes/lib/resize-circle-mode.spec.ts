// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {circle} from '@turf/circle';
import {expect, test, vi} from 'vitest';
import {ResizeCircleMode} from '../../../src/edit-modes/resize-circle-mode';
import {SnappableMode} from '../../../src/edit-modes/snappable-mode';
import {
  createFeatureCollectionProps,
  createKeyboardEvent,
  createPointerMoveEvent,
  createStartDraggingEvent,
  createStopDraggingEvent
} from '../test-utils';

function setupCircle() {
  const mode = new ResizeCircleMode();
  const feature = circle([0, 0], 1, {properties: {shape: 'Circle'}});
  const position = feature.geometry.coordinates[0][0];
  const picks = [{index: 0, object: feature}];
  const onEdit = vi.fn();
  const props = createFeatureCollectionProps({
    selectedIndexes: [0],
    data: {type: 'FeatureCollection', features: [feature]},
    onEdit,
    pickingRadius: 5,
    projection: {
      project: ([x, y]) => [10000 * x, 10000 * y],
      unproject: ([x, y]) => [x / 10000, y / 10000]
    }
  });
  const screen: [number, number] = [0, position[1] * 10000];
  const start = {
    ...createStartDraggingEvent([0, 0.02], position),
    pointerDownPicks: picks,
    pointerDownScreenCoords: screen
  };
  return {mode, props, onEdit, start, position, feature, picks, screen};
}

test.each([
  true,
  false
])('a first touch resizes only along the selected circle ring (panmove: %s)', moved => {
  const {mode, props, onEdit, start, position, feature, picks, screen} = setupCircle();
  expect(mode.ownsPointerDown(createPointerMoveEvent([0, 0], picks, [0, 0]), props)).toBe(false);
  expect(mode.ownsPointerDown(createPointerMoveEvent(position, picks, screen), props)).toBe(true);
  mode.handleStartDragging(start, props);
  expect(start.cancelPan).toHaveBeenCalledOnce();
  if (moved) mode.handleDragging(start, props);
  mode.handleStopDragging(createStopDraggingEvent(start.mapCoords, position, [], picks), props);
  expect(onEdit).toHaveBeenCalledOnce();
  const resized = onEdit.mock.calls[0][0].updatedData.features[0];
  expect(resized.geometry.coordinates[0]).toHaveLength(feature.geometry.coordinates[0].length);
  expect(resized.geometry.coordinates[0][0][1]).toBeCloseTo(start.mapCoords[1], 6);
});

test('a wrapped first-touch resize snaps to another feature and excludes its own ring', () => {
  const {mode, props, onEdit, start, position, screen, picks} = setupCircle();
  const wrapped = new SnappableMode(mode);
  props.modeConfig = {
    enableSnapping: true,
    viewport: {width: 256, height: 256, longitude: 0, latitude: 0, zoom: 1}
  };
  // The ring is one pixel away, while the other feature is three pixels away.
  const target = [0, position[1] + 0.0004];
  props.data.features.push({
    type: 'Feature',
    properties: {},
    geometry: {type: 'Point', coordinates: target}
  });
  const move = {
    ...start,
    mapCoords: [0, position[1] + 0.0001],
    screenCoords: [0, screen[1] + 1] as [number, number]
  };
  wrapped.handleStartDragging(start, props);
  props.lastPointerMoveEvent = move;
  expect(wrapped.getGuides(props).features).toMatchObject([
    {properties: {editHandleType: 'snap-target', featureIndex: 1}}
  ]);
  wrapped.handleDragging(move, props);
  wrapped.handleStopDragging(move, props);
  expect(onEdit).toHaveBeenCalledOnce();
  const resized = onEdit.mock.calls[0][0].updatedData.features[0];
  expect(resized.geometry.coordinates[0][0][1]).toBeCloseTo(target[1], 6);
  expect(picks).toHaveLength(1);
  expect(wrapped.getGuides(props).features).toHaveLength(0);
});

test('Escape clears a pressed resize handle before another drag', () => {
  const {mode, props, onEdit, start, position, picks} = setupCircle();
  const [handle] = mode.getGuides({
    ...props,
    lastPointerMoveEvent: createPointerMoveEvent(position, picks)
  }).features;
  const press = {...start, pointerDownPicks: [{index: 0, isGuide: true, object: handle}]};
  mode.handleStartDragging(press, props);
  expect(start.cancelPan).toHaveBeenCalledOnce();
  mode.handleKeyUp(createKeyboardEvent('Escape'), props);
  mode.handleDragging(press, props);
  mode.handleStartDragging({...start, pointerDownPicks: []}, props);
  mode.handleDragging(start, props);
  expect(start.cancelPan).toHaveBeenCalledOnce();
  expect(onEdit).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({editType: 'cancelFeature'})
  );
});
