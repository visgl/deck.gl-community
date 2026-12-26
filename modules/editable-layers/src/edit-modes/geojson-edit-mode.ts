// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {featureCollection} from '@turf/helpers';
import {union} from '@turf/union';
import {difference} from '@turf/difference';
import {intersect} from '@turf/intersect';
import {rewind} from '@turf/rewind';

import {
  BasePointerEvent,
  EditAction,
  ClickEvent,
  PointerMoveEvent,
  StartDraggingEvent,
  StopDraggingEvent,
  DraggingEvent,
  Pick,
  Tooltip,
  ModeProps,
  GuideFeatureCollection,
  TentativeFeature
} from './types';
import {
  Feature,
  Polygon,
  SimpleGeometry,
  Position,
  SimpleFeatureCollection,
  SimpleFeature,
  MultiPolygon
} from '../utils/geojson-types';
import {getPickedEditHandles, getNonGuidePicks} from './utils';
import {EditMode} from './edit-mode';
import {ImmutableFeatureCollection} from './immutable-feature-collection';

export type GeoJsonEditAction = EditAction<SimpleFeatureCollection>;

const DEFAULT_GUIDES: GuideFeatureCollection = {
  type: 'FeatureCollection',
  features: []
};
const DEFAULT_TOOLTIPS: Tooltip[] = [];
const DRAG_HANDLERS = ['handleStartDragging', 'handleDragging', 'handleStopDragging'];

/**
 * An edit mode for GeoJSON features with simple geometries and typed editing guides.
 * GeometryCollection is not supported; use SimpleFeatureCollection for editable data.
 */
export type GeoJsonEditModeType = EditMode<SimpleFeatureCollection, GuideFeatureCollection>;

/** A zero-argument constructor for a GeoJSON edit mode. */
export interface GeoJsonEditModeConstructor {
  new (): GeoJsonEditModeType;
}

/**
 * Returns whether `mode` uses a primary press. Modes without `ownsPointerDown`, and subclasses that
 * override a drag handler without redeclaring it, own every press as they did before the hook.
 */
export function isPointerDownOwned(
  mode: GeoJsonEditModeType,
  getEvent: () => BasePointerEvent | null,
  props: ModeProps<SimpleFeatureCollection>
): boolean {
  for (let proto: object | null = mode; proto; proto = Object.getPrototypeOf(proto)) {
    const level: object = proto;
    if (Object.hasOwn(level, 'ownsPointerDown')) {
      const event = getEvent();
      return Boolean(event && mode.ownsPointerDown?.(event, props));
    }
    if (DRAG_HANDLERS.some(name => Object.hasOwn(level, name))) return true;
  }
  return true;
}

/** Base class for custom modes that edit SimpleFeatureCollection data. */
export class GeoJsonEditMode implements EditMode<SimpleFeatureCollection, GuideFeatureCollection> {
  _clickSequence: Position[] = [];

  getGuides(_props: ModeProps<SimpleFeatureCollection>): GuideFeatureCollection {
    return DEFAULT_GUIDES;
  }

  getTooltips(_props: ModeProps<SimpleFeatureCollection>): Tooltip[] {
    return DEFAULT_TOOLTIPS;
  }

  getSelectedFeature(props: ModeProps<SimpleFeatureCollection>): SimpleFeature | null | undefined {
    if (props.selectedIndexes.length === 1) {
      return props.data.features[props.selectedIndexes[0]];
    }
    return null;
  }

  getSelectedGeometry(
    props: ModeProps<SimpleFeatureCollection>
  ): SimpleGeometry | null | undefined {
    const feature = this.getSelectedFeature(props);
    if (feature) {
      return feature.geometry;
    }
    return null;
  }

  getSelectedFeaturesAsFeatureCollection(
    props: ModeProps<SimpleFeatureCollection>
  ): SimpleFeatureCollection {
    const {features} = props.data;
    const selectedFeatures = props.selectedIndexes.map(selectedIndex => features[selectedIndex]);
    return {
      type: 'FeatureCollection',
      features: selectedFeatures
    };
  }

  getClickSequence(): Position[] {
    return this._clickSequence;
  }

  addClickSequence({mapCoords}: ClickEvent): void {
    this._clickSequence.push(mapCoords);
  }

  resetClickSequence(): void {
    this._clickSequence = [];
  }

  getTentativeGuide(
    props: ModeProps<SimpleFeatureCollection>
  ): TentativeFeature | null | undefined {
    const guides = this.getGuides(props);
    return guides.features.find(
      f => f.properties && f.properties.guideType === 'tentative'
    ) as TentativeFeature;
  }

  isSelectionPicked(picks: Pick[], props: ModeProps<SimpleFeatureCollection>): boolean {
    if (!picks.length) return false;
    const pickedFeatures = getNonGuidePicks(picks).map(({index}) => index);
    const pickedHandles = getPickedEditHandles(picks).map(
      ({properties}) => properties.featureIndex
    );
    const pickedIndexes = new Set([...pickedFeatures, ...pickedHandles]);
    return props.selectedIndexes.some(index => pickedIndexes.has(index));
  }

  rewindPolygon(feature: SimpleFeature): SimpleFeature {
    const {geometry} = feature;

    const isPolygonal = geometry.type === 'Polygon' || geometry.type === 'MultiPolygon';
    if (isPolygonal) {
      return rewind(feature) as SimpleFeature;
    }

    return feature;
  }

  getAddFeatureAction(
    featureOrGeometry: SimpleGeometry | Feature,
    features: SimpleFeatureCollection,
    featureProperties?: {}
  ): GeoJsonEditAction {
    // Unsure why flow can't deal with Geometry type, but there I fixed it
    const featureOrGeometryAsAny: any = featureOrGeometry;
    featureProperties = featureProperties || {};

    const feature: any =
      featureOrGeometryAsAny.type === 'Feature'
        ? featureOrGeometryAsAny
        : {
            type: 'Feature',
            properties: featureProperties,
            geometry: featureOrGeometryAsAny
          };

    const rewindFeature = this.rewindPolygon(feature);
    const updatedData = new ImmutableFeatureCollection(features)
      .addFeature(rewindFeature)
      .getObject();

    return {
      updatedData,
      editType: 'addFeature',
      editContext: {
        featureIndexes: [updatedData.features.length - 1]
      }
    };
  }

  getAddManyFeaturesAction(
    {features: featuresToAdd}: SimpleFeatureCollection,
    features: SimpleFeatureCollection
  ): GeoJsonEditAction {
    let updatedData = new ImmutableFeatureCollection(features);
    const initialIndex = updatedData.getObject().features.length;
    const updatedIndexes: number[] = [];
    for (const feature of featuresToAdd) {
      const {properties, geometry} = feature;
      const geometryAsAny: any = geometry;
      updatedData = updatedData.addFeature({
        type: 'Feature',
        properties,
        geometry: geometryAsAny
      });
      updatedIndexes.push(initialIndex + updatedIndexes.length);
    }

    return {
      updatedData: updatedData.getObject(),
      editType: 'addFeature',
      editContext: {
        featureIndexes: updatedIndexes
      }
    };
  }

  /** A draft can collect vertices without a selection. Only its completion needs a target. */
  protected canFinishPolygon(props: ModeProps<SimpleFeatureCollection>): boolean {
    if (!props.modeConfig?.booleanOperation) return true;
    const type = this.getSelectedGeometry(props)?.type;
    return type === 'Polygon' || type === 'MultiPolygon';
  }

  // eslint-disable-next-line complexity
  getAddFeatureOrBooleanPolygonAction(
    featureOrGeometry: Polygon | Feature,
    props: ModeProps<SimpleFeatureCollection>,
    featureProperties?: {}
  ): GeoJsonEditAction | null | undefined {
    const featureOrGeometryAsAny: any = featureOrGeometry;
    featureProperties = featureProperties || {};

    const selectedFeature = this.getSelectedFeature(props);
    const {modeConfig} = props;
    if (modeConfig && modeConfig.booleanOperation) {
      if (
        !selectedFeature ||
        (selectedFeature.geometry.type !== 'Polygon' &&
          selectedFeature.geometry.type !== 'MultiPolygon')
      ) {
        // eslint-disable-next-line no-console,no-undef
        console.warn(
          'booleanOperation only supported for single Polygon or MultiPolygon selection'
        );
        return null;
      }

      const feature =
        featureOrGeometryAsAny.type === 'Feature'
          ? featureOrGeometryAsAny
          : {
              type: 'Feature',
              geometry: featureOrGeometryAsAny
            };

      let updatedGeometry: Feature<Polygon | MultiPolygon> | null;
      if (modeConfig.booleanOperation === 'union') {
        updatedGeometry = union(featureCollection([selectedFeature, feature]));
      } else if (modeConfig.booleanOperation === 'difference') {
        updatedGeometry = difference(featureCollection([selectedFeature, feature]));
      } else if (modeConfig.booleanOperation === 'intersection') {
        updatedGeometry = intersect(featureCollection([selectedFeature, feature]));
      } else {
        // eslint-disable-next-line no-console,no-undef
        console.warn(`Invalid booleanOperation ${modeConfig.booleanOperation}`);
        return null;
      }

      if (!updatedGeometry) {
        // eslint-disable-next-line no-console,no-undef
        console.warn('Canceling edit. Boolean operation erased entire polygon.');
        return null;
      }

      const featureIndex = props.selectedIndexes[0];

      const updatedData = new ImmutableFeatureCollection(props.data)
        .replaceGeometry(featureIndex, updatedGeometry.geometry)
        .getObject();

      const editAction: GeoJsonEditAction = {
        updatedData,
        editType: 'unionGeometry',
        editContext: {
          featureIndexes: [featureIndex]
        }
      };

      return editAction;
    }
    return this.getAddFeatureAction(featureOrGeometry, props.data, featureProperties);
  }

  createTentativeFeature(_props: ModeProps<SimpleFeatureCollection>): TentativeFeature | null {
    return null;
  }

  handleClick(_event: ClickEvent, _props: ModeProps<SimpleFeatureCollection>): void {}
  handleDoubleClick(_event: ClickEvent, _props: ModeProps<SimpleFeatureCollection>): void {}

  handlePointerMove(_event: PointerMoveEvent, props: ModeProps<SimpleFeatureCollection>): void {
    const tentativeFeature = this.createTentativeFeature(props);
    if (tentativeFeature) {
      props.onEdit({
        updatedData: props.data,
        editType: 'updateTentativeFeature',
        editContext: {
          feature: tentativeFeature
        }
      });
    }
  }
  /** Owns presses on this mode's edit handles. */
  ownsPointerDown(event: BasePointerEvent, _props: ModeProps<SimpleFeatureCollection>): boolean {
    return getPickedEditHandles(event.picks).length > 0;
  }

  handleStartDragging(
    _event: StartDraggingEvent,
    _props: ModeProps<SimpleFeatureCollection>
  ): void {}
  handleStopDragging(_event: StopDraggingEvent, _props: ModeProps<SimpleFeatureCollection>): void {}
  handleDragging(_event: DraggingEvent, _props: ModeProps<SimpleFeatureCollection>): void {}

  handleKeyUp(event: KeyboardEvent, props: ModeProps<SimpleFeatureCollection>): void {
    if (event.key === 'Escape') {
      this.resetClickSequence();
      props.onEdit({
        // Because the new drawing feature is dropped, so the data will keep as the same.
        updatedData: props.data,
        editType: 'cancelFeature',
        editContext: {}
      });
    }
  }
}

export function getIntermediatePosition(position1: Position, position2: Position): Position {
  const intermediatePosition: Position = [
    (position1[0] + position2[0]) / 2.0,
    (position1[1] + position2[1]) / 2.0
  ];

  return intermediatePosition;
}
