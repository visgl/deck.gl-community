// test/editable-layers/event-handlers.spec.ts
import type {Deck, PickingInfo} from '@deck.gl/core';
import {FirstPersonViewport, WebMercatorViewport} from '@deck.gl/core';
import {distance} from '@turf/distance';
import {test, expect, vi, beforeEach} from 'vitest';
import type {MjolnirKeyEvent} from 'mjolnir.js';

import type {
  BasePointerEvent,
  PointerMoveEvent,
  StartDraggingEvent,
  StopDraggingEvent,
  DraggingEvent,
  ScreenCoordinates
} from '../../src/edit-modes/types';
import {EditableLayer, EVENT_TYPES} from '../../src/editable-layers/editable-layer';
import {Position} from '../../src/utils/geojson-types';

class TestEditableLayer extends EditableLayer {
  renderLayers() {
    return null;
  }
}

const MOCK_EVENT_SCREEN_COORDS: ScreenCoordinates = [50, 100];
const MOCK_EVENT_MAP_COORDS: Position = [12.34, 56.78];
const MOCK_TERRAIN_PICK_COORDS: Position = [98.76, 54.32, 300];
const MOCK_EVENT_PICK: PickingInfo = {
  color: new Uint8Array([255, 0, 0, 255]),
  layer: null,
  index: 0,
  picked: true,
  object: {id: 1},
  x: 50,
  y: 100,
  pixelRatio: 1
};

const MOCK_POINTER_DOWN_STATE_SCREEN_COORDS: ScreenCoordinates = [10, 20];
const MOCK_POINTER_DOWN_STATE_MAP_COORDS: Position = [98.76, 54.32];
const MOCK_POINTER_DOWN_STATE_PICK: PickingInfo = {
  color: new Uint8Array([255, 0, 0, 255]),
  layer: null,
  index: 0,
  picked: true,
  object: {id: 2},
  x: 10,
  y: 20,
  pixelRatio: 1
};

const MOCK_POINTER_DOWN_STATE = {
  pointerDownScreenCoords: MOCK_POINTER_DOWN_STATE_SCREEN_COORDS,
  pointerDownMapCoords: MOCK_POINTER_DOWN_STATE_MAP_COORDS,
  pointerDownPicks: [MOCK_POINTER_DOWN_STATE_PICK]
};

function makeMockContext() {
  return {
    device: {type: 'webgl'},
    deck: {
      // use a mock implementation that returns static picks for testing, instead of doing actual picking
      pickMultipleObjects: vi.fn(() => [MOCK_EVENT_PICK]),
      pickObject: vi.fn(),
      pickObjectAsync: vi.fn<Deck['pickObjectAsync']>().mockResolvedValue(MOCK_EVENT_PICK),
      getEventManager() {
        return this.eventManager;
      },
      eventManager: {
        on: vi.fn(),
        off: vi.fn()
      }
    },
    layerManager: {
      getLayers: vi.fn<() => {id: string; props: {pickable: string}}[]>(() => [])
    },
    viewport: {
      // use static map coords for testing, instead of doing actual unprojection
      unproject: vi.fn((_coords: [number, number]) => MOCK_EVENT_MAP_COORDS)
    }
  };
}

function makeMockGestureEvent(type: string) {
  return {
    type,
    offsetCenter: {x: MOCK_EVENT_SCREEN_COORDS[0], y: MOCK_EVENT_SCREEN_COORDS[1]},
    srcEvent: {type, someData: 123},
    stopImmediatePropagation: vi.fn()
  } as any;
}

let mockContext: ReturnType<typeof makeMockContext>;
let layer: TestEditableLayer;

beforeEach(() => {
  mockContext = makeMockContext();
  layer = new TestEditableLayer({onCancelPan: vi.fn()});
  layer.context = mockContext as any;
  layer.state = {_editableLayerState: {}};

  layer.initializeState();
});

function setupTerrain(id = 'terrain-source') {
  mockContext.layerManager.getLayers.mockReturnValue([{id, props: {pickable: '3d'}}]);
}

function waitForInput(): Promise<void> {
  return layer.state._editableLayerState.inputQueue.whenIdle();
}

const assertBasePointerEvent = (event: BasePointerEvent, mockSrcEvent: any) => {
  expect(event.screenCoords).toEqual(MOCK_EVENT_SCREEN_COORDS);
  expect(event.mapCoords).toEqual(MOCK_EVENT_MAP_COORDS);
  expect(event.sourceEvent).toBe(mockSrcEvent.srcEvent);
  expect(Array.isArray(event.picks)).toBe(true);
  expect(event.picks[0]).toMatchObject({index: 0, object: {id: 1}});
  return event;
};

const assertPointerDownEvent = (
  event: StartDraggingEvent | DraggingEvent | StopDraggingEvent | PointerMoveEvent
) => {
  expect(event.pointerDownScreenCoords).toEqual(MOCK_POINTER_DOWN_STATE_SCREEN_COORDS);
  expect(event.pointerDownMapCoords).toEqual(MOCK_POINTER_DOWN_STATE_MAP_COORDS);
  expect(Array.isArray(event.pointerDownPicks)).toBe(true);
  expect(event.pointerDownPicks[0]).toMatchObject({index: 0, object: {id: 2}});
};

const expectBasePointerEvent = <E extends BasePointerEvent>(
  callback: any,
  mockSrcEvent: any
): E => {
  expect(callback).toHaveBeenCalledOnce();

  return assertBasePointerEvent(callback.mock.calls[0][0], mockSrcEvent) as E;
};

test('toBasePointerEvent uses offsetCenter, not clientX/Y', () => {
  const event = makeMockGestureEvent('click');
  const result = layer.toBasePointerEvent(event);

  expect(result).not.toBeNull();
  assertBasePointerEvent(result!, event);
});

test('toBasePointerEvent aligns Mjolnir and native coordinates on a scaled canvas', () => {
  const canvas = {
    offsetWidth: 100,
    offsetHeight: 100,
    clientLeft: 2,
    clientTop: 3,
    getBoundingClientRect: () => ({left: 20, top: 30, width: 200, height: 300})
  };
  layer.state._editableLayerState.canvas = canvas;
  const pointerEvent = {type: 'pointermove', clientX: 124, clientY: 183} as MouseEvent;
  // Mjolnir normalizes offsetCenter with the same scale and border correction.
  const gestureEvent = {
    ...makeMockGestureEvent('panmove'),
    offsetCenter: {x: 51, y: 50},
    srcEvent: pointerEvent
  };

  expect(layer.toBasePointerEvent(pointerEvent)?.screenCoords).toEqual([51, 50]);
  expect(layer.toBasePointerEvent(gestureEvent)?.screenCoords).toEqual([51, 50]);
});

test('native clicks use scaled coordinates and reach the current layer in order', async () => {
  const handlers = new Map<string, any[]>();
  const canvas = {
    offsetWidth: 128,
    offsetHeight: 256,
    clientLeft: 0,
    clientTop: 0,
    getBoundingClientRect: () => ({left: 50, top: 100, width: 256, height: 512}),
    addEventListener: vi.fn((type, handler) => {
      handlers.set(type, [...(handlers.get(type) || []), handler]);
    }),
    removeEventListener: vi.fn()
  };
  (mockContext.deck as any).getCanvas = () => canvas;
  layer.initializeState();
  const currentLayer = new TestEditableLayer();
  currentLayer.context = mockContext as any;
  currentLayer.state = layer.state;
  vi.spyOn(layer, 'getCurrentLayer').mockReturnValue(currentLayer);
  const click = vi.spyOn(currentLayer, 'onLayerClick');
  const doubleClick = vi.spyOn(currentLayer, 'onLayerDoubleClick');
  const mapInteraction = vi.spyOn(currentLayer, '_onNativeMapInteraction');
  const event = {type: 'click', button: 0, detail: 1, clientX: 150, clientY: 300};
  const dispatch = (type, event) => handlers.get(type)?.forEach(handler => handler(event));

  expect(handlers.has('click')).toBe(true);
  dispatch('pointerdown', {...event, type: 'pointerdown'});
  dispatch('click', event);
  expect(click).not.toHaveBeenCalled();

  dispatch('click', {...event, detail: 2});
  dispatch('dblclick', {...event, type: 'dblclick', detail: 2});
  await waitForInput();
  expect(click).toHaveBeenCalledOnce();
  expect(click.mock.calls[0][0].screenCoords).toEqual([50, 100]);
  expect(doubleClick).toHaveBeenCalledOnce();
  expect(click.mock.invocationCallOrder[0]).toBeLessThan(doubleClick.mock.invocationCallOrder[0]);
  expect(mapInteraction).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({type: 'dblclick'})
  );
  expect(mapInteraction.mock.invocationCallOrder[0]).toBeLessThan(
    doubleClick.mock.invocationCallOrder[0]
  );
  currentLayer.state._editableLayerState.didDrag = true;
  dispatch('click', event);
  await waitForInput();
  expect(click).toHaveBeenCalledOnce();
  dispatch('pointerdown', {...event, type: 'pointerdown'});
  dispatch('click', event);
  dispatch('click', {...event, button: 2});
  await waitForInput();
  expect(click).toHaveBeenCalledTimes(2);
  layer.finalizeState();
  for (const [type, listeners] of handlers) {
    for (const listener of listeners) {
      expect(canvas.removeEventListener).toHaveBeenCalledWith(type, listener);
    }
  }
});

test('secondary pointers preserve the primary edit press through pinch navigation', async () => {
  const click = vi.spyOn(layer, 'onLayerClick');
  layer.state._editableLayerState.canvas = {
    offsetWidth: 512,
    offsetHeight: 384,
    clientLeft: 0,
    clientTop: 0,
    getBoundingClientRect: () => ({left: 0, top: 0, width: 512, height: 384})
  } as HTMLCanvasElement;
  layer._onNativeClick({
    type: 'pointerdown',
    button: 0,
    isPrimary: true,
    clientX: 60,
    clientY: 120
  } as PointerEvent);

  // The primary pointer has started a drag before the second finger begins map navigation.
  layer._onpanstart(makeMockGestureEvent('panstart'));
  expect(layer.state._editableLayerState.didDrag).toBe(true);
  const primaryPress = layer.state._editableLayerState.pressScreenCoords;

  layer._onNativeClick({
    type: 'pointerdown',
    button: 0,
    isPrimary: false,
    clientX: 200,
    clientY: 220
  } as PointerEvent);

  expect(layer.state._editableLayerState.didDrag).toBe(true);
  expect(layer.state._editableLayerState.pressScreenCoords).toBe(primaryPress);
  layer._onNativeClick({type: 'click', button: 0, detail: 1} as MouseEvent);
  await waitForInput();
  expect(click).not.toHaveBeenCalled();
});

test('pan start retains the press location before gesture recognition', async () => {
  const start = vi.spyOn(layer, 'onStartDragging');
  const event = {...makeMockGestureEvent('panstart'), deltaX: 7, deltaY: 10};
  layer._onpanstart(event);
  await waitForInput();
  expect(start.mock.calls[0][0].screenCoords).toEqual([50, 100]);
  expect(start.mock.calls[0][0].pointerDownScreenCoords).toEqual([43, 90]);
  expect(mockContext.viewport.unproject).toHaveBeenLastCalledWith([43, 90]);
});

test('pan start cancels when the press location cannot be mapped', async () => {
  const startDrag = vi.spyOn(layer, 'onStartDragging');
  const stopDrag = vi.spyOn(layer, 'onStopDragging');
  setupTerrain();
  mockContext.deck.pickObjectAsync.mockImplementation(async ({x}) =>
    x === 43 ? null : {...MOCK_EVENT_PICK, coordinate: MOCK_TERRAIN_PICK_COORDS}
  );
  const event = {...makeMockGestureEvent('panstart'), deltaX: 7, deltaY: 10};

  layer._onpanstart(event);
  await waitForInput();
  expect(mockContext.deck.pickObjectAsync).toHaveBeenCalledWith(
    expect.objectContaining({x: 43, y: 90, unproject3D: true})
  );
  expect(startDrag).not.toHaveBeenCalled();
  expect(layer.state._editableLayerState.pointerDownScreenCoords).toBeNull();
  expect(layer.state._editableLayerState.pointerDownMapCoords).toBeNull();

  layer._onpanend(makeMockGestureEvent('panend'));
  await waitForInput();
  expect(stopDrag).not.toHaveBeenCalled();
});

test('a terrain miss returns the whole pan to the view controller', async () => {
  setupTerrain();
  mockContext.deck.pickObjectAsync.mockResolvedValue(null);
  const emit = vi.fn();
  Object.assign(mockContext.deck, {getView: () => ({controller: true})});
  Object.assign(mockContext.deck.eventManager, {emit});
  vi.spyOn(layer, '_isEditing').mockReturnValue(true);
  for (const type of ['panstart', 'panmove', 'panend'] as const) {
    layer[`_on${type}`](makeMockGestureEvent(type));
  }
  await waitForInput();
  expect(emit.mock.calls.map(([event]) => event.type)).toEqual(['panstart', 'panmove', 'panend']);
});

test.each([
  'replacement',
  'abort'
])('a known background pan survives a queued %s', async failure => {
  const pick = setupWebGPUInput();
  const blocked = deferredPick();
  pick.mockReturnValueOnce(blocked.promise);
  const emit = vi.fn();
  Object.assign(mockContext.deck, {getView: () => ({controller: true})});
  Object.assign(mockContext.deck.eventManager, {emit});
  vi.spyOn(layer, '_isEditing').mockReturnValue(true);
  vi.spyOn(layer, '_ownsPointerDown').mockReturnValue(false);
  layer._onpointermove(makeMockGestureEvent('pointermove'));
  for (const type of ['panstart', 'panmove', 'panend'] as const) {
    const event = makeMockGestureEvent(type);
    layer[`_on${type}`](event);
    expect(event.stopImmediatePropagation).toHaveBeenCalledOnce();
  }
  expect(emit).not.toHaveBeenCalled();
  if (failure === 'replacement') {
    const next = layer.clone({data: [{id: 2}]});
    next.state = layer.state;
    next.context = layer.context;
    vi.spyOn(layer, 'getCurrentLayer').mockReturnValue(next);
  } else {
    pick.mockRejectedValue(new DOMException('aborted', 'AbortError'));
  }
  blocked.resolve(null);
  await waitForInput();
  expect(emit.mock.calls.map(([event]) => event.type)).toEqual(['panstart', 'panmove', 'panend']);
});

test('a replayed pan keeps its original press when the next press has already arrived', async () => {
  const other = new TestEditableLayer({id: 'second'});
  other.context = layer.context;
  other.state = {_editableLayerState: {}};
  other.initializeState();
  Object.assign(mockContext.deck, {getView: () => ({controller: true})});
  Object.assign(mockContext.deck.eventManager, {
    emit: other._forwardEventToCurrentLayer.bind(other)
  });
  vi.spyOn(layer, '_isEditing').mockReturnValue(true);
  Object.assign(layer, {_ownsDrag: () => false});
  const start = vi.spyOn(other, 'onStartDragging');
  layer.state._editableLayerState.pressScreenCoords = [15, 20];
  layer._onpanstart(makeMockGestureEvent('panstart'));
  layer._onpanend(makeMockGestureEvent('panend'));
  // Both editors see the next native press while the first editor waits for picking.
  vi.spyOn(other, 'getScreenCoords').mockReturnValue([99, 10]);
  other._onNativeClick({type: 'pointerdown', timeStamp: 10} as PointerEvent);
  await waitForInput();
  await other.state._editableLayerState.inputQueue.whenIdle();
  expect(start.mock.calls[0][0].pointerDownScreenCoords).toEqual([15, 20]);
  expect(other.state._editableLayerState.pressScreenCoords).toEqual([99, 10]);
  expect(other.state._editableLayerState.didDrag).toBe(false);
});

test('dragging across views retains the original projection through release', async () => {
  const left = {id: 'left', unproject: coords => coords};
  const right = {id: 'right', x: 100, unproject: () => [999, 999]};
  Object.assign(mockContext.deck, {getViewports: ({x}) => [x < 100 ? left : right]});
  const stop = vi.spyOn(layer, 'onStopDragging');
  layer._onpanstart(makeMockGestureEvent('panstart'));
  layer._onpanend({...makeMockGestureEvent('panend'), offsetCenter: {x: 120, y: 100}});
  await waitForInput();
  expect(stop.mock.calls[0][0]).toMatchObject({mapCoords: [120, 100], picks: []});
});

test('a drag suppresses native clicks even when terrain picking misses', async () => {
  setupTerrain();
  mockContext.deck.pickObjectAsync.mockResolvedValue(null);
  layer._onpanstart(makeMockGestureEvent('panstart'));
  expect(layer.state._editableLayerState.didDrag).toBe(true);
  const click = vi.spyOn(layer, 'onLayerClick');
  layer._onNativeClick({type: 'click', button: 0, detail: 1} as MouseEvent);
  await waitForInput();
  expect(click).not.toHaveBeenCalled();
});

test('getMapCoords strips Z from terrain pick coordinates', () => {
  setupTerrain();
  mockContext.deck.pickObject.mockReturnValue({coordinate: MOCK_TERRAIN_PICK_COORDS});

  const result = layer.getMapCoords(MOCK_EVENT_SCREEN_COORDS);

  expect(result).toEqual([MOCK_TERRAIN_PICK_COORDS[0], MOCK_TERRAIN_PICK_COORDS[1]]);
  expect(mockContext.deck.pickObject).toHaveBeenCalledWith({
    x: MOCK_EVENT_SCREEN_COORDS[0],
    y: MOCK_EVENT_SCREEN_COORDS[1],
    layerIds: ['terrain-source'],
    unproject3D: true
  });
  expect(mockContext.viewport.unproject).not.toHaveBeenCalled();
});

test('getMapCoords returns null when terrain pick misses', () => {
  setupTerrain();
  mockContext.deck.pickObject.mockReturnValue(null);

  const result = layer.getMapCoords(MOCK_EVENT_SCREEN_COORDS);

  expect(result).toBeNull();
  expect(mockContext.deck.pickObject).toHaveBeenCalledWith({
    x: MOCK_EVENT_SCREEN_COORDS[0],
    y: MOCK_EVENT_SCREEN_COORDS[1],
    layerIds: ['terrain-source'],
    unproject3D: true
  });
  expect(mockContext.viewport.unproject).not.toHaveBeenCalled();
});

test('getMapCoords reads the pointer on the plane of a lifted camera target', () => {
  // A map camera orbiting terrain 30 m above sea level, as deck.gl's terrain controller sets it.
  const viewport = new WebMercatorViewport({
    width: 800,
    height: 600,
    longitude: -122.4194,
    latitude: 37.7749,
    zoom: 18,
    pitch: 45,
    position: [0, 0, 30]
  });
  layer.context = {...mockContext, viewport} as any;
  const ground: Position = [-122.41915, 37.77505];
  const [x, y] = viewport.project([...ground, 30]);

  const result = layer.getMapCoords([x, y]);

  expect(result).toHaveLength(2);
  expect(distance(result, ground, {units: 'meters'})).toBeLessThan(0.01);
  // Sea level lies metres away under the same pixel.
  expect(distance(viewport.unproject([x, y]), ground, {units: 'meters'})).toBeGreaterThan(10);
});

test('getMapCoords keeps sea level when position is the eye of a first-person camera', () => {
  const viewport = new FirstPersonViewport({
    width: 800,
    height: 600,
    longitude: -122.4194,
    latitude: 37.7749,
    pitch: -30,
    position: [0, 0, 30]
  });
  layer.context = {...mockContext, viewport} as any;

  expect(layer.getMapCoords([400, 500])).toEqual(viewport.unproject([400, 500]));
});

test('initializeState registers event handlers', () => {
  const registeredHandler = layer.state._editableLayerState.eventHandler;

  expect(mockContext.deck.eventManager.on).toHaveBeenCalledTimes(EVENT_TYPES.length);
  for (const eventType of EVENT_TYPES) {
    expect(mockContext.deck.eventManager.on).toHaveBeenCalledWith(eventType, registeredHandler, {
      priority: 100
    });
  }
});

test('finalizeState deregisters event handlers', () => {
  const registeredHandler = layer.state._editableLayerState.eventHandler;

  layer.finalizeState();

  expect(mockContext.deck.eventManager.off).toHaveBeenCalledTimes(EVENT_TYPES.length);
  for (const call of mockContext.deck.eventManager.off.mock.calls) {
    expect(call[1]).toBe(registeredHandler);
  }
});

test('WebGL clicks use asynchronous picking and preserve the source event', async () => {
  const onLayerClickSpy = vi.spyOn(layer, 'onLayerClick');

  const mockEvent = makeMockGestureEvent('click');
  layer._onclick(mockEvent);
  expect(onLayerClickSpy).not.toHaveBeenCalled();
  await waitForInput();

  expect(mockContext.deck.pickObjectAsync).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({x: 50, y: 100, layerIds: [layer.id]})
  );
  expect(mockContext.deck.pickMultipleObjects).not.toHaveBeenCalled();
  expectBasePointerEvent(onLayerClickSpy, mockEvent);
});

test('a click unprojects in the matching view and picks in canvas pixels', async () => {
  const viewport = {...mockContext.viewport, id: 'right', x: 32, y: 16};
  Object.assign(mockContext.deck, {getViewports: () => [viewport]});
  const click = vi.spyOn(layer, 'onLayerClick');
  layer._onclick(makeMockGestureEvent('click'));
  await waitForInput();
  expect(click).toHaveBeenCalledOnce();
  expect(viewport.unproject).toHaveBeenCalledWith([18, 84]);
  expect(mockContext.deck.pickObjectAsync).toHaveBeenCalledWith(
    expect.objectContaining({x: 50, y: 100})
  );
});

test.each(['webgl', 'webgpu'])('%s uses async depth when the deck provides it', async type => {
  mockContext.device.type = type;
  const pickMultipleObjectsAsync = vi
    .fn()
    .mockResolvedValue([MOCK_EVENT_PICK, MOCK_POINTER_DOWN_STATE_PICK]);
  Object.assign(mockContext.deck, {pickMultipleObjectsAsync});
  const editor = new TestEditableLayer({id: 'depth', pickingDepth: 3, pickingRadius: 4});
  editor.context = mockContext as any;
  editor.state = {_editableLayerState: {}};
  editor.initializeState();
  const click = vi.spyOn(editor, 'onLayerClick');
  editor._onclick(makeMockGestureEvent('click'));
  expect(click).not.toHaveBeenCalled();
  await editor.state._editableLayerState.inputQueue.whenIdle();
  expect(pickMultipleObjectsAsync).toHaveBeenCalledExactlyOnceWith({
    x: 50,
    y: 100,
    radius: 4,
    depth: 3,
    layerIds: ['depth']
  });
  expect(mockContext.deck.pickMultipleObjects).not.toHaveBeenCalled();
  expect(click.mock.calls[0][0].picks).toEqual([MOCK_EVENT_PICK, MOCK_POINTER_DOWN_STATE_PICK]);
});

test('a changed picking scene retries the press and initial drag together once', async () => {
  const pick = mockContext.deck.pickObjectAsync;
  const abort = new DOMException('Scene changed', 'AbortError');
  pick.mockRejectedValueOnce(abort);
  const start = vi.spyOn(layer, 'onStartDragging');
  layer._onpanstart({...makeMockGestureEvent('panstart'), deltaX: 7});
  await waitForInput();
  expect(pick.mock.calls.map(([{x}]) => x)).toEqual([50, 43, 50, 43]);
  expect(start).toHaveBeenCalledOnce();
  const click = vi.spyOn(layer, 'onLayerClick');
  const report = vi.spyOn(layer, 'raiseError');
  pick.mockRejectedValueOnce(abort).mockRejectedValueOnce(abort);
  layer._onclick(makeMockGestureEvent('click'));
  await waitForInput();
  expect(pick).toHaveBeenCalledTimes(6);
  expect(click).not.toHaveBeenCalled();
  expect(report).not.toHaveBeenCalled();
});

test('_onclick ignores terrain pick misses', async () => {
  const onLayerClickSpy = vi.spyOn(layer, 'onLayerClick');
  setupTerrain();
  mockContext.deck.pickObjectAsync.mockResolvedValue(null);

  layer._onclick(makeMockGestureEvent('click'));
  await waitForInput();

  expect(onLayerClickSpy).not.toHaveBeenCalled();
  expect(mockContext.deck.pickObjectAsync).toHaveBeenCalledExactlyOnceWith({
    x: 50,
    y: 100,
    layerIds: ['terrain-source'],
    unproject3D: true
  });
  expect(mockContext.deck.pickObject).not.toHaveBeenCalled();
  expect(mockContext.deck.pickMultipleObjects).not.toHaveBeenCalled();
});

test('_ondblclick calls onLayerDoubleClick with correct event', async () => {
  const onLayerDoubleClickSpy = vi.spyOn(layer, 'onLayerDoubleClick');

  const mockEvent = makeMockGestureEvent('dblclick');
  layer._ondblclick(mockEvent);
  await waitForInput();

  expectBasePointerEvent(onLayerDoubleClickSpy, mockEvent);
});

test('_onpanstart reserves the pan before the async drag callback', async () => {
  vi.spyOn(layer, '_isEditing').mockReturnValue(true);
  const onStartDraggingSpy = vi.spyOn(layer, 'onStartDragging');

  const mockEvent = makeMockGestureEvent('panstart');
  layer._onpanstart(mockEvent);
  expect(mockEvent.stopImmediatePropagation).toHaveBeenCalledOnce();
  expect(onStartDraggingSpy).not.toHaveBeenCalled();
  await waitForInput();

  const event: StartDraggingEvent = expectBasePointerEvent(onStartDraggingSpy, mockEvent);
  expect(event.pointerDownScreenCoords).toEqual(MOCK_EVENT_SCREEN_COORDS);
  expect(event.pointerDownMapCoords).toEqual(MOCK_EVENT_MAP_COORDS);
  expect(Array.isArray(event.pointerDownPicks)).toBe(true);
  expect(event.pointerDownPicks[0]).toMatchObject({index: 0, object: {id: 1}});

  expect(typeof event.cancelPan).toBe('function');
  event.cancelPan();
  expect(layer.props.onCancelPan).toHaveBeenCalledOnce();
  expect(mockEvent.stopImmediatePropagation).toHaveBeenCalledOnce();
});

test('_onpanstart writes pointerDown coords and picks into state', async () => {
  const mockEvent = makeMockGestureEvent('panstart');
  layer._onpanstart(mockEvent);
  await waitForInput();

  const state = layer.state._editableLayerState;
  expect(state.pointerDownScreenCoords).toEqual(MOCK_EVENT_SCREEN_COORDS);
  expect(state.pointerDownMapCoords).toEqual(MOCK_EVENT_MAP_COORDS);
  expect(Array.isArray(state.pointerDownPicks)).toBe(true);
  expect(state.pointerDownPicks[0]).toMatchObject({index: 0, object: {id: 1}});
});

test('_onpanmove calls onDragging with correct event', async () => {
  const onDraggingSpy = vi.spyOn(layer, 'onDragging');
  Object.assign(layer.state._editableLayerState, MOCK_POINTER_DOWN_STATE);

  const mockEvent = makeMockGestureEvent('panmove');
  layer._onpanmove(mockEvent);
  await waitForInput();

  const event: DraggingEvent = expectBasePointerEvent(onDraggingSpy, mockEvent);
  assertPointerDownEvent(event);

  expect(typeof event.cancelPan).toBe('function');
  event.cancelPan();
  expect(mockEvent.stopImmediatePropagation).toHaveBeenCalledOnce();
});

test('_onpanend calls onStopDragging with correct event', async () => {
  const stopDragSpy = vi.spyOn(layer, 'onStopDragging');
  Object.assign(layer.state._editableLayerState, MOCK_POINTER_DOWN_STATE);

  const mockEvent = makeMockGestureEvent('panend');
  layer._onpanend(mockEvent);
  await waitForInput();

  const event: StopDraggingEvent = expectBasePointerEvent(stopDragSpy, mockEvent);
  assertPointerDownEvent(event);
});

test('_onpanend resets pointerDown state to null', async () => {
  Object.assign(layer.state._editableLayerState, MOCK_POINTER_DOWN_STATE);
  layer._onpanend(makeMockGestureEvent('panend'));
  await waitForInput();

  const s = layer.state._editableLayerState;
  expect(s.pointerDownScreenCoords).toBeNull();
  expect(s.pointerDownMapCoords).toBeNull();
  expect(s.pointerDownPicks).toBeNull();
});

test('_onpanend resets pointerDown state when terrain pick misses', async () => {
  const stopDragSpy = vi.spyOn(layer, 'onStopDragging');
  setupTerrain();
  mockContext.deck.pickObjectAsync.mockResolvedValue(null);
  Object.assign(layer.state._editableLayerState, MOCK_POINTER_DOWN_STATE);

  layer._onpanend(makeMockGestureEvent('panend'));
  await waitForInput();

  expect(stopDragSpy).not.toHaveBeenCalled();
  const s = layer.state._editableLayerState;
  expect(s.pointerDownScreenCoords).toBeNull();
  expect(s.pointerDownMapCoords).toBeNull();
  expect(s.pointerDownPicks).toBeNull();
});

test('_onpointermove calls onPointerMove with correct event', async () => {
  const pointerMoveSpy = vi.spyOn(layer, 'onPointerMove');
  Object.assign(layer.state._editableLayerState, MOCK_POINTER_DOWN_STATE);

  const mockEvent = makeMockGestureEvent('pointermove');
  layer._onpointermove(mockEvent);
  await waitForInput();

  const event: PointerMoveEvent = expectBasePointerEvent(pointerMoveSpy, mockEvent);
  assertPointerDownEvent(event);

  expect(typeof event.cancelPan).toBe('function');
  event.cancelPan();
  expect(mockEvent.stopImmediatePropagation).toHaveBeenCalledOnce();
});

function setupWebGPUInput() {
  mockContext.device.type = 'webgpu';
  return mockContext.deck.pickObjectAsync;
}

function deferredPick() {
  let resolve!: (info: PickingInfo | null) => void;
  const promise = new Promise<PickingInfo | null>(done => {
    resolve = done;
  });
  return {promise, resolve};
}

test('WebGPU keeps queued clicks and drag anchors on the original map after camera motion', async () => {
  const pick = setupWebGPUInput();
  const blocked = deferredPick();
  pick.mockReturnValueOnce(blocked.promise);
  const click = vi.spyOn(layer, 'onLayerClick');
  const start = vi.spyOn(layer, 'onStartDragging');
  const view = {width: 800, height: 600, longitude: -122, latitude: 37, zoom: 12};
  const original = new WebMercatorViewport(view);
  layer.context = {...layer.context, viewport: original};
  layer._onclick({...makeMockGestureEvent('click'), type: 'click'});
  layer._onclick({...makeMockGestureEvent('click'), type: 'click'});
  layer._onpanstart({...makeMockGestureEvent('panstart'), deltaX: 7, deltaY: 10});
  layer.context = {...layer.context, viewport: new WebMercatorViewport({...view, zoom: 13})};
  blocked.resolve(MOCK_EVENT_PICK);

  await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
  expect(pick).toHaveBeenCalledOnce();
  expect(click).toHaveBeenCalledTimes(2);
  const mapCoords = original.unproject(MOCK_EVENT_SCREEN_COORDS);
  for (const [event] of click.mock.calls) {
    expect(event).toMatchObject({mapCoords, picks: []});
  }
  expect(start.mock.calls[0][0]).toMatchObject({
    mapCoords,
    picks: [],
    pointerDownMapCoords: original.unproject([43, 90]),
    pointerDownPicks: []
  });
});

test('WebGPU accepts hits when the viewport is replaced with an equivalent camera', async () => {
  const pick = setupWebGPUInput();
  const blocked = deferredPick();
  pick.mockReturnValueOnce(blocked.promise);
  const click = vi.spyOn(layer, 'onLayerClick');
  const view = {width: 800, height: 600, longitude: -122, latitude: 37, zoom: 12};
  layer.context = {...layer.context, viewport: new WebMercatorViewport(view)};
  layer._onclick({...makeMockGestureEvent('click'), type: 'click'});
  layer.context = {...layer.context, viewport: new WebMercatorViewport(view)};
  blocked.resolve(MOCK_EVENT_PICK);

  await vi.waitFor(() => expect(click).toHaveBeenCalledOnce());
  expect(click.mock.calls[0][0].picks).toEqual([MOCK_EVENT_PICK]);
});

test('WebGPU drops in-flight and queued terrain clicks when the camera moves', async () => {
  const pick = setupWebGPUInput();
  const blocked = deferredPick();
  pick.mockReturnValueOnce(blocked.promise);
  setupTerrain('terrain');
  const click = vi.spyOn(layer, 'onLayerClick');
  const key = vi.spyOn(layer, 'onLayerKeyUp');
  layer._onclick({...makeMockGestureEvent('click'), type: 'click'});
  layer._onclick({...makeMockGestureEvent('click'), type: 'click'});
  layer._onkeyup({srcEvent: {key: 'Enter'}} as MjolnirKeyEvent);
  mockContext.viewport = makeMockContext().viewport;
  blocked.resolve({...MOCK_EVENT_PICK, coordinate: MOCK_TERRAIN_PICK_COORDS});

  await vi.waitFor(() => expect(key).toHaveBeenCalledOnce());
  expect(pick).toHaveBeenCalledOnce();
  expect(click).not.toHaveBeenCalled();
  expect(mockContext.viewport.unproject).not.toHaveBeenCalled();
});

test('WebGPU coalesces queued hover samples without dropping or reordering clicks and keys', async () => {
  const pick = setupWebGPUInput();
  const blocked = deferredPick();
  pick.mockReturnValueOnce(blocked.promise);
  const received: string[] = [];
  const record = (event: BasePointerEvent) => {
    received.push(`${event.sourceEvent.type} ${event.screenCoords[0]}`);
  };
  layer.onPointerMove = record;
  layer.onLayerClick = record;
  layer.onLayerDoubleClick = record;
  layer.onLayerKeyUp = event => received.push(event.key);
  for (const x of [10, 20, 30]) {
    layer._onpointermove({
      ...makeMockGestureEvent('pointermove'),
      type: 'pointermove',
      offsetCenter: {x, y: 0}
    });
  }
  layer._onclick(makeMockGestureEvent('click'));
  layer._ondblclick(makeMockGestureEvent('dblclick'));
  layer._onkeyup({srcEvent: {key: 'Enter'}} as MjolnirKeyEvent);
  expect(pick).toHaveBeenCalledOnce();
  expect(received).toEqual([]);
  blocked.resolve(MOCK_EVENT_PICK);
  await vi.waitFor(() =>
    expect(received).toEqual([
      'pointermove 10',
      'pointermove 30',
      'click 50',
      'dblclick 50',
      'Enter'
    ])
  );
  expect(mockContext.deck.pickMultipleObjects).not.toHaveBeenCalled();
});

test.each([
  {mode: 'anchored', coalesce: true, samples: [40]},
  {mode: 'freehand or custom', coalesce: false, samples: [20, 30, 40]}
])('WebGPU keeps the required pointer and pan samples for $mode drags', async ({
  coalesce,
  samples
}) => {
  const pick = setupWebGPUInput();
  const blocked = deferredPick();
  pick.mockReturnValueOnce(blocked.promise);
  Object.assign(layer, {_canCoalesceDrag: () => coalesce});
  const received: string[] = [];
  const record = (type: string) => (event: BasePointerEvent) => {
    received.push(`${type} ${event.screenCoords[0]}`);
  };
  layer.onPointerMove = record('pointer');
  layer.onStartDragging = record('start');
  layer.onDragging = record('drag');
  layer.onStopDragging = record('end');

  // Mjolnir forwards the pressed pointermove before recognizing a pan from that same event.
  for (const x of [10, 20, 30, 40]) {
    const event = {
      ...makeMockGestureEvent('pointermove'),
      offsetCenter: {x, y: 0},
      srcEvent: {type: 'pointermove', buttons: 1}
    };
    layer._forwardEventToCurrentLayer({...event, type: 'pointermove'});
    layer._forwardEventToCurrentLayer({...event, type: x === 10 ? 'panstart' : 'panmove'});
  }
  layer._forwardEventToCurrentLayer({...makeMockGestureEvent('pointerup'), type: 'panend'});
  expect(pick).toHaveBeenCalledOnce();
  blocked.resolve(MOCK_EVENT_PICK);
  await vi.waitFor(() => expect(received.at(-1)).toBe('end 50'));
  expect(received).toEqual([
    'pointer 10',
    'start 10',
    ...samples.flatMap(x => [`pointer ${x}`, `drag ${x}`]),
    'end 50'
  ]);
});

test('slow picks do not starve pan updates when Mjolnir also sends pointermove', async () => {
  const pick = setupWebGPUInput();
  const blocked = deferredPick();
  pick.mockReturnValueOnce(blocked.promise);
  Object.assign(layer, {_canCoalesceDrag: () => true});
  Object.assign(layer.state._editableLayerState, MOCK_POINTER_DOWN_STATE);
  const dragging = vi.spyOn(layer, 'onDragging');
  const pointer = {
    ...makeMockGestureEvent('pointermove'),
    type: 'pointermove',
    srcEvent: {buttons: 1}
  };
  const move = {...makeMockGestureEvent('panmove'), type: 'panmove'};
  layer._onpointermove(pointer as any);
  layer._onpanmove(move);
  layer._onpointermove(pointer as any);
  layer._onpanmove(move);
  // The second pointer sample will wait for its own readback.
  const next = deferredPick();
  pick.mockResolvedValueOnce(MOCK_EVENT_PICK).mockReturnValueOnce(next.promise);
  blocked.resolve(MOCK_EVENT_PICK);
  await vi.waitFor(() => expect(pick).toHaveBeenCalledTimes(3));
  const progress = dragging.mock.calls.length;
  next.resolve(MOCK_EVENT_PICK);
  await layer.state._editableLayerState.inputQueue.whenIdle();
  expect(progress).toBe(1);
});

test.each(['webgl', 'webgpu'])('Escape immediately cancels queued input on %s', async type => {
  mockContext.device.type = type;
  const blocked = deferredPick();
  mockContext.deck.pickObjectAsync.mockReturnValueOnce(blocked.promise);
  const click = vi.spyOn(layer, 'onLayerClick');
  const key = vi.spyOn(layer, 'onLayerKeyUp');
  layer._onclick(makeMockGestureEvent('click'));
  layer._onkeyup({srcEvent: {key: 'Enter'}} as MjolnirKeyEvent);
  expect(key).not.toHaveBeenCalled();
  expect(mockContext.deck.pickObjectAsync).toHaveBeenCalledOnce();
  layer._onkeyup({srcEvent: {key: 'Escape'}} as MjolnirKeyEvent);
  expect(key).toHaveBeenCalledExactlyOnceWith({key: 'Escape'});
  blocked.resolve(MOCK_EVENT_PICK);
  await waitForInput();
  expect(click).not.toHaveBeenCalled();
  expect(key).toHaveBeenCalledOnce();
});

test.each([
  'pancancel',
  'finalize',
  'hide'
])('WebGPU drops in-flight and queued input on %s', async reason => {
  const pick = setupWebGPUInput();
  const blocked = deferredPick();
  pick.mockReturnValueOnce(blocked.promise);
  const click = vi.spyOn(layer, 'onLayerClick');
  layer._onclick(makeMockGestureEvent('click'));
  layer._onclick(makeMockGestureEvent('click'));
  if (reason === 'pancancel') layer._onpancancel(makeMockGestureEvent('pancancel'));
  if (reason === 'finalize') layer.finalizeState();
  if (reason === 'hide')
    layer.updateState({
      oldProps: layer.props,
      props: {...layer.props, visible: false},
      changeFlags: {}
    } as any);
  blocked.resolve(MOCK_EVENT_PICK);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(pick).toHaveBeenCalledOnce();
  expect(click).not.toHaveBeenCalled();
});

test('WebGPU terrain drag misses leave the next queued click, key and press intact', async () => {
  const pick = setupWebGPUInput();
  setupTerrain('terrain');
  const blocked = deferredPick();
  pick.mockReturnValueOnce(blocked.promise).mockResolvedValue({
    ...MOCK_EVENT_PICK,
    coordinate: MOCK_TERRAIN_PICK_COORDS
  });
  const received: string[] = [];
  layer.onStartDragging = () => received.push('start');
  layer.onDragging = () => received.push('move');
  layer.onStopDragging = () => received.push('end');
  layer.onLayerClick = event => received.push(`click ${event.screenCoords[0]}`);
  layer.onLayerKeyUp = event => received.push(event.key);
  layer._onpanstart(makeMockGestureEvent('panstart'));
  layer._onpanmove(makeMockGestureEvent('panmove'));
  layer._onpanend(makeMockGestureEvent('panend'));
  layer._onclick({...makeMockGestureEvent('click'), type: 'click', offsetCenter: {x: 99, y: 0}});
  layer._onkeyup({srcEvent: {key: 'Enter'}} as MjolnirKeyEvent);
  // The next physical press can precede the first gesture's readback.
  layer.state._editableLayerState.pressScreenCoords = [99, 10];
  blocked.resolve(null);
  await vi.waitFor(() => expect(received).toEqual(['click 99', 'Enter']));
  expect(layer.state._editableLayerState.pressScreenCoords).toEqual([99, 10]);
});

test('WebGPU terrain readback preserves XY, ignores sky, and recovers after a failed pick', async () => {
  const pick = setupWebGPUInput();
  const onError = vi.fn();
  Object.assign(mockContext, {onError});
  setupTerrain('terrain');
  const click = vi.spyOn(layer, 'onLayerClick');
  pick.mockRejectedValueOnce(new Error('readback failed'));
  layer._onclick(makeMockGestureEvent('click'));
  pick
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({...MOCK_EVENT_PICK, coordinate: MOCK_TERRAIN_PICK_COORDS});
  layer._onclick(makeMockGestureEvent('click'));
  layer._onclick(makeMockGestureEvent('click'));
  await vi.waitFor(() => expect(click).toHaveBeenCalledOnce());
  expect(onError).toHaveBeenCalledOnce();
  expect(pick).toHaveBeenNthCalledWith(2, {
    x: 50,
    y: 100,
    layerIds: ['terrain'],
    unproject3D: true
  });
  expect(click.mock.calls[0][0].mapCoords).toEqual(MOCK_TERRAIN_PICK_COORDS.slice(0, 2));
  expect(mockContext.deck.pickObject).not.toHaveBeenCalled();
});

test('WebGPU readbacks follow same-id replacements and drop hits on replaced data', async () => {
  const pick = setupWebGPUInput();
  const replacement = layer.clone({});
  replacement.state = layer.state;
  replacement.context = layer.context;
  const click = vi.spyOn(replacement, 'onLayerClick');
  const blocked = deferredPick();
  pick.mockReturnValueOnce(blocked.promise);
  layer._onclick({...makeMockGestureEvent('click'), type: 'click'});
  const current = vi.spyOn(layer, 'getCurrentLayer').mockReturnValue(replacement);
  blocked.resolve(MOCK_EVENT_PICK);
  await vi.waitFor(() => expect(click).toHaveBeenCalledOnce());
  const differentData = layer.clone({data: [{id: 2}]});
  differentData.state = layer.state;
  differentData.context = layer.context;
  const staleClick = vi.spyOn(differentData, 'onLayerClick');
  layer._onclick({...makeMockGestureEvent('click'), type: 'click'});
  current.mockReturnValue(differentData);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(staleClick).not.toHaveBeenCalled();
});

test.each([
  true,
  false
])('WebGPU cancels a pending drag after external data replacement (hit: %s)', async hit => {
  const pick = setupWebGPUInput();
  const blocked = deferredPick();
  pick.mockReturnValueOnce(blocked.promise).mockResolvedValue(hit ? MOCK_EVENT_PICK : null);
  const replacement = layer.clone({data: [{id: 2}]});
  replacement.state = layer.state;
  replacement.context = layer.context;
  const start = vi.spyOn(replacement, 'onStartDragging');
  const move = vi.spyOn(replacement, 'onDragging');
  const stop = vi.spyOn(replacement, 'onStopDragging');
  layer._onpanstart(makeMockGestureEvent('panstart'));
  vi.spyOn(layer, 'getCurrentLayer').mockReturnValue(replacement);
  replacement._onpanmove(makeMockGestureEvent('panmove'));
  replacement._onpanend(makeMockGestureEvent('panend'));
  blocked.resolve(hit ? MOCK_EVENT_PICK : null);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(start).not.toHaveBeenCalled();
  expect(move).not.toHaveBeenCalled();
  expect(stop).not.toHaveBeenCalled();
  expect(replacement.state._editableLayerState.pointerDownPicks).toBeNull();
});

test('WebGPU keeps an established drag when the app applies its tentative edit', async () => {
  setupWebGPUInput();
  const start = vi.spyOn(layer, 'onStartDragging');
  layer._onpanstart(makeMockGestureEvent('panstart'));
  await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
  const replacement = layer.clone({data: [{id: 2}]});
  replacement.state = layer.state;
  replacement.context = layer.context;
  const stop = vi.spyOn(replacement, 'onStopDragging');
  layer._onpanend(makeMockGestureEvent('panend'));
  vi.spyOn(layer, 'getCurrentLayer').mockReturnValue(replacement);
  await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce());
  expect(stop).toHaveBeenCalledWith(expect.objectContaining({pointerDownPicks: [MOCK_EVENT_PICK]}));
});

test('WebGPU delivers queued clicks only for features unchanged at the same index', async () => {
  const pick = setupWebGPUInput();
  const first = {id: 1};
  const second = {id: 2};
  const third = {id: 3};
  const original = layer.clone({
    data: {type: 'FeatureCollection', features: [first, second, third]}
  });
  original.state = layer.state;
  original.context = layer.context;
  const replacement = original.clone({data: {type: 'FeatureCollection', features: [first, third]}});
  replacement.state = original.state;
  replacement.context = original.context;
  const blocked = deferredPick();
  pick
    .mockReturnValueOnce(blocked.promise)
    .mockResolvedValueOnce({...MOCK_EVENT_PICK, index: 0, object: first})
    .mockResolvedValueOnce({...MOCK_EVENT_PICK, index: 1, object: third});
  const click = vi.spyOn(replacement, 'onLayerClick');
  const key = vi.spyOn(replacement, 'onLayerKeyUp');
  original.onLayerClick = () => {
    vi.spyOn(original, 'getCurrentLayer').mockReturnValue(replacement);
  };
  // The first click removes the middle row. A second hit on the same index
  // must never delete the feature that just shifted into that slot.
  for (let i = 0; i < 3; i++) original._onclick({...makeMockGestureEvent('click'), type: 'click'});
  original._onkeyup({srcEvent: {key: 'Enter'}} as MjolnirKeyEvent);
  blocked.resolve({...MOCK_EVENT_PICK, index: 1, object: second});
  await vi.waitFor(() => expect(key).toHaveBeenCalledOnce());
  expect(click).toHaveBeenCalledOnce();
  expect(click).toHaveBeenCalledWith(
    expect.objectContaining({picks: [expect.objectContaining({index: 0, object: first})]})
  );
});

test('WebGPU replays guide-only clicks with a stable owner and rejects shifted rows', async () => {
  const pick = setupWebGPUInput();
  const blocked = deferredPick();
  pick.mockReturnValueOnce(blocked.promise);
  const first = {id: 1};
  const removed = {id: 2};
  const shifted = {id: 3};
  const original = layer.clone({
    data: {type: 'FeatureCollection', features: [first, removed, shifted]}
  });
  original.state = layer.state;
  original.context = layer.context;
  const replacement = original.clone({
    data: {type: 'FeatureCollection', features: [first, shifted]}
  });
  replacement.state = original.state;
  replacement.context = original.context;
  const guide = (featureIndex: number) => ({
    index: 7,
    isGuide: true,
    object: {properties: {guideType: 'editHandle', featureIndex}}
  });
  const stable = {index: 0, object: first};
  const validHits = [guide(0), stable];
  const guideOnly = [guide(0)];
  Object.assign(replacement, {
    getPicksAsync: vi
      .fn()
      .mockResolvedValueOnce(validHits)
      .mockResolvedValueOnce(guideOnly)
      .mockResolvedValueOnce([guide(-1)])
      .mockResolvedValueOnce([guide(0), {index: 1, object: shifted}])
      .mockResolvedValueOnce([guide(1), stable])
  });
  const click = vi.spyOn(replacement, 'onLayerClick');
  const key = vi.spyOn(replacement, 'onLayerKeyUp');
  original.onLayerClick = () => {
    vi.spyOn(original, 'getCurrentLayer').mockReturnValue(replacement);
  };
  // The first click removes the middle feature while five more clicks wait for picking.
  for (let i = 0; i < 6; i++) original._onclick({...makeMockGestureEvent('click'), type: 'click'});
  original._onkeyup({srcEvent: {key: 'Enter'}} as MjolnirKeyEvent);
  blocked.resolve({...MOCK_EVENT_PICK, index: 1, object: removed});
  await vi.waitFor(() => expect(key).toHaveBeenCalledOnce());
  expect(click.mock.calls.map(([event]) => event.picks)).toEqual([validHits, guideOnly]);
});
