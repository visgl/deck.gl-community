# deck.gl-community CHANGELOG

## v10.0.0-alpha.4

- Upgrade to deck.gl `10.0.0-alpha.3`, luma.gl `^10.0.0`, loaders.gl
  `^5.0.3`, and math.gl `^5.0.5`. Fullscreen effects use luma.gl's effect definitions.
- Remove the standalone Arrow, Bing Maps, Geo, Infovis, and Timeline workspaces.
  Find the supported layer entry points in the [upgrade guide](docs/upgrade-guide.md#v1000-alpha4).
- Add PinLayer, EdgeMarkerLayer, OrbitLayer, and ZoomOpacityExtension.
- Stream RAD and static Gaussian splat scenes with SplatLayer, and supply scene wind with WindEffect.
- Resolve source CRS definitions in RasterSourceLayer and expose the drawn selection polygon in SelectionLayer.
- Move the React Fiber renderer to deck.gl and expose the community panel bridge from
  `@deck.gl-community/react`. See [What's New](docs/whats-new.md#v1000-alpha4) for the full list.

## v10.0.0-alpha.3

- `TreeLayer` now preserves authored canopy hues through `getCanopyColor` and
  `TreeSpec.canopyColor`; return `null` for natural species and season colors.
  Natural and authored colors can share one layer, without a separate mode property (#1095).
- **Behavior change:** explicit canopy colors bypass botanical pigment and lifecycle recoloring.
  Unlit foliage displays authored RGB directly. See the [upgrade guide](docs/upgrade-guide.md#v1000-alpha3).
- Keep cached tree geometry and detail selection during RGB updates and transitions, and retain
  mature-leaf shading, conservative culling and opaque blending with `SelectionPulseExtension`.
- Correct premultiplied WebGPU transparency and match authored shell lighting to resolved leaves.

## v10.0.0-alpha.2

- **Breaking:** Replace the Gaussian `TreeLayer` canopy with procedural wood, foliage, and crops
  across all eight species on WebGL2 and WebGPU. Use `lodBias` in place of the Gaussian canopy
  budget controls. Fitted canopies and individual leaves share a foliage palette across detail levels.

- Keep tree shadows stable through zoom and LOD changes, retain nearby small-tree detail,
  and reduce branch and foliage render work while preserving conservative culling.
- Update Seasonal Farm and the TreeLayer API and migration documentation (#1065).
- Add a 20,000-tree development playground and repeatable WebGL2/WebGPU benchmark (#1078).
- Add a React Fiber Google Maps root, attach map overlays through a `map` prop, and
  cover widget and StrictMode behavior (#1085, #1089, #1090, #1091).

## v10.0.0-alpha.1

- **Breaking:** Require deck.gl `10.0.0-alpha.1` and luma.gl `10.0.0-alpha.14`.
  Update loaders.gl and math.gl to `5.0.0-beta.8` and probe.gl to `5.0.0` (#1079).
- Migrate to string coordinate systems, consolidated loader packages, and shader
  plugins. See the [upgrade guide](docs/upgrade-guide.md#v1000-alpha1).
- Temporarily skip the unreleased WebGPU terrain height-map integration check.
  FlameTrailLayer WebGPU tests continue to run against the published SDK.

## v9.4.10

- Panels: `BoxPanelContainer.headerPanel` keeps key controls visible and mounted when an Infobox is collapsed, including pinnable boxes.

## v9.4.9

- **Breaking:** consolidate overlay and docked side chrome in `SidebarPanelContainer` with
  independent pin/open state and user pin/hide controls. Remove `SidePanelContainer` without
  aliases; migrate visibility to `open` / `onOpenChange`. Content stays mounted across modes.

- **Breaking panels API:** specialized panels render from typed live props; rename
  `AccordeonPanel` to `AccordionPanel`, splitter `onChange` to `onSplitChange`, and
  `initialSplit` to `defaultSplit`. Controlled `split` is authoritative during dragging.
  No compatibility names are exported. See the upgrade guide.

- Simplify standalone panel setup with initial components and automatic resize handling; expose accordion state and initial tab selection on panel classes. Refresh panel guides and references, and defer the Monaco runtime bridge until editor content mounts.

- Use current panel containers, React/HTML content bridges, and shared sleek-dark styling throughout community examples and inline demos. Add an optional Playground theme for sidebar, editor, and picker styling.
- Render `SplatLayer` and `TreeLayer` on `GlobeView`, including MapLibre's globe through `MapLibreOverlay`, instead of throwing. Gaussians, wood and crops keep an east-north-up pose at each owner across the zoom-12 switch to Web Mercator, and the globe hides its far side (#985).

## v9.4.8

- Read border-only glyph bitmaps without treating them as missing ink in `BasemapLayer` (#973).
- Add compact translucent `sleek-light` and `sleek-dark` panel presets, custom theme definitions, and preset-aware nested inheritance and inversion (#977).
- Add header, footer, and hidable side panels and optional box pinning around an application-owned `PanelManager.contentElement`; nested panels can observe container state (#976).
- Embed panels with `mountPanel`, `ReactPanel`, and `useReactPanel`, preserving React context and supporting inherited or custom themes. Collapsing a pinned box releases its docked space and leaves a compact restore bar (#978).

## v9.4.7

- Publish the v9.4.6 changes to npm. The v9.4.6 release run was cancelled after only `@deck.gl-community/react` published, so every other package moves from v9.4.5 to v9.4.7 and also includes the v9.4.6 notes below.
- Cast and receive deck.gl shadows in `TreeLayer` and `SplatLayer` under a `LightingEffect` `DirectionalLight` with `_shadow: true` (WebGL2 only). Set `shadowEnabled: false` to keep trees from casting, as before (#969).
- Add `SelectionPulseExtension`, which pulses selected objects on the GPU: a selection change writes one value per object, and each animation frame sets only uniforms (#965).
- Keep `TreeLayer` sub-layer attributes when an unrelated prop such as `windTime`, `opacity` or `highlightedObjectIndex` changes, instead of recomputing every canopy color and crop attribute. Extension accessors and their update triggers now reach the wood, crop and canopy sub-layers (#967).
- Forward `updateTriggers.getTrunkColor`, `getCoverageWeight` and authored wind changes to `TreeLayer`'s connected wood (#966).
- Render `SplatLayer` and `TreeLayer` canopies in the primary world copy instead of throwing when a `MapView` repeats wrapped world copies (#962).
- Leave presses the active edit mode does not use to an interleaved MapLibre/Mapbox map, so `EditableGeoJsonLayer` no longer blocks panning and map clicks while drawing by clicks or in `ModifyMode`. Custom drag modes declare their presses with `EditMode.ownsPointerDown()` (#960).
- Make `EditableGeoJsonLayer` tooltips non-pickable, so a measurement tooltip under the cursor no longer makes `ModifyMode` throw (#968).
- Load the `layers`, `geo-layers`, `infovis-layers`, `timeline-layers` and `graph-layers` ESM builds in Node's native ESM loader: shader-module imports carry their `.js` extension (#963, #964).
- Ship third-party notices with `@deck.gl-community/basemap-layers` and replace its adapted polylabel code with an independent implementation (#950).

## v9.4.6

- Spend about a quarter of the CPU time per moving frame in `TreeLayer` and `SplatLayer` over large groves, with the same rendered selection. A controlled `highlightedObjectIndex` now highlights the source tree or owner in every wood, canopy and crop partition, as `autoHighlight` does (#956).
- Embed live layer demos in the layer API documentation (#954).
- **Breaking:** Remove the deprecated `@deck.gl-community/three` compatibility workspace; v9.4.5 is its final published version. Import `TreeLayer` and its types from `@deck.gl-community/layers`; the Seasonal Farm example now lives under `examples/layers/seasonal-farm` (#953).

## v9.4.5

- Keep `TreeLayer` and `SplatLayer` canopies visible in interleaved `MapboxOverlay`/`MapLibreOverlay` maps after zooming or panning: the Gaussian depth pre-pass clears its private target instead of inheriting `clearCanvas: false` (#955).
- Keep the shared canopy splat budget during small camera moves and orbits instead of refining every visible crown (#955).
- Highlight the hovered tree across `TreeLayer` wood and canopy sub-layers with `autoHighlight`, instead of unrelated trees at the same row index (#955).

## v9.4.4

- Publish v9.4.4 as a recovery release after an interrupted v9.4.3 npm provenance attestation. It carries the v9.4.3 source but does not republish existing v9.4.3 package versions; no consumer API or runtime behavior changes.
- Serialize npm publication and recover an existing transparency-log entry on conflict so signed package provenance remains intact.

## v9.4.3

- Render dense, mixed-species forests with native `TreeLayer` foliage backed by `SplatLayer`. Each visible canopy now selects its own screen-error resolution within a shared, device-aware budget, with stable optical transitions, picking, seasonal crops and wind on WebGL2 and WebGPU (#794, #807, #949).
- Add `VolumetricVideoLayer` for GPU-rendered MP4/MOV frame volumes, including native-pixel sampling, bounded history, static-pixel filtering and matching WebGL2/WebGPU compositing (#822, #917, #919, #921).
- Bring `BasemapLayer` substantially closer to MapLibre styling: style glyphs and sprites, CPU label placement and collision, line labels, patterns, hillshade, tiled GeoJSON, style order and globe-aware rendering (#818–#938).
- Add edge snapping and reliable interleaved MapLibre/Mapbox interaction to editable layers, including correct lasso picking and primary-gesture handling (#672, #675, #914).
- Improve shared tile traversal with globe-horizon culling, cache/view lifecycle fixes and correct selected-tile rendering; expand graph, panel, playground and multi-canvas examples and documentation.
- **Migration:** `TreeLayer` is now native and canonical in `@deck.gl-community/layers`; the `@deck.gl-community/three` import remains a temporary compatibility re-export. Native TreeLayer and SplatLayer foliage ship without built-in deck.gl shadows, `detail` is ignored, crop radius and canopy sublayer behavior changed, and Cartesian/metre-offset `modelMatrix` supports translation only.
- **Migration:** `DOTGraphLoader` has moved to `@loaders.gl/graphs`; load DOT with `DOTLoaderWithParser` before constructing a graph-layer graph.
- See [What's New](docs/whats-new.md) and the module API references for usage and migration details.

## v9.4.2

- Publish the playground package with customizable document languages, panels, template metadata, and cancellable asynchronous renderers (#788, #789).
- Add FlameTrailLayer with the TripsLayer API, rising 3D flames, drifting embers, and animation while the playhead stays still on WebGL2 and WebGPU (#765).
- Fit the full flame footprint and embers to WebGPU terrain when using the upstream deck.gl TerrainExtension port (#773; visgl/deck.gl#10751). With the published SDK, WebGPU paths use supplied XYZ elevations; WebGL2 supports GPU height-map fitting.
- Add the FlameTrailLayer terrain example with two continuous flames and Length, Width, and Color controls (#769).
- React Fiber remains excluded pending its initial npm setup; its source and examples remain available.
- Improve TreeLayer orientation and geometry reuse; add Seasonal Farm and GlobalGridLayer examples (#743, #749, #752).
- Expand the website gallery and playground with schema validation, managed data sources, host-owned SQL, camera controls, and editing tools.
- Align loaders.gl dependencies on 4.5.1 and Apache Arrow on 17; fix layer rendering and resource cleanup.
- See [What's New](docs/whats-new.md) and the [Upgrade Guide](docs/upgrade-guide.md) for details.

## v9.4.0-alpha.3

- feat(widgets): add async search lifecycle controls to OmniBoxWidget (#723)
- feat(widgets): add a JSON-safe ColorLegendWidget (#722)
- feat(widgets): allow editing completed ranges in TimeMeasureWidget (#724)
- feat(infovis-layers): add dense block controls to BlockLayer (#721)

## v9.4.0-alpha.2

- feat(three): render detailed palms (#716)
- chore: migrate to dev-tools v2 (#711)
- feat: expand WebGPU layer coverage and documentation (#705)

## v9.4.0-alpha.1

- chore: target deck.gl 9.4.0-alpha.2 and luma.gl 9.4.0-alpha.1 (#701)
- feat: make wind rendering and backend switching WebGPU-portable (#702)
- feat: port remaining path and polygon layers to WebGPU (#703)

## v9.3.7

publish

## v9.3.6

fix editable polygon cartesian lint
finish draw-polygon mode cartesian and add tests (#641)
Fix editable terrain no-pick events
fix: double-offset fallback with TerrainExtension
Remove unused test PNGs (#657)
fix(panels) remove unused widgets dependency (#648)

## v9.3.5

- ci: one more attempt

## v9.3.4

- ci: loosen npm access check

## v9.3.3

- ci: validate npm access before release publish
- feat(panels) updates from loaders.gl (#640)
- feat(panels) Various panel updates (#639)
- Fix Tycho skybox cubemap orientation (#638)
- chore(deps): bump webpack-dev-server from 5.2.2 to 5.2.4 in /website (#637)
- chore(panels) Cleanup pass (#634)
- chore(deps): bump axios from 1.15.0 to 1.16.1 (#636)
- chore(deps): bump fast-uri from 3.1.0 to 3.1.2 in /website (#632)
- chore(deps): bump @babel/plugin-transform-modules-systemjs in /website (#633)
- chore(deps): bump fast-xml-builder from 1.1.4 to 1.2.0 (#631)
- chore(deps): bump ip-address from 10.1.0 to 10.2.0 (#627)
- chore(deps): bump ip-address from 10.0.1 to 10.2.0 in /website (#626)
- fix: update css for info panel buttons section (#621)
- fix: place maplibre component inside deckgl to avoid contexts conflict (#618)
- feat(panels) Panel improvements (#619)
- feat(panels) ArrowTablePanel and ArrowSchemaPanel (#615)
- feat(panels) SplitterPanel (#613)
- chore: remove styled-components (#614)
- chore: Upgrade to TypeScript 6 (#612)
- chore: Replace eslint/prettier with biome (#611)
- chore: Add website build step to CI (#610)
- feat(panels) Break out panels module, improve website (#608)
- Replace "Unofficial" with "Experimental" throughout website (#607)
- fix(website): expand OG title/description, add CTA + explicit image meta (#606)
- fix(website): shrink hero + add dedicated 1200x630 og:image (#605)
- chore(deps): bump protocol-buffers-schema in /website (#599)
- feat(website): set hero image as default social preview (og:image) (#604)
- feat(website): add landing page hero image (#603)
- fix: move leaflet scripting demo out of /examples/ to avoid route collision (#602)
- cleanup: drop /gallery route + Blog navbar, inline scripting demo under examples (#601)
- ci: node 24, fix website build errors surfaced in first deploy (#600)
- ci: add website deploy workflow and fix missing webpack aliases (#598)
- chore(deps): bump follow-redirects from 1.15.11 to 1.16.0 in /website (#589)
- chore(deps): bump follow-redirects from 1.15.11 to 1.16.0 (#593)
- chore(deps): bump protocol-buffers-schema from 3.6.0 to 3.6.1 (#592)

## v9.3.2

- fix: move vis.gl singleton deps (`@deck.gl/*`, `@luma.gl/core`, `@luma.gl/engine`, `@loaders.gl/core`) to peerDependencies across all modules, matching `@deck.gl` upstream pattern (#590)
- fix(editable-layers): use tilde (`~`) instead of caret (`^`) for `@deck.gl-community/layers` peer dep to prevent cross-minor resolution (#590)
- test: add peer dependency structure validation — catches singleton deps in wrong field, caret vs tilde misuse, and cross-module version drift

## v9.3.1

- feat(editable-layers): non-geospatial coordinate system support — `EditModeCoordinateSystem` abstraction with `GeoCoordinateSystem` and `CartesianCoordinateSystem` implementations, auto-derived from deck.gl `COORDINATE_SYSTEM` prop (#587)
- docs: add live interactive examples to 30+ API reference pages across graph-layers, editable-layers, geo-layers, timeline-layers, layers, widgets, and three modules (#582)
- refactor(widgets): move settings types to `lib/settings/settings.ts` — `SettingsWidgetSchema` → `SettingsSchema`, `SettingsWidgetState` → `SettingsState`
- refactor(widgets): remove standalone `KeyboardShortcutsWidget` class (use `KeyboardShortcutsPanel` instead)
- fix(layers): remove `#version 300 es` from path-outline-layer vertex shader
- docs(geo-layers): reorganize sidebar with nested "Grids" category
- docs(graph-layers): restructure sidebar with sublayer categories

## v9.3.0-beta.2

- fix(basemap-layers): add publishConfig for public npm access

## v9.3.0-beta.1

## v9.3.0

- chore(deps): bump vis.gl dependencies to 9.3 — deck.gl ~9.3.0-beta.1, luma.gl ~9.3.2, loaders.gl ^4.4.1 (#546)
- feat(geo-layers): SharedTile2DLayer, SharedTileset2D, TileGridLayer for coordinated multi-view tile loading (#574)
- feat(basemap-layers): NEW BasemapLayer module for rendering style-defined basemaps with deck.gl (#572, #567)
- feat(layers): SkyboxLayer for rendering camera-centered cubemap backgrounds
- feat(three/tree-layer): crop/fruit visualisation, organic canopy & per-tree variety (#533, #540)
- feat(widgets): new widgets, de-reactify examples (#568)
- docs(widgets): improve widget module docs (#581)
- feat(editable-layers): integrate 3D picking (#577)
- fix(editable-layers): CSS scale handling by passing through mjolnir.js event data (#558)
- chore(editable-layers): move @math.gl/core to dependencies (#584)
- feat: CI testing, dev/ structure, TimelineLayer, and coverage reporting (#544)
- fix(widgets): restore Preact as JSX renderer, align with @deck.gl/widgets design (#543)
- fix/yarn-hardened-mode-ci (#550)
- docs: rewrite README as focused awesome list (#553)
- See whats-new.md and upgrade-guide.md for full details

## v9.2.8

- fix(three/tree-layer): resolve ESLint errors blocking v9.2.7 release (one-var, no-continue, max-statements, max-params, unnecessary type assertion)
- fix(widgets): prettier formatting for html-overlay-widget
- docs(three): add formal TreeLayer documentation (sidebar, README, API reference)
- docs(three): wire three module into website docs and examples sidebars
- docs: expand whats-new.md with full TreeLayer feature details

## v9.2.7

- feat(three/tree-layer): crop/fruit visualisation, organic canopy & per-tree variety (#533)
- docs: add npm weekly download badges to all module READMEs (#536)
- docs: add npm version badges to all module READMEs (#531)
- docs(agents): document publish-prod/publish-beta release workflow (#529)

## v9.2.6

- feat(widgets): add `onCreateOverlay` and `onRenderOverlay` callbacks to HtmlOverlayWidget (#430)
- test(widgets): overlay and callback coverage (#528)
- fix(ci): restrict headless/browser projects to browser-specific tests only

## v9.2.5

- lint fix

## v9.2.4

- fix(ci): update yarn.lock after -wip workspace directory renames
- chore: remove stale `*-wip` exclusion patterns from vitest config and eslintignore
- chore: exclude private modules (arrow-layers, basemap-props) from lint and broken basemap-props tests

## v9.2.1

- See all beta releases below, the what's new and upgrade guide in website for full v9.1 -> 9.2 changelog

## v9.2.0-beta.10

- feat(three): Add `TreeLayer` for 3D tree/forest visualization (#515)
- fix(editable-layers): prevent removing rectangle corner when `lockRectangles` is used (#511)
- fix(editable-layers): add missing `@turf/rhumb-bearing` and `@turf/rhumb-distance` dependencies (#519)
- fix(editable-layers): fix three-click polygon mode — skip guide processing without a prior pointer-move event (#482)
- chore(deps): bump `@deck.gl/*` to `~9.2.8` and `@luma.gl/*` to `~9.2.6` (#518)
- fix(three): bump `@deck.gl` deps to `~9.2.8`, fix Windows dev tooling (#520)
- chore: move WIP docs into module directories, remove wip/ top-level directory (#510)
- docs(geo-layers): initial TileSourceLayer documentation (draft/hidden until implementation ready)
- chore(deps): security bumps — node-forge, ajv, axios, diff, tar (#514, #521, #522, #523, #525)

## v9.2.0-beta.9

- feat(editable-layers): tracker tasks (#491)
- fix(editable-layers): use turf/kinks for self-intersection test in DrawPolygonMode (#471)
- chore(deps): replace viewport-mercator-project with @math.gl/web-mercator (#502)
- chore: promote WIP modules to modules/\*-wip (#509)
- chore: remove dead code and outdated WIP content (#505)
- chore: remove playground example (#508)
- chore: enable pre-commit lint and test hooks (#492)
- chore: enable repo-wide prettier formatting (#486)
- chore(deps): bump @vis.gl/dev-tools from alpha.21 to stable 1.0.1 (#500)
- chore(deps): bump vitest ecosystem to latest (#499)
- chore(deps): bump vite to ^7.3.1 and @vitejs/plugin-react to ^5.1.4 (#498)

## v9.2.0-beta.8

- fix(editable-layers): Fix issue where modify mode can update the wrong vertex (#198)
- feat(editable-layers): Export DeleteMode from edit-modes (#464)
- feat(timeline-layers): Add timeline-layers module (#458)
- chore(leaflet): Rename Leaflet DeckLayer to DeckOverlay (#454)
- fix(graph-layers): Update import path for stylesheet and improve code formatting (#448)

## v9.2.0-beta.7

- feat(editable-layers): Update to turf 7 and use geojson types (#447)
- chore(graph-layers): Define explicit graph stylesheet schema (#445)
- fix(editable-layers): EditableGeoJsonLayerProps typing, expose SelectionLayerProps (#219)
- fix(editable-layers): propagate EditableGeoJsonLayer accessor updateTriggers to GeoJsonLayer (#446)
- feat(website) Add screenshot for leaflet gallery example (#444)

## v9.2.0-beta.6

- chore(leaflet): Attempt to fix script build (#443)
- fix(website): gallery leaflet link .html extension (#442)
- feat(DrawPolygonMode): add allowHoles & update allowOverlappingLines configs (#367)
- Bump leaflet script tag version

## v9.2.0-beta.5

- chore: Update package.json publishConfigs (#441)

## v9.2.0-beta.4

- examples(leaflet): Update gallery script link
- website: Include gallery assets in Docusaurus build (#439)
- Add scripted gallery navigation and tiles (#438)
- chore: Add bundle builds for deck.gl-community modules (#433)
- chore(graph-layers): Update zod dependencies to v4 (#435)
- fix(editable-layers): Fix import of PathMarkerLayer (#432)
- docs(graph-layers) Remove GraphGL references (#428)
- feat(widgets) Add HTML overlay widget example (#427)

## v9.2.0-beta.3

- docs: Updates for 9.2.0-beta.3 (#426)
- link
- chore(graph-layers): Clean up excessive LLM changes (#424)
- chore: Move WIP code into wip folder (#425)
- fix(website); Ensure widget module JSX is transpiled with preact (#423)
- docs: expand graph layer coverage (#415)
- feat(graph-viewer): support remote DOT datasets (#417)
- docs(graph-layers): expand graph layout tutorial (#418)
- Use ArrowGraph in graph viewer example (#413)
- docs(graph-layers): update GraphLayout usage guidance (#416)
- feat(graph-layers) Add DOTGraphLoader with tests and docs (#414)
- feat(graph-layers) Add ArrowGraph (#411)
- feat(editable-layers): Experimental edit mode widget + example (#406)
- docs(layers) Add PathMarker and PathOutline example and docs (#403)
- docs(geo-layers): fix global grid layer examples (#404)
- docs(geo-layers): document global grid helpers (#405)
- feat(graph-layers) Replace graph events with callback props (#398)
- docs(graph-layers) Reorganize docs (#392)
- docs: polish (#310)
- feat(widgets): new widgets module and example (#399)
- chore(graph-layers): unify graph stylesheet engine usage (#397)
- feat(graph-layers) TabularGraph uses tabular node/edge state storage (#394)
- feat(graph-layers): default JSON loader emits tabular graph (#390)
- test(graph-layers): cover shared graph behavior (#391)
- chore(graph-layers) Extract a common graph interface (#387)
- feat(graph-viewer): improve tooltip readability (#386)
- fix(graph-layers): layout lifecycle events for hive and radial layouts (#384)
- feat(graph-layers): add rank grid utilities and layer (#378)
- Move layout prop description types into props form (#382)
- feat(graph-layers) Add GraphLayer data prop (#363)
- chore: Enable publish of leaflet package (#377)
- chore: Mark geo-layers for public publishing (#376)
- Add Charles as the editable-layer maintainer (#371)
- feat(graph-layers): Layered DAG support (#375)
- feat(graph-layers): break out collapsible D3 DAG layout subclass (#373)

## v9.2.0-beta.2

- chore: Enable publish of leaflet package (#377)
- chore: Mark geo-layers for public publishing (#376)
- Add Charles as the editable-layer maintainer (#371)
- feat(graph-layers): Layered DAG support (#375)
- feat(graph-layers): break out collapsible D3 DAG layout subclass (#373)

## v9.2.0-beta.1

- docs(graph-layers): Improve layout docs (#370)
- feat(graph-viewer): add dag layout configuration controls (#359)
- feat(graph-layers) add bounds calculation to layouts and graph-viewer (#357)
- chore(graph-layers): refactor collapsed chain utilities (#353)
- feat(graph-layers): collapsible linear DAG chains (#337)
- fix(graph-layers): restore dag arrow decorator color property (#343)
- [editable-layers] Real double-click used to finish drawing (#225)
- feat(experimental): add pan and zoom widget (#341)
- feat(graph-layers): unified graph stylesheet props (#328)
- feat(graph-layers): split style engine from stylesheet (#321)
- feat(graph-viewer): extract control panel component (#319)
- feat(graph-layers) Add probe.gl logging to graph layout lifecycle (#318)
- refactor(graph): extract reusable base stylesheet (#306)
- [graph-layers] Use literal string types for constants (#302)
- Add arrowhead decorator to graph layer (#297)
- Add d3-dag example for graph module (#289)
- chore: Bump to deck.gl@9.2 (#284)

## v9.1.1

- [chore] Prepare for v9.1 publish (#272)
- fix(website, editable-layers): Unbreak editor example in website (#271)
- Add horizon graph layer website example (#270)
- docs: update infovis sidebar (#269)
- refactor: move horizon layers to infovis package (#268)
- docs: add horizon graph layer documentation (#267)
- Horizon Layer (#258)
- fix: Remove stray merge markers (#266)
- feat(geo-layers): Fix the geo-layers module (#265)

## v9.1.0

- Skipped

### v9.1.0-beta.8

- No new commits

### v9.1.0-beta.7

- No new commits

### v9.1.0-beta.6

- feat(infovis-layers): New TimeAxisLayer, VerticalGridLayer and View utils (#264)
- chore: Website minor fixes follow-up (#263)
- chore: Unbreak website (#251)
- chore(deps-dev): bump vite from 5.4.11 to 5.4.19 (#249)
- chore(deps): bump estree-util-value-to-estree in /website (#231)
- chore(deps): bump @babel/runtime from 7.26.0 to 7.27.0 in /website (#233)
- chore(deps): bump axios from 1.7.4 to 1.8.4 (#234)
- chore(deps): bump @babel/helpers from 7.24.8 to 7.27.0 (#235)
- chore(deps): bump http-proxy-middleware from 2.0.7 to 2.0.9 in /website (#238)
- chore(deps): bump prismjs from 1.29.0 to 1.30.0 in /website (#222)
- docs: fix url to turf distance documentation (#248)
- chore(deps-dev): bump vite from 6.1.0 to 6.1.6 (#239)
- chore(deps): bump tar-fs from 2.1.1 to 2.1.3 (#244)
- chore(deps-dev): bump webpack-dev-server from 3.11.3 to 5.2.1 (#245)
- feat(layers): GlobalGridLayer, GlobalGrid (#240)

### v9.1.0-beta.5

- Fix lodash import (#220)
- fix: Replace missed occurrences of ocular-dev-tools to @vis.gl/dev-tools (#216)

### v9.1.0-beta.4

- chore: Update dev tools (#215)
