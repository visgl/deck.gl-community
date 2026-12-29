# ViewshedEffect

<p class="badges">
  <img src="https://img.shields.io/badge/From-v10.0-blue.svg?style=flat-square" alt="From v10.0" />
  <img src="https://img.shields.io/badge/stability-experimental-orange.svg?style=flat-square" alt="Experimental" />
</p>

A deck.gl effect that shows what one to four observers can see. It tints the surfaces that an
observer sees, and the surfaces that other layers hide. Use it for lookouts, camera cover, line of
sight between antennas, or the visual impact of a new building.

```ts
import {Deck} from '@deck.gl/core';
import {ViewshedEffect} from '@deck.gl-community/layers/effects';

new Deck({
  effects: [
    new ViewshedEffect({
      observers: [
        {position: [-74.013, 40.705, 60]},
        {position: [-74.008, 40.708, 40], azimuth: 90, fieldOfView: 120}
      ],
      range: 800
    })
  ],
  layers: [ground, buildings]
});
```

To change the observers, pass a new instance. deck.gl keeps the registered effect and gives it the
new props, as it does for `LightingEffect`.

## Properties

| Property | Default | Description |
| --- | --- | --- |
| `observers` | Required | One to four [observers](#observers). More observers are ignored. |
| `range` | `500` | Distance in meters beyond which an observer does not see. |
| `nearPlane` | `1` | Distance in meters around each observer that is not tested. |
| `visibleColor` | `[0.1, 0.9, 0.3, 0.55]` | Tint where one observer sees the surface. Normalized RGBA. Alpha is the strength of the tint. |
| `hiddenColor` | `[0.9, 0.1, 0.1, 0.45]` | Tint where the surface is in range and hidden. |
| `countColors` | | Tint by the number of observers that see the surface: index `0` for none, index `n` for `n` observers. Replaces `visibleColor` and `hiddenColor`. Two or more observers use a default color ramp. |
| `mapSize` | `1024` | Size in pixels of each of the six depth map faces of an observer. |
| `normalBias` | `0.5` | Offset in meters of a surface along its normal before the test. Increase it if a visible surface shows stripes. |
| `cacheMaps` | `true` | Keep the depth maps until the observers, the props or the layers change. |
| `updateTrigger` | | Change this value to draw the depth maps again. |

### Observers

The limit is four observers, because the `shadow` module of luma.gl has slots for four point lights.
Each observer uses one slot, and needs its own depth map with six faces.

| Property | Default | Description |
| --- | --- | --- |
| `position` | Required | `[longitude, latitude, altitude]` in geospatial views, or a world position in other views. The altitude is in meters above the ellipsoid, not above the ground. |
| `range` | Effect `range` | Distance in meters beyond which this observer does not see. |
| `azimuth` | `0` | View direction in degrees, clockwise from north. |
| `elevation` | `0` | View direction in degrees above the horizon. |
| `fieldOfView` | `360` | Full angle in degrees of the view cone. `360` sees in all directions. |

## Layers

The core deck.gl layers block the view and get the tint. Two layer props change that. On a composite
layer, they also apply to its sublayers:

- `shadowEnabled: false`: the layer does not block the view, for example a marker or a label.
- `viewshedEnabled: false`: the layer keeps its own color.

Some community layers are different:

- `TreeLayer` blocks the view and gets the tint.
- `SplatLayer` does not block the view.
- Sky layers do not block the view.

On WebGPU, a custom layer blocks the view and gets the tint only if its shader calls the deck.gl
functions `DECKGL_FILTER_GL_POSITION` and `DECKGL_FILTER_COLOR`.

## Rendering

The effect draws a depth map with six faces around each observer, as for a point light that casts
shadows. A surface that the light reaches is visible. The effect works on WebGL2 and WebGPU.

The maps do not depend on the camera. The effect draws them again only when an observer, a prop or
a layer changes. `effect.stats` counts the frames that drew the maps and the frames that used
the cache.

## Limits

- Earth curvature is not included in `MapView`. The drop is about 0.7 m at 3 km and 31 m at 20 km.
  `GlobeView` includes the curvature at zoom 12 and lower, where it draws a globe. Atmospheric
  refraction is not included.
- The result is as exact as the geometry on the screen. Simplified terrain gives a simplified
  result.
- Do not use the effect together with `ShadowMapEffect` or with `LightingEffect` shadows. They use
  the same shader inputs.
- The effect works with one viewport. With more viewports, it does not tint.
- Picking does not include the visibility.
- The cache does not detect geometry that changes only with the zoom, such as lines with a width
  in pixels, or an Arrow column that changes while `data` stays the same. It also does not detect
  trees that move in the wind. For these layers, set `cacheMaps: false`, change `updateTrigger`, or
  set `shadowEnabled: false` on the layer.
