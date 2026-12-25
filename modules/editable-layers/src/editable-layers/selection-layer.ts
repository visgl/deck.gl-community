// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

/* eslint-env browser */

import type {
  CompositeLayerProps,
  DefaultProps,
  FilterContext,
  PickingInfo,
  UpdateParameters
} from '@deck.gl/core';
import type {Polygon} from 'geojson';
import {CompositeLayer} from '@deck.gl/core';
import {PolygonLayer} from '@deck.gl/layers';

import {EditableGeoJsonLayer} from './editable-geojson-layer';
import {DrawRectangleMode} from '../edit-modes/draw-rectangle-mode';
import {DrawPolygonMode} from '../edit-modes/draw-polygon-mode';
import {ViewMode} from '../edit-modes/view-mode';
import {projectOnTargetPlane} from '../utils/camera-target';

export const SELECTION_TYPE = {
  NONE: null,
  RECTANGLE: 'rectangle',
  POLYGON: 'polygon'
};

const MODE_MAP = {
  [SELECTION_TYPE.RECTANGLE]: DrawRectangleMode,
  [SELECTION_TYPE.POLYGON]: DrawPolygonMode
};

const MODE_CONFIG_MAP = {
  [SELECTION_TYPE.RECTANGLE]: {dragToDraw: true}
};

/** The shape drawn by a completed selection gesture. */
export type SelectionLayerSelection = {
  /** The selection type that drew the shape. */
  type: 'rectangle' | 'polygon';
  /** The drawn shape, in the map coordinates the gesture was drawn in. */
  geometry: Polygon;
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export interface SelectionLayerProps<_DataT> extends CompositeLayerProps {
  /** IDs of the pickable layers to select, including their sublayers. */
  layerIds: any[];
  /**
   * Receives deck.gl picking infos and the drawn shape after the selection gesture completes.
   * WebGPU delivers the result asynchronously. A newer selection supersedes a pending one.
   */
  onSelect: (info: {pickingInfos: any[]; selection: SelectionLayerSelection}) => any;
  /** Draw a rectangle or polygon; null disables selection. */
  selectionType: string | null;
  /**
   * Element receiving selection input when it differs from deck.gl's own input element.
   * For an overlaid MapLibreOverlay or MapboxOverlay, pass the base map's public getCanvas() result.
   */
  eventTarget?: HTMLElement | null;
  /**
   * Keep selection gestures from bubbling into the parent map.
   * Set to false when the application coordinates map interactions itself.
   * @default true
   */
  autoPreventMapInteractions?: boolean;
}

const defaultProps: DefaultProps<SelectionLayerProps<any>> = {
  selectionType: SELECTION_TYPE.RECTANGLE,
  eventTarget: {type: 'object', value: null, compare: 0},
  autoPreventMapInteractions: true,
  layerIds: [],
  onSelect: () => {}
};

const EMPTY_DATA = {
  type: 'FeatureCollection',
  features: []
};

const EMPTY_MASK = [];
const LAYER_ID_GEOJSON = 'selection-geojson';
const LAYER_ID_BLOCKER = 'selection-blocker';

function filterFeaturePicks(pickingInfos: any[]) {
  const seenObjects = new Set<unknown>();
  return pickingInfos.filter(info => {
    if (info.isGuide) return false;
    const object = info.object;
    if (object == null) return true;
    if (seenObjects.has(object)) return false;
    seenObjects.add(object);
    return true;
  });
}

const PASS_THROUGH_PROPS = [
  'eventTarget',
  'autoPreventMapInteractions',
  'lineWidthScale',
  'lineWidthMinPixels',
  'lineWidthMaxPixels',
  'lineWidthUnits',
  'lineJointRounded',
  'lineCapRounded',
  'lineMiterLimit',
  'pointRadiusScale',
  'pointRadiusMinPixels',
  'pointRadiusMaxPixels',
  'lineDashJustified',
  'getLineColor',
  'getFillColor',
  'getRadius',
  'getLineWidth',
  'getLineDashArray',
  'getTentativeLineDashArray',
  'getTentativeLineColor',
  'getTentativeFillColor',
  'getTentativeLineWidth'
];
/** Draws a selection gesture over pickable layers placed before this layer. */
export class SelectionLayer<DataT, ExtraPropsT> extends CompositeLayer<
  ExtraPropsT & Required<SelectionLayerProps<DataT>>
> {
  static layerName = 'SelectionLayer';
  static defaultProps = defaultProps;

  state: {
    selectionMask: number[][][][];
    isSelecting: boolean;
    pendingSelection?: SelectionLayerSelection;
  } = undefined!;

  updateState(params: UpdateParameters<this>) {
    super.updateState(params);
    const {props, oldProps} = params;
    if (
      this.state.pendingSelection &&
      (!props.visible ||
        props.selectionType !== oldProps.selectionType ||
        props.eventTarget !== oldProps.eventTarget ||
        props.layerIds.length !== oldProps.layerIds.length ||
        props.layerIds.some((id, i) => id !== oldProps.layerIds[i]))
    ) {
      this.state.pendingSelection = undefined;
    }
  }

  _selectRectangleObjects(coordinates: any) {
    // The corners are pointer map coordinates, so they project back from the camera target's plane.
    const [x1, y1] = projectOnTargetPlane(this.context.viewport, coordinates[0][0]);
    const [x2, y2] = projectOnTargetPlane(this.context.viewport, coordinates[0][2]);
    return this._pickSelection(
      {type: 'rectangle', geometry: {type: 'Polygon', coordinates}},
      {
        x: Math.min(x1, x2),
        y: Math.min(y1, y2),
        width: Math.abs(x2 - x1),
        height: Math.abs(y2 - y1)
      }
    );
  }

  _selectPolygonObjects(coordinates: any) {
    const mousePoints = coordinates[0].map(c => projectOnTargetPlane(this.context.viewport, c));

    const allX = mousePoints.map(mousePoint => mousePoint[0]);
    const allY = mousePoints.map(mousePoint => mousePoint[1]);
    const x = Math.min(...allX);
    const y = Math.min(...allY);
    const maxX = Math.max(...allX);
    const maxY = Math.max(...allY);

    // The blocker must cover the entire picking rectangle, regardless of the
    // lasso's geographic size or shape. Unproject a padded screen-space rectangle
    // instead of using a fixed-distance buffer that leaves holes in wide lassos.
    // The blocker draws its 2D rings at sea level, so both rings unproject there
    // from screen pixels; the lasso's own coordinates lie on the camera target's plane.
    const outerRing = [
      [x - 1, y - 1],
      [maxX + 1, y - 1],
      [maxX + 1, maxY + 1],
      [x - 1, maxY + 1],
      [x - 1, y - 1]
    ].map(position => this.context.viewport.unproject(position));
    const innerRing = mousePoints.map(position => this.context.viewport.unproject(position));

    return this._pickSelection(
      {type: 'polygon', geometry: {type: 'Polygon', coordinates}},
      {x, y, width: maxX - x, height: maxY - y},
      [[outerRing, innerRing]]
    );
  }

  private _pickSelection(
    selection: SelectionLayerSelection,
    bounds: {x: number; y: number; width: number; height: number},
    selectionMask?: number[][][][]
  ) {
    const {deck, device, layerManager} = this.context;
    const {layerIds} = this.props;
    const options = {
      ...bounds,
      layerIds: selectionMask ? [`${this.id}-${LAYER_ID_BLOCKER}`, ...layerIds] : layerIds
    };
    let picks: PickingInfo[] | Promise<PickingInfo[]>;
    try {
      if (selectionMask) {
        this.setState({selectionMask, isSelecting: true});
        layerManager.updateLayers();
      }
      picks =
        device?.type === 'webgpu' ? deck.pickObjectsAsync(options) : deck.pickObjects(options);
    } finally {
      // Deck submits the picking pass before awaiting GPU readback. Hide the blocker
      // immediately so unrelated picks never see it while the result is in flight.
      if (selectionMask) {
        this.setState({isSelecting: false});
        layerManager.updateLayers();
      }
    }

    const deliver = (layer: this, infos: PickingInfo[]) => {
      layer.props.onSelect({
        pickingInfos: filterFeaturePicks(
          selectionMask ? infos.filter(info => info.layer?.id !== layer.id) : infos
        ),
        selection
      });
    };
    if (Array.isArray(picks)) {
      deliver(this, picks);
      return;
    }

    // The shared state follows same-id layer replacements. Only the latest gesture
    // can notify the current callback, and a finalized layer has no current owner.
    this.state.pendingSelection = selection;
    return picks
      .then(infos => {
        const layer = this.getCurrentLayer() as this | null;
        if (layer?.state.pendingSelection === selection) deliver(layer, infos);
      })
      .catch(error => {
        if (this.state.pendingSelection === selection) {
          this.getCurrentLayer()?.raiseError(error, 'Picking selection');
        }
      })
      .finally(() => {
        if (this.state.pendingSelection === selection) this.state.pendingSelection = undefined;
      });
  }

  /** Draws the selection mask only during the active GPU picking pass. */
  filterSubLayer({layer, isPicking}: FilterContext): boolean {
    if (layer.id === `${this.props.id}-${LAYER_ID_BLOCKER}`) {
      return isPicking && Boolean(this.state.isSelecting);
    }
    return true;
  }

  renderLayers() {
    const {selectionMask} = this.state;

    const mode = MODE_MAP[this.props.selectionType] || ViewMode;
    const modeConfig = MODE_CONFIG_MAP[this.props.selectionType];

    const inheritedProps = {};
    PASS_THROUGH_PROPS.forEach(p => {
      if (this.props[p] !== undefined) inheritedProps[p] = this.props[p];
    });

    const layers: any[] = [
      new EditableGeoJsonLayer(
        this.getSubLayerProps({
          id: LAYER_ID_GEOJSON,
          pickable: true,
          mode,
          modeConfig,
          selectedFeatureIndexes: [],
          data: EMPTY_DATA,
          onEdit: ({updatedData, editType}) => {
            if (editType === 'addFeature') {
              const {coordinates} = updatedData.features[0].geometry;

              if (this.props.selectionType === SELECTION_TYPE.RECTANGLE) {
                this._selectRectangleObjects(coordinates);
              } else if (this.props.selectionType === SELECTION_TYPE.POLYGON) {
                this._selectPolygonObjects(coordinates);
              }
            }
          },
          ...inheritedProps
        })
      )
    ];

    // Keep the hidden mask layer initialized between gestures so repeated
    // selections reuse its GPU model instead of compiling a new one each time.
    layers.push(
      new PolygonLayer(
        this.getSubLayerProps({
          id: LAYER_ID_BLOCKER,
          pickable: true,
          stroked: false,
          data: selectionMask || EMPTY_MASK,
          getPolygon: coordinates => coordinates,
          // Cover elevated and extruded targets too; the SelectionLayer must
          // follow its target layers in the deck layer list.
          parameters: {depthCompare: 'always', depthWriteEnabled: false}
        })
      )
    );

    return layers;
  }

  shouldUpdateState({changeFlags: {stateChanged, propsOrDataChanged}}: Record<string, any>) {
    return stateChanged || propsOrDataChanged;
  }
}
