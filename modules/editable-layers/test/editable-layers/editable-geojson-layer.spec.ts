import {WebMercatorViewport} from '@deck.gl/core';
import {test, expect, vi} from 'vitest';
import {
  EditableGeoJsonLayer,
  type EditableGeoJsonLayerProps
} from '../../src/editable-layers/editable-geojson-layer';
import {EditableH3ClusterLayer} from '../../src/editable-layers/editable-h3-cluster-layer';
import {DrawPointMode} from '../../src/edit-modes/draw-point-mode';
import {DrawPolygonMode} from '../../src/edit-modes/draw-polygon-mode';
import {DrawPolygonByDraggingMode} from '../../src/edit-modes/draw-polygon-by-dragging-mode';
import {DrawRectangleMode} from '../../src/edit-modes/draw-rectangle-mode';
import {MeasureDistanceMode} from '../../src/edit-modes/measure-distance-mode';
import {ModifyMode} from '../../src/edit-modes/modify-mode';
import {ViewMode} from '../../src/edit-modes/view-mode';
import {TranslateMode} from '../../src/edit-modes/translate-mode';
import {ScaleMode} from '../../src/edit-modes/scale-mode';
import {RotateMode} from '../../src/edit-modes/rotate-mode';
import {ResizeCircleMode} from '../../src/edit-modes/resize-circle-mode';
import {TransformMode} from '../../src/edit-modes/transform-mode';
import {
  createClickEvent,
  createFeatureCollection,
  createPointerMoveEvent,
  createStartDraggingEvent
} from '../edit-modes/test-utils';

test('Propagates update triggers to geojson layer', () => {
  const editableLayer = new EditableGeoJsonLayer({
    id: 'test',
    data: null,
    mode: DrawPointMode,
    selectedFeatureIndexes: [],
    updateTriggers: {
      getLineColor: ['lineColor'],
      getFillColor: ['fillColor'],
      getPointRadius: ['radius'],
      getLineWidth: ['width']
    }
  });
  // Avoid the need for deck.gl-initialized state
  editableLayer.createGuidesLayers = () => [];
  editableLayer.createTooltipsLayers = () => [];

  const [geoJsonLayer] = editableLayer.renderLayers();
  const {updateTriggers} = geoJsonLayer.props;
  expect(updateTriggers.getLineColor.flat()).toContain('lineColor');
  expect(updateTriggers.getFillColor.flat()).toContain('fillColor');
  expect(updateTriggers.getPointRadius.flat()).toContain('radius');
  expect(updateTriggers.getLineWidth.flat()).toContain('width');
});

function createGestureLayer() {
  const mode = {
    handleClick: vi.fn(),
    handleDoubleClick: vi.fn(),
    handlePointerMove: vi.fn(),
    handleStartDragging: vi.fn(),
    handleStopDragging: vi.fn(),
    handleDragging: vi.fn(),
    handleKeyUp: vi.fn()
  };
  const layer = new EditableGeoJsonLayer({
    id: 'gesture-test',
    data: createFeatureCollection(),
    selectedFeatureIndexes: [],
    mode
  });
  layer.context = {
    deck: {getEventManager: () => ({on: vi.fn(), off: vi.fn()}), pickMultipleObjects: () => []},
    layerManager: {getLayers: () => []},
    viewport: {unproject: coords => coords}
  } as any;
  layer.state = {mode} as any;
  layer.initializeState();
  return {layer, mode};
}

function createGestureEvent(srcEvent = {}) {
  return {offsetCenter: {x: 10, y: 20}, srcEvent, stopImmediatePropagation: vi.fn()} as any;
}

test('instantiates legacy string mode names before using them', () => {
  const layer = new EditableGeoJsonLayer({
    id: 'legacy-mode-test',
    data: createFeatureCollection(),
    mode: 'transform',
    selectedFeatureIndexes: []
  });
  layer.context = {
    deck: {getEventManager: () => ({on: vi.fn(), off: vi.fn()}), pickMultipleObjects: () => []},
    layerManager: {getLayers: () => []},
    viewport: {unproject: coords => coords}
  } as any;
  layer.state = {mode: null} as any;
  layer.initializeState();
  layer.updateState({
    props: layer.props,
    oldProps: {},
    changeFlags: {propsOrDataChanged: true},
    context: layer.context
  } as any);

  expect(layer.getActiveMode()).toBeInstanceOf(TransformMode);
  layer.finalizeState();
});

test.each([
  [{button: 0, buttons: 1}, true],
  [{}, true], // Touch events may have no mouse button metadata.
  [{button: 1, buttons: 4}, false],
  [{button: 2, buttons: 2}, false],
  [{button: 3, buttons: 8}, false],
  [{button: 0, buttons: 3}, false],
  [{buttons: 4}, false],
  [{which: 3}, false]
])('forwards only primary gestures: %j', (sourceEvent, accepted) => {
  const {layer, mode} = createGestureLayer();
  const click = {...createClickEvent([0, 0]), sourceEvent};
  layer.onLayerClick(click);
  layer.onLayerDoubleClick(click);
  layer.onPointerMove({...createStartDraggingEvent([0, 0], [0, 0]), sourceEvent});
  layer._onpanstart(createGestureEvent(sourceEvent));
  layer._onpanmove(createGestureEvent(sourceEvent));
  layer._onpanend(createGestureEvent());
  // Extra move/end events must not continue or commit a completed/rejected drag.
  layer._onpanmove(createGestureEvent());
  layer._onpanend(createGestureEvent());
  for (const [name, callback] of Object.entries(mode)) {
    if (name !== 'handleKeyUp') expect(callback).toHaveBeenCalledTimes(accepted ? 1 : 0);
  }
});

test.each([
  'Escape',
  'pointercancel',
  'missing coordinate'
])('%s cancels the drag and allows another', reason => {
  const {layer, mode} = createGestureLayer();
  layer._onpanstart(createGestureEvent());
  if (reason === 'Escape') layer.onLayerKeyUp({key: 'Escape'} as KeyboardEvent);
  else if (reason === 'pointercancel') layer._onpancancel(createGestureEvent());
  else {
    const spy = vi.spyOn(layer, 'getMapCoords').mockReturnValue(null);
    layer._onpanend(createGestureEvent());
    spy.mockRestore();
  }
  layer._onpanmove(createGestureEvent());
  layer._onpanend(createGestureEvent());
  expect(mode.handleDragging).not.toHaveBeenCalled();
  expect(mode.handleStopDragging).not.toHaveBeenCalled();
  expect(mode.handleKeyUp).toHaveBeenCalledWith(
    expect.objectContaining({key: 'Escape'}),
    expect.anything()
  );
  expect(layer.state._editableLayerState.pointerDownMapCoords).toBeNull();
  layer._onpanstart(createGestureEvent());
  layer._onpanmove(createGestureEvent());
  layer._onpanend(createGestureEvent());
  expect(mode.handleDragging).toHaveBeenCalledOnce();
  expect(mode.handleStopDragging).toHaveBeenCalledOnce();
});

test.each([0, 3])('movement with buttons=%i and non-primary release cannot edit', buttons => {
  const {layer, mode} = createGestureLayer();
  layer._onpanstart(createGestureEvent({button: 0, buttons: 1}));
  layer._onpanmove(createGestureEvent({button: -1, buttons}));
  layer._onpanend(createGestureEvent({button: 2, buttons: 0}));
  expect(mode.handleDragging).not.toHaveBeenCalled();
  expect(mode.handleStopDragging).not.toHaveBeenCalled();
  expect(layer.state.isDraggingWithPrimaryButton).toBe(false);
});

const HANDLE_PICK = {index: 0, isGuide: true, object: {properties: {guideType: 'editHandle'}}};

/** Presses a layer once and reports whether its mousedown was kept from the parent map. */
function pressLayer(
  props: Record<string, any>,
  picks: any[] = [],
  {button = 0, onMap = true} = {}
) {
  const layer = new EditableGeoJsonLayer({id: 'press', data: createFeatureCollection(), ...props});
  const canvas = {
    offsetWidth: 1,
    offsetHeight: 1,
    getBoundingClientRect: () => ({left: 0, top: 0, width: 1, height: 1})
  };
  layer.context = {
    deck: {pickMultipleObjects: () => picks},
    layerManager: {getLayers: () => []},
    viewport: {unproject: coords => (onMap ? coords : null)}
  } as any;
  const {mode} = props;
  layer.state = {_editableLayerState: {canvas}, mode: mode.prototype ? new mode() : mode} as any;
  const mouseDown = {type: 'mousedown', button, clientX: 0, clientY: 0, stopPropagation: vi.fn()};
  layer._onNativeMapInteraction(mouseDown as any);
  return mouseDown.stopPropagation.mock.calls.length > 0;
}

test.each([
  ['click-to-draw on the map', {mode: DrawPolygonMode}, [], {}, false],
  ['click-to-draw on an edit handle', {mode: DrawPolygonMode}, [HANDLE_PICK], {}, true],
  ['ModifyMode on the map', {mode: ModifyMode}, [], {}, false],
  [
    'drag-to-draw on the map',
    {mode: DrawRectangleMode, modeConfig: {dragToDraw: true}},
    [],
    {},
    true
  ],
  ['a mode without ownsPointerDown', {mode: {handleClick: vi.fn()}}, [], {}, true],
  [
    'a press off the map',
    {mode: DrawRectangleMode, modeConfig: {dragToDraw: true}},
    [],
    {onMap: false},
    false
  ],
  ['a secondary button', {mode: DrawPolygonByDraggingMode}, [], {button: 2}, false],
  ['ViewMode', {mode: ViewMode}, [HANDLE_PICK], {}, false],
  [
    'an override',
    {mode: DrawPolygonByDraggingMode, autoPreventMapInteractions: false},
    [],
    {},
    false
  ],
  ['a hidden layer', {mode: DrawPolygonByDraggingMode, visible: false}, [], {}, false]
])('%s: the press is kept from the map: %s', (_name, props, picks, options, kept) => {
  expect(pressLayer(props, picks, options)).toBe(kept);
});

test('double-clicks stay with editing', () => {
  const {layer} = createGestureLayer();
  const doubleClick = {type: 'dblclick', button: 0, stopPropagation: vi.fn()};
  layer._onNativeMapInteraction(doubleClick as any);
  expect(doubleClick.stopPropagation).toHaveBeenCalledOnce();
});

test.each([
  'touchend',
  'touchcancel'
])('single-touch editing resumes while two-finger navigation can finish with %s', endType => {
  const layer = new EditableGeoJsonLayer({data: null, mode: DrawPointMode});
  layer.state = {_editableLayerState: {}, mode: new DrawPointMode()} as any;
  const touch = (type, count) => ({type, touches: {length: count}, stopPropagation: vi.fn()});
  const single = touch('touchstart', 1);
  layer._onNativeMapInteraction(single as any);
  expect(single.stopPropagation).toHaveBeenCalledOnce();
  const secondFinger = touch('touchstart', 2);
  layer._onNativeMapInteraction(secondFinger as any);
  expect(secondFinger.stopPropagation).not.toHaveBeenCalled();
  const twoMoving = touch('touchmove', 2);
  layer._onNativeMapInteraction(twoMoving as any);
  expect(twoMoving.stopPropagation).not.toHaveBeenCalled();
  const oneRemaining = touch(endType, 1);
  layer._onNativeMapInteraction(oneRemaining as any);
  expect(oneRemaining.stopPropagation).not.toHaveBeenCalled();
  const resumedEdit = touch('touchmove', 1);
  layer._onNativeMapInteraction(resumedEdit as any);
  expect(resumedEdit.stopPropagation).toHaveBeenCalledOnce();
  const navigationEnd = touch(endType, 0);
  layer._onNativeMapInteraction(navigationEnd as any);
  expect(navigationEnd.stopPropagation).not.toHaveBeenCalled();
  const nextSingle = touch('touchstart', 1);
  layer._onNativeMapInteraction(nextSingle as any);
  const editEnd = touch(endType, 0);
  layer._onNativeMapInteraction(editEnd as any);
  expect(editEnd.stopPropagation).toHaveBeenCalledOnce();
});

test('entering an edit mode keeps the release of an existing map touch gesture available', () => {
  const layer = new EditableGeoJsonLayer({data: null, mode: ViewMode});
  layer.state = {_editableLayerState: {}, mode: new ViewMode()} as any;
  const start = {type: 'touchstart', touches: {length: 1}, stopPropagation: vi.fn()};
  layer._onNativeMapInteraction(start as any);
  expect(start.stopPropagation).not.toHaveBeenCalled();
  layer.state.mode = new DrawPointMode();
  const move = {type: 'touchmove', touches: {length: 1}, stopPropagation: vi.fn()};
  layer._onNativeMapInteraction(move as any);
  expect(move.stopPropagation).toHaveBeenCalledOnce();
  const end = {type: 'touchend', touches: {length: 0}, stopPropagation: vi.fn()};
  layer._onNativeMapInteraction(end as any);
  expect(end.stopPropagation).not.toHaveBeenCalled();
});

test('H3 editing forwards the application interaction override', () => {
  const layer = new EditableH3ClusterLayer({data: [], autoPreventMapInteractions: false});
  layer.state = {_editableLayerState: {}, tentativeHexagonIDs: []};
  expect(layer.renderLayers()[0].props.autoPreventMapInteractions).toBe(false);
});

test('drag completion clears pointer-down picks from cached move props without another move', () => {
  const {layer} = createGestureLayer();
  layer._onpanstart(createGestureEvent());
  layer._onpointermove(createGestureEvent());
  const previousMove = layer.state.lastPointerMoveEvent;
  expect(previousMove.pointerDownPicks).not.toBeNull();
  layer._onpanend(createGestureEvent());
  expect(layer.state.lastPointerMoveEvent.pointerDownPicks).toBeNull();
  expect(layer.state.lastPointerMoveEvent.pointerDownMapCoords).toBeNull();
  expect(previousMove.pointerDownPicks).not.toBeNull();
});

test('fresh drag gestures update the raw pointer cache used by snap guides', () => {
  const {layer, mode} = createGestureLayer();
  const start = createStartDraggingEvent([1, 2], [3, 4]);
  const dragging = {...start, screenCoords: [5, 6] as [number, number], mapCoords: [7, 8]};
  layer.onStartDragging(start);
  expect(layer.state.lastPointerMoveEvent.screenCoords).toEqual(start.screenCoords);
  expect(layer.state.lastPointerMoveEvent.pointerDownPicks).toEqual(start.pointerDownPicks);
  layer.onDragging(dragging);
  expect(layer.state.lastPointerMoveEvent.screenCoords).toEqual(dragging.screenCoords);
  expect(layer.state.lastPointerMoveEvent.mapCoords).toEqual(dragging.mapCoords);
  expect(mode.handleDragging.mock.calls[0][1].lastPointerMoveEvent.mapCoords).toEqual(
    dragging.mapCoords
  );
});

test('tooltips are not pickable, so edit modes never read them as features', () => {
  const layer = new EditableGeoJsonLayer({
    id: 'tooltips-test',
    data: createFeatureCollection(),
    mode: DrawPointMode,
    selectedFeatureIndexes: []
  });
  layer.state = {mode: new DrawPointMode()} as any;

  const [tooltipsLayer] = layer.createTooltipsLayers();
  expect(layer.props.pickable).toBe(true);
  expect(tooltipsLayer.props.pickable).toBe(false);
});

test('WebGPU hover is skipped for the stock ViewMode, but not a subclass', async () => {
  const {layer} = createGestureLayer();
  class CustomView extends ViewMode {
    handlePointerMove = vi.fn();
  }
  const pickObjectAsync = vi.fn().mockResolvedValue(null);
  Object.assign(layer.context, {device: {type: 'webgpu'}});
  Object.assign(layer.context.deck, {pickObjectAsync});
  layer.state.mode = new ViewMode();
  layer._onpointermove(createGestureEvent());
  expect(pickObjectAsync).not.toHaveBeenCalled();
  const mode = new CustomView();
  layer.state.mode = mode;
  layer._onpointermove(createGestureEvent());
  await vi.waitFor(() => expect(mode.handlePointerMove).toHaveBeenCalledOnce());
  expect(pickObjectAsync).toHaveBeenCalledOnce();
});

test('a fast drag inserts an intermediate vertex from the press before moving it', () => {
  const onEdit = vi.fn();
  const feature = {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'LineString',
      coordinates: [
        [0, 0],
        [10, 0]
      ]
    }
  };
  const mode = new ModifyMode();
  const event = createStartDraggingEvent([5, 3], [5, 0]);
  event.pointerDownPicks = [
    {
      index: 2,
      isGuide: true,
      object: {
        properties: {
          guideType: 'editHandle',
          editHandleType: 'intermediate',
          featureIndex: 0,
          positionIndexes: [1]
        }
      }
    }
  ];
  mode.handleStartDragging(event, {
    data: {type: 'FeatureCollection', features: [feature]},
    selectedIndexes: [0],
    onEdit
  } as any);
  expect(onEdit).toHaveBeenCalledOnce();
  expect(onEdit.mock.calls[0][0].updatedData.features[0].geometry.coordinates).toEqual([
    [0, 0],
    [5, 3],
    [10, 0]
  ]);
});

test('WebGPU reserves presses inside a wide selected point, but leaves the background to the map', () => {
  const layer = new EditableGeoJsonLayer({
    id: 'wide-point',
    data: {
      type: 'FeatureCollection',
      features: [{type: 'Feature', properties: {}, geometry: {type: 'Point', coordinates: [0, 0]}}]
    },
    selectedFeatureIndexes: [0],
    getRadius: 48,
    pointRadiusMaxPixels: 24,
    pickingRadius: 1,
    mode: TranslateMode
  });
  layer.state = {mode: new TranslateMode()} as any;
  layer.context = {
    device: {type: 'webgpu'},
    viewport: {unproject: coords => coords, metersPerPixel: 1}
  } as any;
  vi.spyOn(layer, 'project').mockReturnValue([100, 100]);
  expect(layer._ownsPointerDown({} as MouseEvent, [116, 100])).toBe(true);
  expect(layer._ownsPointerDown({} as MouseEvent, [126, 100])).toBe(false);
});

test('WebGPU releases the previous hover pixel to the map after a pan', () => {
  const layer = new EditableGeoJsonLayer({
    id: 'panned',
    data: {
      type: 'FeatureCollection',
      features: [{type: 'Feature', properties: {}, geometry: {type: 'Point', coordinates: [0, 0]}}]
    },
    selectedFeatureIndexes: [0],
    mode: TranslateMode
  });
  const pick = {index: 0, object: layer.props.data.features[0]};
  layer.state = {
    ...layer.state,
    mode: new TranslateMode(),
    lastPointerMoveEvent: createPointerMoveEvent([0, 0], [pick], [400, 300])
  };
  const viewport = new WebMercatorViewport({width: 800, height: 600, zoom: 8, longitude: 0.5});
  layer.context = {device: {type: 'webgpu'}, viewport} as unknown as typeof layer.context;
  vi.spyOn(layer, 'project').mockImplementation(position => viewport.project(position));
  expect(layer._ownsPointerDown({} as MouseEvent, [400, 300])).toBe(false);
  expect(layer._ownsPointerDown({} as MouseEvent, [218, 300])).toBe(true);
});

const PRESS_HANDLE = {
  type: 'Feature',
  geometry: {type: 'Point', coordinates: [0, 0]},
  properties: {guideType: 'editHandle', editHandleType: 'existing', featureIndex: 0}
};

test.each([
  {units: 'pixels', value: 5, scale: 1, min: 1, max: 1000, pixels: 5},
  {units: 'meters', value: 12, scale: 2, min: 1, max: 1000, pixels: 12},
  {units: 'common', value: 2, scale: 1, min: 1, max: 1000, pixels: 8},
  {units: 'pixels', value: 1, scale: 1, min: 4, max: 20, pixels: 4},
  {units: 'pixels', value: 5, scale: 3, min: 4, max: 8, pixels: 8}
])('WebGPU press uses rendered handle size and leaves background drags to the map ($units, $pixels px)', ({
  units,
  value,
  scale,
  min,
  max,
  pixels
}) => {
  const layer = createHandlePressLayer({
    pickingRadius: 2,
    editHandlePointRadiusUnits: units,
    editHandlePointRadiusScale: scale,
    editHandlePointRadiusMinPixels: min,
    editHandlePointRadiusMaxPixels: max,
    editHandlePointOutline: false,
    getEditHandlePointRadius: feature => (feature === PRESS_HANDLE ? value : 0)
  });
  expect(layer._ownsPointerDown({} as MouseEvent, [100 + pixels + 2, 100])).toBe(true);
  expect(layer._ownsPointerDown({} as MouseEvent, [100 + pixels + 3, 100])).toBe(false);
});

function createHandlePressLayer(props: Partial<EditableGeoJsonLayerProps>) {
  const layer = new EditableGeoJsonLayer({
    id: 'sized',
    data: createFeatureCollection(),
    mode: ModifyMode,
    selectedFeatureIndexes: [0],
    ...props
  });
  layer.state = {mode: new ModifyMode()} as any;
  layer.context = {
    device: {type: 'webgpu'},
    viewport: {unproject: coords => coords, metersPerPixel: 2, scale: 4}
  } as any;
  vi.spyOn(layer, 'getSubLayers').mockReturnValue([
    {id: 'sized-guides', props: {data: {features: [PRESS_HANDLE]}}} as any
  ]);
  vi.spyOn(layer, 'project').mockReturnValue([100, 100]);
  return layer;
}

test('WebGPU reserves square icon corners without claiming nearby map drags', () => {
  const layer = createHandlePressLayer({
    editHandleType: 'icon',
    editHandleIconMapping: {existing: {width: 100, height: 100}},
    getEditHandleIconSize: 100
  });
  expect(layer._ownsPointerDown({} as MouseEvent, [145, 145])).toBe(true);
  expect(layer._ownsPointerDown({} as MouseEvent, [160, 100])).toBe(true);
  expect(layer._ownsPointerDown({} as MouseEvent, [161, 100])).toBe(false);
});

test('WebGPU rotates a rectangular icon around its atlas anchor', () => {
  const layer = createHandlePressLayer({
    editHandleType: 'icon',
    editHandleIconMapping: {existing: {width: 40, height: 20, anchorX: 0, anchorY: 5}},
    getEditHandleIconSize: 100,
    getEditHandleIconAngle: () => -90
  });
  // The rotated bounds are x = 25..125 and y = 100..300.
  expect(layer._ownsPointerDown({} as MouseEvent, [60, 290])).toBe(true);
  expect(layer._ownsPointerDown({} as MouseEvent, [136, 290])).toBe(false);
});

test.each(['webgl', 'webgpu'])('hiding an active %s drag cancels it and clears the press', type => {
  const {layer, mode} = createGestureLayer();
  layer._onpanstart(createGestureEvent({button: 0, buttons: 1}));
  expect(layer.state.isDraggingWithPrimaryButton).toBe(true);
  Object.assign(layer.context, {device: {type}});
  layer.updateState({
    props: {...layer.props, visible: false},
    oldProps: layer.props,
    changeFlags: {propsOrDataChanged: true},
    context: layer.context
  } as any);
  expect(mode.handleKeyUp).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({key: 'Escape'}),
    expect.anything()
  );
  expect(layer.state.isDraggingWithPrimaryButton).toBe(false);
  expect(layer.state._editableLayerState.pointerDownMapCoords).toBeNull();
  layer._onpanend(createGestureEvent());
  expect(mode.handleStopDragging).not.toHaveBeenCalled();
});

test('hiding an unfinished measurement sends Escape with working event methods', () => {
  const {layer} = createGestureLayer();
  const mode = new MeasureDistanceMode();
  layer.state.mode = mode;
  layer._onpanstart(createGestureEvent({button: 0, buttons: 1}));
  layer.updateState({
    props: {...layer.props, visible: false},
    oldProps: layer.props,
    changeFlags: {propsOrDataChanged: true},
    context: layer.context
  } as any);
  expect(mode._isMeasuringSessionFinished).toBe(true);
  expect(layer.state.isDraggingWithPrimaryButton).toBe(false);
});

test('queued WebGPU edits use the settings at input time and the current layer callback', async () => {
  const {layer: base, mode} = createGestureLayer();
  const layer = base.clone({modeConfig: {booleanOperation: 'union'}});
  layer.context = base.context;
  layer.state = base.state;
  Object.assign(layer.context, {device: {type: 'webgpu'}});
  Object.assign(layer.context.deck, {pickObjectAsync: vi.fn().mockResolvedValue(null)});
  vi.spyOn(layer, 'getSubLayers').mockReturnValue([]);
  layer._onclick(createGestureEvent());
  layer._onkeyup({srcEvent: {key: 'Enter'}} as any);

  const onEdit = vi.fn();
  const next = layer.clone({modeConfig: {booleanOperation: 'difference'}, onEdit});
  next.context = layer.context;
  next.state = layer.state;
  vi.spyOn(layer, 'getCurrentLayer').mockReturnValue(next);
  vi.spyOn(next, 'getSubLayers').mockReturnValue([]);
  next.updateState({
    props: next.props,
    oldProps: layer.props,
    changeFlags: {propsOrDataChanged: true},
    context: next.context
  } as any);
  next._onclick(createGestureEvent());
  await vi.waitFor(() => expect(mode.handleClick).toHaveBeenCalledTimes(2));
  const [first, second] = mode.handleClick.mock.calls;
  expect(first[1].modeConfig.booleanOperation).toBe('union');
  expect(mode.handleKeyUp.mock.calls[0][1].modeConfig.booleanOperation).toBe('union');
  expect(second[1].modeConfig.booleanOperation).toBe('difference');
  first[1].onEdit({editType: 'addFeature'});
  expect(onEdit).toHaveBeenCalledOnce();
});

test.each([false, true])('WebGPU keeps two queued rectangle drags (overlap: %s)', async overlap => {
  const {layer: base} = createGestureLayer();
  let pending = base;
  const layer = base.clone({
    data: {type: 'FeatureCollection', features: []},
    mode: DrawRectangleMode,
    modeConfig: {dragToDraw: true},
    onEdit: ({updatedData}) => {
      const next = current.clone({data: updatedData});
      next.context = current.context;
      next.state = current.state;
      pending = next;
    }
  });
  let current = layer;
  layer.state = {...base.state, mode: new DrawRectangleMode()};
  layer.context = base.context;
  Object.assign(layer.context, {device: {type: 'webgpu'}});
  const endX = overlap ? 12 : 30;
  Object.assign(layer.context.deck, {
    pickObjectAsync: async ({x}) => {
      const object = current.props.data.features[0];
      return object && x === 8 ? {index: 0, object} : null;
    }
  });
  // Deck applies setProps on its next layer update, even when the app responds immediately.
  Object.assign(layer.context.layerManager, {
    updateLayers: () => {
      current = pending;
    }
  });
  vi.spyOn(layer, 'getCurrentLayer').mockImplementation(() => current);

  // Queue both drags before the first pick promise settles.
  for (const x of [10, endX]) {
    const gesture = {offsetCenter: {x, y: 20}, deltaX: 4, deltaY: 5};
    layer._onpanstart({...createGestureEvent({buttons: 1}), ...gesture, type: 'panstart'});
    layer._onpanend({...createGestureEvent({buttons: 0}), ...gesture, type: 'panend'});
  }
  await vi.waitFor(() => expect(current.props.data.features).toHaveLength(2));
  expect(current.props.data.features.map(feature => feature.geometry.coordinates)).toEqual(
    [10, endX].map(x => [
      [
        [x - 4, 15],
        [x, 15],
        [x, 20],
        [x - 4, 20],
        [x - 4, 15]
      ]
    ])
  );
});

test('a tentative hover cannot authorize a queued WebGPU drag on external data', async () => {
  const {layer, mode} = createGestureLayer();
  Object.assign(layer.context, {device: {type: 'webgpu'}});
  Object.assign(layer.context.deck, {pickObjectAsync: vi.fn().mockResolvedValue(null)});
  const replacement = layer.clone({data: createFeatureCollection()});
  replacement.state = layer.state;
  replacement.context = layer.context;
  mode.handlePointerMove.mockImplementation((_event, props) =>
    props.onEdit({editType: 'updateTentativeFeature', updatedData: props.data})
  );
  layer._onpointermove(createGestureEvent());
  layer._onpanstart(createGestureEvent({buttons: 1}));
  layer._onkeyup({srcEvent: {key: 'Enter'}} as any);
  vi.spyOn(layer, 'getCurrentLayer').mockReturnValue(replacement);
  await vi.waitFor(() => expect(mode.handleKeyUp).toHaveBeenCalledOnce());
  expect(mode.handlePointerMove).toHaveBeenCalledOnce();
  expect(mode.handleStartDragging).not.toHaveBeenCalled();
});

test.each([
  ['different id', false],
  ['anonymous replacement', false],
  ['removed', false],
  ['same id', true],
  ['tentative edit', true],
  ['unchanged row', true]
] as const)('WebGPU checks selected features during a delayed release with %s', async (reason, accepted) => {
  const {layer: base, mode} = createGestureLayer();
  const data = createFeatureCollection();
  const original = {...data.features[0]};
  if (reason.includes('id')) original.id = 0;
  data.features[0] = original;
  const layer = base.clone({data, selectedFeatureIndexes: [0]});
  layer.context = base.context;
  layer.state = base.state;
  Object.assign(layer.context, {device: {type: 'webgpu'}});
  const pick = vi.fn().mockResolvedValue(null);
  Object.assign(layer.context.deck, {pickObjectAsync: pick});
  vi.spyOn(layer, 'getSubLayers').mockReturnValue([]);
  layer.updateState({
    props: layer.props,
    oldProps: base.props,
    changeFlags: {propsOrDataChanged: true},
    context: layer.context
  } as any);
  layer._onpanstart(createGestureEvent({button: 0, buttons: 1}));
  await vi.waitFor(() => expect(mode.handleStartDragging).toHaveBeenCalledOnce());

  const next = createFeatureCollection();
  next.features[0] = {...original};
  if (reason === 'different id') next.features[0].id = 1;
  if (reason === 'removed') next.features = [];
  if (reason === 'unchanged row') next.features[0] = original;
  if (reason === 'tentative edit') {
    layer
      .getModeProps(layer.props)
      .onEdit({updatedData: next, editType: 'translating', editContext: {}});
  }
  let release: () => void;
  pick.mockReturnValueOnce(
    new Promise(resolve => {
      release = () => resolve(null);
    })
  );
  layer._onpanend(createGestureEvent({buttons: 0}));
  const replacement = layer.clone({data: next});
  replacement.state = layer.state;
  replacement.context = layer.context;
  vi.spyOn(layer, 'getCurrentLayer').mockReturnValue(replacement);
  replacement.updateState({
    props: replacement.props,
    oldProps: layer.props,
    changeFlags: {propsOrDataChanged: true, dataChanged: true},
    context: layer.context
  } as any);
  release!();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(mode.handleStopDragging).toHaveBeenCalledTimes(accepted ? 1 : 0);
  expect(mode.handleKeyUp).toHaveBeenCalledTimes(accepted ? 0 : 1);
  expect(replacement.state._editableLayerState.pointerDownMapCoords).toBeNull();
});

test('WebGPU coalesces only built-in anchored drags and preserves custom and freehand samples', () => {
  class CustomTransformMode extends TransformMode {}
  class TestLayer extends EditableGeoJsonLayer {
    static layerName = 'TestLayer';
    coalesces() {
      return this._canCoalesceDrag();
    }
  }
  const layer = new TestLayer({data: createFeatureCollection()});
  for (const mode of [
    new TransformMode(),
    new ScaleMode(),
    new RotateMode(),
    new ResizeCircleMode()
  ]) {
    layer.state = {mode} as any;
    expect(layer.coalesces()).toBe(true);
  }
  for (const mode of [new CustomTransformMode(), new DrawPolygonByDraggingMode()]) {
    layer.state = {mode} as any;
    expect(layer.coalesces()).toBe(false);
  }
});
