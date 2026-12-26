// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {beforeEach, afterEach, test, expect, vi} from 'vitest';
import {TransformMode} from '../../../src/edit-modes/transform-mode';
import {
  createFeatureCollectionProps,
  createKeyboardEvent,
  createPointerMoveEvent,
  createStartDraggingEvent,
  createStopDraggingEvent
} from '../test-utils';

let transformMode: TransformMode;

let warnBefore: typeof console.warn;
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

test('onUpdateCursor is only set to null once', () => {
  const mockOnUpdateCursor = vi.fn();
  const moveEvent = createPointerMoveEvent([-1, -1], []);
  const props = createFeatureCollectionProps({
    selectedIndexes: [2],
    onUpdateCursor: mockOnUpdateCursor
  });
  transformMode.handlePointerMove(moveEvent, props);
  expect(mockOnUpdateCursor).toHaveBeenCalledTimes(1);
  expect(mockOnUpdateCursor).toBeCalledWith(null);
});

test('Transform mode correctly renders composited guides', () => {
  const props = createFeatureCollectionProps({selectedIndexes: [2]});
  const guides: Array<any> = transformMode.getGuides(props).features;
  const scaleGuides = guides.filter(guide => guide.properties.editHandleType === 'scale');
  expect(scaleGuides.length).toEqual(4);
  expect(scaleGuides).toMatchSnapshot();

  const rotateGuide = guides.filter(guide => guide.properties.editHandleType === 'rotate');
  expect(rotateGuide.length).toEqual(1);
  expect(rotateGuide).toMatchSnapshot();

  const lineGuides = guides.filter(guide => guide.geometry.type === 'LineString');
  expect(lineGuides.length).toEqual(2);

  // scale bounding box
  expect(lineGuides[0].geometry.coordinates.length).toEqual(5);
  expect(lineGuides[0].geometry.coordinates[0]).toEqual(lineGuides[0].geometry.coordinates[4]);

  // rotation handle
  expect(lineGuides[1].geometry.coordinates.length).toEqual(2);

  expect(lineGuides).toMatchSnapshot();
});

test.each([
  ['scale', 'scaled'],
  ['rotate', 'rotated']
])('a first touch on the %s handle overrides the underlying selection', (type, editType) => {
  const onEdit = vi.fn();
  const props = createFeatureCollectionProps({selectedIndexes: [2], onEdit});
  const guide = transformMode
    .getGuides(props)
    .features.find(
      feature =>
        feature.properties.guideType === 'editHandle' && feature.properties.editHandleType === type
    );
  const picks = [
    {index: 0, isGuide: true, object: guide},
    {index: 2, object: props.data.features[2]}
  ];
  // The pan recognizer emits its first sample away from both the handle and feature.
  const start = {...createStartDraggingEvent([2, 2], [-1, -1]), pointerDownPicks: picks};
  transformMode.handleStartDragging(start, props);
  expect(start.cancelPan).toHaveBeenCalledOnce();
  transformMode.handleStopDragging(createStopDraggingEvent([2, 3], [-1, -1], [], picks), props);
  expect(onEdit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({editType}));
});

test.each([
  ['translate', 'scale', 'scaling', 'scaled'],
  ['translate', 'rotate', 'rotating', 'rotated'],
  ['rotate', 'translate', 'translating', 'translated']
])('a lost %s release cannot affect the next %s drag', (first, next, moving, finished) => {
  const onEdit = vi.fn();
  const props = createFeatureCollectionProps({selectedIndexes: [2], onEdit});
  const guides = transformMode.getGuides(props).features;
  const press = (type: string) => {
    const guide = guides.find(feature => feature.properties.editHandleType === type);
    const shape = {index: 2, object: props.data.features[2]};
    const pointerDownPicks = guide ? [{index: 0, isGuide: true, object: guide}, shape] : [shape];
    const start = {...createStartDraggingEvent([2, 2], [-1, -1]), pointerDownPicks};
    transformMode.handleStartDragging(start, props);
    expect(start.cancelPan).toHaveBeenCalledOnce();
    return start;
  };
  press(first);
  const start = press(next);
  transformMode.handleDragging(start, props);
  transformMode.handleStopDragging(
    createStopDraggingEvent([2, 3], [-1, -1], [], start.pointerDownPicks),
    props
  );
  expect(onEdit.mock.calls.map(([action]) => action.editType)).toEqual([moving, finished]);
  expect(transformMode.getGuides(props).features).toEqual(guides);
});

test.each(['scale', 'rotate'])('an old %s hover cannot start a drag elsewhere', type => {
  const onEdit = vi.fn();
  const props = createFeatureCollectionProps({selectedIndexes: [2], onEdit});
  const guide = transformMode
    .getGuides(props)
    .features.find(
      feature =>
        feature.properties.guideType === 'editHandle' && feature.properties.editHandleType === type
    );
  const picks = [{index: 0, isGuide: true, object: guide}];
  transformMode.handlePointerMove(createPointerMoveEvent([-1, -1], picks), props);
  const start = {...createStartDraggingEvent([-1, -1], [2, 3], picks), pointerDownPicks: []};
  transformMode.handleStartDragging(start, props);
  expect(start.cancelPan).not.toHaveBeenCalled();
  transformMode.handleStopDragging(createStopDraggingEvent([3, 4], [2, 3], [], []), props);
  expect(onEdit).not.toHaveBeenCalled();
});

test.each(['scale', 'rotate', 'translate'])('Escape cancels the active %s drag once', type => {
  const onEdit = vi.fn();
  const props = createFeatureCollectionProps({selectedIndexes: [2], onEdit});
  const guide = transformMode
    .getGuides(props)
    .features.find(
      feature =>
        feature.properties.guideType === 'editHandle' && feature.properties.editHandleType === type
    );
  const picks = guide ? [{index: 0, isGuide: true, object: guide}] : [{index: 2}];
  const start = {...createStartDraggingEvent([2, 2], [-1, -1]), pointerDownPicks: picks};
  transformMode.handleStartDragging(start, props);
  expect(start.cancelPan).toHaveBeenCalledOnce();
  transformMode.handleKeyUp(createKeyboardEvent('Escape'), props);
  transformMode.handleDragging(start, props);
  transformMode.handleStopDragging(createStopDraggingEvent([2, 3], [-1, -1], [], picks), props);
  expect(onEdit).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({editType: 'cancelFeature'})
  );
});
