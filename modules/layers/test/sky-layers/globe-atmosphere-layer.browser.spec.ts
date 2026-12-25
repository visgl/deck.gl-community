// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {Deck, GlobeView, Layer, type LayerContext} from '@deck.gl/core';
import {luma, Buffer, Texture, type RenderPass} from '@luma.gl/core';
import {webgpuAdapter} from '@luma.gl/core/webgpu';
import {webgl2Adapter} from '@luma.gl/core/webgl';
import {Model} from '@luma.gl/engine';
import {getTestDevice} from '@luma.gl/core/test-utils';
import {expect, test, vi} from 'vitest';
import {requireWebGPUAdapter} from '../common-layers/webgpu-test-utils';
import {GlobeAtmosphereLayer} from '../../src/sky-layers/index';

const SIZE = 128;

async function requireBackend(backend: 'webgpu' | 'webgl', skip: (message: string) => void) {
  if (backend === 'webgpu') {
    await requireWebGPUAdapter(skip);
  } else if (!(await getTestDevice(backend))) {
    skip('WebGL2 unavailable');
  }
}

/** Opaque white stand-in for globe tiles, written at mid depth over the whole screen. */
class TilesLayer extends Layer {
  static override layerName = 'GlobeAtmosphereTestTiles';
  declare state: {model: Model};
  override getAttributeManager() {
    return null;
  }
  override initializeState({device}: LayerContext) {
    this.setState({
      model: new Model(device, {
        source: `@vertex fn vertexMain(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
        let positions = array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3));
        return vec4f(positions[index],0.5,1);
      } @fragment fn fragmentMain() -> @location(0) vec4f { return vec4f(1,1,1,1); }`,
        vs: `#version 300 es
        void main() { vec2 positions[3]=vec2[3](vec2(-1,-1),vec2(3,-1),vec2(-1,3));
        gl_Position=vec4(positions[gl_VertexID],0.0,1.0); }`,
        fs: '#version 300 es\nprecision highp float; out vec4 color; void main(){color=vec4(1);}',
        vertexCount: 3,
        parameters: {depthWriteEnabled: true, depthCompare: 'less-equal'}
      })
    });
  }
  override getModels() {
    return this.state.model ? [this.state.model] : [];
  }
  override draw({renderPass}: {renderPass: RenderPass}) {
    this.state.model.draw(renderPass);
  }
  override finalizeState(context: LayerContext) {
    this.state.model.destroy();
    super.finalizeState(context);
  }
}

type Scene = {
  deck: Deck;
  device: Awaited<ReturnType<typeof luma.createDevice>>;
  readFrame: (props?: Record<string, unknown>) => Promise<number[][]>;
};

/** Renders `layers` on a GlobeView into a readable framebuffer, then cleans up after `run`. */
async function withGlobeScene(
  backend: 'webgpu' | 'webgl',
  layers: Layer[],
  viewState: Record<string, number>,
  run: (scene: Scene) => Promise<void>
): Promise<void> {
  const parent = document.createElement('div');
  parent.style.width = `${SIZE}px`;
  parent.style.height = `${SIZE}px`;
  document.body.append(parent);
  const canvas = document.createElement('canvas');
  parent.append(canvas);
  canvas.style.width = `${SIZE}px`;
  canvas.style.height = `${SIZE}px`;
  const device = await luma.createDevice({
    type: backend,
    adapters: [webgpuAdapter, webgl2Adapter],
    createCanvasContext: {canvas, width: SIZE, height: SIZE, useDevicePixels: false}
  });
  const texture = device.createTexture({
    width: SIZE,
    height: SIZE,
    format: 'rgba8unorm',
    usage: Texture.RENDER | Texture.COPY_SRC
  });
  const framebuffer = device.createFramebuffer({
    width: SIZE,
    height: SIZE,
    colorAttachments: [texture],
    depthStencilAttachment: 'depth24plus'
  });
  const errors: Error[] = [];
  let frames = 0;
  const deck = new Deck({
    device,
    parent,
    width: SIZE,
    height: SIZE,
    useDevicePixels: false,
    _framebuffer: framebuffer,
    views: new GlobeView(),
    viewState,
    layers,
    onError: error => errors.push(error),
    onAfterRender: () => frames++
  });
  async function readFrame(props: Record<string, unknown> = {}) {
    const previous = frames;
    deck.setProps(props);
    const deadline = Date.now() + 10_000;
    while (frames < previous + 2 && !errors.length && Date.now() < deadline) {
      deck.redraw('globe atmosphere test');
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
    expect(errors).toEqual([]);
    expect(frames).toBeGreaterThan(previous);
    device.submit();
    const layout = texture.computeMemoryLayout();
    const buffer = device.createBuffer({
      byteLength: layout.byteLength,
      usage: Buffer.COPY_DST | Buffer.MAP_READ
    });
    try {
      texture.readBuffer({}, buffer);
      device.submit();
      const bytes = new Uint8Array(await buffer.readAsync());
      const rows: number[][] = [];
      for (let row = 0; row < SIZE; row++) {
        rows.push(
          Array.from(bytes.subarray(row * layout.bytesPerRow, row * layout.bytesPerRow + SIZE * 4))
        );
      }
      return rows;
    } finally {
      buffer.destroy();
    }
  }
  try {
    await run({deck, device, readFrame});
  } finally {
    deck.finalize();
    framebuffer.destroy();
    texture.destroy();
    device.destroy();
    parent.remove();
  }
}

/** One channel (0 red, 2 blue) of the middle row at a column. */
const channel = (rows: number[][], column: number, offset = 0) =>
  rows[SIZE / 2][Math.round(column) * 4 + offset];

test.for(['webgpu', 'webgl'] as const)(
  'GlobeAtmosphereLayer on %s shades the night side over tiles and zooms without rebuilds',
  async (backend, context) => {
    await requireBackend(backend, context.skip);
    const viewState = {longitude: 0, latitude: 0, zoom: 0};
    // Sun over 90°E: the right half of a globe centered on 0°E is in daylight.
    const layers = [
      new TilesLayer({id: 'tiles'}),
      new GlobeAtmosphereLayer({id: 'atmosphere', sunDirection: [1, 0, 0]})
    ];
    await withGlobeScene(backend, layers, viewState, async ({deck, device, readFrame}) => {
      const space = await readFrame();
      expect(channel(space, SIZE * 0.4), 'night side darkens the tiles').toBeLessThan(80);
      expect(channel(space, SIZE * 0.75), 'day side keeps the tiles lit').toBeGreaterThan(240);
      expect(channel(space, 1), 'space beyond the shell is untouched').toBe(255);

      const atmosphere = deck
        .layerManager!.getLayers()
        .find((layer): layer is GlobeAtmosphereLayer => layer instanceof GlobeAtmosphereLayer)!;
      const model = atmosphere.state.model;
      const draw = vi.spyOn(model, 'draw');
      let created = 0;
      const methods = ['createShader', 'createRenderPipeline', 'createBuffer', 'createTexture'];
      const factory = device as unknown as Record<string, (...args: unknown[]) => unknown>;
      const originals = methods.map(name => factory[name]);
      methods.forEach((name, index) => {
        factory[name] = (...args: unknown[]) => {
          const usage = (args[0] as {usage?: number} | undefined)?.usage ?? 0;
          // The test's own readback buffers are not part of the layer's work.
          if (!(name === 'createBuffer' && usage & Buffer.MAP_READ)) created++;
          return originals[index].apply(device, args);
        };
      });
      let ground: number[][] = [];
      try {
        for (const zoom of [1, 2, 3, 4, 5, 6, 7, 8, 10, 12]) {
          draw.mockClear();
          ground = await readFrame({viewState: {...viewState, zoom}});
          // At zoom 7 this camera is about 117 km above Earth.
          if (zoom >= 7) {
            expect(draw, 'skip the near-ground pass').not.toHaveBeenCalled();
          }
        }
      } finally {
        draw.mockRestore();
        methods.forEach((name, index) => (factory[name] = originals[index]));
      }
      expect(created, 'zooming creates no shaders, pipelines, buffers or textures').toBe(0);
      expect(atmosphere.state.model, 'zooming keeps the same model').toBe(model);
      expect(
        ground.every(row => row.every(value => value === 255)),
        'tiles near the ground are fully lit'
      ).toBe(true);
      expect(deck.pickObject({x: SIZE / 2, y: SIZE / 2})?.layer.id).not.toBe('atmosphere');
    });
  },
  30_000
);

test.for(['webgpu', 'webgl'] as const)(
  'GlobeAtmosphereLayer on %s glows blue on the sunlit limb only',
  async (backend, context) => {
    await requireBackend(backend, context.skip);
    // No tiles: the black background shows the limb light alone. Sun over 90°E.
    const layers = [
      new GlobeAtmosphereLayer({id: 'atmosphere', sunDirection: [1, 0, 0], haloHeight: 0})
    ];
    await withGlobeScene(backend, layers, {longitude: 0, latitude: 0, zoom: 0}, async scene => {
      const frame = await scene.readFrame();
      const columns = Array.from({length: SIZE}, (_, column) => column);
      const blue = (from: number, to: number) =>
        Math.max(...columns.slice(from, to).map(column => channel(frame, column, 2)));
      const day = columns
        .slice(SIZE / 2)
        .reduce((best, column) =>
          channel(frame, column, 2) > channel(frame, best, 2) ? column : best
        );
      expect(blue(SIZE / 2, SIZE), 'the sunlit limb glows').toBeGreaterThan(60);
      expect(channel(frame, day, 2), 'the limb is blue').toBeGreaterThan(channel(frame, day, 0));
      expect(blue(0, SIZE / 2), 'the night limb stays dark').toBeLessThan(10);
    });
  },
  30_000
);

test.for(['webgpu', 'webgl'] as const)(
  'GlobeAtmosphereLayer on %s defaults to a thin Earth halo with a soft edge',
  async (backend, context) => {
    await requireBackend(backend, context.skip);
    const viewState = {longitude: 0, latitude: 0, zoom: 0};
    const atmosphere = new GlobeAtmosphereLayer({id: 'atmosphere', sunDirection: [1, 0, 0]});
    await withGlobeScene(backend, [atmosphere], viewState, async ({readFrame}) => {
      const frame = await readFrame();
      // At this zoom the middle row samples the sunlit rim, then rays 55 and 152 km above Earth.
      expect(channel(frame, 123, 2), 'sunlit rim').toBeGreaterThan(150);
      expect(channel(frame, 124, 2), 'light beyond the 32 km shell').toBeGreaterThan(2);
      expect(channel(frame, 125, 2), 'space beyond the 100 km halo').toBe(0);
      const night = channel(frame, SIZE - 1 - 123, 2);
      expect(night, 'the halo stays faint on the night side').toBeGreaterThan(0);
      expect(night).toBeLessThan(40);

      // At column 123 these rays graze the shell at about 4, 17 and 31 km.
      // A sharp limb would brighten again at the outer edge instead of fading into the halo.
      const blue = (row: number) => frame[row][123 * 4 + 2];
      expect(blue(71)).toBeGreaterThan(blue(72));
      expect(blue(72)).toBeGreaterThan(blue(73));
      expect(blue(73)).toBeLessThan(100);
    });
  },
  30_000
);

test.for(['webgpu', 'webgl'] as const)(
  'GlobeAtmosphereLayer on %s can extend the halo beyond the Earth default',
  async (backend, context) => {
    await requireBackend(backend, context.skip);
    const atmosphere = new GlobeAtmosphereLayer({
      id: 'atmosphere',
      sunDirection: [1, 0, 0],
      haloHeight: 0
    });
    const viewState = {longitude: 0, latitude: 0, zoom: -1};
    await withGlobeScene(backend, [atmosphere], viewState, async ({readFrame}) => {
      // At this zoom the default shell extends about 34 pixels from the center.
      const outside = SIZE / 2 + 35;
      const baseline = await readFrame();
      expect(channel(baseline, outside, 2), 'space outside the default limb').toBe(0);

      // Isolate the halo so that neither the limb nor night shading can keep the pass active.
      const halo = atmosphere.clone({haloHeight: 1.6e6, limbFade: [1e8, 2e8], nightDarkness: 0});
      const frame = await readFrame({layers: [halo]});
      const day = channel(frame, outside, 2);
      const night = channel(frame, SIZE - 1 - outside, 2);
      const farther = channel(frame, outside + 3, 2);
      expect(day, 'the halo reaches past the shell').toBeGreaterThan(60);
      expect(night, 'the night side retains a faint halo').toBeGreaterThan(0);
      expect(night).toBeLessThan(day / 3);
      expect(farther, 'the glow falls off gradually').toBeGreaterThan(0);
      expect(farther).toBeLessThan(day / 2);
      expect(channel(frame, SIZE - 1, 2), 'distant space stays black').toBe(0);
      expect(channel(frame, SIZE / 2, 2), 'the halo leaves the center clear').toBe(0);

      // Just inside the horizon, both effects contribute. With blue set to 1 on black,
      // the halo alone gives us its alpha, so we can check the blend without tracing a ray.
      const combined = await readFrame({layers: [atmosphere.clone({haloHeight: 1.6e6})]});
      const rim = outside - 2;
      const haloBlue = channel(frame, rim, 2);
      const limbBlue = channel(baseline, rim, 2);
      const expected = haloBlue + limbBlue * (1 - haloBlue / 255);
      expect(Math.abs(channel(combined, rim, 2) - expected), 'halo over limb').toBeLessThan(2);

      const dimmed = await readFrame({layers: [halo.clone({opacity: 0.5})]});
      expect(Math.abs(channel(dimmed, outside, 2) - day / 2)).toBeLessThan(2);
      const narrow = await readFrame({layers: [halo.clone({haloHeight: 100_000})]});
      expect(channel(narrow, outside, 2), 'a shorter halo ends closer to the globe').toBe(0);
      const disabled = await readFrame({layers: [atmosphere.clone({haloHeight: 0})]});
      expect(disabled[SIZE / 2], 'turning off the halo restores the limb').toEqual(
        baseline[SIZE / 2]
      );
    });
  },
  30_000
);

test.for(['webgpu', 'webgl'] as const)(
  'GlobeAtmosphereLayer on %s fades the halo as the camera approaches the surface',
  async (backend, context) => {
    await requireBackend(backend, context.skip);
    // Keep the sunlit horizon in view even near the ground. Only the halo contributes light.
    const viewState = {longitude: 0, latitude: 0, pitch: 80, zoom: 2};
    const halo = new GlobeAtmosphereLayer({
      id: 'halo',
      sunDirection: [0, -1, 0],
      haloHeight: 1.6e6,
      limbFade: [1e8, 2e8],
      nightDarkness: 0
    });
    await withGlobeScene(backend, [halo], viewState, async ({readFrame}) => {
      const peakBlue = async (zoom: number) => {
        const frame = await readFrame({viewState: {...viewState, zoom}});
        return Math.max(...frame.map(row => row[(SIZE / 2) * 4 + 2]));
      };
      expect(await peakBlue(2)).toBeGreaterThan(150);
      const fading = await peakBlue(3);
      expect(fading).toBeGreaterThan(10);
      expect(fading).toBeLessThan(100);
      expect(await peakBlue(8)).toBeLessThan(2);
    });
  },
  30_000
);

test.for(['webgpu', 'webgl'] as const)(
  'GlobeAtmosphereLayer on %s shades only the planet when the camera is inside the shell',
  async (backend, context) => {
    await requireBackend(backend, context.skip);
    // A shell far larger than the camera distance puts the camera inside it. The sun is behind
    // the planet, so the visible side is night, and nightFade [0, 0] keeps the night at any height.
    const layers = [
      new TilesLayer({id: 'tiles'}),
      new GlobeAtmosphereLayer({
        id: 'atmosphere',
        sunDirection: [0, 1, 0],
        height: 1e9,
        nightFade: [0, 0]
      })
    ];
    await withGlobeScene(backend, layers, {longitude: 0, latitude: 0, zoom: 0}, async scene => {
      const frame = await scene.readFrame();
      expect(channel(frame, SIZE / 2), 'the planet below is in night').toBeLessThan(80);
      expect(channel(frame, 1), 'rays that miss the planet are not shaded').toBe(255);
      expect(frame[1][4], 'the sky corner is not shaded').toBe(255);
    });
  },
  30_000
);
