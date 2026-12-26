# Line of sight

An observer looks at a grid of targets around the Matterhorn. Green targets are visible, and the
terrain hides the red targets. The chart shows the terrain below one line of sight.

Run these commands from the repository root.

```sh
yarn
yarn workspace @deck.gl-community/example-line-of-sight start-local
```

Drag the yellow observer to a different place. Point at a target to see its line, the first point
that blocks the view, and the profile. The settings change the heights above the ground and the
shape of the earth.

The heights come from the public
[Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) on AWS, at about 26 meters for each
pixel. See the [data sources](https://github.com/tilezen/joerd/blob/master/docs/attribution.md).
