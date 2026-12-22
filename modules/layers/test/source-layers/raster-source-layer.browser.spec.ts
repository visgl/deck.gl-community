// loaders.gl
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: Copyright (c) vis.gl contributors

import {Deck, MapView, WebMercatorViewport} from '@deck.gl/core';
import {BitmapLayer} from '@deck.gl/layers';
import type {RasterBoundingBox, RasterData, RasterSource} from '@loaders.gl/core/loader-utils';
import {expect, test} from 'vitest';
import {projectWGS84ToPseudoMercator} from '../../src/source-layers/image-source-layer/utils';
import {RasterBitmapLayer} from '../../src/source-layers/raster-bitmap-layer';
import {
  RasterSourceLayer,
  type RasterSourceLayerProps
} from '../../src/source-layers/raster-source-layer';

/** Row encodings that share the same geographic placement. */
type RasterCRS = 'EPSG:4326' | 'EPSG:3857' | 'EPSG:4269';

/** Returns a one-row stripe with bounds in the requested CRS and optional shear. */
function createStripeSource(crs: RasterCRS, sheared = false): RasterSource {
  const geographicBounds: RasterBoundingBox = [
    [-10, 20],
    [10, 70]
  ];
  const [southwest, northeast] = geographicBounds;
  const boundingBox: RasterBoundingBox =
    crs === 'EPSG:3857'
      ? [projectWGS84ToPseudoMercator(southwest), projectWGS84ToPseudoMercator(northeast)]
      : geographicBounds;
  const width = 8;
  const height = 101;
  const data = new Uint8Array(width * height);
  const middleRow = (height - 1) / 2;
  data.fill(1, middleRow * width, (middleRow + 1) * width);
  const metadata = {width, height, bandCount: 1, dtype: 'uint8', crs, boundingBox} as const;
  const raster: RasterData = {
    ...metadata,
    data,
    transform: sheared ? [20 / width, 0.01, -10, 0, -50 / height, 70] : undefined
  };
  return {
    /** Returns the stripe fixture's metadata. */
    async getMetadata() {
      return metadata;
    },
    /** Returns the full fixture regardless of the viewport request. */
    async getRaster() {
      return raster;
    }
  };
}

test.each<[rendering: 'cpu' | 'gpu', crs: RasterCRS, expectedLatitude: number]>([
  ['cpu', 'EPSG:4326', 45],
  ['gpu', 'EPSG:4326', 45],
  // Latitude at the midpoint of the projected y coordinates for 20°N and 70°N.
  ['cpu', 'EPSG:3857', 51.2794],
  ['gpu', 'EPSG:3857', 51.2794]
])('%s renders the %s stripe at %d°N', async (rendering, crs, expectedLatitude) => {
  await expectStripeDrawn(rendering, createStripeSource(crs), expectedLatitude);
});

test('cpu honors an explicit lnglat override for the EPSG:3857 stripe', async () => {
  await expectStripeDrawn('cpu', createStripeSource('EPSG:3857'), 45, {
    bitmapLayerProps: {_imageCoordinateSystem: 'lnglat'}
  });
});

test.each([
  'cpu',
  'gpu'
] as const)('%s renders the resolved NAD83 stripe at 45°N', async rendering => {
  await expectStripeDrawn(rendering, createStripeSource('EPSG:4269'), 45, {
    resolveCRSDefinition: () => '+proj=longlat +datum=NAD83 +no_defs'
  });
});

test.each(['cpu', 'gpu'] as const)('%s draws the sheared EPSG:4326 stripe', async rendering => {
  await expectStripeDrawn(rendering, createStripeSource('EPSG:4326', true));
});

/** Checks that the stripe draws and verifies its latitude when provided. */
async function expectStripeDrawn(
  rendering: 'cpu' | 'gpu',
  source: RasterSource,
  expectedLatitude?: number,
  props?: Pick<RasterSourceLayerProps, 'bitmapLayerProps' | 'resolveCRSDefinition'>
): Promise<void> {
  const width = 64;
  const height = 256;
  const screenColumn = Math.floor(width / 2);
  const {longitude, latitude, zoom} = new WebMercatorViewport({width, height}).fitBounds([
    [-10, 15],
    [10, 75]
  ]);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const rendered = Promise.withResolvers<Uint8Array>();
  let rasterLoaded = false;
  const layer = new RasterSourceLayer({
    id: 'raster-stripe',
    data: source,
    rendering,
    ...props,
    onRasterLoad: () => {
      rasterLoaded = true;
    },
    onMetadataLoadError: rendered.reject,
    onRasterLoadError: (_requestId, error) => rendered.reject(error)
  });
  const renderTimeout = window.setTimeout(
    () => rendered.reject(new Error('Timed out waiting for the raster to load and render')),
    5000
  );
  let deck: Deck<MapView> | undefined;
  try {
    document.body.append(canvas);
    deck = new Deck({
      canvas,
      // The pixel read below uses the WebGL context.
      deviceProps: {type: 'webgl'},
      width,
      height,
      useDevicePixels: false,
      views: new MapView(),
      viewState: {longitude, latitude, zoom},
      layers: [layer],
      onAfterRender: ({device}) => {
        const gl = device.handle as WebGL2RenderingContext;
        if (rasterLoaded && layer.isLoaded) {
          const pixels = new Uint8Array(height * 4);
          gl.readPixels(screenColumn, 0, 1, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
          rendered.resolve(pixels);
        }
      },
      onError: rendered.reject
    });
    const pixels = await rendered.promise;
    expect(layer.getSubLayers()[0]?.constructor).toBe(
      rendering === 'cpu' ? BitmapLayer : RasterBitmapLayer
    );

    const stripeRows: number[] = [];
    for (let row = 0; row < height; row++) {
      // The default ramp goes from dark blue (red = 8) to yellow (red = 252).
      if (pixels[row * 4] > 128) {
        stripeRows.push(height - row - 0.5); // WebGL reads rows bottom to top.
      }
    }
    expect(stripeRows.length, 'visible stripe rows').toBeGreaterThan(0);
    if (expectedLatitude === undefined) return;

    const stripeScreenY = (stripeRows[0] + stripeRows[stripeRows.length - 1]) / 2;
    const screenX = screenColumn + 0.5;
    const [viewport] = deck.getViewports();
    const [, stripeLatitude] = viewport.unproject([screenX, stripeScreenY]);
    const [, expectedScreenY] = viewport.project([longitude, expectedLatitude]);
    const latitudePerPixel = Math.abs(
      viewport.unproject([screenX, expectedScreenY - 0.5])[1] -
        viewport.unproject([screenX, expectedScreenY + 0.5])[1]
    );
    expect(
      Math.abs(stripeLatitude - expectedLatitude),
      `Stripe at ${stripeLatitude.toFixed(4)}°N, expected ${expectedLatitude}°N within one pixel`
    ).toBeLessThanOrEqual(latitudePerPixel);
  } finally {
    window.clearTimeout(renderTimeout);
    deck?.finalize();
    canvas.remove();
  }
}
