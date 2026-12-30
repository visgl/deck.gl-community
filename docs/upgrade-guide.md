# Upgrade Guide

Modules in `@deck.gl-community` are independently maintained, so this page will only list occasional major changes.

Please refer the documentation of each module for detailed upgrade guides.

## Unreleased

Update deck.gl to `^10.0.0`, luma.gl to `^10.0.6`, loaders.gl to `^5.0.10` and
math.gl to `^5.0.6`. See the deck.gl v10 upgrade guide for the framework changes. Changes
that affect `@deck.gl-community` code:

- Custom layers pass layer parameters to their models with
  `model.draw(renderPass, this.getModelDrawOptions(model, opts))`. deck.gl no longer applies
  `parameters` globally on WebGL, and it ignores WebGL parameter names such as `depthTest`,
  `depthMask` and `blendFunc`. Use luma.gl names such as `depthCompare`,
  `depthWriteEnabled` and `blendColorSrcFactor`.
- Deck, view and layer `parameters` now override the parameters a layer sets on its model.
  A layer that needs its own state, such as `SkyboxLayer`'s front-face culling under
  `GlobeView`'s default `cullMode: 'back'`, merges it into the draw options'
  `pipelineParameters`.
- Effects receive the output framebuffer as `framebuffer` instead of `target`.
- `parameters: {clearColor}` has no effect on WebGPU. Set a CSS background with `style`
  instead.
- luma.gl 10.0.7 raised the atmosphere module's default `exposure` from 1 to 3.
  `AtmosphereLayer` and `SkyLayer` keep `exposure: 1` as their default. Code that uses the
  luma.gl `atmosphere` module directly can pass `exposure: 1` to keep its previous look.
- Use `castShadows` on `DirectionalLight` instead of `_shadow`.
- `LightingEffect` now renders shadows with deck.gl's cascaded shadow maps (`deckShadowMap`)
  instead of the deprecated `shadow` module. `TreeLayer` and `SplatLayer` cast into these maps,
  and trees receive them. On WebGL2 trees tint toward the effect's `shadowColor`, like deck.gl's
  own layers; on WebGPU they lose direct light by the alpha of `shadowColor`.
  Tree shadows no longer use their own soft-edged filter or blend between map sizes.
  Transparent layers catch shadows with deck.gl 10.0.0, but not with 10.0.0-rc.2
  ([visgl/deck.gl#11826](https://github.com/visgl/deck.gl/issues/11826)).
- `EditableGeoJsonLayer` now delivers pointer edits asynchronously on **both WebGL and WebGPU**.
  Read the edited collection in `onEdit` and pass `updatedData` back to the layer. Code that
  dispatches a click and immediately reads the result needs to wait for the callback.
  If an existing `async onEdit` also saves to a server, apply local state before awaiting
  the save. For a proposed data change, input resumes when the layer receives new data
  or the returned promise settles, whichever happens first. Rejections reach `onError`
  and do not cancel a drag. If neither happens, the queue waits. Escape cancels pending input.
- A custom mode that overrides a drag handler should also implement
  [`ownsPointerDown(event, props)`](./modules/editable-layers/developer-guide/geojson-types.md).
  Return `false` for a press the map should handle. Without this method the mode takes
  every drag, including a background pan on a standalone Deck controller.
- deck.gl 10.0.0 provides a single hit per asynchronous point query. Custom modes that need
  every overlapping feature should review the [picking depth limits](./modules/editable-layers/api-reference/layers/editable-geojson-layer.md#pickingdepth-number-optional).
  For rectangle or lasso selection with `SelectionLayer`, set `deviceProps: {type: 'webgl'}`.
- On WebGPU, `DeckPanel` canvases are opaque in this release. Pass
  `deviceProps: {type: 'webgl'}` where the page should show through a panel. The Leaflet
  `DeckOverlay` defaults to WebGL for its synchronous pick methods; pass `deviceProps` to
  choose another device.
- deck.gl removes `@deck.gl/react/legacy`. `DeckGL` from `@deck.gl/react` is now a React
  renderer whose children are deck.gl elements; see deck.gl's
  [migration guide](https://github.com/visgl/deck.gl/blob/master/docs/developer-guide/react/migrate-from-deckgl-react.md).
  The React snippets in these docs import `{DeckGL}` from `@deck.gl/react`, and put
  react-map-gl maps in `<Html behind>`.
- With a MapLibre map, use `MapLibreOverlay` from `@deck.gl/maplibre`. `MapboxOverlay` now
  throws on MapLibre maps. The examples and docs use `MapLibreOverlay`.
- Use `GlobeView` instead of `_GlobeView`. In playground JSON, use `"@@type": "GlobeView"`;
  `_GlobeView` still loads but is deprecated.
- The playground no longer has a `GreatCircleLayer` schema, because deck.gl removed the layer.
  Use `ArcLayer` with `greatCircle: true`. The playground also dropped deprecated props that
  deck.gl removed, such as `ScatterplotLayer` `outline` and `TextLayer` `backgroundColor`.

## v10.0.0-alpha.4

Update deck.gl to `10.0.0-alpha.3`, luma.gl to `^10.0.0`, loaders.gl to
`^5.0.3`, math.gl to `^5.0.5`, and Probe.gl to `5.0.0`. Import Web Mercator
utilities from `@math.gl/geospatial/web-mercator`.

This release removes the `@deck.gl-community/bing-maps` overlay package.

### Infovis and timeline packages

Install `@deck.gl-community/layers` and update imports from the former standalone packages.

| Previous import | New import |
| --- | --- |
| Infovis animation, block, text, view and Arrow helpers | `@deck.gl-community/layers/common-layers` |
| Infovis time delta, synchronized views and trace formatters | `@deck.gl-community/layers/timeline-layers` |
| `@deck.gl-community/timeline-layers` | `@deck.gl-community/layers/timeline-layers` |

The `/infovis-layers` subpath has been removed. Its time formatters are now `formatTraceTimeMs` and `formatTraceTimeRangeMs`.

### Vegetation and sky imports

Use `@deck.gl-community/layers/vegetation-layers` for `TreeLayer` and `GrassLayer`. Import `SkyboxLayer` and `ProceduralSkyLayer` from `@deck.gl-community/layers/sky-layers`. The former wind subpath exported the procedural layer as `SkyLayer`. The celestial composite retains the name `SkyLayer`.

### Wind field visualization

Rename `WindLayer` to `WindFieldLayer` and `WindLayerProps` to `WindFieldLayerProps` in
`@deck.gl-community/layers/wind-layers`. In serialized layers, use
`"@@type": "WindFieldLayer"`.

### Scene wind and splats

Import `WindEffect` from `@deck.gl-community/layers/wind-layers/wind-effect` and add it to
Deck’s `effects`. Move the former `TreeLayer` wind strength, direction and clock to
`WindEffect({strength, direction, time})`. Set `windEnabled: false` on sheltered tree
layers. For a mix of sheltered and exposed trees, use a layer for each group.

The canonical SplatLayer import is `@deck.gl-community/layers/splat-layers`. The package
root and Common Layers also export it. Remove the splat deformation props from standalone
splat layers.

## v10.0.0-alpha.3

### TreeLayer canopy colors

Explicit `getCanopyColor` results and `TreeSpec.canopyColor` now preserve authored hues,
with neutral lighting instead of botanical pigment and lifecycle recoloring. Return
`null` from a custom accessor, or leave `TreeSpec.canopyColor` unset, for the natural
species/season palette. Existing applications using explicit colors as botanical tints
will see a different result. No additional color-mode property is needed.

WebGPU transparency now follows Deck's premultiplied blend convention, avoiding excessive
brightness through overlapping surfaces. See [canopy colors](./modules/layers/api-reference/tree-layer.md#canopy-colors).

## v10.0.0-alpha.2

### TreeLayer renderer

Remove `maxCanopySplats`, `maxCanopyPixels`, and `foveationStrength` from `TreeLayer`.
If you used a preview build, remove its `quality` switch as well. Use `lodBias` to tune how
far individual leaves remain visible before switching to fitted canopy shells. Replace custom
Gaussian canopy overrides with TreeLayer materials and accessors. Use standalone `SplatLayer`
for Gaussian data. See the
[TreeLayer reference](./modules/layers/api-reference/tree-layer.md#migrating-from-the-gaussian-canopy-renderer).

## v10.0.0-alpha.1

### deck.gl v10 prerelease

Update the ecosystem dependencies together:

| Library | Version |
| --- | --- |
| deck.gl | `10.0.0-alpha.1` |
| luma.gl | `10.0.0-alpha.14` |
| loaders.gl | `5.0.0-beta.8` |
| math.gl | `5.0.0-beta.8` |
| probe.gl | `5.0.0` |

Replace `COORDINATE_SYSTEM` constants with string values: `default`, `cartesian`,
`lnglat`, `lnglat-offsets`, and `meter-offsets`. Geographic coordinates now apply
`coordinateOrigin` before projection, including `lnglat` positions.

Import device adapters from `@luma.gl/core/webgl` and `@luma.gl/core/webgpu`,
shader utilities from `@luma.gl/shaders`, and instrumentation from `probe.gl/log`
or `probe.gl/stats`. Shader-module injections move to shader plugins.

Loaders.gl consolidates format packages into `tables`, `tiles`, `tiles-3d`,
`scene`, `images`, `raster`, `pointclouds`, `geospatial`, and `ogc`. Import MVT
loaders from `@loaders.gl/tiles/mvt`, I3S utilities from `@loaders.gl/tiles-3d/i3s`,
and loader utilities from `@loaders.gl/core/loader-utils`. Respect package exports
when configuring bundler aliases. DOT loading for `ClassicGraph` must explicitly
set `loadOptions: {dot: {shape: 'plain-graph-data'}}`.

### React Fiber

`@deck.gl-community/react-fiber` is removed. The renderer moved to deck.gl, where it is
`@deck.gl/react` from v10. Change the imports from `@deck.gl-community/react-fiber` to
`@deck.gl/react`, with the same subpaths, such as `ScatterplotLayer` from `@deck.gl/react/layers`.
deck.gl's [migration guide](https://github.com/visgl/deck.gl/blob/master/docs/developer-guide/react/migrate-from-deckgl-react.md) lists the changes from the previous `@deck.gl/react`.

The root of `@deck.gl-community/react` now exports a JSX `Panel` component for the
upstream Fiber renderer. Update existing imports for the DOM `Panel` and `useReactPanel` to
`@deck.gl-community/react/legacy`. Import `DeckCanvas` from `@deck.gl-community/react`.
deck.gl 10 has no classic `DeckGL` wrapper: import `{DeckGL}` from `@deck.gl/react`, which needs
React 19.

The React `Button`, `Icon`, `LongPressButton`, `Modal`, and `ReactPanel` exports are removed.
Use `useReactPanel` with the DOM `Panel` for React content and `ModalPanelContainer`
from `@deck.gl-community/panels` for modal panels. Replace the former controls
with a native `<button>` and your application’s icon component.

### Consolidated sidebars

`SidePanelContainer` and `SidePanelContainerProps` are removed without compatibility aliases.
Use `SidebarPanelContainer` for both overlay drawers and docked side chrome:

```ts
new SidebarPanelContainer({
  side: 'left', pinned: true, hidable: true, panel: toolsPanel
});
```

- Set `pinned: true` to preserve the old docked layout. The sidebar's default side is `right`;
  set `side: 'left'` to preserve the old side-panel default.
- Replace `hidden` with `open: !hidden`, `defaultHidden` with `defaultOpen: !defaultHidden`,
  and `onHiddenChange` with `onOpenChange`, inverting the callback value.
- `hidable` now defaults to true. Use `{pinned: true, pinnable: false, hidable: false}` for
  permanent chrome without user controls. Application-owned `open` still applies even when
  hiding controls are disabled.
- Enable `pinnable` to expose pin/unpin controls. Closing releases layout space; reopening
  restores pin state, user sizing, and mounted content. Without `contentElement`, overlays
  remain available while configured pinned sidebars stay hidden.
- Remove old `side-panel-container` import paths and reference links; use the
  [sidebar reference](./modules/panels/api-reference/panel-containers/sidebar-panel-container.md).

### Declarative panel props

This is a breaking panel API cleanup. No compatibility exports or aliases are provided.

- Rename `AccordeonPanel`, `AccordeonPanelProps`, `AccordeonPanelContainer`, and
  `AccordeonPanelContainerProps` to their `Accordion…` spellings. Update direct source paths
  to `accordion-panel` and documentation links to the renamed reference page.
- Rename `SplitterPanel.onChange` to `onSplitChange` and `initialSplit` to `defaultSplit`.
  `defaultSplit` is now initialization-only. To change the ratio after mounting, use controlled
  `split` with `onSplitChange`. A supplied `split` takes precedence over the default. Controlled
  dragging requests changes and waits for the application's next value.
- Panel IDs are optional in every constructor. Each concrete panel has a stable default ID;
  supply an explicit ID when multiple instances of that kind share a parent.
- Specialized panel classes now extend `Panel<TheirPublicProps>` and render from current props.
  Use `markdownPanel.setProps({markdown})`, `tabs.setProps({panels})`, and equivalent typed
  updates directly, including when nested. Fresh definitions with stable IDs still reconcile.
- Custom subclasses should render live values in `renderContent()` rather than capture
  specialized constructor values in a permanent JSX `content` snapshot. Override
  `getChildPanels()` when implementing a composition over child definitions.
- Panel metadata and `content` accessors are read-only. Replace direct field assignments with
  `setProps`. Keep IDs stable while updating; use a new definition/ID to start a new lifecycle.

See [Panel](./modules/panels/api-reference/panel.md) and
[SplitterPanel](./modules/panels/api-reference/composite-panels/splitter-panel.md).

### `@deck.gl-community/layers`: `SplatLayer` legacy props removed

`SplatLayer` no longer accepts the top-level `source` and `hierarchy` props. Pass the source
through `getSource`, with its hierarchy in a prepared descriptor:

```ts
// Before
new SplatLayer({data: rows, source, hierarchy});
// After
new SplatLayer({data: rows, getSource: {type: 'prepared-splats', source, hierarchy}});
```

## v9.4.7

### `@deck.gl-community/layers`: tree and splat shadows

`TreeLayer` and `SplatLayer` now cast deck.gl shadows when a `LightingEffect` has a
`DirectionalLight` with `_shadow: true`; they previously forced `shadowEnabled: false` on their
sub-layers. Pass `shadowEnabled: false` to either layer to keep the old behavior. A lit
`SimpleMeshLayer` ground plane under a shadow light should also set `shadowEnabled: false`: in
deck.gl 9.4 it writes a shaded depth and shadows itself. See
[TreeLayer shadows](./modules/layers/api-reference/tree-layer.md#shadows).

### `@deck.gl-community/editable-layers`

#### Public export cleanup {/* #public-export-cleanup */}

v10 removes redundant GeoJSON aliases and implementation helpers
from `@deck.gl-community/editable-layers`. This is a breaking change to public imports:

| Removed export | Migration |
| --- | --- |
| `Position`, `Point`, `LineString`, `Polygon`, `MultiPoint`, `MultiLineString`, `MultiPolygon`, `Feature`, `FeatureCollection` | Import the same type directly from `geojson`. |
| `AnyGeoJson` | Use `SimpleFeatureCollection` for editable data, or a union of `Feature` and `FeatureCollection` from `geojson` for the former broad union. |
| `Style` | Define the styles your application uses through the layer's typed props. The old type was not used by the editing API. |
| `toDeckColor`, `utils`, `_memoize` | Move general color, array, and memoization helpers into your application or use an existing application utility. These are implementation details rather than editing APIs. |

```ts
import type {Feature, FeatureCollection, Point, Position} from 'geojson';
import type {
  Color,
  SimpleFeatureCollection,
  SimpleGeometry,
  Viewport
} from '@deck.gl-community/editable-layers';
```

`SimpleFeature`, `SimpleFeatureCollection`, `SimpleGeometry`,
`SimpleGeometryCoordinates`, and `PolygonGeometry` remain available, as do `Color`,
`Viewport`, edit-event types, and the helpers for custom edit handles. `Viewport` is
the editing mode's viewport state shape; it is distinct from deck.gl's viewport class.
Layer, widget, and edit-mode exports keep their existing names and behavior.
Imports of standard GeoJSON types preserve their geometry and property generics.

## v9.4.6

### Removed `@deck.gl-community/three`

The deprecated compatibility workspace has been removed. Import `TreeLayer`, `TreeLayerProps`,
`TreeType`, `Season`, and `CropConfig` from `@deck.gl-community/layers` instead. This is a
breaking package removal; previously published `@deck.gl-community/three` versions remain on npm.

## v9.4.3

`RadialLayout.radius` now sets the radius of the deepest hierarchy ring. Existing layouts that
compensated for oversized rings may need their radius retuned. Angular sectors use the leaf
count rather than all graph nodes, so hierarchies with visible internal nodes fill the circle.
Nodes outside the hierarchy return no position, and edges with absent endpoints return no geometry.

### `@deck.gl-community/layers`: prepared `SplatLayer`

Use `data` for a direct prepared Gaussian asset or owner rows, and `getSource` for a constant
or per-row asset. Put new hierarchies in a `{type: 'prepared-splats', source, hierarchy}`
descriptor. The compatibility form `{data: rows, source, hierarchy}` remains supported, but
cannot be combined with direct asset data or an explicit `getSource`.

Sources and hierarchies are immutable; replace them when their columns change. Submission
budgets retain minimum visible coverage and transition overlap, and do not cap GPU memory.
A tighter `maxRenderPixels` can take one frame to apply while visibility expands for the broader filter.
Planar Cartesian and Web Mercator views in the unwrapped world are supported. Wrapped world copies
(`MapView.repeat`), `GlobeView` and URL/RAD inputs report explicit unsupported-input errors.
`transparency: 'sorted'` is supported on WebGL2 and WebGPU, with additional selected-buffer memory
and per-frame CPU sorting cost. See [SplatLayer](./modules/layers/api-reference/splat-layer.md)
for input forms and rendering limits. On WebGPU, `View.clear` is rejected until the upstream
nested-render-pass path is fixed; overlapping views without clearing are supported.

#### Foliage shadows

Native `TreeLayer` foliage and `SplatLayer` ship without built-in deck.gl foliage-shadow
integration. Applications that require foliage shadows must provide them outside these renderers.

### `@deck.gl-community/layers`: native `TreeLayer`

- Import `TreeLayer` and its types from `@deck.gl-community/layers`.
- Remove `detail` and `TreeDetail`. Refinement is automatic.
- `CropConfig.radius` is now the radius in metres; older versions rendered half of it. Halve
  existing values to keep their apparent size.
- Foliage renders as Gaussian splats and winter trees show connected branches, so trees look
  different from earlier versions.
- `canopy-{species}-foliage-{tier}` sublayers are now `SplatLayer`s, so mesh-specific canopy
  overrides no longer apply. `wood-{species}-{foliage|winter}-{tier}` sublayers own the connected
  wood mesh, and the `trunks` alias applies bark overrides to it. Legacy aliases such as
  `canopy-cherry` still apply after native defaults; exact sublayer IDs take precedence.

### `@deck.gl-community/editable-layers`

Edit modes now consistently accept `SimpleFeatureCollection`, which supports Point,
LineString, Polygon and their Multi geometries, and excludes `GeometryCollection`.
This fixes exported constructors such as `TranslateMode` being incompatible with
`GeoJsonEditModeConstructor` in strict TypeScript projects.

Use `SimpleFeatureCollection` for editable data and `ModeProps<SimpleFeatureCollection>`
for custom mode handlers. Use `SimpleFeature` for individual editable features:

```ts
import type {
  ModeProps,
  SimpleFeature,
  SimpleFeatureCollection
} from '@deck.gl-community/editable-layers';

const feature: SimpleFeature = {
  type: 'Feature',
  geometry: {type: 'Point', coordinates: [0, 0]},
  properties: {}
};
const data: SimpleFeatureCollection = {type: 'FeatureCollection', features: [feature]};

function handleModeData(props: ModeProps<SimpleFeatureCollection>) {
  return props.data.features;
}
```

GeoJSON's `FeatureCollection<SimpleGeometry>` is also compatible. Validate or narrow
broader GeoJSON input before editing; `GeometryCollection` is not supported by the
edit modes. The existing `Feature` and `FeatureCollection` re-exports remain available.

#### SnappableMode strategies

Existing `new SnappableMode(customMode)` wrappers keep source-handle snapping by default.
Custom modes can implement `SnappableEditMode.getSnappingStrategy()` to choose
`ClickSnappingStrategy`, `DragSnappingStrategy`, or `SourceSnappingStrategy`; returning
`undefined` disables snapping. Strategy methods accept `ModeProps<SimpleFeatureCollection>`.
Enable edge targets with `modeConfig.edgeSnapping` and supply the current viewport.
`pickingRadius` controls the pixel threshold. Events resolve the target from the current screen
position, including the first touch click and the first corner of drag-to-draw shapes; an existing
rendered target guide is not required. Committed shapes and their preview share the resolved
pointer position. Current drag-event handle picks take priority over the last hover cache. Source drags keep the real pointer-down origin until a target
qualifies. `TransformMode` supports snapping directly and remains safe to wrap without duplicate
snap guides. The legacy `SnappableMode._handler` inspection/replacement property remains available.
Use `modeConfig.snapper` to provide a custom policy for target lookup, including external
spatial indexes. Implement `Snapper.snap` with `ModeProps<SimpleFeatureCollection>` and
omit `SnapResult.featureIndex` for external targets. Returning `null` suppresses targets
for that lookup, including source-handle translation.

The layer supplies an optional paired `ModeProps.projection` (`EditModeProjection`) for snap
targets in planar views. It accounts for `coordinateOrigin`, offset coordinate systems,
and `modelMatrix`; elevated edges retain projected depth before converting back to local data.
Standalone modes without this pair retain viewport-based projection. This does not extend
the existing unsnapped pointer-to-data conversion for offset editing; globe offsets are unverified.
Two-element coordinate origins use zero altitude without mutating the supplied array.

`additionalSnapTargets` is an array of features in the editable layer's local data frame,
before its `modelMatrix`. It carries no source-layer transform metadata. When copying
targets from a layer with a different coordinate system, origin or model matrix, convert
their coordinates before supplying them; raw coordinates from another frame are unsupported.
Set `snapToAdditionalTargetsOnly: true` to make the default snapper ignore editable-layer
features as targets while retaining them as source handles. The default remains the combined
target set. A custom `Snapper` selects its own targets and can apply the same policy directly.

#### SelectionLayer polygon selection

Polygon selection no longer waits 250 ms before calling `onSelect`. If an application relied on
that delay, schedule its own deferred work in the callback. Keep `SelectionLayer` after its
pickable target layers. Selection continues to return deck.gl GPU picking infos for visible
rendered objects, including GeoJSON and binary layer data.

## Private playground schema preview

The layer/view schema preview now rejects unknown props and invalid accessor constants. Extend a
props schema for custom layers or extension props instead of relying on unknown keys passing through.
Use `createAccessorSchema(valueSchema)` in place of the former untyped `AccessorSchema`.
Move camera fields into `viewState`/`initialViewState`; view constructor props no longer accept them.
Use upstream experimental names (`_GlobeView`, `_WMSLayer`, `_MultiIconLayer`, `_TextBackgroundLayer`)
in `@@type`. Abstract `View` is no longer accepted. See the
[schema reference](./modules/playground/api-reference/deckgl-schema.md) for the supported JSON profile.

## v9.4

Update deck.gl and luma.gl packages to `~9.4.0`. Modules that use loaders.gl require
`@loaders.gl/*@^4.4.3`.

### `@deck.gl-community/editable-layers`

`EditableGeoJsonLayer` and `SelectionLayer` now prevent primary editing gestures from
bubbling into an interleaved parent map by default. Remove application helpers that disable
and re-enable map drag handlers solely for editing. The layer leaves handler enabled states
unchanged and returns primary navigation to the map in `ViewMode` or inactive selection.
If the application owns gesture coordination, set `autoPreventMapInteractions: false` on
both the editable and selection layers. Right-button navigation, wheel zoom, and multi-touch
gestures retain their existing behavior.

### `@deck.gl-community/panels`

Panel APIs now use panel-oriented names consistently:

| v9.3 name | v9.4 replacement |
| --- | --- |
| `WidgetPanel` | [`Panel`](/docs/modules/panels/api-reference/panel) |
| `WidgetPanelTheme` | [`PanelTheme`](/docs/modules/panels/api-reference/panel-theme) |
| `WidgetPanelThemeMode` | `PanelThemeMode` |
| `AccordionWidgetContainer` | [`AccordionPanelContainer`](/docs/modules/panels/api-reference/composite-panels/accordion-panel) |
| `TabbedWidgetContainer` | [`TabbedPanelContainer`](/docs/modules/panels/api-reference/composite-panels/tabbed-panel) |
| `ColumnWidgetContainer` | [`ColumnPanelContainer`](/docs/modules/panels/api-reference/composite-panels/column-panel) |
| `PanelBox` | [`BoxPanelContainer`](/docs/modules/panels/api-reference/panel-containers/box-panel-container) |
| `PanelModal` | [`ModalPanelContainer`](/docs/modules/panels/api-reference/panel-containers/modal-panel-container) |
| `PanelSidebar` | [`SidebarPanelContainer`](/docs/modules/panels/api-reference/panel-containers/sidebar-panel-container) |
| `PanelFullScreen` | [`FullScreenPanelContainer`](/docs/modules/panels/api-reference/panel-containers/full-screen-panel-container) |
| `ToolbarPanelContainer` | [`ToolbarComponent`](/docs/modules/panels/api-reference/panel-components/toolbar-component) |
| `ToastPanelContainer` | [`ToastComponent`](/docs/modules/panels/api-reference/panel-components/toast-component) |
| `useEffectiveWidgetPanelThemeMode` | `useEffectivePanelThemeMode` |

Additional migration steps:

- Pass ordered `Panel[]` arrays to composite panels instead of `PanelRecord` maps.
- Pass a `panel` directly to shell containers. The descriptor-style `container` input and the
  `PanelContentContainer`, `PanelContentRenderer`, and `asPanelContainer` helpers were removed.
- Replace `WidgetHost` with
  [`PanelManager`](/docs/modules/panels/api-reference/managers/panel-manager) outside deck.gl. Inside
  deck.gl, wrap a component with
  [`PanelWidget`](/docs/modules/widgets/api-reference/panel-widget) or use a named panel widget.
- Import `createStudioSettingsWidget` and `updateStudioSettingsWidget` from
  `@deck.gl-community/widgets`.
- Rename the `icon` prop on modal and sidebar containers to `triggerIcon`.

### `@deck.gl-community/react`

Rename the React panel exports:

| v9.3 name | v9.4 replacement |
| --- | --- |
| `WidgetPanel` | [`Panel`](/docs/modules/react/api-reference/panel) |
| `WidgetPanelProps` | `PanelProps` |
| `WidgetPanelThemeMode` | `PanelHostThemeMode` |


### `@deck.gl-community/graph-layers`

#### Graph loader imports

`DOTGraphLoader` from `@deck.gl-community/graph-layers` has been removed. Import
`DOTLoaderWithParser` from `@loaders.gl/graphs/dot-loader` for synchronous parsing or
parser-bearing loader use. Pass graph URLs directly to `GraphLayer.data` with
`loaders: [DOTLoaderWithParser]` and a `layout`; the layer converts the parsed
records and creates its own engine. Already loaded graphs can also be passed to
`data`. A custom `graphLoader` callback is unnecessary for normalized loader output.
DOT syntax validation and strict-graph behavior follow loaders.gl. The loader returns
plain graph data instead of Arrow data, and the old `dot.version` option is removed.


## v9.3

### Dependencies

- Requires `deck.gl@~9.3.0-beta.1` or later.
- Requires `@luma.gl/*@~9.3.2` or later.
- Requires `@loaders.gl/*@^4.4.1` or later.

### `@deck.gl-community/panels` / `@deck.gl-community/widgets`

- New package: `@deck.gl-community/panels` now owns panel composition, standalone mounting, panel containers, theming, and related standalone UI.
- `@deck.gl-community/widgets` is now the deck-facing wrapper layer for panel-based deck.gl widgets.
- Migration:
  - Import panel definitions and panel containers from `@deck.gl-community/panels`
  - Pass those panel definitions into wrapper widgets from `@deck.gl-community/widgets`
- New preferred widget wrapper names:
  - `BoxPanelWidget`
  - `ModalPanelWidget`
  - `SidebarPanelWidget`
  - `FullScreenPanelWidget`
- Compatibility aliases `BoxWidget`, `ModalWidget`, and `SidebarWidget` were
  removed in v9.4.

### `@deck.gl-community/editable-layers`

- The `@deck.gl-community/layers` peer dependency has been bumped from `^9.2.0-beta` to `^9.3.0`.

## v9.2

### `@deck.gl-community/editable-layers`

- Breaking change: `DrawPolygonMode.modeConfig.preventOverlappingLines` has been renamed to `allowSelfIntersection` with **inverted** logic.
  - Replace `{preventOverlappingLines: true}` → `{allowSelfIntersection: false}` (or simply omit — this is now the default)
  - Replace `{preventOverlappingLines: false}` → `{allowSelfIntersection: true}`

### `@deck.gl-community/leaflet`

- Breaking change: `DeckLayer` has been renamed to `DeckOverlay`.
  - Replace all imports and usages: `import {DeckLayer} from '@deck.gl-community/leaflet'` → `import {DeckOverlay} from '@deck.gl-community/leaflet'`

### `@deck.gl-community/graph-layers`

- Deprecation: Graph style constants are now defined using literals instead of objects.
  - Replace deprecated `NODE_TYPE.CIRCLE` with `'circle'`, `EDGE_TYPE.LINE` with `'line'`, etc.
- Deprecation: `GraphLayer` now groups styling under a `stylesheet` prop.
  - Replace `nodeStyle` / `edgeStyle` with `stylesheet.nodes` and `stylesheet.edges`.
- Deprecation: `graph` prop on `GraphLayer` is being phased out. Provide graphs via the `data` prop instead (supports `GraphEngine`,
  `Graph`, or raw `{nodes, edges}`/edge arrays) and supply a `layout` when the layer must build the engine for you.
- Breaking change: `JSONLoader` only normalizes raw JSON payloads. Pass `Graph` instances directly to `GraphLayer.data` rather than
  routing them through the loader.
