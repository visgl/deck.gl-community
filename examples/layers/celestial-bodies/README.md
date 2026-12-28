# Earth, Moon and Sun

An example for [`CelestialBodyLayer`](../../../docs/modules/layers/api-reference/celestial-body-layer.md). It shows the three bodies at their calculated positions in one `OrbitView`, with their orbit paths.

```sh
yarn workspace @deck.gl-community/example-celestial-bodies start-local
```

Add `?device=webgpu` to the address to use WebGPU.

- **Center of the view** selects the target. The markers in the scene do the same.
- **Date and time** is UTC, from 1973 to 2099. **Play** moves the time.
- The two eclipse buttons set the time, the target and the camera.
- A click on the Earth or the Moon gives the longitude and latitude.

| File | Content |
| --- | --- |
| `positions.ts` | Positions from Astronomy Engine, orientations and shadow casters |
| `scene.ts` | Bodies, paths, cameras and markers for a time and a target |
| `app.ts` | Controls and deck.gl layers |

## Notes

- The target is the center of the scene. A change of the target calculates all positions again. Thus the numbers are small near the camera.
- The path of a body shows the last orbit. It ends exactly at the body.
- The path has shorter segments near the body. With a segment that is much longer than the view, some GPUs calculate an incorrect depth. The path is then visible in front of the body.
- The markers are HTML buttons, because the pixel size of a `ScatterplotLayer` in a perspective view changes with the distance.
- On WebGPU, the lines have no smooth edges, because the canvas has no multisampling.
- In a lunar eclipse, the real Moon becomes red. The light model does not include this.

## Images

See [images/README.md](images/README.md).
