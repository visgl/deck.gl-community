// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import type {
  BasePointerEvent,
  DraggingEvent,
  PointerMoveEvent,
  ModeProps,
  StartDraggingEvent,
  StopDraggingEvent
} from './types';
import type {SimpleFeatureCollection} from '../utils/geojson-types';
import type {GeoJsonEditMode} from './geojson-edit-mode';
import {TranslateMode} from './translate-mode';
import {ScaleMode} from './scale-mode';
import {RotateMode} from './rotate-mode';

import {CompositeMode} from './composite-mode';
import {getPickedEditHandle} from './utils';
import {SnappableMode} from './snappable-mode';
import type {SnappingStrategy} from './snapping/snapping-strategy';

/** Translates a selection or resizes or rotates it from the handle pressed at drag start. */
export class TransformMode extends CompositeMode {
  private readonly transforms: {translate: SnappableMode; scale: ScaleMode; rotate: RotateMode};
  private activeTransform?: GeoJsonEditMode;

  constructor() {
    const transforms = {
      translate: new SnappableMode(new TranslateMode()),
      scale: new ScaleMode(),
      rotate: new RotateMode()
    };
    super(Object.values(transforms));
    this.transforms = transforms;
  }

  /** Translation already applies its own snapping policy inside this composite. */
  getSnappingStrategy(): SnappingStrategy | undefined {
    return undefined;
  }

  handlePointerMove(event: PointerMoveEvent, props: ModeProps<SimpleFeatureCollection>) {
    if (this.activeTransform) {
      this.activeTransform.handlePointerMove(event, props);
      return;
    }
    let updatedCursor: string | null = null;
    super.handlePointerMove(event, {
      ...props,
      onUpdateCursor: cursor => {
        updatedCursor = cursor || updatedCursor;
      }
    });
    props.onUpdateCursor(updatedCursor);
  }

  // Its drags start in its child modes, so it uses their presses.
  ownsPointerDown(event: BasePointerEvent, props: ModeProps<SimpleFeatureCollection>): boolean {
    return super.ownsPointerDown(event, props);
  }

  handleStartDragging(event: StartDraggingEvent, props: ModeProps<SimpleFeatureCollection>) {
    // A missing release must not leave a previous drag or its guides active.
    if (this.activeTransform) {
      this.handleKeyUp({key: 'Escape'} as KeyboardEvent, {...props, onEdit: () => {}});
    }
    // A handle wins over the shape underneath it for the entire drag.
    const picks = event.pointerDownPicks ?? event.picks;
    const type = getPickedEditHandle(picks)?.properties.editHandleType;
    if (type === 'scale' || type === 'rotate') {
      this.activeTransform = this.transforms[type];
    } else if (this.isSelectionPicked(picks, props)) {
      this.activeTransform = this.transforms.translate;
    }
    this.activeTransform?.handleStartDragging(event, props);
  }

  handleDragging(event: DraggingEvent, props: ModeProps<SimpleFeatureCollection>) {
    this.activeTransform?.handleDragging(event, props);
  }

  handleStopDragging(event: StopDraggingEvent, props: ModeProps<SimpleFeatureCollection>) {
    const active = this.activeTransform;
    this.activeTransform = undefined;
    active?.handleStopDragging(event, props);
  }

  handleKeyUp(event: KeyboardEvent, props: ModeProps<SimpleFeatureCollection>) {
    if (event.key === 'Escape' && this.activeTransform) {
      const active = this.activeTransform;
      this.activeTransform = undefined;
      active.handleKeyUp(event, props);
      return;
    }
    super.handleKeyUp(event, props);
  }

  getGuides(props: ModeProps<SimpleFeatureCollection>) {
    const guides = super.getGuides(props);
    const rotating = this.transforms.rotate.getIsRotating();
    // Both modes draw the same envelope. Hide scale handles while rotating.
    guides.features = guides.features.filter(({properties}) => {
      if (!properties) return true;
      if ('mode' in properties && properties.mode === 'scale') return false;
      return !(rotating && 'editHandleType' in properties && properties.editHandleType === 'scale');
    });
    return guides;
  }
}
