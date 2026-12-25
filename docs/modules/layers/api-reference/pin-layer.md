---
deckVersion: "10.0"
introduced: "10.0"
---

import LayerLiveExample from '@site/src/components/docs/layer-live-example';

# PinLayer

`PinLayer` draws shaded 3D pushpins at geographic positions. Each pin has a steel point and a red body with a nominal width of 24 pixels. Pins tilt in a `MapView` to expose the tip. In a `GlobeView`, they point away from the globe and pins beyond the horizon are hidden.

Hover a pin to identify its San Francisco landmark. Drag to pan or scroll to zoom.

<LayerLiveExample highlight="pin-layer" />

## Usage

```ts
import {PinLayer} from '@deck.gl-community/layers/common-layers';

const layer = new PinLayer({
  id: 'map-pins',
  data: [{longitude: -122.42, latitude: 37.77}],
  getPosition: ({longitude, latitude}) => [longitude, latitude],
  pickable: true
});
```

## Properties

In addition to standard deck.gl composite layer properties, `PinLayer` accepts:

- `data` is an array with one object per pin.
- `getPosition` is a required accessor that returns `[longitude, latitude]` or `[longitude, latitude, altitude]` for the pin tip. Altitude is measured in meters. The accessor receives the original row and deck.gl accessor context, including its index in the source array.

## Attribution

Adapted from the [deck.gl historical maps example](https://github.com/visgl/deck.gl/pull/11133).
