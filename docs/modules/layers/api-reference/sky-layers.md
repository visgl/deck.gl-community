# Sky layers

`SkyLayer` renders an astronomical sky with one observer and timestamp. It composes the sun,
moon, stars, local atmosphere, and view-appropriate procedural clouds. The individual layers
are also available for applications that need to compose their own sky.

## Installation

```sh
npm install @deck.gl-community/layers @math.gl/earth
```

The sky entry point uses `@math.gl/earth` to compute celestial positions and load the star catalog.

## Usage

```ts
import {SkyLayer} from '@deck.gl-community/layers/sky-layers';

const sky = new SkyLayer({
  id: 'sky',
  timestamp: Date.UTC(2026, 9, 4, 21),
  sun: true,
  moon: true,
  stars: true,
  clouds: true,
  atmosphere: true
});
```

The sky uses the viewport's position as the observer unless you supply `observer`. Advance
`timestamp` to animate astronomical time and `time` in seconds to animate cloud drift. On a
globe, `SkyLayer` selects spherical clouds and a [globe atmosphere](#globe-atmosphere) over the
application's space background. In a local geographic view it uses atmospheric scattering and
local clouds. The cloud layers model procedural formations.

Celestial components are depth tested, so they stay behind opaque geometry whether the sky is
drawn before or after it. On a globe, place `SkyLayer` after the globe surface or tiles, so that
the atmosphere can shade their night side. Layers after `SkyLayer` are not shaded.

## Globe atmosphere

One layer adds a sunlit globe to `GlobeView`:

```ts
import {Deck, GlobeView} from '@deck.gl/core';
import {SkyLayer} from '@deck.gl-community/layers/sky-layers';

new Deck({views: new GlobeView(), layers: [tiles, new SkyLayer()]});
```

`tiles` is any globe surface: a `TileLayer` of bitmaps, a `Tile3DLayer` or a textured sphere.
`SkyLayer` adds stars, sun, moon, clouds and a `GlobeAtmosphereLayer` lit by the sun at the
current time. Pass `timestamp` to choose another time. The globe atmosphere draws:

- a thin blue limb on the sunlit edge of the planet, and
- a night side that darkens the layers below it.

The night is strongest from space and fades out as the camera descends, so that places near the
ground are fully lit. With the default settings the layer skips its draw below 120 km.

For a soft glow around the globe, set `haloHeight` in metres. This example extends the glow
1,600 km above the surface without moving the thin limb.

```ts
new SkyLayer({atmosphere: {haloHeight: 1.6e6}});
```

The halo peaks at the horizon and fades both into space and toward the center of the globe.
The night side keeps a faint glow. As the camera descends below 30% of the planet radius
(about 1,900 km on Earth), the halo fades smoothly to zero at the surface.

The layer ray-traces a thin shell from one full-screen triangle. It has no geometry, and the sun,
night, limb, halo and opacity are uniforms, so zooming and animating time compile no shaders and
upload no geometry. The pass ignores depth so that it can shade tall 3D tiles. It does not write
depth and does not participate in picking.

Options are passed through `atmosphere`, for example
`new SkyLayer({atmosphere: {nightFade: [0, 0]}})` to keep the night at every altitude, and
`atmosphere: {enabled: 0}` (or `atmosphere: false`) turns it off.
Above zoom 12 deck.gl's `GlobeView` switches to a flat Web Mercator viewport. There `SkyLayer` draws
the flat `AtmosphereLayer`, which has no night side, so even `nightFade: [0, 0]` ends at zoom 12.

| Prop | Default | Description |
| --- | --- | --- |
| `sunDirection` | from `SkyLayer` | Globe-centered unit vector toward the sun, from `skyDirectionToGlobe`. `SkyLayer` computes it from `timestamp`; an `atmosphere.sunDirection` overrides it for the globe atmosphere only. Flat maps ignore it, because they use a local east/north/up sun |
| `color` | `[0.4, 0.65, 1]` | Linear RGB color of the sunlit limb and halo |
| `intensity` | `1` | Brightness multiplier for the limb and halo |
| `height` | `32000` | Displayed shell height in metres, about 1.005 Earth radii |
| `haloHeight` | `0` | Height of the soft glow above the surface in metres. Zero or negative values turn it off |
| `planetRadius` | `6371000` | Planet radius in metres |
| `nightDarkness` | `0.85` | Fraction of light removed on the night side. `0` turns the night off |
| `nightFade` | `[1500000, 12000000]` | Camera altitudes in metres over which the night fades in. It ends at zoom 12, where `GlobeView` turns flat |
| `limbFade` | `[120000, 950000]` | Camera altitudes in metres over which the limb fades in. The fade starts no lower than `height` |

Stars and the limb add light to the background. Give the Deck canvas or the page a dark
background, for example `style: {background: 'black'}` on `Deck`, so that they show.

| Export | Purpose |
| --- | --- |
| `SkyLayer` | Composite sky with one observer and astronomical clock |
| `AtmosphereLayer`, `CloudLayer` | Local atmospheric scattering and clouds |
| `GlobeCloudLayer` | Spherical cloud shell |
| `GlobeAtmosphereLayer` | Sunlit limb, optional halo and night-side shading on a globe |
| `SunLayer`, `MoonLayer` | Sun and moon disks |
| `StarfieldLayer` | Stellar catalog rendered in observer coordinates |

Run `yarn --cwd examples/layers/sky-layers start` after building the workspace. Drag the UTC slider
to see changes in the sky and lighting.

The implementation originated in the [deck.gl proposals workspace](https://github.com/visgl/deck.gl/tree/66542993e7/modules/proposals/src/layers).

The [Globe Clouds example](https://github.com/visgl/deck.gl-community/tree/master/examples/layers/globe-clouds) explores cloud motion, observer time, and celestial lighting on a globe.
