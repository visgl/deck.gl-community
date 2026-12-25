// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {featureCollection} from '@turf/helpers';
import {BasePointerEvent, PointerMoveEvent, ModeProps, StartDraggingEvent} from './types';
import {SimpleFeatureCollection} from '../utils/geojson-types';
import {TranslateMode} from './translate-mode';
import {ScaleMode} from './scale-mode';
import {RotateMode} from './rotate-mode';

import {CompositeMode} from './composite-mode';
import {getPickedEditHandle} from './utils';
import {SnappableMode} from './snappable-mode';
import {SnappingStrategy} from './snapping/snapping-strategy';

export class TransformMode extends CompositeMode {
  constructor() {
    super([new SnappableMode(new TranslateMode()), new ScaleMode(), new RotateMode()]);
  }

  /** Translation already applies its own snapping policy inside this composite. */
  getSnappingStrategy(): SnappingStrategy | undefined {
    return undefined;
  }

  handlePointerMove(event: PointerMoveEvent, props: ModeProps<SimpleFeatureCollection>) {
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
    // A single press can hit both a transform handle and the selected feature.
    // Resolve that overlap before starting any child, even without a preceding hover.
    const handle = getPickedEditHandle(event.pointerDownPicks ?? event.picks);
    const type = handle?.properties.editHandleType;
    for (const mode of this._modes) {
      if (
        (type === 'scale' || type === 'rotate') &&
        mode instanceof SnappableMode &&
        mode._wrappedMode instanceof TranslateMode
      ) {
        continue;
      }
      mode.handleStartDragging(event, props);
    }
  }

  handleKeyUp(event: KeyboardEvent, props: ModeProps<SimpleFeatureCollection>) {
    if (event.key === 'Escape') {
      // Reset each child's drag state but emit just one cancellation for the composite.
      const childProps = {...props, onEdit: () => {}, onUpdateCursor: () => {}};
      for (const mode of this._modes) mode.handleKeyUp(event, childProps);
      props.onUpdateCursor(null);
    }
    super.handleKeyUp(event, props);
  }

  getGuides(props: ModeProps<SimpleFeatureCollection>) {
    let compositeGuides = super.getGuides(props);
    const rotateMode = (this._modes || []).find(mode => mode instanceof RotateMode);

    if (rotateMode instanceof RotateMode) {
      const nonEnvelopeGuides = compositeGuides.features.filter(guide => {
        const {editHandleType, mode} = (guide.properties as any) || {};
        // Both scale and rotate modes have the same enveloping box as a guide - only need one
        const guidesToFilterOut = [mode];
        // Do not render scaling edit handles if rotating
        if (rotateMode.getIsRotating()) {
          guidesToFilterOut.push(editHandleType);
        }
        return !guidesToFilterOut.includes('scale');
      });

      // @ts-expect-error turf types
      compositeGuides = featureCollection(nonEnvelopeGuides);
    }
    return compositeGuides;
  }
}
