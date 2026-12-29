// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

/** Terrarium tiles of the Matterhorn region, at about 26 meters for each pixel. */
const ZOOM = 12;
const FIRST_TILE = [2134, 1456];
const TILE_COUNT = [3, 3];
const TILE_SIZE = 256;
const WIDTH = TILE_COUNT[0] * TILE_SIZE;
const HEIGHT = TILE_COUNT[1] * TILE_SIZE;
const WORLD_SIZE = 2 ** ZOOM * TILE_SIZE;

export const TERRAIN_ATTRIBUTION_URL =
  'https://github.com/tilezen/joerd/blob/master/docs/attribution.md';

export type Terrain = {
  /** West, south, east and north. */
  bounds: [number, number, number, number];
  hillshade: ImageData;
  /** Height in meters, or `null` outside the tiles. */
  getElevation: (longitude: number, latitude: number) => number | null;
};

/** Pixel centers have whole numbers. */
function toPixel(longitude: number, latitude: number): [number, number] {
  const mercatorY = Math.asinh(Math.tan((latitude * Math.PI) / 180)) / Math.PI;
  return [
    ((longitude + 180) / 360) * WORLD_SIZE - FIRST_TILE[0] * TILE_SIZE - 0.5,
    ((1 - mercatorY) / 2) * WORLD_SIZE - FIRST_TILE[1] * TILE_SIZE - 0.5
  ];
}

function toLongitudeLatitude(x: number, y: number): [number, number] {
  const mercatorY = 1 - (2 * (y + 0.5 + FIRST_TILE[1] * TILE_SIZE)) / WORLD_SIZE;
  return [
    ((x + 0.5 + FIRST_TILE[0] * TILE_SIZE) / WORLD_SIZE) * 360 - 180,
    (Math.atan(Math.sinh(Math.PI * mercatorY)) * 180) / Math.PI
  ];
}

export async function loadTerrain(signal: AbortSignal): Promise<Terrain> {
  const canvas = new OffscreenCanvas(WIDTH, HEIGHT);
  const context = canvas.getContext('2d', {willReadFrequently: true})!;
  const tiles = Array.from({length: TILE_COUNT[0] * TILE_COUNT[1]}, (_, index) => [
    index % TILE_COUNT[0],
    Math.floor(index / TILE_COUNT[0])
  ]);
  await Promise.all(
    tiles.map(async ([column, row]) => {
      const path = `${ZOOM}/${FIRST_TILE[0] + column}/${FIRST_TILE[1] + row}.png`;
      const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${path}`;
      const response = await fetch(url, {signal});
      if (!response.ok) throw new Error(`Terrain tile ${path}: HTTP ${response.status}`);
      const image = await createImageBitmap(await response.blob(), {
        colorSpaceConversion: 'none',
        premultiplyAlpha: 'none'
      });
      context.drawImage(image, column * TILE_SIZE, row * TILE_SIZE);
      image.close();
    })
  );
  const {data} = context.getImageData(0, 0, WIDTH, HEIGHT);
  const heights = new Float32Array(WIDTH * HEIGHT);
  for (let index = 0; index < heights.length; index++) {
    const [red, green, blue] = data.subarray(index * 4, index * 4 + 3);
    heights[index] = red * 256 + green + blue / 256 - 32768;
  }

  const [west, north] = toLongitudeLatitude(-0.5, -0.5);
  const [east, south] = toLongitudeLatitude(WIDTH - 0.5, HEIGHT - 0.5);
  return {
    bounds: [west, south, east, north],
    hillshade: createHillshade(heights),
    getElevation: (longitude, latitude) =>
      interpolateHeight(heights, ...toPixel(longitude, latitude))
  };
}

/** Bilinear interpolation between four pixel centers. */
function interpolateHeight(heights: Float32Array, x: number, y: number): number | null {
  const column = Math.floor(x);
  const row = Math.floor(y);
  if (column < 0 || row < 0 || column >= WIDTH - 1 || row >= HEIGHT - 1) return null;
  const index = row * WIDTH + column;
  const [u, v] = [x - column, y - row];
  const top = heights[index] * (1 - u) + heights[index + 1] * u;
  const bottom = heights[index + WIDTH] * (1 - u) + heights[index + WIDTH + 1] * u;
  return top * (1 - v) + bottom * v;
}

/** Shades the terrain with a light from the north-west. */
function createHillshade(heights: Float32Array): ImageData {
  const image = new ImageData(WIDTH, HEIGHT);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const index = y * WIDTH + x;
      const eastSlope = (heights[index + (x < WIDTH - 1 ? 1 : 0)] - heights[index]) / 26;
      const southSlope = (heights[index + (y < HEIGHT - 1 ? WIDTH : 0)] - heights[index]) / 26;
      const light = (eastSlope + southSlope + 1.4) / (2 * Math.hypot(eastSlope, southSlope, 1));
      const shade = 40 + 190 * Math.max(0, Math.min(1, light));
      image.data.set([shade * 0.92, shade * 0.96, shade, 255], index * 4);
    }
  }
  return image;
}
