// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import type {SnappingStrategy} from './snapping/snapping-strategy';

import {clone} from '@turf/clone';
import {Position, SimpleGeometry, SimpleFeatureCollection} from '../utils/geojson-types';
import {
  BasePointerEvent,
  PointerMoveEvent,
  StartDraggingEvent,
  StopDraggingEvent,
  DraggingEvent,
  ModeProps
} from './types';
import {mapCoords, toWebMercatorViewport} from './utils';
import {translateFromCenter} from '../utils/translate-from-center';
import {projectOnTargetPlane, unprojectOnTargetPlane} from '../utils/camera-target';
import {GeoJsonEditMode, GeoJsonEditAction} from './geojson-edit-mode';
import {ImmutableFeatureCollection} from './immutable-feature-collection';
import {getEditModeCoordinateSystem} from './coordinate-system';
import {SnappableEditMode} from './snappable-edit-mode';
import {SourceSnappingStrategy} from './snapping/source-snapping-strategy';

export class TranslateMode extends GeoJsonEditMode implements SnappableEditMode {
  _geometryBeforeTranslate: SimpleFeatureCollection | null | undefined;
  _isTranslatable: boolean = undefined!;

  handleDragging(event: DraggingEvent, props: ModeProps<SimpleFeatureCollection>) {
    if (!this._isTranslatable) {
      // Nothing to do
      return;
    }

    if (this._geometryBeforeTranslate) {
      // Translate the geometry
      const editAction = this.getTranslateAction(
        event.pointerDownMapCoords,
        event.mapCoords,
        'translating',
        props
      );

      if (editAction) {
        props.onEdit(editAction);
      }
    }

    // cancel map panning
    event.cancelPan();
  }

  handlePointerMove(event: PointerMoveEvent, props: ModeProps<SimpleFeatureCollection>) {
    this._isTranslatable = this.isSelectionPicked(event.pointerDownPicks || event.picks, props);

    this.updateCursor(props);
  }

  /** Owns presses on the selection, which drag it. */
  ownsPointerDown(event: BasePointerEvent, props: ModeProps<SimpleFeatureCollection>): boolean {
    return this.isSelectionPicked(event.picks, props);
  }

  handleKeyUp(event: KeyboardEvent, props: ModeProps<SimpleFeatureCollection>) {
    if (event.key === 'Escape') {
      this._geometryBeforeTranslate = null;
      this._isTranslatable = false;
      this.updateCursor(props);
    }
    super.handleKeyUp(event, props);
  }

  handleStartDragging(event: StartDraggingEvent, props: ModeProps<SimpleFeatureCollection>) {
    // A touch gesture may have no hover, and the first pan sample can be off the feature.
    if (event.pointerDownPicks) {
      this._isTranslatable = this.isSelectionPicked(event.pointerDownPicks, props);
    }
    if (!this._isTranslatable) {
      // A previous drag may have lost its release before the selection changed.
      this._geometryBeforeTranslate = null;
      return;
    }

    event.cancelPan();
    this._geometryBeforeTranslate = this.getSelectedFeaturesAsFeatureCollection(props);
  }

  handleStopDragging(event: StopDraggingEvent, props: ModeProps<SimpleFeatureCollection>) {
    if (this._geometryBeforeTranslate) {
      // Translate the geometry
      const editAction = this.getTranslateAction(
        event.pointerDownMapCoords,
        event.mapCoords,
        'translated',
        props
      );

      if (editAction) {
        props.onEdit(editAction);
      }

      this._geometryBeforeTranslate = null;
    }
  }

  updateCursor(props: ModeProps<SimpleFeatureCollection>) {
    if (this._isTranslatable) {
      props.onUpdateCursor('move');
    } else {
      props.onUpdateCursor(null);
    }
  }

  // eslint-disable-next-line max-statements
  getTranslateAction(
    startDragPoint: Position,
    currentPoint: Position,
    editType: string,
    props: ModeProps<SimpleFeatureCollection>
  ): GeoJsonEditAction | null | undefined {
    if (!this._geometryBeforeTranslate) {
      return null;
    }

    let updatedData = new ImmutableFeatureCollection(props.data);
    const selectedIndexes = props.selectedIndexes;

    const {viewport: viewportDesc, screenSpace} = props.modeConfig || {};

    // move features without adapting to mercator projection
    if (viewportDesc && screenSpace) {
      const viewport = toWebMercatorViewport(viewportDesc);

      // 2D positions move on the camera target's plane, where the pointer's map coordinates lie.
      const from = projectOnTargetPlane(viewport, startDragPoint);
      const to = projectOnTargetPlane(viewport, currentPoint);
      const dx = to[0] - from[0];
      const dy = to[1] - from[1];

      for (let i = 0; i < selectedIndexes.length; i++) {
        const selectedIndex = selectedIndexes[i];
        const feature = this._geometryBeforeTranslate.features[i];

        let coordinates = feature.geometry.coordinates;
        if (coordinates) {
          coordinates = mapCoords(coordinates, coord => {
            const pixels = projectOnTargetPlane(viewport, coord);
            if (pixels) {
              pixels[0] += dx;
              pixels[1] += dy;
              return unprojectOnTargetPlane(viewport, pixels);
            }
            return null;
          });

          updatedData = updatedData.replaceGeometry(selectedIndex, {
            type: feature.geometry.type,
            coordinates
          } as SimpleGeometry);
        }
      }
    } else {
      const coordinateSystem = getEditModeCoordinateSystem(props.coordinateSystem);

      const distanceMoved = coordinateSystem.distance(startDragPoint, currentPoint);
      const direction = coordinateSystem.bearing(startDragPoint, currentPoint);

      const movedFeatures = this._geometryBeforeTranslate.features.map(feature =>
        translateFromCenter(clone(feature), distanceMoved, direction, coordinateSystem)
      );

      for (let i = 0; i < selectedIndexes.length; i++) {
        const selectedIndex = selectedIndexes[i];
        const movedFeature = movedFeatures[i];
        updatedData = updatedData.replaceGeometry(selectedIndex, movedFeature.geometry);
      }
    }

    return {
      updatedData: updatedData.getObject(),
      editType,
      editContext: {
        featureIndexes: selectedIndexes
      }
    };
  }

  /** Returns the snapping policy for this mode, or undefined to opt out. */
  getSnappingStrategy(): SnappingStrategy | undefined {
    return new SourceSnappingStrategy();
  }
}
