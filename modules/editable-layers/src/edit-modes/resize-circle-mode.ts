// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import type {SnappingStrategy} from './snapping/snapping-strategy';

import {nearestPointOnLine} from '@turf/nearest-point-on-line';
import {circle} from '@turf/circle';
import {distance} from '@turf/distance';
import {center as turfCenter} from '@turf/center';
import {
  findNearestPointOnGeometry,
  nearestPointOnProjectedLine,
  getPickedEditHandles,
  getPickedEditHandle,
  NearestPointType
} from './utils';
import {
  LineString,
  Point,
  Feature,
  Position,
  SimpleFeatureCollection
} from '../utils/geojson-types';
import {Viewport} from '../utils/types';
import {
  BasePointerEvent,
  ModeProps,
  PointerMoveEvent,
  StartDraggingEvent,
  StopDraggingEvent,
  DraggingEvent,
  EditHandleFeature,
  GuideFeatureCollection
} from './types';
import {GeoJsonEditMode} from './geojson-edit-mode';
import {ImmutableFeatureCollection} from './immutable-feature-collection';
import {SnappableEditMode} from './snappable-edit-mode';
import {DragSnappingStrategy} from './snapping/drag-snapping-strategy';

export class ResizeCircleMode extends GeoJsonEditMode implements SnappableEditMode {
  _selectedEditHandle: EditHandleFeature | null | undefined;
  _isResizing = false;
  private _lastResizePosition?: Position;

  getGuides(props: ModeProps<SimpleFeatureCollection>): GuideFeatureCollection {
    const handle = !this._isResizing && this._getCircleHandle(props.lastPointerMoveEvent, props);
    return {type: 'FeatureCollection', features: handle ? [handle] : []};
  }

  private _getCircleHandle(
    event: BasePointerEvent | undefined,
    props: ModeProps<SimpleFeatureCollection>
  ): EditHandleFeature | null {
    const pick = event?.picks.find(hit => !hit.isGuide);
    if (!pick || !event.mapCoords || props.selectedIndexes?.length !== 1) return null;
    const feature = this.getSelectedFeature(props);
    if (
      pick.index !== props.selectedIndexes[0] ||
      feature?.geometry.type !== 'Polygon' ||
      !feature.properties?.shape?.includes('Circle')
    ) {
      return null;
    }
    const {nearestPoint, positionIndexPrefix} = findNearestPointOnGeometry(
      feature,
      event.mapCoords,
      props.modeConfig?.viewport,
      props.coordinateSystem,
      this.getNearestPoint.bind(this)
    );
    if (!nearestPoint) return null;
    return {
      type: 'Feature',
      properties: {
        guideType: 'editHandle',
        editHandleType: 'intermediate',
        featureIndex: pick.index,
        positionIndexes: [...positionIndexPrefix, nearestPoint.properties.index + 1]
      },
      geometry: nearestPoint.geometry
    };
  }

  private _getPressedHandle(event: BasePointerEvent, props: ModeProps<SimpleFeatureCollection>) {
    const handle = getPickedEditHandle(event.picks);
    if (handle?.properties.editHandleType === 'intermediate') {
      return props.selectedIndexes?.length === 1 &&
        props.selectedIndexes[0] === handle.properties.featureIndex
        ? handle
        : null;
    }

    // The ring handle is normally created by hover. For a first touch, reproduce that
    // handle only when the press is close to the ring, leaving the interior free to pan.
    if (!props.projection) return null;
    const candidate = this._getCircleHandle(event, props);
    if (!candidate) return null;
    const [x, y] = props.projection.project(candidate.geometry.coordinates);
    const [px, py] = event.screenCoords;
    return Math.hypot(x - px, y - py) <= (props.pickingRadius ?? 0) ? candidate : null;
  }

  // turf.js does not support elevation for nearestPointOnLine
  getNearestPoint(
    line: Feature<LineString>,
    inPoint: Feature<Point>,
    viewport: Viewport | null | undefined
  ): NearestPointType {
    const {coordinates} = line.geometry;
    if (coordinates.some(coord => coord.length > 2)) {
      if (viewport) {
        // This line has elevation, we need to use alternative algorithm
        return nearestPointOnProjectedLine(line, inPoint, viewport);
      }
      // eslint-disable-next-line no-console,no-undef
      console.log(
        'Editing 3D point but modeConfig.viewport not provided. Falling back to 2D logic.'
      );
    }
    return nearestPointOnLine(line, inPoint);
  }

  private _getResizeAction(position: Position, props: ModeProps<SimpleFeatureCollection>) {
    if (!this._isResizing || !this._selectedEditHandle) return null;
    const {featureIndex} = this._selectedEditHandle.properties;
    const feature = this.getSelectedFeature(props);
    if (feature?.geometry.type !== 'Polygon' || props.selectedIndexes[0] !== featureIndex) {
      return null;
    }
    const center = turfCenter(feature).geometry.coordinates;
    const steps = feature.geometry.coordinates[0].length - 1;
    const radius = Math.max(distance(center, position), 0.001);
    const {geometry} = circle(center, radius, {steps});
    return {
      updatedData: new ImmutableFeatureCollection(props.data)
        .replaceGeometry(featureIndex, geometry)
        .getObject(),
      editType: 'unionGeometry',
      editContext: {featureIndexes: [featureIndex]}
    };
  }

  handleDragging(event: DraggingEvent, props: ModeProps<SimpleFeatureCollection>): void {
    const action = this._getResizeAction(event.mapCoords, props);
    if (action) {
      event.cancelPan();
      this._lastResizePosition = event.mapCoords;
      props.onEdit(action);
    }
  }

  handlePointerMove(event: PointerMoveEvent, props: ModeProps<SimpleFeatureCollection>): void {
    props.onUpdateCursor(this.getCursor(event));
  }

  /** Owns presses on the selected circle's ring, with or without a hover handle. */
  ownsPointerDown(event: BasePointerEvent, props?: ModeProps<SimpleFeatureCollection>): boolean {
    return Boolean(props ? this._getPressedHandle(event, props) : getPickedEditHandle(event.picks));
  }

  handleStartDragging(event: StartDraggingEvent, props: ModeProps<SimpleFeatureCollection>) {
    this._lastResizePosition = undefined;
    this._selectedEditHandle = this._getPressedHandle(
      {
        ...event,
        picks: event.pointerDownPicks ?? event.picks,
        mapCoords: event.pointerDownMapCoords,
        screenCoords: event.pointerDownScreenCoords
      },
      props
    );
    this._isResizing = Boolean(this._selectedEditHandle);
    if (this._isResizing) event.cancelPan();
  }

  private _resetDrag() {
    this._lastResizePosition = undefined;
    this._selectedEditHandle = null;
    this._isResizing = false;
  }

  handleStopDragging(event: StopDraggingEvent, props: ModeProps<SimpleFeatureCollection>) {
    // A short swipe can reach panend without a panmove. Do not repeat a delivered edit.
    const last = this._lastResizePosition;
    const action =
      last && last[0] === event.mapCoords[0] && last[1] === event.mapCoords[1]
        ? null
        : this._getResizeAction(event.mapCoords, props);
    this._resetDrag();
    if (action) props.onEdit(action);
  }

  handleKeyUp(event: KeyboardEvent, props: ModeProps<SimpleFeatureCollection>) {
    if (event.key === 'Escape') {
      this._resetDrag();
      props.onUpdateCursor(null);
    }
    super.handleKeyUp(event, props);
  }

  getCursor(event: PointerMoveEvent): string | null | undefined {
    const picks = (event && event.picks) || [];

    const handlesPicked = getPickedEditHandles(picks);
    if (handlesPicked.length) {
      return 'cell';
    }
    return null;
  }

  /** Returns the snapping policy for this mode, or undefined to opt out. */
  getSnappingStrategy(): SnappingStrategy | undefined {
    return new DragSnappingStrategy(() => this._selectedEditHandle);
  }
}
