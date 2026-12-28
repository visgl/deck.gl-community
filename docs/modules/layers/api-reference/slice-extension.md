---
title: SliceExtension
---

# SliceExtension

`SliceExtension` cuts a layer with up to four planes in any direction. A fragment is removed
when it is on the side that a plane's `normal` points to. Use it for a horizontal cut through a
building, or a vertical section through a point cloud or a bathymetry surface. Picking ignores
the removed parts.

```ts
import {PointCloudLayer} from '@deck.gl/layers';
import {SliceExtension, type SliceExtensionProps} from '@deck.gl-community/layers/extensions';

const scan = new PointCloudLayer<Point, SliceExtensionProps>({
  id: 'scan',
  data,
  getPosition: point => point.position,
  extensions: [new SliceExtension()],
  sliceOrigin: [-122.45, 37.76, 0],
  slicePlanes: [
    // Remove everything more than 2.5 m above the origin
    {normal: [0, 0, 1], offset: 2.5},
    // Remove everything north-east of the origin
    {normal: [1, 1, 0]}
  ]
});
```

| Prop | Default | Meaning |
| --- | --- | --- |
| `slicePlanes` | `[]` | Up to 4 planes. Each plane has a `normal` (east, north, up; it does not need unit length) and an `offset`: the signed distance from `sliceOrigin` along the normal, in meters. An empty list draws the layer without cuts. Planes after the fourth, and planes with a zero normal, are ignored with a warning. |
| `sliceOrigin` | `[0, 0, 0]` | The reference point of the planes: `[longitude, latitude, z]` in geospatial views, or a world position in non-geospatial views. |

## Views

- `MapView`, `OrbitView` and `OrthographicView`: the planes use the east, north and up axes at the
  viewport center. The plane math runs in 64-bit on the CPU, so the cut stays accurate at high zoom.
- `GlobeView`: the extension turns each normal from the east/north/up frame at `sliceOrigin` into
  the axes of the globe. A plane is flat. A horizontal plane is the tangent plane at `sliceOrigin`,
  and it does not follow the curve of the earth (the drop is about 0.5 m at 2.5 km). Above zoom
  12, `GlobeView` uses a Web Mercator viewport, and the cut is the same as in `MapView`.
- At zoom 12 and lower in `GlobeView`, deck.gl projects `lnglat` positions with float32
  trigonometry on the GPU. The error can be some hundred meters. The extension projects
  `sliceOrigin` with the same GPU math, so the cut stays at the same place relative to the drawn
  geometry.

## Limits

- The cut face is open: the extension does not draw a cap on the cut. A correct cap needs a
  stencil pass and a plane mesh, which a layer extension cannot add. A cap from back faces needs
  the `front_facing` value, which most deck.gl WGSL fragment shaders do not supply.
- Works with WebGL2 and WebGPU layers that call deck.gl's `DECKGL_FILTER_GL_POSITION` and
  `DECKGL_FILTER_COLOR` shader hooks.
- `PointCloudLayer`, `ScatterplotLayer` and other deck.gl layers that draw Arrow columns (for
  example `getPosition` set to an Arrow vector) refuse all extensions in deck.gl 10. Use binary
  attributes or row accessors with `SliceExtension`.
- With `billboard: true`, the deck.gl WGSL `ScatterplotLayer` adds the pixel offset of each corner
  to the common position, and the GLSL version does not. In `GlobeView` at low zoom, a horizontal
  plane can then cut part of a WebGPU billboard dot. Flat dots (`billboard: false`) give the same
  cut on WebGL2 and WebGPU.
