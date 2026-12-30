// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {
  ClickEvent,
  EditHandleFeature,
  GuideFeatureCollection,
  ModeProps,
  MovementEvent,
  Pick
} from '../types';
import {SimpleFeatureCollection} from '../../utils/geojson-types';
import {getPickedEditHandle} from '../utils';
import {
  getDraggedEditHandleFeatureIndex,
  getPointerDownPicksForEvent,
  snapClickEventToPickedTarget,
  snapMovementEventToPickedTarget,
  getClosestSnapTargetHandle
} from './snapping-utils';
import {SnappingStrategy} from './snapping-strategy';

/**
 * Snapping only activates while an edit handle is being dragged.
 * The active handle may come from a guide pick or be reconstructed by the mode.
 */
export class DragSnappingStrategy implements SnappingStrategy {
  /** Optionally resolve a handle the mode reconstructed from a first touch without a guide pick. */
  constructor(private readonly getActiveHandle?: () => EditHandleFeature | null | undefined) {}

  private _getDragHandle(picks: Pick[] | null | undefined) {
    return picks?.length ? (getPickedEditHandle(picks) ?? this.getActiveHandle?.()) : null;
  }

  snapClickEvent(props: ModeProps<SimpleFeatureCollection>, event: ClickEvent): ClickEvent {
    if (!getPickedEditHandle(props.lastPointerMoveEvent?.pointerDownPicks)) return event;
    return snapClickEventToPickedTarget(
      event,
      props,
      getDraggedEditHandleFeatureIndex(props) !== undefined
        ? [getDraggedEditHandleFeatureIndex(props)]
        : []
    );
  }

  snapMovementEvent<T extends MovementEvent>(
    props: ModeProps<SimpleFeatureCollection>,
    event: T
  ): T {
    const handle = this._getDragHandle(getPointerDownPicksForEvent(props, event));
    if (!handle) return event;
    const draggedIndex = handle.properties.featureIndex;
    return snapMovementEventToPickedTarget(
      event,
      props,
      draggedIndex !== undefined ? [draggedIndex] : []
    );
  }

  getSnapGuides(props: ModeProps<SimpleFeatureCollection>): GuideFeatureCollection {
    const handle = this._getDragHandle(props.lastPointerMoveEvent?.pointerDownPicks);
    if (!handle) {
      return {type: 'FeatureCollection', features: []};
    }
    const draggedIndex = handle.properties.featureIndex;
    const excludedFeatureIndexes = draggedIndex !== undefined ? [draggedIndex] : [];
    const snapTarget = getClosestSnapTargetHandle(props, excludedFeatureIndexes);
    return {
      type: 'FeatureCollection',
      features: snapTarget ? [snapTarget] : []
    };
  }
}
