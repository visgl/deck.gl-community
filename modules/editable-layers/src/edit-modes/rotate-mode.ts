// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {bbox} from '@turf/bbox';
import {centroid as turfCentroid} from '@turf/centroid';
import {bearing} from '@turf/bearing';
import {bboxPolygon} from '@turf/bbox-polygon';
import {distance} from '@turf/distance';
import {coordEach} from '@turf/meta';
import {getGeom} from '@turf/invariant';
import {point, featureCollection, lineString} from '@turf/helpers';
import {transformRotate} from '@turf/transform-rotate';
import {polygonToLine} from '@turf/polygon-to-line';
import {
  BasePointerEvent,
  PointerMoveEvent,
  StartDraggingEvent,
  StopDraggingEvent,
  DraggingEvent,
  ModeProps,
  EditHandleFeature,
  GuideFeatureCollection
} from './types';
import {getPickedEditHandle} from './utils';
import {FeatureCollection, Position, SimpleFeatureCollection} from '../utils/geojson-types';
import {GeoJsonEditMode, GeoJsonEditAction, getIntermediatePosition} from './geojson-edit-mode';
import {ImmutableFeatureCollection} from './immutable-feature-collection';

export class RotateMode extends GeoJsonEditMode {
  _selectedEditHandle: EditHandleFeature | null | undefined;
  _geometryBeingRotated: SimpleFeatureCollection | null | undefined;
  _isRotating = false;

  _isSinglePointGeometrySelected = (geometry: FeatureCollection | null | undefined): boolean => {
    const {features} = geometry || {};
    if (Array.isArray(features) && features.length === 1) {
      const {type}: {type: string} = getGeom(features[0]);
      return type === 'Point';
    }
    return false;
  };

  getIsRotating = () => this._isRotating;

  getGuides(props: ModeProps<SimpleFeatureCollection>): GuideFeatureCollection {
    const selectedGeometry =
      this._geometryBeingRotated || this.getSelectedFeaturesAsFeatureCollection(props);

    if (this._isSinglePointGeometrySelected(selectedGeometry)) {
      return {type: 'FeatureCollection', features: []};
    }

    if (this._isRotating) {
      // Display rotate pivot
      return featureCollection([turfCentroid(selectedGeometry)]) as GuideFeatureCollection;
    }

    const boundingBox = bboxPolygon(bbox(selectedGeometry));

    let previousCoord: Position | null = null;
    let topEdgeMidpointCoords: Position | null = null;
    let longestEdgeLength = 0;

    coordEach(boundingBox, (coord: any) => {
      if (previousCoord) {
        const edgeMidpoint = getIntermediatePosition(coord, previousCoord);
        if (!topEdgeMidpointCoords || edgeMidpoint[1] > topEdgeMidpointCoords[1]) {
          // Get the top edge midpoint of the enveloping box
          topEdgeMidpointCoords = edgeMidpoint;
        }
        // Get the length of the longest edge of the enveloping box
        const edgeDistance = distance(coord, previousCoord);
        longestEdgeLength = Math.max(longestEdgeLength, edgeDistance);
      }
      previousCoord = coord;
    });

    // Scale the length of the line between the rotate handler and the enveloping box
    // relative to the length of the longest edge of the enveloping box
    const rotateHandleCoords = topEdgeMidpointCoords && [
      topEdgeMidpointCoords[0],
      topEdgeMidpointCoords[1] + longestEdgeLength / 1000
    ];

    const lineFromEnvelopeToRotateHandle = lineString([topEdgeMidpointCoords, rotateHandleCoords]);
    const rotateHandle = point(rotateHandleCoords, {
      guideType: 'editHandle',
      editHandleType: 'rotate'
    });

    const outFeatures = [polygonToLine(boundingBox), rotateHandle, lineFromEnvelopeToRotateHandle];

    // @ts-expect-error turf type diff
    return featureCollection(outFeatures);
  }

  handleDragging(event: DraggingEvent, props: ModeProps<SimpleFeatureCollection>) {
    if (!this._isRotating) {
      return;
    }

    const rotateAction = this.getRotateAction(
      event.pointerDownMapCoords,
      event.mapCoords,
      'rotating',
      props
    );
    if (rotateAction) {
      props.onEdit(rotateAction);
    }

    event.cancelPan();
  }

  handlePointerMove(event: PointerMoveEvent, props: ModeProps<SimpleFeatureCollection>) {
    if (!this._isRotating) {
      this._selectedEditHandle = this._pickHandle(event.picks);
    }

    this.updateCursor(props);
  }

  private _pickHandle(picks: BasePointerEvent['picks']) {
    const handle = getPickedEditHandle(picks);
    return handle?.properties.editHandleType === 'rotate' ? handle : null;
  }

  private _resetDrag() {
    this._geometryBeingRotated = null;
    this._selectedEditHandle = null;
    this._isRotating = false;
  }

  handleKeyUp(event: KeyboardEvent, props: ModeProps<SimpleFeatureCollection>) {
    if (event.key === 'Escape') {
      this._resetDrag();
      props.onUpdateCursor(null);
    }
    super.handleKeyUp(event, props);
  }

  /** Owns presses on edit handles, which start its drags. */
  ownsPointerDown(event: BasePointerEvent): boolean {
    return Boolean(getPickedEditHandle(event.picks));
  }

  handleStartDragging(event: StartDraggingEvent, props: ModeProps<SimpleFeatureCollection>) {
    // A previous drag may have lost its release.
    this._resetDrag();
    // A touch press may have no prior hover, and the first pan can be off the handle.
    this._selectedEditHandle = this._pickHandle(event.pointerDownPicks ?? event.picks);
    if (this._selectedEditHandle) {
      event.cancelPan();
      this.updateCursor(props);
      this._isRotating = true;
      this._geometryBeingRotated = this.getSelectedFeaturesAsFeatureCollection(props);
    }
  }

  handleStopDragging(event: StopDraggingEvent, props: ModeProps<SimpleFeatureCollection>) {
    if (this._isRotating) {
      // Rotate the geometry
      const rotateAction = this.getRotateAction(
        event.pointerDownMapCoords,
        event.mapCoords,
        'rotated',
        props
      );

      if (rotateAction) {
        props.onEdit(rotateAction);
      }

      this._resetDrag();
    }
  }

  updateCursor(props: ModeProps<SimpleFeatureCollection>) {
    if (this._selectedEditHandle) {
      // TODO: look at doing SVG cursors to get a better "rotate" cursor
      props.onUpdateCursor('crosshair');
    } else {
      props.onUpdateCursor(null);
    }
  }

  getRotateAction(
    startDragPoint: Position,
    currentPoint: Position,
    editType: string,
    props: ModeProps<SimpleFeatureCollection>
  ): GeoJsonEditAction | null | undefined {
    if (!this._geometryBeingRotated) {
      return null;
    }
    const centroid = turfCentroid(this._geometryBeingRotated);
    const angle = getRotationAngle(centroid.geometry.coordinates, startDragPoint, currentPoint);
    const rotatedFeatures = transformRotate(this._geometryBeingRotated, angle, {
      pivot: centroid
    });

    let updatedData = new ImmutableFeatureCollection(props.data);

    const selectedIndexes = props.selectedIndexes;
    for (let i = 0; i < selectedIndexes.length; i++) {
      const selectedIndex = selectedIndexes[i];
      const movedFeature = rotatedFeatures.features[i];
      updatedData = updatedData.replaceGeometry(selectedIndex, movedFeature.geometry);
    }

    return {
      updatedData: updatedData.getObject(),
      editType,
      editContext: {
        featureIndexes: selectedIndexes
      }
    };
  }
}

function getRotationAngle(centroid: Position, startDragPoint: Position, currentPoint: Position) {
  const bearing1 = bearing(centroid, startDragPoint);
  const bearing2 = bearing(centroid, currentPoint);
  return bearing2 - bearing1;
}
