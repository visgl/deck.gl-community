// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {SimpleFeatureCollection} from '../utils/geojson-types';
import {
  BasePointerEvent,
  ModeProps,
  ClickEvent,
  PointerMoveEvent,
  StartDraggingEvent,
  StopDraggingEvent,
  DraggingEvent,
  GuideFeatureCollection,
  GuideFeature
} from './types';
import {GeoJsonEditMode, isPointerDownOwned} from './geojson-edit-mode';

/** Combines GeoJSON edit modes that share SimpleFeatureCollection data. */
export class CompositeMode extends GeoJsonEditMode {
  _modes: Array<GeoJsonEditMode>;

  constructor(modes: Array<GeoJsonEditMode>) {
    super();
    this._modes = modes;
  }

  _coalesce<T>(
    callback: (arg0: GeoJsonEditMode) => T,
    resultEval: ((arg0: T) => boolean | null | undefined) | null = null
  ): T {
    let result: T | null = null;

    for (let i = 0; i < this._modes.length; i++) {
      // eslint-disable-next-line callback-return
      result = callback(this._modes[i]);
      if (resultEval ? resultEval(result) : result) {
        break;
      }
    }

    return result;
  }

  handleClick(event: ClickEvent, props: ModeProps<SimpleFeatureCollection>): void {
    this._coalesce(handler => handler.handleClick(event, props));
  }

  handlePointerMove(event: PointerMoveEvent, props: ModeProps<SimpleFeatureCollection>): void {
    return this._coalesce(handler => handler.handlePointerMove(event, props));
  }

  ownsPointerDown(event: BasePointerEvent, props: ModeProps<SimpleFeatureCollection>): boolean {
    return this._modes.some(mode => isPointerDownOwned(mode, () => event, props));
  }

  handleStartDragging(event: StartDraggingEvent, props: ModeProps<SimpleFeatureCollection>): void {
    return this._coalesce(handler => handler.handleStartDragging(event, props));
  }

  handleStopDragging(event: StopDraggingEvent, props: ModeProps<SimpleFeatureCollection>): void {
    return this._coalesce(handler => handler.handleStopDragging(event, props));
  }

  handleDragging(event: DraggingEvent, props: ModeProps<SimpleFeatureCollection>): void {
    return this._coalesce(handler => handler.handleDragging(event, props));
  }

  getGuides(props: ModeProps<SimpleFeatureCollection>): GuideFeatureCollection {
    // TODO: Combine the guides *BUT* make sure if none of the results have
    // changed to return the same object so that "guides !== this.state.guides"
    // in editable-geojson-layer works.

    const allGuides: GuideFeature[] = [];
    for (const mode of this._modes) {
      for (const guide of mode.getGuides(props).features) {
        allGuides.push(guide);
      }
    }

    return {
      type: 'FeatureCollection',
      features: allGuides
    };
  }
}
