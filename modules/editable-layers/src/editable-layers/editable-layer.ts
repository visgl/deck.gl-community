// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

/* eslint-env browser */

import type {CompositeLayerProps, DefaultProps, UpdateParameters} from '@deck.gl/core';
import {CompositeLayer} from '@deck.gl/core';
import {EventManager, Pan, MjolnirEvent, MjolnirGestureEvent, MjolnirKeyEvent} from 'mjolnir.js';

import {
  DraggingEvent,
  ClickEvent,
  StartDraggingEvent,
  StopDraggingEvent,
  PointerMoveEvent,
  DoubleClickEvent,
  BasePointerEvent,
  ScreenCoordinates
} from '../edit-modes/types';
import {Position} from '../utils/geojson-types';
import {getEditableRows, PointerEventQueue} from './pointer-event-queue';
import {unprojectOnTargetPlane} from '../utils/camera-target';

// A deferred pan must still reach other editors before the controller.
const RESUMED_PAN = Symbol('resumedPan');
type PanReplay = {
  [RESUMED_PAN]?: {skipped: string[]; press: ScreenCoordinates; pressTime: number};
};

const NATIVE_EVENT_HANDLERS: Record<string, keyof EditableLayer> = {
  pointerdown: '_onNativeClick',
  click: '_onNativeClick',
  dblclick: '_onNativeClick',
  mousedown: '_onNativeMapInteraction',
  touchstart: '_onNativeMapInteraction',
  touchmove: '_onNativeMapInteraction',
  touchend: '_onNativeMapInteraction',
  touchcancel: '_onNativeMapInteraction'
};

export const EVENT_TYPES = [
  'click',
  'pointermove',
  'panstart',
  'panmove',
  'panend',
  'pancancel',
  'keyup',
  'dblclick'
];

// Handles on an unfinished drawing have a vertex index but no owner in the data.
function isDrawingHandle({isGuide, object}: BasePointerEvent['picks'][number]) {
  const handle = isGuide ? object?.properties : null;
  return (
    handle?.guideType === 'editHandle' &&
    handle.featureIndex === -1 &&
    Number.isInteger(handle.positionIndexes?.[0])
  );
}

/** A queued delete can shift another feature into the clicked row before picking starts. */
function hasSamePickTargets(
  picks: BasePointerEvent['picks'],
  inputData: unknown,
  pickData: unknown
) {
  if (inputData === pickData) return true;
  const before = getEditableRows(inputData);
  const after = getEditableRows(pickData);
  if (!before || !after) return false;

  let hasTarget = false;
  for (const {isGuide, index, object} of picks) {
    if (isGuide) {
      // A guide index belongs to the generated handles, not the feature collection.
      // Its owner may differ from the feature underneath it when shapes overlap.
      const owner = object?.properties?.featureIndex;
      if (Number.isInteger(owner) && owner >= 0) {
        if (!before[owner] || before[owner] !== after[owner]) return false;
        hasTarget = true;
      }
    } else {
      if (!object || before[index] !== object || after[index] !== object) return false;
      hasTarget = true;
    }
  }
  return hasTarget;
}

type InputContext<Props> = {props: Props; commits: Promise<void>[]; targetChanged: boolean};

type TouchActionLease = {
  owners: Set<object>;
  previousTouchAction: string;
  managedTouchAction: string;
};

// Several editable layers may share one map canvas; restore its style after the last layer leaves.
const TOUCH_ACTION_LEASES = new WeakMap<HTMLElement, TouchActionLease>();

function acquireTouchAction(target: HTMLElement, owner: object) {
  let lease = TOUCH_ACTION_LEASES.get(target);
  if (!lease) {
    lease = {
      owners: new Set(),
      previousTouchAction: target.style.touchAction,
      managedTouchAction: target.style.touchAction
    };
    TOUCH_ACTION_LEASES.set(target, lease);
  } else if (target.style.touchAction !== lease.managedTouchAction) {
    // Treat a style change made while a target is leased as the application's new baseline.
    lease.previousTouchAction = target.style.touchAction;
  }
  lease.owners.add(owner);
}

function recordTouchAction(target: HTMLElement) {
  const lease = TOUCH_ACTION_LEASES.get(target);
  if (lease) {
    lease.managedTouchAction = target.style.touchAction;
  }
}

function releaseTouchAction(target: HTMLElement, owner: object, touchActionBeforeDestroy: string) {
  const lease = TOUCH_ACTION_LEASES.get(target);
  if (!lease || !lease.owners.delete(owner)) {
    return;
  }
  if (lease.owners.size > 0) {
    target.style.touchAction = touchActionBeforeDestroy;
    return;
  }
  target.style.touchAction =
    touchActionBeforeDestroy === lease.managedTouchAction
      ? lease.previousTouchAction
      : touchActionBeforeDestroy;
  TOUCH_ACTION_LEASES.delete(target);
}

// TODO(v9): remove generic layer
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export type EditableLayerProps<_DataType = any> = CompositeLayerProps & {
  pickingRadius?: number;
  /** Maximum point hits requested from Deck. Defaults to one on the base layer. */
  pickingDepth?: number;
  onCancelPan?: () => void;
  /**
   * Element receiving editing input when it differs from deck.gl's own input element.
   * For an overlaid MapLibreOverlay or MapboxOverlay, pass the base map's public getCanvas() result.
   * Defaults to the element deck.gl listens on: its canvas, or the wrapper that also holds
   * React `<DeckGL>` children. The element must align with the rendered viewport.
   */
  eventTarget?: HTMLElement | null;
  /** Keep primary editing gestures from the native map. Set false for app-managed gestures. */
  autoPreventMapInteractions?: boolean;
};

export abstract class EditableLayer<
  DataT = any,
  ExtraPropsT = Record<string, unknown>
> extends CompositeLayer<ExtraPropsT & Required<EditableLayerProps<DataT>>> {
  static layerName = 'EditableLayer';
  static defaultProps: DefaultProps<EditableLayerProps<any>> = {
    autoPreventMapInteractions: true,
    eventTarget: {type: 'object', value: null, compare: 0}
  };

  state: {_editableLayerState: any} = undefined!;

  // Overridable interaction event handlers
  onLayerClick(event: ClickEvent): void {
    // default implementation - do nothing
  }
  onLayerDoubleClick(event: DoubleClickEvent): void {
    // default implementation - do nothing
  }

  onStartDragging(event: StartDraggingEvent): void {
    // default implementation - do nothing
  }

  onStopDragging(event: StopDraggingEvent): void {
    // default implementation - do nothing
  }

  onDragging(event: DraggingEvent): void {
    // default implementation - do nothing
  }

  onPointerMove(event: PointerMoveEvent): void {
    // default implementation - do nothing
  }

  onLayerKeyUp(event: KeyboardEvent): void {
    // default implementation - do nothing;
  }
  // TODO: implement onCancelDragging (e.g. drag off screen)

  initializeState() {
    const canvas = this.context.deck.getCanvas?.();
    const deckEventManager = this.context.deck.getEventManager();
    // React <DeckGL> renders children such as a base map above the canvas, so Deck listens
    // on a wrapper containing both. Native input must use that element to receive their clicks.
    const deckEventRoot: HTMLElement | undefined = deckEventManager?.getElement?.() || canvas;
    this.setState({
      _editableLayerState: {
        inputQueue: new PointerEventQueue(),
        // Picked objects at the time the pointer went down
        pointerDownPicks: null,
        // Screen coordinates where the pointer went down
        pointerDownScreenCoords: null,
        // Ground coordinates where the pointer went down
        pointerDownMapCoords: null,
        pressScreenCoords: null,
        didDrag: false,
        canvas,
        deckEventRoot,
        eventTarget: this.props.eventTarget || deckEventRoot,
        // This token survives layer replacement so the original target lease can be released.
        touchActionOwner: {},
        // Native clicks bypass the recognizer's 300ms double-click failure delay.
        gestureEventTypes: deckEventRoot
          ? EVENT_TYPES.filter(type => !NATIVE_EVENT_HANDLERS[type])
          : EVENT_TYPES,

        // Retain one callback for registration, layer replacement, and cleanup.
        eventHandler: this._forwardEventToCurrentLayer.bind(this)
      }
    });

    this._addEventHandlers();
  }

  updateState(params: UpdateParameters<this>) {
    super.updateState(params);
    if (params.props.data !== params.oldProps.data) {
      this.state._editableLayerState.inputQueue?.resumeEdit?.();
    }
    const {eventTarget, deckEventRoot} = this.state._editableLayerState;
    const nextTarget = this.props.eventTarget || deckEventRoot;
    if (params.oldProps.visible && !params.props.visible) {
      // A hidden layer will miss the release event on either device.
      this._onpancancel({} as MjolnirGestureEvent);
    }
    if (nextTarget !== eventTarget) {
      this._removeEventHandlers();
      if (this.state._editableLayerState.pointerDownMapCoords) {
        // onEdit may replace layers; finish Deck's reconciliation before notifying the app.
        queueMicrotask(() => {
          const currentLayer = (this.getCurrentLayer() || this) as this;
          currentLayer._onpancancel({} as MjolnirGestureEvent);
        });
      }
      this._resetPointerDownState();
      this.setState({
        _editableLayerState: {...this.state._editableLayerState, eventTarget: nextTarget}
      });
      this._addEventHandlers();
    }
  }

  finalizeState() {
    this._removeEventHandlers();
  }

  _addEventHandlers() {
    const deckEventManager = this.context.deck.getEventManager();
    const editableState = this.state._editableLayerState;
    const {eventHandler, deckEventRoot, eventTarget, gestureEventTypes} = editableState;
    if (eventTarget && eventTarget !== deckEventRoot) {
      acquireTouchAction(eventTarget, editableState.touchActionOwner);
    }
    // MapLibreOverlay and MapboxOverlay forward map callbacks directly to Deck, bypassing its event
    // manager. Recognize input on the supplied map canvas instead of intercepting
    // private Deck/Mapbox handlers or changing the render canvas's pointer events.
    const eventManager =
      eventTarget && eventTarget !== deckEventRoot
        ? new EventManager(eventTarget, {recognizers: [[Pan, {threshold: 3}]], cssProps: {}})
        : deckEventManager;
    editableState.eventManager = eventManager;
    for (const eventType of Object.keys(NATIVE_EVENT_HANDLERS)) {
      eventTarget?.addEventListener(eventType, eventHandler);
    }

    for (const eventType of gestureEventTypes) {
      eventManager.on(eventType, eventHandler, {
        // give nebula a higher priority so that it can stop propagation to deck.gl's map panning handlers
        priority: 100
      });
    }
    if (eventTarget && eventTarget !== deckEventRoot) {
      recordTouchAction(eventTarget);
    }
  }

  _removeEventHandlers() {
    this._cancelPendingInput();
    const {
      eventHandler,
      deckEventRoot,
      eventTarget,
      eventManager,
      gestureEventTypes,
      touchActionOwner
    } = this.state._editableLayerState;
    const touchActionBeforeCleanup =
      eventTarget && eventTarget !== deckEventRoot ? eventTarget.style.touchAction : undefined;
    for (const eventType of Object.keys(NATIVE_EVENT_HANDLERS)) {
      eventTarget?.removeEventListener(eventType, eventHandler);
    }

    for (const eventType of gestureEventTypes) {
      eventManager.off(eventType, eventHandler);
    }
    if (eventTarget && eventTarget !== deckEventRoot) {
      eventManager.destroy();
      // Release our recognizer's CSS without overwriting later application changes.
      releaseTouchAction(eventTarget, touchActionOwner, touchActionBeforeCleanup!);
    }
  }

  // The original listener forwards native and recognized events after layer replacement.
  _forwardEventToCurrentLayer(event: (MjolnirEvent | Event) & PanReplay) {
    const currentLayer = this.getCurrentLayer() || this;
    if (!currentLayer.props.visible || event[RESUMED_PAN]?.skipped.includes(this.id)) return;
    const handlerName =
      'srcEvent' in event ? `_on${event.type}` : NATIVE_EVENT_HANDLERS[event.type];
    const handler = currentLayer[handlerName];
    if (!handler) {
      console.warn(`no handler for mjolnir.js event ${event.type}`); // eslint-disable-line
      return;
    }
    handler.call(currentLayer, event);
  }

  _onclick(event: MjolnirGestureEvent | MouseEvent) {
    this._dispatchPointer(event, (layer, pointer) => {
      if (pointer) layer.onLayerClick(pointer);
    });
  }

  _isEditing(): boolean {
    return false;
  }

  /** Returns whether editing uses a primary mouse press; the parent map handles the others. */
  _ownsPointerDown(_event: MouseEvent, _coords?: ScreenCoordinates): boolean {
    return true;
  }

  /** Whether a resolved press should stay with the editor. */
  protected _ownsDrag(_press: BasePointerEvent): boolean {
    return true;
  }

  /** Match the frontmost view under the pointer, independent of the last layer draw. */
  private _inputViewport([x, y]: Position) {
    return this.context.deck.getViewports?.({x, y}).at(-1) ?? this.context.viewport;
  }

  private _hasController(screen: Position) {
    const {eventTarget, deckEventRoot} = this.state._editableLayerState;
    return (
      eventTarget === deckEventRoot &&
      this.context.deck.getView?.(this._inputViewport(screen).id)?.controller
    );
  }

  protected _unproject(screen: Position, viewport = this._inputViewport(screen)) {
    return unprojectOnTargetPlane(viewport, [
      screen[0] - (viewport.x || 0),
      screen[1] - (viewport.y || 0)
    ]);
  }

  _onNativeMapInteraction(event: Event) {
    const preventMapInteractions =
      this.props.autoPreventMapInteractions !== false && this.props.visible && this._isEditing();
    if (event.type.startsWith('touch')) {
      const touchEvent = event as TouchEvent;
      const editableState = this.state._editableLayerState;
      if (event.type === 'touchstart') {
        editableState.mapTouchGesture = !preventMapInteractions || touchEvent.touches.length > 1;
      }
      // Preserve map gesture releases, but reserve remaining single-finger movement for editing.
      const block =
        preventMapInteractions &&
        (!editableState.mapTouchGesture ||
          (event.type === 'touchmove' && touchEvent.touches.length === 1));
      if (touchEvent.touches.length === 0) {
        editableState.mapTouchGesture = false;
      }
      if (block) event.stopPropagation();
    } else if (preventMapInteractions && (event as MouseEvent).button === 0) {
      if (event.type === 'mousedown') {
        const press = this.state._editableLayerState.pressScreenCoords;
        // A Deck controller can wait for the pan recognizer before deciding ownership.
        if ((press && this._hasController(press)) || !this._ownsPointerDown(event as MouseEvent))
          return;
      }
      // MapLibre/Mapbox handle these on the canvas container. Other listeners
      // on the canvas, including deck.gl's pointer recognizer, still receive them.
      event.stopPropagation();
    }
  }

  _onNativeClick(event: MouseEvent) {
    if (event.type === 'dblclick') this._onNativeMapInteraction(event);
    const editableState = this.state._editableLayerState;
    if (event.type === 'pointerdown') {
      if ((event as PointerEvent).isPrimary !== false) {
        editableState.didDrag = false;
        editableState.pressTime = event.timeStamp;
        editableState.pressScreenCoords = this.getScreenCoords(event);
      }
      return;
    }
    if (
      event.button !== 0 ||
      editableState.didDrag ||
      (event.type === 'click' && event.detail > 1)
    ) {
      return;
    }
    if (event.type === 'dblclick') {
      this._ondblclick(event);
    } else {
      this._onclick(event);
    }
  }

  _ondblclick(event: MjolnirGestureEvent | MouseEvent) {
    this._dispatchPointer(event, (layer, pointer) => {
      if (pointer) layer.onLayerDoubleClick(pointer);
    });
  }

  /** Props from the original input, scoped to its synchronous callback on the current layer. */
  protected _input: InputContext<this['props']> | null = null;

  private async _withInputProps(
    props: this['props'],
    targetChanged: boolean,
    callback: () => void
  ) {
    const queue: PointerEventQueue = this.state._editableLayerState.inputQueue;
    const previousEdit = queue.latestEdit;
    const previous = this._input;
    const commits: Promise<void>[] = [];
    this._input = {props, commits, targetChanged};
    try {
      callback();
    } finally {
      this._input = previous;
    }
    const edit = queue.latestEdit;
    if (!edit || edit === previousEdit) return;
    const awaitingData = () => (this.getCurrentLayer() || this).props.data === this.props.data;
    // Flush imperative setProps immediately. React may commit after the frame callback,
    // so allow a full render cycle. Never use a proposal the application ignored.
    this.context.layerManager.updateLayers();
    if (commits.length && queue.latestEdit === edit && awaitingData()) {
      const changed = new Promise<void>(resolve => {
        queue.resumeEdit = resolve;
      });
      await Promise.race([changed, Promise.all(commits)]);
      if (queue.latestEdit !== edit) return;
      queue.resumeEdit = undefined;
      this.context.layerManager.updateLayers();
    }
    if (
      queue.latestEdit === edit &&
      awaitingData() &&
      typeof requestAnimationFrame === 'function'
    ) {
      await new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
      if (queue.latestEdit === edit) this.context.layerManager.updateLayers();
    }
  }

  _onkeyup({srcEvent}: MjolnirKeyEvent) {
    if (srcEvent.key === 'Escape') {
      this._cancelPendingInput();
      this.onLayerKeyUp(srcEvent);
      return;
    }
    // Enter must finish the sequence after any pending clicks on either renderer.
    const {inputQueue, targetRevision} = this.state._editableLayerState;
    inputQueue.enqueue({
      run: async () => {
        const layer = (this.getCurrentLayer() || this) as this;
        try {
          const changed = targetRevision !== layer.state._editableLayerState.targetRevision;
          await layer._withInputProps(this.props, changed, () => layer.onLayerKeyUp(srcEvent));
        } catch (error) {
          layer.raiseError(error as Error, 'handling editable layer key');
        }
      }
    });
  }

  _onpanstart(event: MjolnirGestureEvent & PanReplay) {
    const state = this.state._editableLayerState;
    const replay = event[RESUMED_PAN];
    const press: ScreenCoordinates = replay?.press ||
      state.pressScreenCoords || [
        event.offsetCenter.x - (event.deltaX || 0),
        event.offsetCenter.y - (event.deltaY || 0)
      ];
    // Other editors can receive a new native press while this pan waits for a pick.
    const pressTime = replay ? replay.pressTime : state.pressTime;
    if (pressTime === state.pressTime) {
      state.didDrag = true;
      state.pressScreenCoords = press;
    }
    // Keep controller pans in input order. Even a known miss can move the camera
    // before the previous gesture has finished reading its press.
    const source = event.srcEvent as MouseEvent;
    const canEdit =
      this.props.visible &&
      this._isEditing() &&
      (source.buttons === undefined || source.buttons === 1);
    const claimed = canEdit && this._ownsPointerDown(source, press);
    const pending =
      canEdit && this._hasController(press) && (claimed || state.inputQueue.busy) ? [event] : null;
    state.pendingPan = pending;
    state.blockPan = claimed || Boolean(pending);
    if (state.blockPan) event.stopImmediatePropagation();

    const resumePan = (layer: this) => {
      if (!pending) return;
      const input = layer.state._editableLayerState;
      if (input.pendingPan === pending) {
        input.pendingPan = null;
        input.blockPan = false;
      }
      const skipped = [...(replay?.skipped || []), layer.id];
      for (const sample of pending) {
        input.eventManager.emit({...sample, [RESUMED_PAN]: {skipped, press, pressTime}});
      }
    };

    // Replay a known miss in order without another pick. The controller can
    // still pan if the data changed while this press waited.
    if (pending && !claimed) {
      state.reservedPress = null;
      state.inputQueue.enqueue({
        run: async () => resumePan((this.getCurrentLayer() || this) as this)
      });
      return;
    }
    this._dispatchPointer(
      event,
      (layer, pointer, down) => {
        if (pending) {
          if (!down || !layer._ownsDrag(down)) {
            resumePan(layer);
            return;
          }
          const input = layer.state._editableLayerState;
          if (input.pendingPan === pending) input.pendingPan = null;
        }
        if (!pointer || !down) {
          layer._cancelDrag();
          return;
        }
        const pointerDown = {
          pointerDownPicks: down.picks,
          pointerDownScreenCoords: down.screenCoords,
          pointerDownMapCoords: down.mapCoords
        };
        layer.setState({
          _editableLayerState: {...layer.state._editableLayerState, ...pointerDown}
        });
        layer.onStartDragging({
          ...pointer,
          ...pointerDown,
          cancelPan: () => layer.props.onCancelPan?.()
        });
      },
      press
    );
  }

  _onpanmove(event: MjolnirGestureEvent) {
    const state = this.state._editableLayerState;
    state.pendingPan?.push(event);
    if (state.blockPan) event.stopImmediatePropagation();
    this._dispatchPointer(event, (layer, pointer) => {
      if (!pointer) return;
      const {pointerDownPicks, pointerDownScreenCoords, pointerDownMapCoords} =
        layer.state._editableLayerState;
      if (!pointerDownScreenCoords) return;
      layer.onDragging({
        ...pointer,
        pointerDownPicks,
        pointerDownScreenCoords,
        pointerDownMapCoords,
        cancelPan: event.stopImmediatePropagation
      });
    });
  }

  _onpanend(event: MjolnirGestureEvent & PanReplay) {
    const state = this.state._editableLayerState;
    if (state.blockPan) event.stopImmediatePropagation();
    state.pendingPan?.push(event);
    state.pendingPan = null;
    state.blockPan = false;
    this._dispatchPointer(event, (layer, pointer) => {
      const {pointerDownPicks, pointerDownScreenCoords, pointerDownMapCoords} =
        layer.state._editableLayerState;
      if (pointerDownScreenCoords && !pointer) {
        layer._cancelDrag();
        return;
      }
      if (pointerDownScreenCoords && pointer) {
        layer.onStopDragging({
          ...pointer,
          pointerDownPicks,
          pointerDownScreenCoords,
          pointerDownMapCoords
        });
      }
      layer._resetPointerDownState();
    });
    // Clear the native press after capturing its view, before another press can arrive.
    const replay = event[RESUMED_PAN];
    if (!replay || replay.pressTime === state.pressTime) state.pressScreenCoords = null;
  }

  _onpancancel(_event: MjolnirGestureEvent) {
    this._cancelPendingInput();
    this._cancelDrag();
  }

  /** End the current drag without discarding later input queued during a failed pick. */
  protected _cancelDrag() {
    this._resetPointerDownState();
  }

  protected _cancelPendingInput() {
    const state = this.state._editableLayerState;
    state.inputQueue?.cancel();
    state.pendingPan = null;
    state.reservedPress = null;
    state.pressScreenCoords = null;
    state.blockPan = false;
  }

  _resetPointerDownState() {
    this.setState({
      _editableLayerState: {
        ...this.state._editableLayerState,
        pointerDownScreenCoords: null,
        pointerDownMapCoords: null,
        pointerDownPicks: null
      }
    });
  }

  _onpointermove(event: MjolnirGestureEvent) {
    this._dispatchPointer(event, (layer, pointer) => {
      if (!pointer) return;
      const {pointerDownPicks, pointerDownScreenCoords, pointerDownMapCoords} =
        layer.state._editableLayerState;
      layer.onPointerMove({
        ...pointer,
        pointerDownPicks,
        pointerDownScreenCoords,
        pointerDownMapCoords,
        cancelPan: event.stopImmediatePropagation
      });
    });
  }

  protected _canCoalesceDrag(): boolean {
    return false;
  }

  private _dispatchPointer(
    event: (MjolnirGestureEvent | MouseEvent) & PanReplay,
    dispatch: (
      layer: this,
      pointer: BasePointerEvent | null,
      down?: BasePointerEvent | null
    ) => void,
    press?: ScreenCoordinates
  ) {
    const screen = this._getEventCoords(event);
    const isClick = event.type === 'click' || event.type === 'dblclick';
    const data = this.props.data;
    const sourceEvent = 'srcEvent' in event ? event.srcEvent : event;
    // The camera can keep moving while earlier GPU readbacks drain.
    const state = this.state._editableLayerState;
    // Crossing a view boundary must not change projection halfway through a drag.
    const {targetRevision} = state;
    const origin =
      event[RESUMED_PAN]?.press || (state.didDrag && state.pressScreenCoords) || screen;
    const viewport = this._inputViewport(origin);
    const sameView = origin === screen || viewport.id === this._inputViewport(screen).id;
    const capture = (screenCoords: ScreenCoordinates) => {
      const terrain = this._getTerrainQuery(screenCoords);
      return {
        screenCoords,
        sourceEvent,
        terrain,
        mapCoords: terrain ? null : this._unproject(screenCoords, viewport)
      };
    };
    const input = capture(screen);
    const pressInput = press && capture(press);
    // A host may already have needed an exact press to arbitrate native panning.
    const reserved = press && this.state._editableLayerState.reservedPress;
    if (press) this.state._editableLayerState.reservedPress = null;
    const queue: PointerEventQueue = this.state._editableLayerState.inputQueue;
    queue.enqueue({
      press: Boolean(press),
      coalesce:
        event.type === 'pointermove' && !(sourceEvent as MouseEvent).buttons
          ? 'hover'
          : (event.type === 'pointermove' || event.type === 'panmove') && this._canCoalesceDrag()
            ? event.type
            : undefined,
      run: async isCurrent => {
        try {
          const layer = (this.getCurrentLayer() || this) as this;
          const pickData = layer.props.data;
          const canPick = () => {
            if (!isCurrent()) return false;
            const current = ((this.getCurrentLayer() || this) as this)._inputViewport(origin);
            return (
              viewport === current ||
              (viewport.id === current.id &&
                viewport.x === current.x &&
                viewport.y === current.y &&
                viewport.equals?.(current))
            );
          };
          const read = (editor: this) =>
            Promise.all([
              editor._pickPointerAsync(input, () => sameView && canPick()),
              pressInput &&
                (reserved && data === pickData && canPick()
                  ? reserved
                  : editor._pickPointerAsync(pressInput, canPick))
            ]);
          // Regenerating guides can invalidate a multi-hit query between passes.
          // Repeat the whole pair once, only for the same input, view and collection.
          const [pointer, down] = await read(layer).catch(error => {
            const editor = (this.getCurrentLayer() || this) as this;
            if (error?.name !== 'AbortError' || !canPick() || editor.props.data !== pickData)
              throw error;
            return read(editor);
          });
          if (!isCurrent()) return;
          const current = (this.getCurrentLayer() || this) as this;
          // The view may change between the two readbacks. Flat-map drawing can
          // still use the original locations, but neither pixel identifies a target.
          if (!canPick()) {
            if (input.terrain || pressInput?.terrain) {
              if (press || event.type === 'panend') current._cancelDrag();
              return;
            }
            if (pointer) pointer.picks = [];
            if (down) down.picks = [];
          }
          const stalePick = pickData !== current.props.data;
          if (press && (data !== pickData || stalePick)) {
            if (!queue.followsEdit(data, current.props.data)) {
              current._cancelDrag();
              return;
            }
            // A drawing can start over the preceding drawing. Keep the original location
            // but never treat a newly added or shifted feature as the pressed target.
            for (const sample of [down, pointer]) {
              if (sample && (stalePick || !hasSamePickTargets(sample.picks, data, pickData))) {
                sample.picks = [];
              }
            }
          }
          const targetChanged = targetRevision !== current.state._editableLayerState.targetRevision;
          const staleHit =
            isClick &&
            pointer?.picks.length &&
            (stalePick || !hasSamePickTargets(pointer.picks, data, pickData));
          if (targetChanged || staleHit) {
            if (pointer) pointer.picks = isClick ? pointer.picks.filter(isDrawingHandle) : [];
            if (down) down.picks = [];
            // A retired selection also clears selectedIndexes, so the location is safe
            // for drawing. Otherwise a stale hit might act on the current selection.
            if (staleHit && !targetChanged && !pointer?.picks.length) return;
          }
          await current._withInputProps(this.props, targetChanged, () =>
            dispatch(current, pointer, down)
          );
        } catch (error) {
          if (!isCurrent()) return;
          const layer = (this.getCurrentLayer() || this) as this;
          layer._cancelDrag();
          if ((error as Error)?.name !== 'AbortError') {
            layer.raiseError(error as Error, 'handling editable layer input');
          }
        }
      }
    });
  }

  private _getEventCoords(event: MjolnirGestureEvent | MouseEvent): ScreenCoordinates {
    return 'offsetCenter' in event
      ? [event.offsetCenter.x, event.offsetCenter.y]
      : (this.getScreenCoords(event) as ScreenCoordinates);
  }

  /** Synchronous native press preflight only. Edit callbacks always run through the queue. */
  toBasePointerEvent(
    event: MjolnirGestureEvent | MouseEvent,
    screenCoords = this._getEventCoords(event)
  ): BasePointerEvent | null {
    const mapCoords = this.getMapCoords(screenCoords);
    if (!mapCoords) return null;
    return {
      screenCoords,
      mapCoords,
      picks: this.getPicks(screenCoords),
      sourceEvent: 'srcEvent' in event ? event.srcEvent : event
    };
  }

  private async _pickPointerAsync(
    input: {
      screenCoords: ScreenCoordinates;
      sourceEvent: Event;
      terrain: ReturnType<EditableLayer['_getTerrainQuery']>;
      mapCoords: Position | null;
    },
    canPick: () => boolean
  ): Promise<BasePointerEvent | null> {
    const {screenCoords, sourceEvent, terrain} = input;
    let mapCoords = input.mapCoords;
    if (terrain) {
      // Depth is only meaningful for the camera that produced the screen pixel.
      if (!canPick()) return null;
      const hit = await this.context.deck.pickObjectAsync(terrain);
      if (!hit?.coordinate) return null;
      mapCoords = hit.coordinate.slice(0, 2);
    }
    if (!mapCoords) return null;
    const picks = canPick() ? await this.getPicksAsync(screenCoords) : [];
    return {screenCoords, mapCoords, picks, sourceEvent};
  }

  protected get asyncDepthPicker() {
    const {deck} = this.context;
    return 'pickMultipleObjectsAsync' in deck && typeof deck.pickMultipleObjectsAsync === 'function'
      ? deck.pickMultipleObjectsAsync.bind(deck)
      : null;
  }

  protected async getPicksAsync(screen: ScreenCoordinates): Promise<BasePointerEvent['picks']> {
    const [x, y] = screen;
    const {pickingDepth: depth, pickingRadius: radius} = this.props;
    const pickMultiple = depth > 1 && this.asyncDepthPicker;
    if (pickMultiple) return pickMultiple({x, y, radius, depth, layerIds: [this.id]});
    return this.getVisiblePicks(screen);
  }

  protected async getVisiblePicks([x, y]: ScreenCoordinates) {
    const pick = await this.context.deck.pickObjectAsync({
      x,
      y,
      layerIds: [this.id],
      radius: this.props.pickingRadius
    });
    return pick ? [pick] : [];
  }

  getPicks(screenCoords: ScreenCoordinates) {
    return this.context.deck.pickMultipleObjects({
      x: screenCoords[0],
      y: screenCoords[1],
      layerIds: [this.props.id],
      radius: this.props.pickingRadius,
      depth: this.props.pickingDepth
    });
  }

  getScreenCoords(pointerEvent: any): Position {
    const canvas = (this.state._editableLayerState.canvas ||
      this.context.device.getDefaultCanvasContext().canvas) as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width / canvas.offsetWidth || 1;
    const scaleY = rect.height / canvas.offsetHeight || 1;
    return [
      (pointerEvent.clientX - rect.left - canvas.clientLeft) / scaleX,
      (pointerEvent.clientY - rect.top - canvas.clientTop) / scaleY
    ];
  }

  private _getTerrainQuery([x, y]: Position) {
    const layerIds = this.context.layerManager
      .getLayers()
      .filter(layer => layer.props.pickable === '3d')
      .map(layer => layer.id);
    return layerIds.length ? {x, y, layerIds, unproject3D: true} : null;
  }

  getMapCoords(screenCoords: Position): Position | null {
    const terrain = this._getTerrainQuery(screenCoords);
    if (terrain) {
      // TerrainExtension applies height at render time. Keep edited coordinates 2D.
      return this.context.deck.pickObject(terrain)?.coordinate?.slice(0, 2) ?? null;
    }
    // Without a terrain pick, read the pointer on the level of the point the camera orbits,
    // not on sea level, so input stays under the cursor when viewState `position` lifts it.
    return this._unproject(screenCoords);
  }
}
