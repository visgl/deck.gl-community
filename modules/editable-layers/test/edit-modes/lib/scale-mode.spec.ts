// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {beforeEach, afterEach, test, expect, vi} from 'vitest';
import {TransformMode} from '../../../src/edit-modes/transform-mode';
import {
  createFeatureCollectionProps,
  createPointerMoveEvent,
  createStartDraggingEvent,
  createStopDraggingEvent
} from '../test-utils';
import {Pick, ModeProps} from '../../../src/edit-modes/types';
import {FeatureCollection} from '../../../src/utils/geojson-types';

let transformMode: TransformMode;

let warnBefore;
beforeEach(() => {
  warnBefore = console.warn; // eslint-disable-line
  // $FlowFixMe
  console.warn = function () {}; // eslint-disable-line
  transformMode = new TransformMode();
});

afterEach(() => {
  // $FlowFixMe
  console.warn = warnBefore; // eslint-disable-line
});

const mockScale = (picks: Pick[], props: ModeProps<FeatureCollection>) => {
  transformMode.getGuides(props);

  const moveEvent = createPointerMoveEvent([-1, -1], picks);
  transformMode.handlePointerMove(moveEvent, props);

  const startDragEvent = createStartDraggingEvent([-1, -1], [-1, -1], picks);
  transformMode.handleStartDragging(startDragEvent, props);

  const stopDragEvent = createStopDraggingEvent([2, 3], [-1, -1], picks);
  transformMode.handleStopDragging(stopDragEvent, props);
};

test('Selected polygon feature can be scaled', () => {
  const mockOnEdit = vi.fn();
  const props = createFeatureCollectionProps({
    selectedIndexes: [2],
    onEdit: mockOnEdit
  });
  const mockPicks = [
    {
      index: 2,
      isGuide: true,
      object: {
        type: 'Feature',
        geometry: {type: 'Point', coordinates: [-2, -2]},
        properties: {guideType: 'editHandle', editHandleType: 'scale', positionIndexes: [0]}
      }
    }
  ];
  mockScale(mockPicks, props);

  expect(mockOnEdit).toHaveBeenCalledTimes(1);
  const scaledFeature = mockOnEdit.mock.calls[0][0].updatedData.features[2];
  expect(roundNumbers(scaledFeature)).toMatchSnapshot();
  expect(props.data.features[2]).not.toEqual(scaledFeature);
});

test('Selected polygon feature without edit handle picks cannot be scaled', () => {
  const mockOnEdit = vi.fn();
  const props = createFeatureCollectionProps({
    selectedIndexes: [2],
    onEdit: mockOnEdit
  });

  mockScale([], props);
  expect(mockOnEdit).toHaveBeenCalledTimes(0);
});

test('a background press after a lost scale release lets the map pan', () => {
  const props = createFeatureCollectionProps({selectedIndexes: [2]});
  const handle = transformMode
    .getGuides(props)
    .features.find(
      ({properties}) =>
        properties.guideType === 'editHandle' && properties.editHandleType === 'scale'
    );
  const first = createStartDraggingEvent([1, 2], [1, 1]);
  first.pointerDownPicks = [{index: 0, isGuide: true, object: handle}];
  transformMode.handleStartDragging(first, props);
  expect(first.cancelPan).toHaveBeenCalledOnce();

  const next = createStartDraggingEvent([3, 4], [2, 3]);
  next.pointerDownPicks = [];
  transformMode.handleStartDragging(next, props);
  transformMode.handleDragging(next, props);
  transformMode.handleStopDragging(createStopDraggingEvent([4, 5], [2, 3]), props);
  expect(next.cancelPan).not.toHaveBeenCalled();
  expect(props.onEdit).not.toHaveBeenCalled();
});

function roundNumbers(obj: any, precision = 8): any {
  // deep traverse obj and round numbers
  if (typeof obj === 'number') return parseFloat(obj.toFixed(precision));
  if (Array.isArray(obj)) return obj.map(roundNumbers);
  if (obj && typeof obj === 'object') {
    const res: any = {};
    for (const k in obj) {
      res[k] = roundNumbers(obj[k]);
    }
    return res;
  }
  return obj;
}
