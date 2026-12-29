---
deckVersion: "10.0"
---

# getLineOfSight

:::caution
This function is experimental. The API can change.
:::

`getLineOfSight` tests which targets an observer sees over a terrain. For each target, it returns
whether the target is visible, the first point that blocks the view, and the clearance above the
terrain. Use it for camera positions, radio links, or a list of the lookouts that see a point.

The function runs on the CPU. It needs no `Deck`, layer or GPU device, so it also runs in a worker
or in Node.js. See the [example](/examples/layers/line-of-sight).

## Usage

```ts
import {getLineOfSight} from '@deck.gl-community/layers/analysis';

const results = getLineOfSight({
  observer: [7.785, 45.9836, 2],
  targets: [
    [7.6585, 45.9763, 10],
    [7.7491, 46.0207, 2]
  ],
  heightReference: 'ground',
  getElevation: (longitude, latitude) => terrain.getHeight(longitude, latitude)
});

for (const {status, clearance, obstruction} of results) {
  console.log(status, clearance, obstruction);
}
```

## Options

| Option | Default | Description |
| --- | --- | --- |
| `observer` | Required | `[longitude, latitude, height]` of the point that looks. Heights are in meters. |
| `targets` | Required | A list of `[longitude, latitude, height]` points to test. |
| `getElevation` | Required | `(longitude, latitude) => number \| null`. The height of the terrain in meters. Return `null` where it is not known, for example where a tile is not loaded. |
| `heightReference` | `'sea-level'` | What the heights of the observer and the targets start from. `'sea-level'` is the same zero as `getElevation`. `'ground'` is the terrain below each point. |
| `sampleDistance` | `30` | Largest distance in meters between two terrain samples. |
| `earthRadiusFactor` | `1` | Factor for the radius of the earth. See [Curve of the earth](#curve-of-the-earth). |
| `includeProfile` | `false` | Whether each result has the terrain samples below the line. |

## Result

The function returns one result for each target, in the same order.

| Field | Description |
| --- | --- |
| `status` | `'visible'`, `'hidden'` or `'unknown'`. `'unknown'` means that no known terrain blocks the line, but some heights on it are not known. |
| `distance` | Distance to the target in meters, along the ground at sea level. |
| `clearance` | Smallest height in meters of the line above the known terrain. It is negative when the terrain blocks the line, and `null` when no height is known. |
| `obstruction` | `[longitude, latitude, elevation]` of the first sample that blocks the line, seen from the observer. `null` if there is none. |
| `profile` | With `includeProfile`, a list of `{longitude, latitude, distance, elevation, lineHeight}` samples from the observer to the target. Use it for a chart. |

## Curve of the earth

By default, the line is straight and the earth is round. The atmosphere bends a ray down, so an
observer sees farther. A larger earth radius describes this:

| `earthRadiusFactor` | Use |
| --- | --- |
| `1` | A straight line over a round earth |
| `7 / 6` | Approximate refraction of light |
| `4 / 3` | Usual refraction of radio waves |
| `Infinity` | A flat earth, as `MapView` draws it |

## Accuracy and cost

- The time increases with the number of samples: the distance divided by `sampleDistance`, for each
  target.
- Use a `sampleDistance` near the resolution of the terrain data. A larger value can miss a narrow
  peak. A smaller value is slower and adds little.
- The clearance includes both ends of the line, so it is never more than the height of the observer
  or the target above the ground.
- Terrain data with a low resolution makes summits lower and wider. A target on a summit can then be
  hidden by the slope in front of it.

## Limits

- Only the terrain blocks the view. Buildings and trees count only if `getElevation` includes them.
- The earth is a sphere, not an ellipsoid.
- The refraction is the same for the complete line.
