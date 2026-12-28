---
title: CelestialBodyLayer
introduced: "10.0"
---

# CelestialBodyLayer

![Experimental](https://img.shields.io/badge/stability-experimental-orange.svg?style=flat-square)

`CelestialBodyLayer` draws one planet, moon or star as an exact ellipsoid in a perspective `OrbitView`. Use one layer for each body. The bodies, and other layers such as orbit paths, hide each other correctly, also when they are hundreds of thousands of kilometres apart. The layer can show an image of the surface, sunlight and the shadows of eclipses. It works on WebGL 2 and WebGPU.

For a map of one globe, use `GlobeView` with its layers.

[Open the interactive example](/examples/layers/celestial-bodies).

## Usage

```ts
import {Deck, OrbitView, type OrbitViewState} from '@deck.gl/core';
import {
  CelestialBodyLayer,
  getClipDistances,
  type CelestialBodyLayerProps
} from '@deck.gl-community/layers/space-layers/celestial-body-layer';
import {getBodyRadii} from '@math.gl/earth/celestial';

const height = 800;
const viewState: OrbitViewState = {
  target: [0, 0, 0],
  zoom: -15,
  rotationX: 10,
  rotationOrbit: 75
};
type Body = Pick<CelestialBodyLayerProps, 'position' | 'radii'>;
const moon: Body = {position: [384400000, 0, 0], radii: getBodyRadii('moon')};
const earth: Body = {position: [0, 0, 0], radii: getBodyRadii('earth')};

new Deck({
  height,
  views: new OrbitView(getClipDistances({viewState, height, bodies: [moon, earth]})),
  viewState,
  layers: [
    new CelestialBodyLayer({id: 'moon', ...moon, color: [176, 172, 168]}),
    new CelestialBodyLayer({id: 'earth', ...earth, image: 'earth.jpg'})
  ]
});
```

Calculate the view and the order of the bodies again when the camera moves.

`@deck.gl-community/layers/space-layers` also exports the layer, but that entry point needs the optional peer dependency `satellite.js`. The entry point in this example does not.

## Rules for a scene

- Use a perspective `OrbitView`. One scene unit is one metre. In other views, the layer draws nothing and gives one warning.
- Give the view the `near` and `far` values from [`getClipDistances`](#getclipdistances).
- Put the bodies in the layer list from far to near. The pixels at the edge of a body are partly transparent, and a farther body that is drawn later does not show through them.
- Set `autoDepthBias: false` on each other layer. The default moves a layer nearer by 100 depth steps for each layer index. In a solar system scene that can be thousands of kilometres, and then an orbit shows through the body that hides it.
- Put the target of the view at the center of the scene, for example by subtracting its position from all positions. Other layers convert positions to 32-bit numbers, and a large distance from the center makes them less accurate.

## Properties

The layer inherits the [`Layer`](https://deck.gl/docs/api-reference/core/layer) properties. It does not use `data`, `modelMatrix`, `coordinateSystem` and `coordinateOrigin`, and it does not support `autoHighlight`.

### `position` (`[number, number, number]`, optional) {/* #position */}

- Default: `[0, 0, 0]`

Center of the body relative to the center of the scene, in metres.

### `radii` (`object`, optional) {/* #radii */}

- Default: `{equatorialRadius: 1, polarRadius: 1}`

Radii of the ellipsoid, in metres. `getBodyRadii` from `@math.gl/earth/celestial` gives them.

### `orientation` (`number[]`, optional) {/* #orientation */}

- Default: no rotation

Rotation from the body-fixed axes to the scene axes, as a 3 x 3 column-major matrix. The third column is the direction of the north pole, and the first column is the direction of longitude 0 on the equator.

### `color` (`[number, number, number, number]`, optional) {/* #color */}

- Default: `[255, 255, 255]`

Color of a body without an image. It also shows before the image is loaded and through the transparent parts of the image.

### `image` (`string | TextureSource`, optional) {/* #image */}

- Default: `null`

Equirectangular image of the full surface. The first row is north, longitude 0 is in the middle, and east is to the right. The latitude is geodetic, as on usual maps of the Earth.

A luma.gl `Texture` keeps its own sampler. This sampler must have `addressModeU: 'repeat'`. Without it, a line can show at longitude 180°.

### `light` (`object`, optional) {/* #light */}

- Default: `null`

The Sun. Without it, each point has its full color. Do not give `light` to the layer of the Sun, because it then becomes black.

- `position` ([number, number, number]): center of the Sun relative to the center of the scene, in metres. All bodies can use the same value.
- `radius` (number): radius of the Sun, in metres.
- `ambient` (number, optional): light that reaches each point, also at night and in a total eclipse, from 0 to 1. The default is 0.

### `casters` (`object[]`, optional) {/* #casters */}

- Default: `null`

Spheres that can hide the Sun, for example the Moon for the Earth in a solar eclipse. The layer uses at most four. They have no effect without `light`.

- `position` ([number, number, number]): center relative to the center of the body that receives the shadow, in metres.
- `radius` (number): radius, in metres.

## Picking

The picking info of the layer has the field `lngLat`: the longitude (-180 to 180, east is positive) and the geodetic latitude under the pointer, in degrees. It is `null` when the pointer is beside the body, for example with `pickingRadius`.

`coordinate` is the same point in the scene. For `onClick` on WebGL, this needs `pickable: '3d'`. With `pickable: true`, deck.gl replaces `coordinate` with a point on the plane through the target. `lngLat` is correct in both cases.

```ts
import type {CelestialBodyPickingInfo} from '@deck.gl-community/layers/space-layers/celestial-body-layer';

new CelestialBodyLayer({
  id: 'earth',
  image: 'earth.jpg',
  radii: getBodyRadii('earth'),
  pickable: '3d',
  onClick: info => {
    const {lngLat, coordinate} = info as CelestialBodyPickingInfo;
    console.log(lngLat, coordinate);
  }
});
```

## getClipDistances

`getClipDistances(options)` returns the `near` and `far` properties of an `OrbitView` for a scene. `OrbitView` measures these properties in units of the view height at the target, not in metres. The function does the conversion.

- `viewState` (OrbitViewState): the camera.
- `height` (number): height of the view, in pixels.
- `width` (number, optional): width of the view, in pixels. The default is two times the height. A wide view with a large field of view needs it.
- `padding` (object, optional): the `padding` prop of the view.
- `fovy` (number, optional): vertical field of view of the view, in degrees. The default is 50.
- `orbitAxis` (`'Y' | 'Z'`, optional): orbit axis of the view. The default is `'Z'`.
- `bodies` (object[]): the bodies, with `position`, `radii` and optionally `orientation`.
- `points` (`ArrayLike<number>[]`, optional): flat x, y, z lists, for example the points of orbit paths. They change `far` only.

`near` is at most half of the distance to the nearest surface, or about 9% of the distance to the target if that is less. Both values are powers of two, so that they do not change in each frame. A point between the camera and `near`, or behind `far`, is not visible. This applies to the bodies and to the other layers.

## Limits

- Far objects need a large depth difference. One depth step at the distance `z` is `z * z / (near * 2 ** 24)`. With a camera 400 km above the Earth, one step at the Moon is 45 to 90 km.
- deck.gl 10.0.0-rc.2 has 16 bits of depth for picking. A path behind a far body can thus get the pick.
- The surface is matt. The real Moon is brighter near its edge than this model.
- The light in the shadow of the Earth is not red.
- The layer adds the parts of the Sun that the casters cover. If two casters overlap in front of the Sun, the shadow is too dark.
- A body smaller than one pixel covers the correct area, but its light is approximate. Add a marker to such a body.
- The layer draws nothing when the camera is inside the body.

## Source

[modules/layers/src/space-layers/celestial-body-layer](https://github.com/visgl/deck.gl-community/tree/master/modules/layers/src/space-layers/celestial-body-layer)
