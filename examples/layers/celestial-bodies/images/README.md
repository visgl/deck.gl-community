# Images

Both images are equirectangular, with longitude 0 in the middle, 2048 x 1024 pixels.

| File | Content | Size | Credit |
|---|---|---|---|
| `earth.jpg` | Blue Marble with shaded relief and ocean depth | 540 KB | NASA Earth Observatory and NASA GIBS/ESDIS |
| `moon.jpg` | Color map of the Moon, `lroc_color_2k.jpg` | 458 KB | NASA's Scientific Visualization Studio. Data: Lunar Reconnaissance Orbiter Camera |

## Sources

- Earth: [Blue Marble: Next Generation](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry/),
  layer `BlueMarble_ShadedRelief_Bathymetry` of NASA GIBS. The copy in `visgl/deck.gl-data` (`earth/nasa-blue-marble`) is the original.
- Moon: [CGI Moon Kit](https://svs.gsfc.nasa.gov/4720/). The file is not changed.
  SHA-256: `f7130a1822681fa7512d7dcfd40db8c10b9ba4f06777910348698260ed7a2170`.

**Change to `earth.jpg`:** it is brighter than the original, because the original hides the shadow of an eclipse.
Each color value `c` (0 to 1) is `c ** 0.6`.

## Terms

NASA images generally have no copyright in the United States. Give credit to NASA.
Obey the [NASA Images and Media Usage Guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/).
Do not use the images to show that NASA endorses a product. The MIT licence of this repository does not apply to these two files.
