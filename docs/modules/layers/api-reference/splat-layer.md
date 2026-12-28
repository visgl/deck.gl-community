# SplatLayer

Import `SplatLayer` from `@deck.gl-community/layers/splat-layers`. Existing package-root and
`/common-layers` imports continue to work.

`SplatLayer` renders prepared, anisotropic 3D Gaussians ("splats"), instanced per data row.
Rows can share one immutable source while keeping their own position, transform, color and
picking. Distant instances can use coarser levels of a hierarchy within a Gaussian budget. It
runs on WebGL2 and WebGPU, and [`TreeLayer`](./tree-layer.md) uses it for foliage.

`SplatLayer` draws decoded Gaussians only. File loading, training, streaming and spherical
harmonics are out of scope.

## Usage

```ts
import {SplatLayer, type SplatSource} from '@deck.gl-community/layers/splat-layers';

const source: SplatSource = {
  positions: new Float32Array([0, 0, 0]),
  scales: new Float32Array([0.3, 0.12, 0.02]),
  rotations: new Float32Array([1, 0, 0, 0]), // WXYZ
  colors: new Uint8Array([80, 160, 50, 255]),
  opacities: new Float32Array([0.85])
};

new SplatLayer({
  id: 'splats',
  data: objects,
  getSource: source,
  getPosition: d => d.position,
  getScale: d => d.scale,
  pickable: true
});
```

`data` can also be a single source, and `getSource` can select a source per row:

```ts
// One source at one position.
new SplatLayer({data: source, getPosition: [longitude, latitude, 0]});

// A different source per row.
new SplatLayer({data: objects, getSource: d => templates[d.kind]});
```

### Levels of detail

Build a hierarchy once with `createSplatHierarchy` and pass it alongside the source:

```ts
import {createSplatHierarchy} from '@deck.gl-community/layers/splat-layers';

const asset = {
  type: 'prepared-splats' as const,
  source,
  hierarchy: createSplatHierarchy(source, [0.2, 0.5, 1])
};

new SplatLayer({data: objects, getSource: asset, maxSplats: 50_000});
```

`createSplatHierarchy(source, cellSizes, minimumSplats = 1)` merges Gaussians into
increasingly coarse spatial cells. Each visible instance uses the coarsest level that stays
within `pixelError`. A finite `maxSplats` gives detail to the instances that gain the most, and
level changes crossfade.
Keep the descriptor stable with the source and hierarchy. A direct asset's function accessors and
picking receive its implicit owner; row accessors and picking receive the original row and index.
### Scene assets and installation

Use a RAD URL, a RAD Blob, or an explicit scene descriptor. SPLAT, KSPLAT and SPZ URLs
also use the worker-backed scene renderer. For a static Blob, specify an explicit splats descriptor.

```ts
new SplatLayer({data: {type: 'rad', url: '/captures/coit.rad'}, coordinateSystem: 'cartesian'});
```

The default transparency mode selects weighted blending for prepared sources and sorted rendering
for scene files. Set `sortDomain` with sorted transparency to opt compatible Cartesian
owner rows into shared scene sorting. RAD requires a perspective Cartesian view.
Static scenes can also use orthographic Cartesian views. Scene rendering has no prepared-layer
shadows, wind, or selection pulse.

Scene workers ship with the browser ESM build. A host can also provide a worker factory.
Scene rendering uses the per-page transforms, tint, and host render-pass support in luma.gl 10.0.0.

### Decoded Gaussian splat tables

Pass a decoded `@loaders.gl/splats` Arrow table as `data`, or return one from `getSource`
for instance rows. Both a bare Arrow table and a loaders.gl `arrow-table` wrapper are accepted
when their schema identifies Gaussian splats. The prepared renderer uses the spherical harmonic
DC terms for color. Reuse the same table object to share its prepared source among owners.

```ts
import {load} from '@loaders.gl/core';
import {SPLATLoader} from '@loaders.gl/splats/splat';
import {SplatLayer} from '@deck.gl-community/layers/splat-layers';

const table = await load('/captures/site.splat', SPLATLoader);
const layer = new SplatLayer({id: 'site-splats', data: table});
```

### WebGL2 static captures

`SplatCaptureLayer` is an explicit, WebGL2-only layer for one decoded capture.
Pass prepared columns as `source`, an optional geographic or Cartesian `anchor`, and
an optional `maxSplats` budget. Set `data` to a one-element array containing the
capture owner if the layer should return that object when picked.

```ts
import {SplatCaptureLayer} from '@deck.gl-community/layers/splat-layers';

const capture = new SplatCaptureLayer({
  id: 'building-capture',
  source,
  coordinateSystem: 'cartesian',
  maxSplats: 250_000
});
```

The layer packs splats into GPU textures, sorts visible footprints off the main thread
when workers are available, and applies view-dependent color when higher spherical
harmonic coefficients are supplied. It draws in the first viewport that renders it.

## Properties

Inherits all [`CompositeLayer`](https://deck.gl/docs/api-reference/core/composite-layer)
properties. Picking and `highlightedObjectIndex` use the source row. Use `updateTriggers` when an
accessor's result changes without new `data`, and replace a source object instead of mutating its
arrays.

### Data

| Property | Default | Description |
| --- | --- | --- |
| `data` | `[]` | Direct Gaussian asset, URL/Blob, explicit file descriptor or original owner rows. |
| `getSource` | `d => d.splats` | Constant prepared asset or per-row accessor. |
| `getPosition` | `d => d.position` | Owner position in the layer coordinate system. |
| `getOrientation` | `[0, 0, 0]` | Pitch, yaw and roll in degrees. |
| `getScale` | `[1, 1, 1]` | XYZ scale. |
| `getTranslation` | `[0, 0, 0]` | Offset after orientation and scale. Metres in geospatial views. |
| `getTransformMatrix` | `null` | Affine 4×4 matrix. Replaces orientation, scale and translation. |
| `getColor` | white | RGBA tint. Alpha multiplies opacity. |
| `getCoverageWeight` | `1` | Opacity multiplier, for fading instances in and out. |

### Rendering

| Property | Default | Description |
| --- | --- | --- |
| `transparency` | `'auto'` | Weighted blending for prepared assets and sorted rendering for scenes. |
| `material` | Phong | Lighting, using the source normals. |
| `kernelVariance` | `0.3` | Anti-aliasing blur added to each Gaussian, in pixels. |
| `support` | `3` | Gaussian extent in standard deviations, `1`–`6`. |
| `alphaCutoff` | `1/255` | Fragments below this opacity are discarded. |

### Level of detail

| Property | Default | Description |
| --- | --- | --- |
| `pixelError` | `0.75` | Allowed screen error in pixels when choosing a hierarchy level. |
| `maxSplats` | `Infinity` | Splat budget for this layer. Visible instances keep their coarsest level. |
| `maxTotalSplats` | `Infinity` | Budget shared by all SplatLayers in a deck. The strictest value wins. |
| `maxRenderPixels` | `Infinity` | Pixel cap for splat rendering. Lower values trade sharpness for speed. |
| `foveationStrength` | `0` | `0`–`1`. Under a budget, favors instances near the screen center. |

Budgets count submitted Gaussians, not GPU memory.

## Types

### SplatSource

All arrays describe the same number of Gaussians and are `Float32Array`s, except `colors`.
Invalid sources throw before upload.

| Field | Description |
| --- | --- |
| `positions` | XYZ centers. |
| `scales` | Positive XYZ one-sigma radii. |
| `rotations` | Unit WXYZ quaternions. |
| `colors` | RGBA bytes (`Uint8Array`) or linear RGBA floats. |
| `opacities` | Peak opacity, `0`–`1`. |
| `opticalDepths` | Optional optical density. Overrides `opacities` to keep dense aggregates opaque. |
| `normals` | Optional XYZ normals for lighting. |

## Statistics

After initialization, `layer.splatStats` reports `sourceCount`, `visibleInstances`,
`renderedSplats`, `coverageFloor` and `refiningInstances`.

## Limitations

- Supports `MapView`, `GlobeView` and Cartesian views. With `MapView.repeat`, splats render in
  the primary world copy only.
- On `GlobeView`, owner-local metres point east, north and up, so a pose is unchanged when the
  view switches to Web Mercator above zoom 12. Gaussians behind the sea-level horizon are hidden.
  Positions resolve about 0.4 m at the surface, like deck.gl's own globe layers.
- deck.gl 9.4 shadow maps do not fit `GlobeView`: a `castShadows: true` light darkens every layer on it.
- deck.gl `LightingEffect` shadows work on WebGL2 only.
- Place opaque layers before splat layers so that they occlude splats.
- Weighted transparency approximates alpha blending. Overlapping colors can differ from a
  depth-sorted renderer.
- Requires renderable `RGBA16F` and `R16F` textures.
- On WebGPU, `View.clear` is not supported.

## Source

[modules/layers/src/splat-layers/splat-layer](https://github.com/visgl/deck.gl-community/tree/master/modules/layers/src/splat-layers/splat-layer)
