// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import type {SnappingStrategy} from './snapping/snapping-strategy';

import {
  BasePointerEvent,
  ClickEvent,
  StartDraggingEvent,
  StopDraggingEvent,
  PointerMoveEvent,
  ModeProps,
  GuideFeatureCollection,
  TentativeFeature
} from './types';
import {Polygon, Feature, Position, SimpleFeatureCollection} from '../utils/geojson-types';
import {GeoJsonEditMode} from './geojson-edit-mode';
import {getPickedEditHandle} from './utils';
import {SnappableEditMode} from './snappable-edit-mode';
import {ClickSnappingStrategy} from './snapping/click-snapping-strategy';

export class TwoClickPolygonMode extends GeoJsonEditMode implements SnappableEditMode {
  handleClick(event: ClickEvent, props: ModeProps<SimpleFeatureCollection>) {
    if (props.modeConfig && props.modeConfig.dragToDraw) {
      // handled in drag handlers
      return;
    }

    if (this.getClickSequence().length >= 1 && !this.canFinishPolygon(props)) return;
    this.addClickSequence(event);

    this.checkAndFinishPolygon(props);
  }

  /** Owns every press with `dragToDraw`, otherwise presses on edit handles. */
  ownsPointerDown(event: BasePointerEvent, props: ModeProps<SimpleFeatureCollection>): boolean {
    return Boolean(props.modeConfig?.dragToDraw || getPickedEditHandle(event.picks));
  }

  handleStartDragging(event: StartDraggingEvent, props: ModeProps<SimpleFeatureCollection>): void {
    if (!props.modeConfig || !props.modeConfig.dragToDraw) {
      // handled in click handlers
      return;
    }

    // Anchor at pointer-down, before the pan recognizer's movement threshold.
    // Discard any unfinished drag so it cannot offset the next rectangle.
    this.resetClickSequence();
    this.addClickSequence({...event, mapCoords: event.pointerDownMapCoords || event.mapCoords});
    event.cancelPan();
  }

  handleStopDragging(event: StopDraggingEvent, props: ModeProps<SimpleFeatureCollection>): void {
    if (!props.modeConfig || !props.modeConfig.dragToDraw) {
      // handled in click handlers
      return;
    }
    this.addClickSequence(event);

    this.checkAndFinishPolygon(props);
  }

  checkAndFinishPolygon(props: ModeProps<SimpleFeatureCollection>) {
    const clickSequence = this.getClickSequence();
    const tentativeFeature = this.getTentativeGuide(props);

    if (
      clickSequence.length > 1 &&
      tentativeFeature &&
      tentativeFeature.geometry.type === 'Polygon'
    ) {
      const feature: Feature<Polygon> = {
        type: 'Feature',
        properties: Object.fromEntries(
          Object.entries(tentativeFeature.properties ?? {}).filter(([key]) => key !== 'guideType')
        ),
        geometry: {
          type: 'Polygon',
          coordinates: tentativeFeature.geometry.coordinates
        }
      };
      const editAction = this.getAddFeatureOrBooleanPolygonAction(feature, props);

      this.resetClickSequence();

      if (editAction) {
        props.onEdit(editAction);
      }
    }
  }

  getGuides(props: ModeProps<SimpleFeatureCollection>): GuideFeatureCollection {
    const {lastPointerMoveEvent, modeConfig} = props;
    // The second click or release can land beyond the last preview, or arrive without a move.
    const [corner1, corner2 = lastPointerMoveEvent?.mapCoords] = this.getClickSequence();

    const guides: GuideFeatureCollection = {
      type: 'FeatureCollection',
      features: []
    };

    if (!corner1 || !corner2) {
      // nothing to do yet
      return guides;
    }

    const polygon = this.getTwoClickPolygon(corner1, corner2, modeConfig);
    if (polygon) {
      guides.features.push({
        type: 'Feature',
        properties: {
          ...polygon.properties,
          guideType: 'tentative'
        },
        geometry: polygon.geometry
      });
    }

    return guides;
  }

  getTwoClickPolygon(
    coord1: Position,
    coord2: Position,
    modeConfig: any
  ): Feature<Polygon> | null | undefined {
    return null;
  }

  handlePointerMove(event: PointerMoveEvent, props: ModeProps<SimpleFeatureCollection>) {
    props.onUpdateCursor('cell');
    super.handlePointerMove(event, props);
  }

  createTentativeFeature(props: ModeProps<SimpleFeatureCollection>): TentativeFeature {
    const {lastPointerMoveEvent} = props;
    const clickSequence = this.getClickSequence();

    const lastCoords = lastPointerMoveEvent ? [lastPointerMoveEvent.mapCoords] : [];

    let tentativeFeature;
    if (clickSequence.length === 1) {
      tentativeFeature = this.getTwoClickPolygon(clickSequence[0], lastCoords[0], props.modeConfig);
    }

    return tentativeFeature;
  }

  /** Returns the snapping policy for this mode, or undefined to opt out. */
  getSnappingStrategy(): SnappingStrategy | undefined {
    return new ClickSnappingStrategy();
  }
}
