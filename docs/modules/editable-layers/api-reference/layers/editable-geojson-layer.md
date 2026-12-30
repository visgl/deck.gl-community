import LayerLiveExample from '@site/src/components/docs/layer-live-example';

# EditableGeoJsonLayer

![From v9.0](https://img.shields.io/badge/from-v9.0-green.svg?style=flat-square)

<LayerLiveExample highlight="editable-geojson-layer" />

The Editable GeoJSON layer accepts a [GeoJSON](http://geojson.org) `FeatureCollection` and renders the features as editable polygons, lines, and points.

```js
import {DeckGL} from '@deck.gl/react';
import { EditableGeoJsonLayer, DrawPolygonMode } from '@deck.gl-community/editable-layers';

const myFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    /* insert features here */
  ],
};

const selectedFeatureIndexes = [];

class App extends React.Component {
  state = {
    data: myFeatureCollection,
  };

  render() {
    const layer = new EditableGeoJsonLayer({
      id: 'geojson-layer',
      data: this.state.data,
      mode: DrawPolygonMode,
      selectedFeatureIndexes,

      onEdit: ({ updatedData }) => {
        this.setState({
          data: updatedData,
        });
      },
    });

    return <DeckGL {...this.props.viewport} layers={[layer]} />;
  }
}
```

## Properties

Inherits all [deck.gl's Base Layer](https://deck.gl/docs/api-reference/core/layer) properties.

`EditableGeoJSONLayer` is a [CompositeLayer](https://deck.gl/docs/api-reference/core/composite-layer) of [GeoJSONLayer](https://deck.gl/docs/modules/editor-layers/api-reference/geojson-layer), [ScatterPlotLayer](https://deck.gl/docs/modules/editor-layers/api-reference/scatterplot-layer), and [IconLayer](https://deck.gl/docs/modules/editor-layers/api-reference/icon-layer). Many of the properties and data getters of those layers are aliased.

#### `data` (Object, optional)

- Default: `null`

A [GeoJSON](http://geojson.org) `FeatureCollection` object. The following types of geometry are supported:

- `Point`
- `LineString`
- `Polygon`
- `MultiPoint`
- `MultiLineString`
- `MultiPolygon`
- `GeometryCollection` is not supported.

For TypeScript, use `SimpleFeatureCollection` from `@deck.gl-community/editable-layers`
(or GeoJSON's `FeatureCollection<SimpleGeometry>`) for editable data and edit callbacks.

_Note: passing a single `Feature` is not supported. However, you can pass a `FeatureCollection` containing a single `Feature` and pass `selectedFeatureIndexes: [0]` to achieve the same result._

#### `mode` (Function|Object, optional)

- Default: `DrawPolygonMode`

The `mode` property defines the mode used to handle user interaction events (e.g. pointer events) in order to accomplish edits. This can either be a constructor for an `EditMode` or an instance of `EditMode`.

There are a extensive number of modes that come out-of-the-box with from '@deck.gl-community/editable-layers';. 

#### `autoPreventMapInteractions` (Boolean, optional)

- Default: `true`

Modes declare which presses they use with `ownsPointerDown()`. On a standalone Deck canvas
with its controller enabled, the layer waits for the rendered hit and passes background
drags to the controller. An interleaved MapLibre or Mapbox map needs a decision at mouse
down. The layer can check the WebGL hit immediately for that decision.

With a separate WebGPU overlay, the native map can start panning before picking completes.
While a feature is selected or a handle is active, the editor reserves the primary press,
including on empty space. Switch to `ViewMode` for navigation or set this prop to `false`
and coordinate the map yourself. Multi-touch navigation remains available.

#### `eventTarget` (HTMLElement, optional) {/* #eventtarget */}

- Default: `null` (use deck.gl's input element: its canvas, or the React `<DeckGL>` wrapper that
  also contains child base maps)

The input element when it differs from deck.gl's own. For overlaid
`MapLibreOverlay` or `MapboxOverlay`, use `map.getCanvas()` and keep it aligned with the rendered viewport.

```ts
new EditableGeoJsonLayer({
  // Other editing props...
  eventTarget: map.getCanvas()
});
```

Changing the target cancels active drawing; removing the layer releases listeners and restores
the target's touch style.

#### `modeConfig` (Object, optional)

- Default: `null`

An arbitrary object used to further configure the current mode.

Snapping-related `modeConfig` properties (used by `SnappableMode`):

- `enableSnapping` (Boolean, optional) - Enables snapping for modes that support snapping such as `TranslateMode`.
- `edgeSnapping` (Boolean, optional) - When `true`, snap targets include the nearest point on any edge of a candidate feature, not just its vertices. **The default policy requires `viewport` to be set**.
- `snapper` (`Snapper`, optional) - Custom `Snapper` implementation. Its `snap(event, props, excludedFeatureIndexes)` method receives the raw current pointer event, `ModeProps<SimpleFeatureCollection>`, and editable-layer feature indexes to exclude. Return `{mapCoords, featureIndex?}` or `null`; omit `featureIndex` for external targets. The policy governs draw, edit and source-handle targets with or without `edgeSnapping`. Preserve the input event, props and exclusion set.
- `additionalSnapTargets` (Object[], optional) - An array of GeoJSON Features that can be snapped to. Use this for features outside the edited data, including features rendered by other deck.gl layers. Coordinates must already be converted to this editable layer's local data frame, before its `modelMatrix`. A source layer's coordinate system, origin or model matrix is not inferred from a GeoJSON feature. Convert positions when those transforms differ. All features in this `EditableGeoJsonLayer` are also snap targets unless `snapToAdditionalTargetsOnly` is set.
- `snapToAdditionalTargetsOnly` (Boolean, optional) - When `true`, the default snapper only considers `additionalSnapTargets` as snap targets. Editable-layer features remain available as source handles during translation. The default is `false`, preserving the existing combined target set. Custom `Snapper` implementations select their own targets and must apply this policy themselves if needed.
- `viewport` (Viewport, optional) - The current deck.gl viewport. Required for certain snapping behavior.

The default policy uses the layer's `pickingRadius` prop as its snap distance threshold.
Custom `snapper` policies can define their own threshold and viewport requirements.
Their returned `mapCoords` must use the editable data's local frame, before its model matrix.
A policy querying another layer may project a source point with that layer, then convert the
winning pixel XYZ with `props.projection?.unproject(pixelXYZ)`; return `null` if the projection
is unavailable or conversion fails, and omit `featureIndex` for the external result.
Do not return raw source-frame coordinates.

#### `selectedFeatureIndexes` (Array, optional)

- Default: `[]`

The `selectedFeatureIndexes` property distinguishes which features to treat as selected. This property is required when using the `DrawPolygonMode` edit mode.

- Features are identified by their index in the collection.

- Selection of a feature causes style accessors to render a different style, defined in function such as `getLineColor` and `getFillColor`.

- Selected features in mode `modify` will render edit handles. Only one feature may be selected while in mode `drawLineString` or `drawPolygon` to draw a feature.

Passing a new array with the same indexes in the same order preserves the selection.
Supply a new array when the selection changes and a new `data` object when editing geometry.
This lets `ModifyMode` reuse existing vertex handles while you move the pointer.

Selection and mode changes refresh style attributes, including extension styles such as
`getDashArray`. Recreating a feature style function on each render leaves cached styles intact.
If an accessor depends on external state, include that state in its `updateTriggers` entry,
for example `updateTriggers: {getEditHandlePointColor: [theme], getRadius: [scale]}`.

#### `onEdit` (Function, optional)

Supply the accepted collection on the next render. In React, call your state setter in
`onEdit`. If your application defers a decision beyond that render, return a promise from
`onEdit` and resolve it after applying the change or deciding to ignore it. For a proposed
data change, later input waits until new data arrives or that promise settles. A background
save can continue after a render. A rejection is reported through `onError`. Only the
collection supplied to the layer becomes the basis of the next edit.

The event includes the following properties.

- `updatedData` (Object): A new `FeatureCollection` with the edit applied.

  - To accept the edit as is, supply this object into the `data` prop on the next render cycle (e.g. by calling React's `setState` function)

  - To reject the edit, do nothing

  - You may also supply a modified version of this object into the `data` prop on the next render cycle (e.g. if you have your own snapping logic).

- `editType` (String): The type of edit requested. One of:

  - `updateTentativeFeature`: Fired whenever a feature is near completion, and user continued dragging the cursor mid-editing. It fires on pointer move for `DrawPointMode`. The tentative feature created is different for each mode.

  - `movePosition`: A position was moved.

  - `addPosition`: A position was added (either at the beginning, middle, or end of a feature's coordinates).

  - `removePosition`: A position was removed. Note: it may result in multiple positions being removed in order to maintain valid GeoJSON (e.g. removing a point from a triangular hole will remove the hole entirely).

  - `addFeature`: A new feature was added. Its index is reflected in `featureIndexes`

  - `cancelFeature`: The new drawing was cancelled.

  - `finishMovePosition`: A position finished moving (e.g. user finished dragging).

  - `scaling`: A feature is being scaled.

  - `scaled`: A feature finished scaling (increase/decrease) (e.g. user finished dragging).

  - `rotating`: A feature is being rotated.

  - `rotated`: A feature finished rotating (e.g. user finished dragging).

  - `translating`: A feature is being translated.

  - `translated`: A feature finished translating (e.g. user finished dragging).

  - `startExtruding`: An edge started extruding (e.g. user started dragging).

  - `extruding`: An edge is extruding.
  - `extruded`: An edge finished extruding (e.g. user finished dragging).

  - `split`: A feature finished splitting.

* `featureIndexes` (Array&lt;number&gt;): The indexes of the edited/added features.

* `editContext` (Object): `null` or an object containing additional context about the edit. This is populated by the active mode.

#### `onCancelPan` (Function, optional)

The `onCancelPan` event is called when map panning should be cancelled to enable feature dragging interactions while editing.

### Guide style properties and data getters

#### `editHandleType`: (String, optional)

- Default `point`

Edit handles are points that are part of an existing geometry used for manipulation or snapping.

- `existing`
- `snap-source`
- `snap-target`
- `intermediate`
- `existing`
- `snap`

See the 'Edit Handles' section below.

#### `getTentativeLineColor` (Array|Function, optional)

- Default: `[0, 0, 0, 255]`

The line color for features that are being edited and are not yet finalized. See `getLineColor`in [DeckGl GeoJSONLayer](https://deck.gl/docs/modules/editor-layers/api-reference/geojson-layer).

#### `getTentativeFillColor` (Array|Function, optional)

- Default `[0, 0, 0, 255]`

The fill color for features that are being edited and are not yet finalized. See `getFillColor`in [DeckGl GeoJSONLayer](https://deck.gl/docs/modules/editor-layers/api-reference/geojson-layer).

#### `getTentativeLineWidth` (Function|Number, optional)

- Default `3`

The line width for features that are being edited and are not yet finalized, in units specified by lineWidthUnits (default meters). See `getLineWidth`in [DeckGl GeoJSONLayer](https://deck.gl/docs/modules/editor-layers/api-reference/geojson-layer).

If a number is provided, it is used as the outline width for all objects.
If a function is provided, it is called on each object to retrieve its outline width.
If not provided, it falls back to strokeWidth.

#### `editHandlePointRadiusScale`: (Function|Number, optional)

- Default: `1`

A global radius multiplier for all edit handle points. See `radiusScale` in [DeckGl ScatterplotLayer](https://deck.gl/docs/modules/editor-layers/api-reference/scatterplot-layer).

#### `editHandlePointOutline`: (Boolean|Function, optional)

- Default: `true`

Only draw outline of points. It falls back to outline if not provided. See `stroke` in [DeckGl ScatterplotLayer](https://deck.gl/docs/modules/editor-layers/api-reference/scatterplot-layer).

#### `editHandlePointStrokeWidth`: (Function|Number)

- Default: `2`

#### `editHandlePointRadiusMinPixels`: (Function|Number)

- Default: `4`

The minimum radius of the edit handle in pixels. This prop can be used to prevent the circle from getting too small when zoomed out. See `radiusMinPixels` in [DeckGl ScatterplotLayer](https://deck.gl/docs/modules/editor-layers/api-reference/scatterplot-layer).

#### `editHandlePointRadiusMaxPixels`: (Function|Number, optional)

- Default: `8`

The maximum radius of the edit handle in pixels. This prop can be used to prevent the circle from getting too big when zoomed in. See `radiusMaxPixels` in [DeckGl ScatterplotLayer](https://deck.gl/docs/modules/editor-layers/api-reference/scatterplot-layer).

#### `getEditHandlePointColor` (Array|Function, optional)

- Default: `[0, 0, 0, 255]`

The rgba color is in the format of `[r, g, b, [a]]`. Each channel is a number between 0-255 and `a` is 255 if not supplied.

If an array is provided, it is used as the filled color for all objects.

If a function is provided, it is called on each object to retrieve its color.

See `getFillColor` in [DeckGl ScatterplotLayer](https://deck.gl/docs/modules/editor-layers/api-reference/scatterplot-layer).

#### `getEditHandlePointOutlineColor` (Array|Function, optional)

- Default `[0, 0, 0, 255]`

The outline color of the edit handle point. See in DeckGl

The rgba color is in the format of `[r, g, b, [a]]`. Each channel is a number between 0-255 and `a` is 255 if not supplied.

If an array is provided, it is used as the outline color for all objects.

If a function is provided, it is called on each object to retrieve its color.

See `getLineColor` in [DeckGl ScatterplotLayer](https://deck.gl/docs/modules/editor-layers/api-reference/scatterplot-layer).

#### `getEditHandlePointRadius` (Function|Number, optional)

- Default: `1`

The radius of each edit handle, in units specified by radiusUnits (default `meters`).

If a number is provided, it is used as the radius for all objects.

If a function is provided, it is called on each object to retrieve its radius.

See `getRadius` in [DeckGl ScatterplotLayer](https://deck.gl/docs/modules/editor-layers/api-reference/scatterplot-layer).

---

#### `editHandleIconAtlas` (String|Texture2D|Image|ImageData|HTMLCanvasElement|HTMLVideoElement|ImageBitmap|Object, optional)

Default: `null`

See `iconAtlas`in [DeckGl IconLayer](https://deck.gl/docs/modules/editor-layers/api-reference/icon-layer).

#### `editHandleIconMapping` (Object|String, optional)

The atlas image.

If a string is supplied, it is interpreted as a URL or a Data URL.
One of the valid pixel sources for WebGL texture
A luma.gl Texture2D instance
A plain object that can be passed to the Texture2D constructor, e.g. `{width: <number>, height: <number>, data: <Uint8Array>}`. Note that whenever this object shallowly changes, a new texture will be created.
The image data will be converted to a Texture2D object. See textureParameters prop for advanced customization.

If you go with pre-packed strategy, this prop is required.

If you choose to use auto packing, this prop should be left empty.

See `iconMapping` in [DeckGl IconLayer](https://deck.gl/docs/modules/editor-layers/api-reference/icon-layer).

#### `editHandleIconSizeScale` (Number, optional)

- Default `1`

Edit handle icon size multiplier.

See `sizeScale` in [DeckGl IconLayer](https://deck.gl/docs/modules/editor-layers/api-reference/icon-layer).

#### `getEditHandleIcon` (Function, optional)

- Default: `d => d.icon`

Method called to retrieve the icon name of each edit handle, returns string or object.

If you go with pre-packed strategy, then getIcon should return a string representing name of the icon, used to retrieve icon definition from given iconMapping.

If you choose to use auto packing, then getIcon should return an object which contains the following properties.

- `url` (String, required): url to fetch the icon
- `height` (Number, required): height of icon
- `width` (Number, required): width of icon
- `id`: (String, optional): unique identifier of the icon, fall back to url if not specified
- `anchorX`, `anchorY`, `mask` are the same as mentioned in iconMapping

`IconLayer` use `id` (fallback to url) to dedupe icons. If for the same icon identifier, getIcon returns different `width` or `height`, `IconLayer` will only apply the first occurrence and ignore the rest of them.

See `getIcon` in [DeckGl IconLayer](https://deck.gl/docs/modules/editor-layers/api-reference/icon-layer).

#### `getEditHandleIconSize` (Function|Number, optional)

- Default `10`

The height of each edit handle icon, in units specified by `sizeUnits` (default pixels).

If a number is provided, it is used as the size for all objects.
If a function is provided, it is called on each object to retrieve its size.

See `getSize` in [DeckGl IconLayer](https://deck.gl/docs/modules/editor-layers/api-reference/icon-layer).

#### `getEditHandleIconColor` (Function|Array, optional)

- Default: `[0, 0, 0, 255]`

The rgba color is in the format of `[r, g, b, [a]]`. Each channel is a number between 0-255 and `a` is 255 if not supplied.

- If an array is provided, it is used as the color for all objects.
- If a function is provided, it is called on each object to retrieve its color.
- If `mask` = false, only the alpha component will be used to control the opacity of the icon.

See `getColor` in [DeckGl IconLayer](https://deck.gl/docs/modules/editor-layers/api-reference/icon-layer).

#### `getEditHandleIconAngle` (Function|Number, optional)

- Default `0`

The rotating angle of each edit handle icon, in degrees.

- If a number is provided, it is used as the angle for all objects.
- If a function is provided, it is called on each object to retrieve its angle.

See `getAngle` in [DeckGl IconLayer](https://deck.gl/docs/modules/editor-layers/api-reference/icon-layer).

#### `billboard` (Boolean, optional)

- Default: `true`

If on, the edit handle icon always faces camera. Otherwise the icon faces up (z)

##### Example

Consider the user removed the third position from a `Polygon`'s first ring, and that `Polygon` was the fourth feature in the `FeatureCollection`. The `event` argument would look like:

```js
{
  updatedData: {...},
  editType: 'removePosition',
  featureIndexes: [3],
  editContext: {
    positionIndexes: [1, 2],
    position: null
  }
}
```

#### `pickable` (Boolean, optional)

- Default: `true`

Defaulted to `true` for interactivity.

#### `pickingRadius` (Number, optional)

- Default: `10`

Number of pixels around the mouse cursor used for picking. This value determines, for example, what feature is considered to be clicked and what is close enough to be snapped to.

#### `pickingDepth` (Number, optional)

- Default: `5`

This limits the number of hits requested at the pointer. At depth one, modes receive the
closest visible hit. At greater depths the layer uses asynchronous multi-object picking
when Deck provides it.

With deck.gl 10.0.0, asynchronous point queries return one visible hit. When guides are
present, the layer queries handles and data separately and delivers at most one of each,
handle first. This lets a vertex remain draggable over a polygon. A covered feature can
still be identified by a WebGL press check, but custom modes should not assume that a click
returns all overlapping data.

On both backends, wait for `onEdit` before reading the result of a pointer event. Enter
finishes the preceding clicks in order. Escape cancels pending input immediately.
Each input keeps the `modeConfig` it arrived with. Replace the settings object when
changing tools so a pending polygon completion keeps the intended operation.

During a drag, pass `updatedData` from `onEdit` back to the layer. You can also wrap
its features in a new collection or return a JSON copy. If you modify the selected
features before returning them, preserve each feature's GeoJSON `id`. Otherwise a
different feature at the same index can cancel the drag.
A boolean operation requires one selected Polygon or MultiPolygon when the drawing
finishes. You can still place vertices while the selection changes. If a pending finish
loses its target, the draft stays open. Check the selection and finish again to apply
the operation to the current polygon.

### 3D Terrain Support

`EditableGeoJsonLayer` automatically detects when other layers in the deck have `pickable: '3d'` set (e.g. Google 3D Tiles) and uses deck.gl's 3D picking to obtain accurate map coordinates on the terrain surface. No additional configuration is needed on the editable layer itself.

When a 3D pick is performed, only the longitude and latitude are used — the Z (elevation) coordinate is discarded so that extensions like `TerrainExtension` can drape the edited geometry onto the terrain without double-offsetting. If the 3D pick misses (for example, over empty sky), the layer ignores that input. When there are no 3D targets, the layer unprojects onto the camera target plane.

The 3D Tiles example uses WebGL because deck.gl 10.0.0's `TerrainController` needs synchronous camera-target picks.

Requires deck.gl 9.3+.

```js
import {Tile3DLayer} from '@deck.gl/geo-layers';
import {_TerrainExtension as TerrainExtension} from '@deck.gl/extensions';
import {TerrainController} from '@deck.gl/core';
import {EditableGeoJsonLayer, DrawPolygonMode} from '@deck.gl-community/editable-layers';

const tile3DLayer = new Tile3DLayer({
  id: 'google-3d-tiles',
  data: TILESET_URL,
  loadOptions: {
    fetch: {headers: {'X-GOOG-API-KEY': GOOGLE_MAPS_API_KEY}}
  },
  pickable: '3d',
  operation: 'terrain+draw'
});

const editableLayer = new EditableGeoJsonLayer({
  data: myFeatureCollection,
  mode: DrawPolygonMode,
  selectedFeatureIndexes: [],
  extensions: [new TerrainExtension()],
  onEdit: ({updatedData}) => {
    setData(updatedData);
  }
});
```

#### `pickingLineWidthExtraPixels` (Number, optional)

- Default: `0`

Additional line width in pixels used for picking. Can be useful when `EditableGeojsonLayer` is over a deck.gl layer and precise picking is problematic, and when usage of `pickingDepth` introduces performance issues.

### Sub Layers

`EditableGeoJsonLayer` renders the following sub-layers:

- `geojson`: a [GeoJsonLayer](https://deck.gl/docs/modules/editor-layers/api-reference/geojson-layer) that renders the GeoJSON features passed into the `data` property.
- `guides`: a [GeoJsonLayer](https://deck.gl/docs/modules/editor-layers/api-reference/geojson-layer) that renders GeoJSON features that aid in editing.
- `tooltips`: a [TextLayer](https://deck.gl/docs/modules/editor-layers/api-reference/text-layer) that renders tooltips used in some editing modes.

The styling and functionality of `EditableGeoJsonLayer` can be customized by providing the [\_subLayerProps](https://deck.gl/docs/api-reference/core/composite-layer#_sublayerprops) property. For example:

```js
new EditableGeoJsonLayer({
  // ...
  _subLayerProps: {
    geojson: {
      getFillColor: (feature) => getFillColorForFeature(feature),
      getLineColor: (feature) => getLineColorForFeature(feature),
    },
  },
});
```

#### `geojson` Sub Layer

The features being edited are rendered in the `geojson` sub layer whether they are selected or not. If you want to style selected features differently than unselected features, you can accomplish it like this:

```js
const [data] = React.useState(/* some GeoJSON */);
const [selectedFeatureIndexes] = React.useState(/* array of selected features */);

new EditableGeoJsonLayer({
  // ...
  data,
  selectedFeatureIndexes,
  _subLayerProps: {
    geojson: {
      getFillColor: (feature) => {
        if (selectedFeatureIndexes.some((i) => data.features[i] === feature)) {
          return SELECTED_FILL_COLOR;
        } else {
          return UNSELECTED_FILL_COLOR;
        }
      },
    },
  },
});
```

#### `guides` Sub Layer

There are two types of "guides" rendered in the `guides` sub layer differentiated by `properties.guideType` of each feature.

##### Tentative Features

While creating a new feature in any of the `draw` modes, portion of a feature which has not been "committed" yet can hold its own props. For example, in `drawLineString` mode, the tentative feature is the last line segment moving under the mouse. For polygons and ellipses, this would be the whole feature during drawing. A tentative feature can be identified by checking if `properties.guideType === 'tentative'`.

##### HotKey Support

Only `Escape` hotkey is currently supported to drop the Tentative feature entirely. However, if the feature is already committed, the `Escape` will do nothing. For example, when a point is drawn, it is finalized and no in drawing status.

##### Edit Handles

Edit handles are the points rendered on a feature to indicate interactive capabilities (e.g. vertices that can be moved). Edit Handles can be identified by checking if `properties.guideType === 'editHandle'`.

There are also different types of edit handles differentiated by `properties.editHandleType`:

- `existing`: this is an edit handle rendered at an existing position of a feature
- `intermediate`: this is an edit handle rendered between existing positions (e.g. to add new positions)
- `snap-source`: this is an edit handle being moved that can snap to a `snap-target` edit handle
- `snap-target`: this is an edit handle that will be snapped to if the pointer moves close enough

##### Example

This shows how you can override how guides are rendered:

```js
new EditableGeoJsonLayer({
  // ...
  _subLayerProps: {
    guides: {
      getFillColor: (guide) => {
        if (guide.properties.guideType === 'tentative') {
          return TENTATIVE_FILL_COLOR;
        } else {
          return EDIT_HANDLE_FILL_COLOR;
        }
      },
    },
  },
});
```

#### `tooltips` Sub Layer

Some modes will render tooltips. For example, the measure modes. These modes will render text in the `tooltips` sub layer.

```js
new EditableGeoJsonLayer({
  // ...
  _subLayerProps: {
    tooltips: {
      getSize: 32,
    },
  },
});
```

### Using without React

It is possible to use EditableGeoJsonLayer without react. Here's a working CodeSandbox:

https://codesandbox.io/s/deckgl-and-nebulagl-editablegeojsonlayer-no-react-p9yrs

Credit: [Graham Bates](https://github.com/mogmog) and [Andy Baker](https://github.com/andybak)
