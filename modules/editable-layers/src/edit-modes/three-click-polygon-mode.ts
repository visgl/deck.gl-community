// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import type {SnappingStrategy} from './snapping/snapping-strategy';

import {
  ClickEvent,
  PointerMoveEvent,
  ModeProps,
  GuideFeatureCollection,
  TentativeFeature
} from './types';
import {Position, Polygon, Feature, SimpleFeatureCollection} from '../utils/geojson-types';
import {GeoJsonEditMode} from './geojson-edit-mode';
import {SnappableEditMode} from './snappable-edit-mode';
import {ClickSnappingStrategy} from './snapping/click-snapping-strategy';

export class ThreeClickPolygonMode extends GeoJsonEditMode implements SnappableEditMode {
  handleClick(event: ClickEvent, props: ModeProps<SimpleFeatureCollection>) {
    if (this.getClickSequence().length >= 2 && !this.canFinishPolygon(props)) return;
    this.addClickSequence(event);

    const {modeConfig} = props;
    const clickSequence = this.getClickSequence();

    if (clickSequence.length > 2) {
      const {geometry, properties} = this.getThreeClickPolygon(
        clickSequence[0],
        clickSequence[1],
        clickSequence[2],
        modeConfig
      );

      const editAction = this.getAddFeatureOrBooleanPolygonAction(geometry, props, properties);
      this.resetClickSequence();

      if (editAction) {
        props.onEdit(editAction);
      }
    }
  }

  getGuides(props: ModeProps<SimpleFeatureCollection>): GuideFeatureCollection {
    const {lastPointerMoveEvent, modeConfig} = props;
    const clickSequence = this.getClickSequence();

    const guides: GuideFeatureCollection = {
      type: 'FeatureCollection',
      features: []
    };

    const coords = [
      ...clickSequence,
      ...(lastPointerMoveEvent ? [lastPointerMoveEvent.mapCoords] : [])
    ];

    if (coords.length === 2) {
      guides.features.push({
        type: 'Feature',
        properties: {
          guideType: 'tentative'
        },
        geometry: {
          type: 'LineString',
          coordinates: [coords[0], coords[1]]
        }
      });
    } else if (coords.length > 2) {
      const polygon = this.getThreeClickPolygon(coords[0], coords[1], coords[2], modeConfig);
      if (polygon) {
        guides.features.push({
          ...polygon,
          properties: {
            ...polygon.properties,
            guideType: 'tentative'
          }
        });
      }
    }

    return guides;
  }

  getThreeClickPolygon(
    coord1: Position,
    coord2: Position,
    coord3: Position,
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
    if (clickSequence.length === 2) {
      tentativeFeature = this.getThreeClickPolygon(
        clickSequence[0],
        clickSequence[1],
        lastCoords[0],
        props.modeConfig
      );
    }

    return tentativeFeature;
  }

  /** Returns the snapping policy for this mode, or undefined to opt out. */
  getSnappingStrategy(): SnappingStrategy | undefined {
    return new ClickSnappingStrategy();
  }
}
