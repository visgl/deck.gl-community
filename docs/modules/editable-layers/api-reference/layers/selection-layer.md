import LayerLiveExample from '@site/src/components/docs/layer-live-example';

# SelectionLayer

![From v9.0](https://img.shields.io/badge/from-v9.0-green.svg?style=flat-square)

<LayerLiveExample highlight="selection-layer" />

This layer can be used to select deck.gl objects using mouse drawing.

```js
import * as React from 'react';
import ReactDOM from 'react-dom';
import {DeckGL, Html} from '@deck.gl/react';
import { ScatterplotLayer } from '@deck.gl/layers';
import { SelectionLayer } from '@deck.gl-community/editable-layers';
import { Map } from 'react-map-gl/maplibre';

const initialViewState = {
  longitude: -73.986022,
  latitude: 40.730743,
  zoom: 12,
};

const MALE_COLOR = [0, 128, 255];
const FEMALE_COLOR = [255, 0, 128];
const DATA_URL =
  'https://raw.githubusercontent.com/visgl/deck.gl-data/master/examples/scatterplot/manhattan.json'; // eslint-disable-line

const App = function () {
  const radius = 30;
  const maleColor = MALE_COLOR;
  const femaleColor = FEMALE_COLOR;
  const data = fetch(DATA_URL).then((resp) => resp.json());

  const layers = [
    new ScatterplotLayer({
      id: 'scatter-plot',
      data,
      radiusScale: radius,
      radiusMinPixels: 0.25,
      getPosition: (d) => [d[0], d[1], 0],
      getFillColor: (d) => (d[2] === 1 ? maleColor : femaleColor),
      getRadius: 1,
      pickable: true,
      updateTriggers: {
        getFillColor: [maleColor, femaleColor],
      },
    }),
    new SelectionLayer({
      id: 'selection',
      selectionType: 'rectangle',
      onSelect: ({ pickingInfos }) => {},
      layerIds: ['scatter-plot'],
      getTentativeFillColor: () => [255, 0, 255, 100],
      getTentativeLineColor: () => [0, 0, 255, 255],
      getTentativeLineDashArray: () => [0, 0],
      lineWidthMinPixels: 1,
    }),
  ];

  return (
    // SelectionLayer picks synchronously, which deck.gl supports only on WebGL.
    <DeckGL
      deviceProps={{ type: 'webgl' }}
      initialViewState={initialViewState}
      controller={true}
      layers={layers}
    >
      <Html behind>
        <Map mapStyle="https://tiles.openfreemap.org/styles/positron" />
      </Html>
    </DeckGL>
  );
};
```

## Properties

Inherits all [deck.gl's Base Layer](https://deck.gl/docs/api-reference/core/layer) properties.

Also inherites **some** EditableGeoJsonLayer properties.

> Note: do not pass a data property.

#### `selectionType` (String, required)

- Default: `rectangle`

`rectangle` or `polygon`; `null` disables selection.

#### `autoPreventMapInteractions` (Boolean, optional)

- Default: `true`

Keeps selection drags, lasso handles, and single-touch selection gestures from the parent map.
Set to `false` when the application coordinates map gestures itself. This is forwarded to
SelectionLayer's internal `EditableGeoJsonLayer`; inactive selection uses `ViewMode`.

#### `eventTarget` (HTMLElement, optional)

- Default: `null`

Element receiving selection gestures. For an overlaid `MapLibreOverlay` or `MapboxOverlay`, use `map.getCanvas()`.

#### `onSelect` (Function, required)

Called when selection is completed with `{pickingInfos, selection}`.

`pickingInfos` lists the selected objects. Each entry is the original
[deck.gl picking info](https://deck.gl/docs/developer-guide/interactivity#the-picking-info-object),
including the selected object, source layer, and object index.

`selection` is the shape the user drew: `{type, geometry}`, where `type` is `rectangle` or
`polygon` and `geometry` is a GeoJSON `Polygon` in the map coordinates the gesture was drawn in.

Edit guides are excluded using the picking info's `isGuide` marker. Application feature
properties, including `guideType`, do not exclude features from selection.

Both selection modes use deck.gl's WebGL GPU picking. Polygon selection masks pixels outside
the drawn lasso, including for wide, diagonal, and concave lassos. Objects are selected when their
rendered pixels intersect the selection, including objects drawn under other objects: each picking
pass disables the objects found so far and picks again, up to [`pickingDepth`](#pickingdepth-number-optional)
passes. Objects under a composite layer's objects (e.g. `GeoJsonLayer`) are found with
`@deck.gl/core` 10.0.0-rc.1 or later, which returns the picking color from `pickObjects`.
The layer does not scan target data or require a `getPosition` accessor. To select by position
instead, test your data against `selection.geometry`.

#### `layerIds` (String[], required)

Array of pickable layer IDs to search, including their sublayers. Place the `SelectionLayer`
after its target layers in the deck layer list so its picking mask covers those layers.
Layers must have `pickable: true`; hidden objects are not selected.

#### `pickingDepth` (Number, optional)

- Default: `100`

Maximum number of picking passes. Each pass finds the objects under those already found, so
selecting a stack of N objects drawn at the same pixels takes N passes. Set to `1` to select only
the objects with a visible pixel inside the selection.

deck.gl can hide at most 10 objects at a time in a layer without a picking color buffer, such as
`ScatterplotLayer` in deck.gl 10, so objects under more than 10 selected objects of such a layer
may be missed.
