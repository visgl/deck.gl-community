# What's New

This page lists module additions and major changes in each release. For detailed release notes, see the [repository changelog](https://github.com/visgl/deck.gl-community/blob/master/CHANGELOG.md).

## Unreleased

- **editable-layers** delivers pointer edits asynchronously on WebGL and WebGPU.
  See the [upgrade guide](./upgrade-guide.md#unreleased) for callback timing, drag ownership and overlapping hits.
- **editable-layers** uses the pressed handle for touch edits without requiring a prior hover.
- **editable-layers** widens polygon strokes during picking on WebGL and WebGPU without changing their visible width.

- All modules and examples use deck.gl `10.0.0`, luma.gl `^10.0.6`, loaders.gl
  `^5.0.10` and math.gl `^5.0.6`. See the [upgrade guide](./upgrade-guide.md#unreleased).
- **layers:** `TreeLayer` casts and receives deck.gl 10's cascaded `LightingEffect` shadows on
  WebGL2 and WebGPU. `SplatLayer` casts them on WebGL2.
- **editable-layers:** `EditableGeoJsonLayer` reuses unchanged selections and avoids
  rebuilding paths when selection changes. `ModifyMode` reuses existing edit handles
  on pointer moves and supports selected geometries with over 150,000 positions.
- **playground:** schemas cover the `autoDepthBias` and `shadowEnabled` layer props and the
  `TileLayer` `lodStrategy` and `_maxNewTilesPerFrame` props.
- **layers:** [GlobeAtmosphereLayer](./modules/layers/api-reference/sky-layers.md#globe-atmosphere)
  draws a sunlit blue limb and a night side over a `GlobeView` globe or 3D tiles. `SkyLayer`
  now draws it on globes by default; pass `atmosphere: false` to keep the previous look.
  The night side is strong from space and fades out as the camera descends.
  The default halo fades to zero 100 km above the surface. Set `atmosphere: {haloHeight: 0}`
  on `SkyLayer` to keep just the thin limb and night shading.

## v10.0.0-alpha.4

- **editable-layers:** `SelectionLayer` passes the drawn shape to `onSelect` as `selection`, a
  GeoJSON polygon with the selection type. Applications can select objects by position inside
  the shape instead of by visible pixels. See [`onSelect`](./modules/editable-layers/api-reference/layers/selection-layer.md#onselect-function-required).

- **layers:** [PinLayer](./modules/layers/api-reference/pin-layer.md) renders 3D pushpins on maps
  and globes. Import it from `@deck.gl-community/layers/common-layers`.
- **layers:** [WindEffect](./modules/layers/api-reference/wind-effect.md) supplies scene wind for
  photoreal trees and `WindExtension`. Migrate tree-level `windStrength`, `windDirection`
  and `windTime` to the effect’s `strength`, `direction` and `time`. Use `windEnabled: false`
  to shelter a tree layer. Standalone Gaussian splats are wind-independent.
- **layers:** [WindFieldLayer](./modules/geo-layers/api-reference/wind-layer.md) replaces the
  former `WindLayer` export for station-based wind visualization.
- **layers:** [SplatLayer](./modules/layers/api-reference/splat-layer.md) is available from
  `@deck.gl-community/layers/splat-layers`. Existing imports remain available.
- **layers:** experimental [EdgeMarkerLayer](./modules/layers/api-reference/edge-marker-layer.md)
  shows targets as rings inside the viewport margins and docks arrows for targets outside the
  margins, behind the camera, or beyond the globe horizon. Import it from
  `@deck.gl-community/layers/common-layers`.
- **layers:** experimental [OrbitLayer](./modules/layers/api-reference/orbit-layer.md) draws
  satellites from OMM JSON or TLE element sets. SGP4 runs in a worker, and the layer
  interpolates between samples. It draws the orbit and ground track of a selected satellite
  on `GlobeView` and `MapView`. Import it from `@deck.gl-community/layers/space-layers`.
- **layers:** [ZoomOpacityExtension](./modules/layers/api-reference/zoom-opacity-extension.md)
  fades layers by viewport zoom on WebGL2 and WebGPU.
- **layers:** Moved the infovis primitives into the [common and timeline subpaths](./upgrade-guide.md#infovis-and-timeline-packages).

- **layers:** Import [SelectionPulseExtension](./modules/layers/api-reference/selection-pulse-extension.md)
  from `@deck.gl-community/layers/extensions`. The existing imports remain available.
- **layers:** [SplatLayer](./modules/layers/api-reference/splat-layer.md#scene-assets-and-installation) supports worker-backed RAD and static scenes. Existing prepared layers can opt into shared scene sorting with a sort domain.
- **layers:** The [Coit RAD scene example](/examples/layers/coit) streams a Gaussian-splat capture on WebGPU.
- **layers:** [RasterSourceLayer](./modules/layers/api-reference/source-layer.md#projected-rasters)
  accepts `resolveCRSDefinition` for source identifiers that need a projected or geographic CRS
  definition. Both CPU and GPU bitmap placement use the resolved definition.

- **react-fiber:** removed. The renderer moved to deck.gl, where it is `@deck.gl/react` from v10.
  See the [upgrade guide](./upgrade-guide.md#react-fiber).
- **react:** [`DeckCanvas`](./modules/react/api-reference/deck-canvas.md) attaches several
  React presentation canvases to one application-owned Deck, each with its own views, layers
  and widgets. Import it from `@deck.gl-community/react`.

## v10.0.0-alpha.3

- **layers:** TreeLayer honors authored canopy RGB through `getCanopyColor` and
  `TreeSpec.canopyColor`, while `null` retains the natural species/season palette.
  RGB updates retain geometry and cached culling. SelectionPulseExtension retains
  mature-leaf and spatial culling optimizations. WebGPU trees now emit premultiplied
  color for Deck's standard blend state. See [canopy colors](./modules/layers/api-reference/tree-layer.md#canopy-colors).

## v10.0.0-alpha.2

- **Breaking:** [TreeLayer](./modules/layers/api-reference/tree-layer.md) uses procedural wood,
  foliage, and crops for all eight species on WebGL2 and WebGPU. Fitted canopies and individual
  leaves share a foliage palette as detail changes. Replace the Gaussian canopy controls with
  `lodBias` as described in the [upgrade guide](./upgrade-guide.md#treelayer-renderer).

## v10.0.0-alpha.1

- **Breaking:** adopt deck.gl `10.0.0-alpha.1`, luma.gl `10.0.0-alpha.14`,
  loaders.gl and math.gl `5.0.0-beta.8`, and probe.gl `5.0.0`.
  Applications must update their peer dependencies together. See the [upgrade guide](./upgrade-guide.md#react-fiber).

Gallery pages, inline documentation examples, and all 37 standalone HTML examples now share an iPhone-compatible fullscreen button.

- **panels:** `FullScreenComponent` and `FullScreenController` add native fullscreen with a
  viewport fallback for unsupported or rejected requests, including iPhone browsers. They
  preserve visualization state, manage focus and background scrolling, and clean up on removal.
  See [Fullscreen controls](./modules/panels/api-reference/panel-components/full-screen-component.md).

- **react-fiber:** the `DeckGL` root matches `@deck.gl/react`, new `<deckWidget>` and `<deckEffect>`
  elements add deck.gl widgets and effects from the React tree, and `/mapbox` and `/maplibre` roots attach to map overlays.
  The elements are now `<deckLayer>`, `<deckView>`, `<deckWidget>` and `<deckEffect>`.
  Every built-in deck.gl layer, view, widget and effect has a component, imported from a subpath named after its
  module, such as `<ScatterplotLayer>` from `/layers`, and `createLayerComponent` wraps custom classes.
  The `/mapbox` and `/maplibre` roots take a `map` prop and attach their overlay to it, and `createDeckGL`
  takes an `attach` option for custom overlays.
  A new `/google-maps` root renders into a `GoogleMapsOverlay` and attaches it to the `google.maps.Map`
  in its `map` prop. See [Using with Google Maps](https://github.com/visgl/deck.gl/blob/master/docs/developer-guide/react/base-maps/using-with-google-maps.md).
  See the [upgrade guide](https://github.com/visgl/deck.gl/blob/master/docs/developer-guide/react/migrate-from-deckgl-react.md).

- Panels: `BoxPanelContainer.headerPanel` keeps key controls visible and mounted when an Infobox is collapsed, including pinnable boxes.

- **Website:** fix the mobile navigation drawer, replace generic gallery artwork with
  dedicated example captures, and render the Vega demos on their example pages.
  Missing previews are labeled explicitly and gallery thumbnail mappings are checked during builds.

- **widgets:** [`DeckPanel`](./modules/widgets/api-reference/deck-panel.md) renders caller-defined
  scenes in panel canvases on a shared Deck using the 9.4 multi-canvas API, with or without
  a root canvas. Try the [standalone example](/examples/widgets/deck-panel) or the inline docs demo.

- **Breaking: basemap-layers has moved to [tangram.gl](https://github.com/visgl/tangram.gl).** The community package, style-spec entry point and basemap examples have been removed. See the [migration note](./modules/basemap-layers/README.md). Shared tile/MVT layers remain in geo-layers.

- **editable-layers:** click-to-draw modes work again under React `<DeckGL>` with child base maps
  such as `<Map>`. Native clicks now use deck.gl's input element instead of only its canvas.

- `EditableGeoJsonLayer` and `SelectionLayer` read the pointer on the level of the point a map
  camera orbits when no layer is `pickable: '3d'`. Before, a camera lifted with viewState
  `position: [0, 0, z]`, as deck.gl's terrain controller sets it, drew, edited and selected
  metres from the cursor, more with pitch and towards the edges of the view.

- **Breaking:** consolidate overlay and docked side chrome in `SidebarPanelContainer` with
  independent pin/open state and user pin/hide controls. Remove `SidePanelContainer` without
  aliases; migrate visibility to `open` / `onOpenChange`. Content stays mounted across modes.

- **Breaking panels API:** specialized panels render from typed live props; rename
  `AccordeonPanel` to `AccordionPanel`, splitter `onChange` to `onSplitChange`, and
  `initialSplit` to `defaultSplit`. Controlled `split` is authoritative during dragging.
  No compatibility names are exported. See the upgrade guide.

- Panels adds constructor components and automatic host resizing to `PanelManager`,
  declarative accordion expansion and initial tab selection, and an updated guide
  to composition, controlled state, canvas chrome, and dynamically loaded Monaco.

- Community examples and inline demos use shared sleek-dark panel chrome. Playground accepts a
  panel preset or custom theme through `theme`, including its editors and example picker.

- Shorter [`TreeLayer`](/docs/modules/layers/api-reference/tree-layer) and
  [`SplatLayer`](/docs/modules/layers/api-reference/splat-layer) reference pages. The
  [Seasonal Farm](/examples/vegetation-layers/seasonal-farm) TreeLayer demo uses a settings panel for season,
  crops, wind, size, crown characteristics and canopy budgets, with no text drawn over the canvas.
  The Tree Lab example is removed.

- **Breaking:** `SplatLayer` drops the legacy top-level `source` and `hierarchy` props. Pass
  sources through `getSource`; see the [upgrade guide](./upgrade-guide.md).

- `SplatLayer` and `TreeLayer` render on `GlobeView`, including MapLibre's globe projection through
  `MapLibreOverlay`. Before, they threw an unsupported-projection error. Gaussians, wood and crops
  keep an east-north-up pose at each owner, unchanged when the globe switches to Web Mercator above
  zoom 12, and the globe hides its far side.

## v9.4.8

- `BasemapLayer` reads glyph bitmaps containing only the border without treating their ink as missing.

- Panels adds compact translucent `sleek-light` and `sleek-dark` presets, custom theme
  definitions, and preset-aware nested inheritance and inversion.

- Panels adds permanent header, footer, and side chrome and optional pinning on `BoxPanelContainer`.
  Opt into docking with `PanelManager.contentElement`; nested panels can adapt through
  `usePanelContainerState()`. See [canvas chrome](./modules/panels/api-reference/panel-containers/canvas-chrome.md).

- Panel content can be embedded with `mountPanel`, `ReactPanel`, and `useReactPanel`.
  React hosts accept sleek presets and custom theme definitions; React-owned content
  retains its context and follows panel mount policies. Collapsing a pinned box releases
  its docked space and leaves a compact title bar for restoring the panel.

## v9.4.7

- v9.4.7 also publishes the v9.4.6 changes below, whose npm release was interrupted after only
  `@deck.gl-community/react` published.

- Breaking change for v10: editable-layers removes nine standard
  GeoJSON type re-exports, unused `AnyGeoJson` and `Style` aliases, and the generic
  `toDeckColor`, `utils`, and `_memoize` exports. Import GeoJSON types from `geojson`;
  use the package's `Simple*` types for editable data. See the
  [public export migration](./upgrade-guide.md#public-export-cleanup).

- `EditableGeoJsonLayer` tooltips are no longer pickable. Before, hovering a measurement tooltip
  (such as the one left under the cursor after finishing a `DrawLineStringMode` line) made
  `ModifyMode` throw and passed the tooltip to modes as if it were a feature.
- The `layers`, `geo-layers`, `infovis-layers`, `timeline-layers` and `graph-layers` ESM builds load
  in Node's native ESM loader (Vitest, SSR): shader-module imports such as `./splat.wgsl` now carry
  their `.js` extension.
- `TreeLayer` connected wood now follows `updateTriggers.getTrunkColor`, `getCoverageWeight` and
  authored wind changes. Before, the wood kept its old values until its data changed.

- `SplatLayer` and `TreeLayer` no longer throw when a `MapView` repeats wrapped world copies
  (`repeat: true`, as `MapboxOverlay`/`MapLibreOverlay` set from `renderWorldCopies`). Gaussians
  render in the primary world copy only, so apps no longer need to drop the layer at low zoom.

- `TreeLayer` no longer rewrites every canopy color and crop attribute when an unrelated prop
  changes, such as `windTime`, `opacity` or `highlightedObjectIndex`. Extension accessors and their
  update triggers now reach the wood, crop and canopy sub-layers.

- `EditableGeoJsonLayer` in interleaved MapLibre/Mapbox maps keeps only the presses the mode uses
  (edit handles, drag-to-draw) from the map, so the map pans and clicks while drawing by clicks or
  in `ModifyMode`. Custom drag modes can declare their presses with `EditMode.ownsPointerDown()`.

- [`SelectionPulseExtension`](/docs/modules/layers/api-reference/selection-pulse-extension) (new)
  pulses selected objects on the GPU. A selection change writes one value per object from
  `getSelected`; each animation frame sets only uniforms, so a pulse reruns no color accessor and
  uploads no attributes. It works on deck.gl layers with the GLSL `DECKGL_FILTER_COLOR` hook, such
  as `ScatterplotLayer`, `ColumnLayer`, `PolygonLayer` and `SimpleMeshLayer`, and on `TreeLayer`
  and `SplatLayer` in WebGL2 and WebGPU.

- `TreeLayer` and `SplatLayer` cast and receive deck.gl shadows under a `LightingEffect` light with
  `_shadow: true` (WebGL2), including the translucent canopy, wind, picking and interleaved maps.
  Set `shadowEnabled: false` to keep trees from casting, as before. See
  [TreeLayer shadows](/docs/modules/layers/api-reference/tree-layer#shadows).

## v9.4.6

- **Breaking:** Removed the deprecated `@deck.gl-community/three` compatibility workspace. Import
  `TreeLayer` and its types from `@deck.gl-community/layers`.

- `TreeLayer` and `SplatLayer` spend about a quarter of the CPU time per moving frame over large
  groves: a generated 17,000-tree orchard with ~15,000 crowns in view orbits at ~11 ms instead of
  ~48 ms per frame, with the same rendered selection. Trees crossing the view edge keep their
  instance slots and upload only their own rows, optical fades rewrite only the changed coverage, and
  the shared canopy budget no longer schedules refinements once the coverage floor exhausts it. A
  controlled `highlightedObjectIndex` now highlights that source tree or owner in every wood, canopy
  and crop partition, as `autoHighlight` does.

## v9.4.5

- `TreeLayer` and `SplatLayer` canopies stay visible in interleaved `MapboxOverlay`/`MapLibreOverlay`
  maps after zooming or panning: the Gaussian depth pre-pass now clears its private target instead
  of inheriting the basemap's `clearCanvas: false`. Small camera moves and orbits keep the shared
  canopy budget rather than refining every visible crown, and `autoHighlight` highlights the hovered
  tree across wood and canopy sub-layers instead of unrelated trees at the same row index.

## v9.4.3

- `SharedTile2DLayer` and `SharedTileset2D` skip tiles beyond the horizon in a `GlobeView`, as deck.gl's
  `TileLayer` does, instead of requesting the far side of the globe. `BasemapLayer` vector and hillshade
  sources on a globe request fewer tiles as a result.

- [`VolumetricVideoLayer`](/docs/modules/layers/api-reference/volumetric-video-layer) (new)
  turns MP4/MOV frames into a GPU-rendered image-X/image-Y/time volume with `currentFrame`,
  `frameTrail`, native-pixel sampling, and GPU static-pixel removal. The
  [community-site demo](/examples/layers/volumetric-video) uses shared device tabs and a settings panel;
  the standalone version supports local MP4/MOV files and a WebGL/WebGPU toggle. Static filtering
  applies to every frame, including the selected frame. Both demos include stabilized camera controls
  and bounded GPU history
  that preserves the last working volume on allocation failure. Later valid
  seeks recover from decode failures, failed writes cannot expose stale frame identities,
  and GPU filter retries restore playback controls. Metadata callbacks can replace the
  live layer without discarding its newly allocated history.

- `SnappableMode` adds optional edge snapping and mode-specific click, drag, and source-handle
  strategies for drawing and editing. Initial clicks and drag-to-draw corners resolve targets before a guide is rendered.
  Committed shapes use the same snapped position as their preview, and drag events provide the
  current handle picks even before a pointer move is cached. Existing custom wrappers remain supported. Edge proximity
  is measured in screen pixels, including Cartesian views and bounded elevated segments. Layer-provided projection accounts for
  offset origins and model matrices, retaining local coordinates in snap results and padding
  omitted origin altitude with zero. Additional targets must be converted to the editable data frame.
  `modeConfig.snapper` accepts a custom `Snapper` policy; external targets omit editable feature indexes.
  `modeConfig.snapToAdditionalTargetsOnly` makes the default policy target only supplied external
  features while retaining editable-layer source handles.

- `SelectionLayer` polygon selection masks the full picking rectangle, fixing false positives
  outside wide, diagonal, and concave lassos. It keeps GPU picking and initializes the temporary
  mask synchronously instead of waiting 250 ms.

- Added a compact TreeLayer demo with eight species, seasons, crops, wind and picking.

- Editable layers support overlaid MapLibre/Mapbox input targets. Selection masks the full lasso,
  keeps `guideType` features selectable, and resumes editing after two-finger navigation.

- **react-fiber POC:** `DeckCanvas` attaches multiple React presentation canvases to
  one shared Deck, with scoped views, layers and widgets. A four-city standalone
  example demonstrates independent maps, shared hover state and canvas cleanup.

- Private Vega renderer: a shared declarative US-map-to-stacked-bars example moves 24,669 places from SandDance’s historical sample with GPU position/size transitions in the playground, gallery and inline docs, with smooth 2D/3D camera and lighting transitions.

- Private Vega renderer: geographic polygon/path vertices, colors and outline widths now use GPU transitions when projection signals change.

- Private Vega renderer: projected GeoJSON shape marks with holes and separate polygons, geographic point symbols, and GPU circle/square lifecycle transitions. A shared declarative geospatial example is available in the playground and inline module docs.

- The private Vega renderer adds circle/square symbols and stable GPU cuboid entry/exit transitions, with a shared declarative filtering example.

- Added reusable `SplatLayer` with direct prepared assets, constant/per-row `getSource`, heterogeneous instances, affine transforms, shared refinement budgets, optical transitions and WebGL2/WebGPU rendering. Camera culling includes the filtered footprint, including reduced-resolution targets. Existing `source` callers remain compatible; prepared sources support globally sorted alpha blending with compatible sources batched together and working buffers retained through refinement; streamed RAD and file-backed scene rendering remain separate upstream work.

- Native `TreeLayer` foliage and `SplatLayer` ship without built-in deck.gl foliage-shadow integration. Applications that require foliage shadows must provide them outside these renderers.

- `TreeLayer` moves to native vis.gl rendering with one `getTree` traits accessor, Gaussian foliage, connected wood, eight species, explicit crops and GPU wind. Canopy refinement is per owner within SplatLayer's shared budget, and foliage uses SplatLayer's weighted order-independent compositing path by default. Woody refinement selects opaque meshes with structural roots retained at a distance. The old import temporarily re-exports the same constructor.

- The playground adds a **Vega** tab with live JSON editing and shared declarative unit-layout and bar-chart examples.

- A private, unpublished [Vega renderer experiment](./modules/playground/vega-layers.md) ports SandDance’s MIT-licensed Vega/deck.gl renderer to vis.gl 9.4, with animated unit-layout examples and upstream attribution.

- The BasemapLayers overview includes a synchronized comparison with MapLibre, with map, globe, and first-person views.

- The standalone playground adds local JSON, GeoJSON, CSV, and Arrow IPC uploads with Arrow inspection and `datasource://source-id` layer references.
- Graph layouts support validated prop-update hooks; `SimpleLayout` refreshes positions when its accessor changes.

- `GraphLayer.layoutTransitionDuration` enables opt-in position interpolation independently of layout redraw throttling.

- The graph viewer includes a live mini-map with click-to-recenter navigation. The playground
  adds a declarative graph overview using two `OrthographicView`s and one shared `GraphLayer`.

## v10 — In Development

Support for the upcoming deck.gl v10 is in development.

## v9.4

Released: September 7, 2026

- **WebGPU support:** expanded rendering support across editable geometry, global grids, graph layers, and time-series layers. Support varies by module and layer.
- **geo-layers:** new wind and GPU particle visualization, image-based terrain, and weather-field interpolation.
- **layers:** new dependency arrows, plus WebGPU support for path outlines and directional path markers.
- **infovis-layers:** new animation, interval-block, and time-delta layers.
- **widgets and panels:** new color legends, reusable panel components, floating dialogs, and binary and Apache Arrow data previews.
- **react-fiber — new module:** a community fork of the React Fiber renderer for composing deck.gl layers and views as React elements, with a [migration guide](https://github.com/visgl/deck.gl/blob/master/docs/developer-guide/react/migrate-from-deckgl-react.md) for `@deck.gl/react` applications.
- **editable-layers:** isolates edits from interleaved MapLibre/Mapbox pans, keeps `guideType` features selectable, and resumes editing after two-finger navigation.

## v9.3

Released: April 15, 2026

- **basemap-layers — new module:** renders MapLibre and Mapbox style documents directly with deck.gl, with separate map-style loading and evaluation utilities.
- **three — new module:** Three.js integration experiments, including a layer for rendering varied, seasonal 3D forests.
- **geo-layers:** shared tile loading and caching across layers and views, plus a tile-grid visualization layer.
- **layers:** new skybox rendering for flat-map, globe, and first-person views.
- **react:** React 19 support alongside React 18.

## v9.2

Released: February 20, 2026

- **widgets — new module:** deck.gl view controls, including pan buttons and a zoom slider.
- **timeline-layers — new module:** compact time-series layers, including horizon graphs, stacked horizon graphs, time axes, and vertical grids.
- **graph-layers:** declarative graph data and unified stylesheets, directional edge arrows, and new layouts for directed acyclic graphs, radial graphs, hive plots, and graphs with parallel edges.
- **editable-layers:** polygon-hole drawing and validation, updated GeoJSON types, and geometry-editing improvements.
- **leaflet:** `DeckLayer` renamed to `DeckOverlay` for consistency with other deck.gl integrations.

## v9.1

Released: July 8, 2025

- **geo-layers — new module:** global-grid visualization with pluggable decoders for A5, H3, S2, geohash, and quadkey.
- **infovis-layers — new module:** compact time-series visualization and utilities for non-geospatial views.
- **leaflet:** published integration module and a working website example.
- **graph-layers:** partial modernization of the graph visualization codebase.

## v9.0

Released: November 20, 2024

- **editable-layers — new module:** a community fork of nebula.gl for interactive geometry editing, including circle and ellipse geometry properties.
- Added deck.gl v9 support to selected community modules.

## Earlier releases

- **layers — new module (December 2023):** reusable community layers, initially including tile-source and data-driven 3D tile layers.
- **graph-layers — new module (April 2023):** graph visualization forked from the archived graph.gl repository.

### Experimental playground SQL adapter

The optional `@deck.gl-community/playground/sql` entry point connects math.gl's SQL parser to
loaders.gl's Arrow query engine through the existing query-provider contract. Named parameters,
relational queries, catalog discovery, JSON-backed upload field access, input invalidation and
optional stable picking IDs are supported. The standalone **SQL filtered points (POC)** example
demonstrates parameterized filtering and ordering over named Arrow tables. See the SQL provider
API for supported upstream operations and host responsibilities.
