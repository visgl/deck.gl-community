// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

/* eslint-env browser */

import type {UpdateParameters, DefaultProps} from '@deck.gl/core';
import type {MjolnirGestureEvent} from 'mjolnir.js';
import {GeoJsonLayer, ScatterplotLayer, IconLayer, TextLayer} from '@deck.gl/layers';
import {
  EditAction,
  ScreenCoordinates,
  Pick,
  ClickEvent,
  StartDraggingEvent,
  StopDraggingEvent,
  DraggingEvent,
  PointerMoveEvent,
  DoubleClickEvent,
  ModeProps,
  GuideFeatureCollection
} from '../edit-modes/types';
import {fromDeckCoordinateSystem} from '../edit-modes/coordinate-system';
import {createLayerProjection} from '../utils/layer-projection';
import {unprojectOnTargetPlane} from '../utils/camera-target';
import {isNearGeometry} from './press-hit-test';

import {ViewMode} from '../edit-modes/view-mode';
import {TranslateMode} from '../edit-modes/translate-mode';
import {getExistingGuides, ModifyMode} from '../edit-modes/modify-mode';
import {ScaleMode} from '../edit-modes/scale-mode';
import {RotateMode} from '../edit-modes/rotate-mode';
import {ResizeCircleMode} from '../edit-modes/resize-circle-mode';
import {DuplicateMode} from '../edit-modes/duplicate-mode';
import {SplitPolygonMode} from '../edit-modes/split-polygon-mode';
import {ExtrudeMode} from '../edit-modes/extrude-mode';
import {ElevationMode} from '../edit-modes/elevation-mode';
import {DrawPointMode} from '../edit-modes/draw-point-mode';
import {DrawLineStringMode} from '../edit-modes/draw-line-string-mode';
import {DrawPolygonMode} from '../edit-modes/draw-polygon-mode';
import {DrawRectangleMode} from '../edit-modes/draw-rectangle-mode';
import {DrawSquareMode} from '../edit-modes/draw-square-mode';
import {DrawRectangleFromCenterMode} from '../edit-modes/draw-rectangle-from-center-mode';
import {DrawSquareFromCenterMode} from '../edit-modes/draw-square-from-center-mode';
import {DrawCircleFromCenterMode} from '../edit-modes/draw-circle-from-center-mode';
import {DrawCircleByDiameterMode} from '../edit-modes/draw-circle-by-diameter-mode';
import {DrawEllipseByBoundingBoxMode} from '../edit-modes/draw-ellipse-by-bounding-box-mode';
import {DrawRectangleUsingThreePointsMode} from '../edit-modes/draw-rectangle-using-three-points-mode';
import {DrawEllipseUsingThreePointsMode} from '../edit-modes/draw-ellipse-using-three-points-mode';
import {Draw90DegreePolygonMode} from '../edit-modes/draw-90degree-polygon-mode';
import {DrawPolygonByDraggingMode} from '../edit-modes/draw-polygon-by-dragging-mode';
import {SnappableMode} from '../edit-modes/snappable-mode';
import {TransformMode} from '../edit-modes/transform-mode';
import {DeleteMode} from '../edit-modes/delete-mode';
import {GeoJsonEditModeType, isPointerDownOwned} from '../edit-modes/geojson-edit-mode';

import {Color} from '../utils/types';
import {PROJECTED_PIXEL_SIZE_MULTIPLIER} from '../constants';

import {EditableLayer, EditableLayerProps} from './editable-layer';
import {EditablePathLayer} from './editable-path-layer';
import {Feature, FeatureCollection, SimpleFeatureCollection} from '../utils/geojson-types';

const DEFAULT_LINE_COLOR: Color = [0x0, 0x0, 0x0, 0x99];
const DEFAULT_FILL_COLOR: Color = [0x0, 0x0, 0x0, 0x90];
const DEFAULT_SELECTED_LINE_COLOR: Color = [0x0, 0x0, 0x0, 0xff];
const DEFAULT_SELECTED_FILL_COLOR: Color = [0x0, 0x0, 0x90, 0x90];
const DEFAULT_TENTATIVE_LINE_COLOR: Color = [0x90, 0x90, 0x90, 0xff];
const DEFAULT_TENTATIVE_FILL_COLOR: Color = [0x90, 0x90, 0x90, 0x90];
const DEFAULT_EDITING_EXISTING_POINT_COLOR: Color = [0xc0, 0x0, 0x0, 0xff];
const DEFAULT_EDITING_INTERMEDIATE_POINT_COLOR: Color = [0x0, 0x0, 0x0, 0x80];
const DEFAULT_EDITING_SNAP_POINT_COLOR: Color = [0x7c, 0x00, 0xc0, 0xff];
const DEFAULT_EDITING_POINT_OUTLINE_COLOR: Color = [0xff, 0xff, 0xff, 0xff];
const DEFAULT_EDITING_EXISTING_POINT_RADIUS = 5;
const DEFAULT_EDITING_INTERMEDIATE_POINT_RADIUS = 3;
const DEFAULT_EDITING_SNAP_POINT_RADIUS = 7;
const DEFAULT_TOOLTIP_FONT_SIZE = 32 * PROJECTED_PIXEL_SIZE_MULTIPLIER;

const DEFAULT_EDIT_MODE = DrawPolygonMode;
const PRIMARY_BUTTON = 0;

function isPrimaryButtonEvent(event: {sourceEvent: any}): boolean {
  const {button, buttons, which} = event.sourceEvent || {};
  return (
    (button === undefined || button === PRIMARY_BUTTON || button === -1) &&
    (buttons === undefined || buttons === 0 || buttons === 1) &&
    (which === undefined || which === 0 || which === 1)
  );
}

function guideAccessor(accessor) {
  if (!accessor || typeof accessor !== 'function') {
    return accessor;
  }
  return guideMaybeWrapped => accessor(unwrapGuide(guideMaybeWrapped));
}

// The object handed to us from deck.gl is different depending on the version of deck.gl used, unwrap as necessary
function unwrapGuide(guideMaybeWrapped) {
  if (guideMaybeWrapped.__source) {
    return guideMaybeWrapped.__source.object;
  } else if (guideMaybeWrapped.sourceFeature) {
    return guideMaybeWrapped.sourceFeature.feature;
  }
  // It is not wrapped, return as is
  return guideMaybeWrapped;
}

function createEscapeEvent(): KeyboardEvent {
  // Some edit modes call stopPropagation. Node has Event but no KeyboardEvent.
  return typeof KeyboardEvent === 'undefined'
    ? (Object.assign(new Event('keyup'), {key: 'Escape'}) as KeyboardEvent)
    : new KeyboardEvent('keyup', {key: 'Escape'});
}

function getEditHandleColor(handle) {
  switch (handle.properties.editHandleType) {
    case 'existing':
      return DEFAULT_EDITING_EXISTING_POINT_COLOR;
    case 'snap-source':
      return DEFAULT_EDITING_SNAP_POINT_COLOR;
    case 'intermediate':
    default:
      return DEFAULT_EDITING_INTERMEDIATE_POINT_COLOR;
  }
}

function getEditHandleOutlineColor(handle) {
  return DEFAULT_EDITING_POINT_OUTLINE_COLOR;
}

function getHandleNumber(handle: Feature, accessor: number | ((handle: Feature) => number)) {
  return typeof accessor === 'function' ? accessor(handle) : accessor;
}

function getEditHandleRadius(handle) {
  switch (handle.properties.editHandleType) {
    case 'existing':
      return DEFAULT_EDITING_EXISTING_POINT_RADIUS;
    case 'snap':
      return DEFAULT_EDITING_SNAP_POINT_RADIUS;
    case 'intermediate':
    default:
      return DEFAULT_EDITING_INTERMEDIATE_POINT_RADIUS;
  }
}

/** Options for editing a GeoJSON feature collection on WebGL or WebGPU. */
export type EditableGeoJsonLayerProps<DataT = any> = EditableLayerProps & {
  data: DataT;
  mode?: any;
  /** Mode settings. WebGPU uses the settings in effect when each input arrived. */
  modeConfig?: any;
  /** Selected features in index order. Equal index sequences reuse the selection. */
  selectedFeatureIndexes?: number[];
  /** Reports proposed edits. On WebGPU, pointer edits arrive after asynchronous picking. */
  onEdit?: (editAction: EditAction<DataT>) => void;

  pickable?: boolean;
  /** Search radius around the pointer in CSS pixels. Defaults to 10. */
  pickingRadius?: number;
  /** WebGL hit depth. Above one, WebGPU queries point guides and data separately. Defaults to 5. */
  pickingDepth?: number;
  fp64?: boolean;
  filled?: boolean;
  stroked?: boolean;
  lineWidthScale?: number;
  lineWidthMinPixels?: number;
  lineWidthMaxPixels?: number;
  /** Extra width in pixels on each side of a polygon stroke during picking only. */
  pickingLineWidthExtraPixels?: number;
  lineWidthUnits?: string;
  lineJointRounded?: boolean;
  lineCapRounded?: boolean;
  lineMiterLimit?: number;
  pointRadiusScale?: number;
  pointRadiusMinPixels?: number;
  pointRadiusMaxPixels?: number;

  getLineColor?: Color | ((feature, isSelected, mode) => Color);
  getFillColor?: Color | ((feature, isSelected, mode) => Color);
  getRadius?: number | ((feature, isSelected, mode) => number);
  getLineWidth?: number | ((feature, isSelected, mode) => number);

  getTentativeLineColor?: Color | ((feature, isSelected, mode) => Color);
  getTentativeFillColor?: Color | ((feature, isSelected, mode) => Color);
  getTentativeLineWidth?: number | ((f) => number);

  editHandleType?: string;

  editHandlePointRadiusScale?: number;
  editHandlePointOutline?: boolean;
  editHandlePointStrokeWidth?: number;
  editHandlePointRadiusUnits?: string;
  editHandlePointRadiusMinPixels?: number;
  editHandlePointRadiusMaxPixels?: number;
  getEditHandlePointColor?: Color | ((handle) => Color);
  getEditHandlePointOutlineColor?: Color | ((handle) => Color);
  getEditHandlePointRadius?: number | ((handle) => number);

  // icon handles
  editHandleIconAtlas?: any;
  editHandleIconMapping?: any;
  editHandleIconSizeScale?: number;
  editHandleIconSizeUnits?: string;
  getEditHandleIcon?: (handle) => string;
  getEditHandleIconSize?: number;
  getEditHandleIconColor?: Color | ((handle) => Color);
  getEditHandleIconAngle?: number | ((handle) => number);

  // misc
  billboard?: boolean;
};

const defaultProps: DefaultProps<EditableGeoJsonLayerProps<any>> = {
  mode: DEFAULT_EDIT_MODE,
  selectedFeatureIndexes: {type: 'array', value: [], compare: true},

  // Edit and interaction events
  onEdit: () => {},

  pickable: true,
  pickingRadius: 10,
  pickingDepth: 5,
  fp64: false,
  filled: true,
  stroked: true,
  lineWidthScale: PROJECTED_PIXEL_SIZE_MULTIPLIER,
  lineWidthMinPixels: 1,
  lineWidthMaxPixels: Number.MAX_SAFE_INTEGER,
  pickingLineWidthExtraPixels: 0,
  lineWidthUnits: 'pixels',
  lineJointRounded: false,
  lineCapRounded: false,
  lineMiterLimit: 4,
  pointRadiusScale: 1,
  pointRadiusMinPixels: 2,
  pointRadiusMaxPixels: Number.MAX_SAFE_INTEGER,
  getLineColor: (feature, isSelected, mode) =>
    isSelected ? DEFAULT_SELECTED_LINE_COLOR : DEFAULT_LINE_COLOR,
  getFillColor: (feature, isSelected, mode) =>
    isSelected ? DEFAULT_SELECTED_FILL_COLOR : DEFAULT_FILL_COLOR,
  getRadius: f =>
    (f && f.properties && f.properties.radius) || (f && f.properties && f.properties.size) || 1,
  getLineWidth: f => (f && f.properties && f.properties.lineWidth) || 3,

  // Tentative feature rendering
  getTentativeLineColor: _f => DEFAULT_TENTATIVE_LINE_COLOR,
  getTentativeFillColor: _f => DEFAULT_TENTATIVE_FILL_COLOR,
  getTentativeLineWidth: f => (f && f.properties && f.properties.lineWidth) || 3,

  editHandleType: 'point',

  // point handles
  editHandlePointRadiusScale: 1,
  editHandlePointOutline: true,
  editHandlePointStrokeWidth: 2,
  editHandlePointRadiusUnits: 'pixels',
  editHandlePointRadiusMinPixels: 4,
  editHandlePointRadiusMaxPixels: 8,
  getEditHandlePointColor: getEditHandleColor,
  getEditHandlePointOutlineColor: getEditHandleOutlineColor,
  getEditHandlePointRadius: getEditHandleRadius,

  // icon handles
  editHandleIconAtlas: null,
  editHandleIconMapping: null,
  editHandleIconSizeScale: 1,
  editHandleIconSizeUnits: 'pixels',
  getEditHandleIcon: handle => handle.properties.editHandleType,
  getEditHandleIconSize: 10,
  getEditHandleIconColor: getEditHandleColor,
  getEditHandleIconAngle: 0,

  // misc
  billboard: true
};

// Mapping of mode name to mode class (for legacy purposes)
const modeNameMapping = {
  view: ViewMode,

  // Alter modes
  modify: ModifyMode,
  translate: new SnappableMode(new TranslateMode()),

  transform: TransformMode,
  scale: ScaleMode,
  rotate: RotateMode,
  duplicate: DuplicateMode,
  split: SplitPolygonMode,
  extrude: ExtrudeMode,
  elevation: ElevationMode,
  delete: DeleteMode,

  // Draw modes
  drawPoint: DrawPointMode,
  drawLineString: DrawLineStringMode,
  drawPolygon: DrawPolygonMode,
  drawRectangle: DrawRectangleMode,
  drawSquare: DrawSquareMode,
  drawRectangleFromCenter: DrawRectangleFromCenterMode,
  drawSquareFromCenter: DrawSquareFromCenterMode,
  drawCircleFromCenter: DrawCircleFromCenterMode,
  drawCircleByBoundingBox: DrawCircleByDiameterMode,
  drawEllipseByBoundingBox: DrawEllipseByBoundingBoxMode,
  drawRectangleUsing3Points: DrawRectangleUsingThreePointsMode,
  drawEllipseUsing3Points: DrawEllipseUsingThreePointsMode,
  draw90DegreePolygon: Draw90DegreePolygonMode,
  drawPolygonByDragging: DrawPolygonByDraggingMode
};

/** Edits a SimpleFeatureCollection; GeometryCollection geometries are not supported. */
export class EditableGeoJsonLayer extends EditableLayer<
  SimpleFeatureCollection,
  EditableGeoJsonLayerProps<SimpleFeatureCollection>
> {
  static layerName = 'EditableGeoJsonLayer';
  static defaultProps = defaultProps;

  state: EditableLayer['state'] & {
    // deck.gl transfers layer state when replacing an instance during a gesture.
    isDraggingWithPrimaryButton: boolean;
    cursor?: 'grabbing' | 'grab' | null;
    // Allow a controlled component to apply any pending edit from this gesture.
    dragEdits?: WeakSet<object>;
    mode: GeoJsonEditModeType;
    lastPointerMoveEvent: PointerMoveEvent;
    tentativeFeature?: Feature;
    editHandles: any[];
    selectedFeatures: Feature[];
    selectedFeatureSet: Set<Feature>;
    selectionData?: SimpleFeatureCollection;
    selectedFeatureIndexes: number[];
    existingGuides?: GuideFeatureCollection;
  } = undefined!;

  renderLayers() {
    const {mode, updateTriggers, getLineColor, getFillColor, getRadius, getLineWidth} = this.props;
    const selection = this.state?.selectedFeatureIndexes ?? this.props.selectedFeatureIndexes;
    const subLayerProps = this.getSubLayerProps({
      id: 'geojson',

      // Proxy most GeoJsonLayer props as-is
      data: this.props.data,
      fp64: this.props.fp64,
      filled: this.props.filled,
      stroked: this.props.stroked,
      lineWidthScale: this.props.lineWidthScale,
      lineWidthMinPixels: this.props.lineWidthMinPixels,
      lineWidthMaxPixels: this.props.lineWidthMaxPixels,
      lineWidthUnits: this.props.lineWidthUnits,
      lineJointRounded: this.props.lineJointRounded,
      lineCapRounded: this.props.lineCapRounded,
      lineMiterLimit: this.props.lineMiterLimit,
      pointRadiusScale: this.props.pointRadiusScale,
      pointRadiusMinPixels: this.props.pointRadiusMinPixels,
      pointRadiusMaxPixels: this.props.pointRadiusMaxPixels,
      getLineColor: this.selectionAwareAccessor(getLineColor),
      getFillColor: this.selectionAwareAccessor(getFillColor),
      getPointRadius: this.selectionAwareAccessor(getRadius),
      getLineWidth: this.selectionAwareAccessor(getLineWidth),

      // Selection affects styles only. A path-wide trigger also invalidates tessellation.
      _subLayerProps: {
        linestrings: {billboard: this.props.billboard},
        'polygons-stroke': {
          billboard: this.props.billboard,
          pickingLineWidthExtraPixels: this.props.pickingLineWidthExtraPixels,
          type: EditablePathLayer
        }
      },

      updateTriggers: {
        getLineColor: [getLineColor, selection, mode].concat(updateTriggers.getLineColor),
        getFillColor: [getFillColor, selection, mode].concat(updateTriggers.getFillColor),
        getPointRadius: [getRadius, selection, mode, updateTriggers.getPointRadius].concat(
          updateTriggers.getRadius
        ),
        getLineWidth: [getLineWidth, selection, mode].concat(updateTriggers.getLineWidth)
      }
    });

    let layers: any = [new GeoJsonLayer(subLayerProps)];

    layers = layers.concat(this.createGuidesLayers(), this.createTooltipsLayers());

    return layers;
  }

  initializeState() {
    super.initializeState();

    this.setState({
      selectedFeatures: [],
      selectedFeatureSet: new Set(),
      selectedFeatureIndexes: [],
      editHandles: [],
      isDraggingWithPrimaryButton: false
    });
  }

  // TODO: is this the best way to properly update state from an outside event handler?
  shouldUpdateState(opts: any) {
    // console.log(
    //   'shouldUpdateState',
    //   opts.changeFlags.propsOrDataChanged,
    //   opts.changeFlags.stateChanged
    // );
    return super.shouldUpdateState(opts) || opts.changeFlags.stateChanged;
  }

  updateState({props, oldProps, changeFlags, context}: UpdateParameters<this>) {
    const previousEventTarget = this.state?._editableLayerState?.eventTarget;
    const hadActivePan = Boolean(this.state?._editableLayerState?.pointerDownMapCoords);
    super.updateState({oldProps, props, changeFlags, context});

    const modeWithClickSequence = this.state.mode as GeoJsonEditModeType & {
      getClickSequence?: () => unknown[];
    };
    if (
      previousEventTarget !== this.state._editableLayerState.eventTarget &&
      !hadActivePan &&
      modeWithClickSequence.getClickSequence?.().length
    ) {
      // Clear click-to-draw state even when no pan gesture is active.
      queueMicrotask(() => {
        const currentLayer = (this.getCurrentLayer() || this) as this;
        currentLayer.onLayerKeyUp(createEscapeEvent());
      });
    }

    // A dataComparator can defer a replacement until a later state-only update.
    // GeoJsonLayer receives the current objects, so membership must match their identity.
    const dataChanged = changeFlags.dataChanged || this.state.selectionData !== props.data;
    if (changeFlags.propsOrDataChanged || dataChanged) {
      // The prop comparison skips equal selections alone. Keep triggers stable when
      // another prop changes alongside an equal (but newly allocated) array.
      const selected = props.selectedFeatureIndexes || [];
      const previous = this.state.selectedFeatureIndexes;
      const selectionChanged =
        selected !== previous &&
        (selected.length !== previous.length || selected.some((index, i) => index !== previous[i]));
      if (
        context.device?.type === 'webgpu' &&
        (selectionChanged || this._hasReplacedDragTarget(props.data, selected))
      ) {
        this._cancelPendingInput();
        if (this.state.isDraggingWithPrimaryButton) {
          this.onLayerKeyUp(createEscapeEvent());
        }
      }
      const modePropChanged = Object.keys(oldProps).length === 0 || props.mode !== oldProps.mode;
      if (modePropChanged) {
        let mode: DrawPolygonMode;
        if (typeof props.mode === 'function') {
          // They passed a constructor/class, so new it up
          const ModeConstructor = props.mode;
          mode = new ModeConstructor();
        } else if (typeof props.mode === 'string') {
          // Lookup the mode based on its name (for backwards compatibility)
          const mappedMode = modeNameMapping[props.mode];
          mode = typeof mappedMode === 'function' ? new mappedMode() : mappedMode;
          // eslint-disable-next-line no-console
          console.warn(
            "Deprecated use of passing `mode` as a string. Pass the mode's class constructor instead."
          );
        } else {
          // Should be an instance of EditMode in this case
          mode = props.mode;
        }

        if (!mode) {
          console.warn(`No mode configured for ${String(props.mode)}`); // eslint-disable-line no-console,no-undef
          // Use default mode
          mode = new DEFAULT_EDIT_MODE();
        }

        if (mode !== this.state.mode) {
          this._cancelPendingInput();
          if (this.state.isDraggingWithPrimaryButton) {
            this.onLayerKeyUp(createEscapeEvent());
          }
          this.setState({mode, cursor: null, isDraggingWithPrimaryButton: false});
        }
      }

      if (dataChanged || selectionChanged) {
        const selectedFeatures = props.data?.features
          ? selected.map(index => props.data.features[index])
          : [];
        this.setState({
          selectionData: props.data,
          selectedFeatureIndexes: selected,
          selectedFeatures,
          selectedFeatureSet: new Set(selectedFeatures)
        });
      }
      if (dataChanged || selectionChanged || modePropChanged) {
        // Other modes, including snapping wrappers, can change any guide on a pointer move.
        const existingGuides =
          this.state.mode.getGuides === ModifyMode.prototype.getGuides &&
          this.state.mode.constructor === ModifyMode
            ? getExistingGuides(props.data, selected)
            : undefined;
        this.setState({existingGuides});
      }
    }
  }

  _isEditing(): boolean {
    return Boolean(this.state.mode) && !(this.state.mode instanceof ViewMode);
  }

  _ownsPointerDown(event: MouseEvent, coords?: ScreenCoordinates): boolean {
    const getEvent = () =>
      this.context.device?.type === 'webgpu'
        ? this._getPressEvent(event, coords || (this.getScreenCoords(event) as ScreenCoordinates))
        : this.toBasePointerEvent(event);
    return isPointerDownOwned(this.getActiveMode(), getEvent, this.getModeProps(this.props));
  }

  // Map and controller gesture ownership must be decided in the current DOM event.
  // Project for the current viewport. A prior hover at this pixel may predate a pan or zoom.
  private _getPressEvent(sourceEvent: MouseEvent, screenCoords: ScreenCoordinates) {
    const [x, y] = screenCoords;
    const mapCoords = unprojectOnTargetPlane(this.context.viewport, screenCoords);
    if (!mapCoords) return null;
    const picks: Pick[] = [];
    const pointer = {screenCoords, mapCoords, sourceEvent, picks};
    if (!this.props.pickable) return pointer;

    // Only approximate handle bounds for gesture routing. The edit uses the actual GPU pick.
    const guides = this.getSubLayers().find(layer => layer.id === `${this.id}-guides`);
    const features = (guides?.props.data as FeatureCollection)?.features || [];
    const index = features.findIndex(feature => {
      if (feature.geometry?.type !== 'Point' || feature.properties?.guideType !== 'editHandle')
        return false;
      const [px, py] = this.project(feature.geometry.coordinates);
      return this._isNearHandle(feature, x - px, y - py);
    });
    if (index >= 0) {
      picks.push({index, isGuide: true, object: features[index]});
    } else if (this.state.mode.constructor !== ModifyMode) {
      // A press inside a selected shape can start a translation without touching a handle.
      for (const selected of this.props.selectedFeatureIndexes || []) {
        const object = this.props.data.features[selected];
        if (
          object?.geometry &&
          isNearGeometry(
            object.geometry,
            screenCoords,
            this._getPressRadius(object),
            position => this.project(position),
            this.props.filled,
            this.props.stroked
          )
        ) {
          picks.push({index: selected, object});
          break;
        }
      }
    }
    return pointer;
  }

  private _sizeInPixels(value: number, units: string, min = 0, max = Infinity): number {
    const {metersPerPixel, scale} = this.context.viewport;
    const pixels =
      units === 'meters' ? value / metersPerPixel : units === 'common' ? value * scale : value;
    return Math.min(max, Math.max(min, pixels || 0));
  }

  private _isNearHandle(handle: Feature, dx: number, dy: number): boolean {
    const props = this.props;
    if (props.editHandleType === 'icon') {
      const size = this._sizeInPixels(
        getHandleNumber(handle, props.getEditHandleIconSize) * props.editHandleIconSizeScale,
        props.editHandleIconSizeUnits
      );
      const icon = props.getEditHandleIcon(handle);
      const frame = typeof icon === 'string' ? props.editHandleIconMapping?.[icon] : icon;
      const {width = 1, height = 1, anchorX = width / 2, anchorY = height / 2} = frame || {};
      // IconLayer scales by height and rotates around the anchor. Undo that rotation
      // before measuring the distance from the press to the icon rectangle.
      if (width <= 0 || height <= 0 || size <= 0) return false;
      const scale = size / height;
      const angle = (getHandleNumber(handle, props.getEditHandleIconAngle) * Math.PI) / 180;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const x = dx * cos - dy * sin + anchorX * scale;
      const y = dx * sin + dy * cos + anchorY * scale;
      return (
        Math.hypot(Math.max(0, -x, x - width * scale), Math.max(0, -y, y - size)) <=
        props.pickingRadius
      );
    }
    const radius = getHandleNumber(handle, props.getEditHandlePointRadius);
    const pixels = this._sizeInPixels(
      radius * props.editHandlePointRadiusScale,
      props.editHandlePointRadiusUnits,
      props.editHandlePointRadiusMinPixels,
      props.editHandlePointRadiusMaxPixels
    );
    // ScatterplotLayer applies half the outline width outside the clamped circle.
    const outline = props.editHandlePointOutline
      ? this._sizeInPixels(
          props.editHandlePointStrokeWidth * props.lineWidthScale,
          props.lineWidthUnits,
          props.lineWidthMinPixels,
          props.lineWidthMaxPixels
        )
      : 0;
    return Math.hypot(dx, dy) <= props.pickingRadius + pixels + outline / 2;
  }

  // Include rendered point and line sizes when the user touches a feature away from
  // its center. At high pitch this remains an estimate for routing the gesture.
  private _getPressRadius(feature: Feature): number {
    const props = this.props;
    const type = feature.geometry.type;
    const isPoint = type === 'Point' || type === 'MultiPoint';
    const isPolygon = type === 'Polygon' || type === 'MultiPolygon';
    const accessor = isPoint ? props.getRadius : props.getLineWidth;
    const value = typeof accessor === 'function' ? accessor(feature, true, props.mode) : accessor;
    const pixels = this._sizeInPixels(
      value * (isPoint ? props.pointRadiusScale : props.lineWidthScale),
      isPoint ? 'meters' : props.lineWidthUnits,
      isPoint ? props.pointRadiusMinPixels : props.lineWidthMinPixels,
      isPoint ? props.pointRadiusMaxPixels : props.lineWidthMaxPixels
    );
    const extra = isPolygon ? props.pickingLineWidthExtraPixels : 0;
    return props.pickingRadius + (isPoint ? pixels : pixels / 2 + extra);
  }

  protected _canCoalesceDrag(): boolean {
    // These modes move from an anchor to the latest position. Keep every freehand
    // sample and leave custom modes in control of their own sampling.
    const mode = this.state.mode?.constructor;
    return (
      mode === ModifyMode ||
      mode === TranslateMode ||
      mode === DrawRectangleMode ||
      mode === TransformMode ||
      mode === ScaleMode ||
      mode === RotateMode ||
      mode === ResizeCircleMode
    );
  }

  protected async getPicksAsync(screen: ScreenCoordinates) {
    // deck.gl 10's public async point API returns a single hit. Query handles independently
    // so an overlapping polygon or tentative guide cannot hide a draggable vertex.
    if (
      this.props.pickingDepth === 1 ||
      !this.getSubLayers().some(layer => layer.id === `${this.id}-guides`)
    ) {
      return super.getPicksAsync(screen);
    }
    const [x, y] = screen;
    const hits = await Promise.all(
      ['guides-points', 'geojson'].map(suffix =>
        this.context.deck.pickObjectAsync({
          x,
          y,
          radius: this.props.pickingRadius,
          layerIds: [`${this.id}-${suffix}`]
        })
      )
    );
    return hits.filter(hit => hit !== null);
  }

  getModeProps<DataT>(props: EditableGeoJsonLayerProps<DataT>): ModeProps<DataT> {
    return {
      // A delayed polygon completion must keep its operation, even if the toolbar changed.
      modeConfig: this._inputProps ? this._inputProps.modeConfig : props.modeConfig,
      data: props.data,
      selectedIndexes: props.selectedFeatureIndexes,
      lastPointerMoveEvent: this.state.lastPointerMoveEvent,
      pickingRadius: props.pickingRadius,
      projection: createLayerProjection(this),
      cursor: this.state.cursor,
      // Derive edit-mode math from deck.gl's coordinateSystem layer prop.
      // This ensures that when the layer is configured for Cartesian or other
      // non-geographic rendering, edit modes automatically use the correct geometry math.
      coordinateSystem: fromDeckCoordinateSystem(this.props.coordinateSystem),
      onEdit: editAction => {
        // Force a re-render
        // This supports double-click where we need to ensure that there's a re-render between the two clicks
        // even though the data wasn't changed, just the internal tentative feature.
        this.setNeedsUpdate();
        if (editAction.updatedData && typeof editAction.updatedData === 'object') {
          this.state.dragEdits?.add(editAction.updatedData);
          // A tentative hover echoes the current collection, including external replacements.
          if (this._inputProps && editAction.updatedData !== props.data) {
            this.state._editableLayerState.inputQueue.recordEdit(
              props.data,
              editAction.updatedData
            );
          }
        }
        props.onEdit(editAction);
      },
      onUpdateCursor: (cursor: string | null | undefined) => {
        this.setState({cursor});
      }
    };
  }

  selectionAwareAccessor(accessor: any) {
    if (typeof accessor !== 'function') {
      return accessor;
    }
    return (feature: Feature) =>
      accessor(feature, this.isFeatureSelected(feature), this.props.mode);
  }

  isFeatureSelected(feature: Feature) {
    return this.state.selectedFeatureSet.has(feature);
  }

  getPickingInfo({info, sourceLayer}: Record<string, any>) {
    if (sourceLayer.id.endsWith('guides')) {
      // If user is picking an editing handle, add additional data to the info
      info.isGuide = true;
    }

    return info;
  }

  _updateAutoHighlight(info) {
    // Extra handling for guides
    if (info?.sourceLayer) {
      if (info.isGuide) {
        for (const layer of info.sourceLayer.getSubLayers()) {
          layer.updateAutoHighlight(info);
        }
      } else {
        info.sourceLayer.updateAutoHighlight(info);
      }
    }
  }

  createGuidesLayers() {
    const mode = this.getActiveMode();
    const props = this.getModeProps(this.props);
    const {existingGuides} = this.state;
    const guides: FeatureCollection =
      existingGuides && mode instanceof ModifyMode
        ? mode.getGuides(props, existingGuides)
        : mode.getGuides(props);

    // Only the trailing insertion point can change on a stock ModifyMode pointer move.
    // Leave endRow open so removing the point also drops the old row. Prop changes must
    // still invalidate all relevant attributes, including custom handle accessors.
    const _dataDiff =
      existingGuides?.features.length && !this.getChangeFlags()?.propsOrDataChanged
        ? (_next: FeatureCollection, previous: FeatureCollection | Feature[]) =>
            !Array.isArray(previous) && previous?.features?.[0] === existingGuides.features[0]
              ? [{startRow: existingGuides.features.length}]
              : null
        : undefined;

    if (!guides || !guides.features.length) {
      return [];
    }

    const subLayerProps = {
      linestrings: {
        billboard: this.props.billboard,
        autoHighlight: false
      },
      'polygons-fill': {
        autoHighlight: false
      },
      'polygons-stroke': {
        billboard: this.props.billboard
      }
    };

    const handleTrigger = (name: keyof EditableGeoJsonLayerProps) =>
      [this.props[name]].concat(this.props.updateTriggers[name]);
    if (this.props.editHandleType === 'icon') {
      subLayerProps['points-icon'] = {
        type: IconLayer,
        iconAtlas: this.props.editHandleIconAtlas,
        iconMapping: this.props.editHandleIconMapping,
        sizeUnits: this.props.editHandleIconSizeUnits,
        sizeScale: this.props.editHandleIconSizeScale,
        getIcon: guideAccessor(this.props.getEditHandleIcon),
        getSize: guideAccessor(this.props.getEditHandleIconSize),
        getColor: guideAccessor(this.props.getEditHandleIconColor),
        getAngle: guideAccessor(this.props.getEditHandleIconAngle),
        updateTriggers: {
          getIcon: handleTrigger('getEditHandleIcon'),
          getSize: handleTrigger('getEditHandleIconSize'),
          getColor: handleTrigger('getEditHandleIconColor'),
          getAngle: handleTrigger('getEditHandleIconAngle')
        },
        billboard: this.props.billboard
      };
    } else {
      subLayerProps['points-circle'] = {
        type: ScatterplotLayer,
        radiusScale: this.props.editHandlePointRadiusScale,
        stroked: this.props.editHandlePointOutline,
        getLineWidth: this.props.editHandlePointStrokeWidth,
        radiusUnits: this.props.editHandlePointRadiusUnits,
        radiusMinPixels: this.props.editHandlePointRadiusMinPixels,
        radiusMaxPixels: this.props.editHandlePointRadiusMaxPixels,
        getRadius: guideAccessor(this.props.getEditHandlePointRadius),
        getFillColor: guideAccessor(this.props.getEditHandlePointColor),
        getLineColor: guideAccessor(this.props.getEditHandlePointOutlineColor),
        updateTriggers: {
          getRadius: handleTrigger('getEditHandlePointRadius'),
          getFillColor: handleTrigger('getEditHandlePointColor'),
          getLineColor: handleTrigger('getEditHandlePointOutlineColor')
        },
        billboard: this.props.billboard
      };
    }

    const layer = new GeoJsonLayer(
      this.getSubLayerProps({
        id: 'guides',
        data: guides,
        _dataDiff,
        fp64: this.props.fp64,
        _subLayerProps: subLayerProps,
        lineWidthScale: this.props.lineWidthScale,
        lineWidthMinPixels: this.props.lineWidthMinPixels,
        lineWidthMaxPixels: this.props.lineWidthMaxPixels,
        lineWidthUnits: this.props.lineWidthUnits,
        lineJointRounded: this.props.lineJointRounded,
        lineCapRounded: this.props.lineCapRounded,
        lineMiterLimit: this.props.lineMiterLimit,
        getLineColor: guideAccessor(this.props.getTentativeLineColor),
        getLineWidth: guideAccessor(this.props.getTentativeLineWidth),
        getFillColor: guideAccessor(this.props.getTentativeFillColor),
        pointType: this.props.editHandleType === 'icon' ? 'icon' : 'circle',
        iconAtlas: this.props.editHandleIconAtlas
      })
    );

    return [layer];
  }

  createTooltipsLayers() {
    const mode = this.getActiveMode();
    const tooltips = mode.getTooltips(this.getModeProps(this.props));

    const layer = new TextLayer({
      getSize: DEFAULT_TOOLTIP_FONT_SIZE,
      ...this.getSubLayerProps({
        id: 'tooltips',
        data: tooltips,
        // Edit modes treat every non-guide pick as a data feature.
        pickable: false
      })
    });

    return [layer];
  }

  onLayerClick(event: ClickEvent): void {
    if (!isPrimaryButtonEvent(event)) {
      return;
    }
    this.getActiveMode().handleClick(event, this.getModeProps(this.props));
  }

  onLayerDoubleClick(event: DoubleClickEvent): void {
    if (!isPrimaryButtonEvent(event)) {
      return;
    }
    if (this.getActiveMode().handleDoubleClick) {
      this.getActiveMode().handleDoubleClick(event, this.getModeProps(this.props));
    }
  }

  private _hasReplacedDragTarget(data: SimpleFeatureCollection, selected: number[]): boolean {
    const {dragEdits, selectedFeatures} = this.state;
    if (!dragEdits || dragEdits.has(data)) return false;
    // A new feature can occupy the pressed index while a pan sample is in flight.
    // Preserve unchanged rows and stable GeoJSON IDs, including numeric zero.
    return selected.some((index, i) => {
      const before = selectedFeatures[i];
      const after = data?.features?.[index];
      return before !== after && (before?.id == null || before.id !== after?.id);
    });
  }

  onLayerKeyUp(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      this._cancelPendingInput();
      this._cancelDrag(event);
      return;
    }
    this.getActiveMode().handleKeyUp(event, this.getModeProps(this.props));
  }

  protected _cancelDrag(escape?: KeyboardEvent): void {
    super._cancelDrag();
    if (escape || this.state.isDraggingWithPrimaryButton) {
      // Modes use Escape to roll back a drag. A failed pick only cancels that drag.
      this.setState({isDraggingWithPrimaryButton: false, dragEdits: undefined});
      this.getActiveMode().handleKeyUp(
        escape ?? createEscapeEvent(),
        this.getModeProps(this.props)
      );
    }
  }

  onStartDragging(event: StartDraggingEvent): void {
    // A native context menu may swallow pointerup, leaving the recognizer active on hover.
    const isDraggingWithPrimaryButton =
      isPrimaryButtonEvent(event) && event.sourceEvent?.buttons !== 0;
    this.setState({
      isDraggingWithPrimaryButton,
      dragEdits:
        isDraggingWithPrimaryButton && this.context.device?.type === 'webgpu'
          ? new WeakSet<object>()
          : undefined
    });
    if (!isDraggingWithPrimaryButton) {
      return;
    }
    this.setState({lastPointerMoveEvent: {...event, isDragging: true}});
    this.getActiveMode().handleStartDragging(event, this.getModeProps(this.props));
  }

  onDragging(event: DraggingEvent): void {
    if (this.state.isDraggingWithPrimaryButton && event.sourceEvent?.buttons === 0) {
      // Recover an accepted drag whose release was consumed outside the canvas.
      this._cancelDrag();
    }
    if (!this.state.isDraggingWithPrimaryButton || !isPrimaryButtonEvent(event)) {
      return;
    }
    this.setState({lastPointerMoveEvent: {...event, isDragging: true}});
    this.getActiveMode().handleDragging(event, this.getModeProps(this.props));
  }

  onStopDragging(event: StopDraggingEvent): void {
    if (!this.state.isDraggingWithPrimaryButton) {
      return;
    }
    if (!isPrimaryButtonEvent(event)) {
      this._cancelDrag();
      return;
    }
    this.setState({isDraggingWithPrimaryButton: false, dragEdits: undefined});
    this.getActiveMode().handleStopDragging(event, this.getModeProps(this.props));
  }

  _resetPointerDownState(): void {
    super._resetPointerDownState();
    const previousMove = this.state.lastPointerMoveEvent;
    if (previousMove) {
      this.setState({
        lastPointerMoveEvent: {
          ...previousMove,
          pointerDownPicks: null,
          pointerDownMapCoords: null,
          pointerDownScreenCoords: null,
          isDragging: false
        }
      });
    }
  }

  _onpointermove(event: MjolnirGestureEvent) {
    // The stock ViewMode has no hover work. Preserve custom modes that extend it.
    if (this.state.mode?.constructor !== ViewMode) super._onpointermove(event);
  }

  onPointerMove(event: PointerMoveEvent): void {
    if (!isPrimaryButtonEvent(event)) {
      return;
    }
    this.setState({lastPointerMoveEvent: event});
    this.getActiveMode().handlePointerMove(event, this.getModeProps(this.props));
  }

  getCursor({isDragging}: {isDragging: boolean}): null | 'grabbing' | 'grab' {
    if (this.state === null || this.state === undefined) {
      // Layer in 'Awaiting state'
      return null;
    }

    let {cursor} = this.state;
    if (!cursor) {
      // default cursor
      cursor = isDragging ? 'grabbing' : 'grab';
    }
    return cursor;
  }

  getActiveMode(): GeoJsonEditModeType {
    return this.state.mode;
  }
}
