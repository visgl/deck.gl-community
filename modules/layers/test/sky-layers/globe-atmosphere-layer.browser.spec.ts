// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {Deck, GlobeView, Layer, type LayerContext} from '@deck.gl/core';
import {luma, Buffer, Texture, type RenderPass} from '@luma.gl/core';
import {webgpuAdapter} from '@luma.gl/core/webgpu';
import {webgl2Adapter} from '@luma.gl/core/webgl';
import {Model} from '@luma.gl/engine';
import {getTestDevice} from '@luma.gl/core/test-utils';
import {expect, test} from 'vitest';
import {GlobeAtmosphereLayer} from '../../src/sky-layers/index';

const SIZE = 128;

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

test.for(['webgpu', 'webgl'] as const)(
  'GlobeAtmosphereLayer on %s shades the night side over tiles and zooms without rebuilds',
  async (backend, context) => {
    if (!(await getTestDevice(backend))) return context.skip(`${backend} unavailable`);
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
    const viewState = {longitude: 0, latitude: 0, zoom: 0};
    // Sun over 90°E: the right half of a globe centered on 0°E is in daylight.
    const layers = [
      new TilesLayer({id: 'tiles'}),
      new GlobeAtmosphereLayer({id: 'atmosphere', sunDirection: [1, 0, 0]})
    ];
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
            Array.from(
              bytes.subarray(row * layout.bytesPerRow, row * layout.bytesPerRow + SIZE * 4)
            )
          );
        }
        return rows;
      } finally {
        buffer.destroy();
      }
    }
    const red = (rows: number[][], column: number) => rows[SIZE / 2][Math.round(column) * 4];
    try {
      const space = await readFrame();
      expect(red(space, SIZE * 0.4), 'night side darkens the tiles').toBeLessThan(80);
      expect(red(space, SIZE * 0.75), 'day side keeps the tiles lit').toBeGreaterThan(240);
      expect(red(space, 1), 'space beyond the shell is untouched').toBe(255);

      const atmosphere = deck
        .layerManager!.getLayers()
        .find((layer): layer is GlobeAtmosphereLayer => layer instanceof GlobeAtmosphereLayer)!;
      const model = atmosphere.state.model;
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
        for (const zoom of [1, 2, 3, 4, 5, 6, 8, 10, 12]) {
          ground = await readFrame({viewState: {...viewState, zoom}});
        }
      } finally {
        methods.forEach((name, index) => (factory[name] = originals[index]));
      }
      expect(created, 'zooming creates no shaders, pipelines, buffers or textures').toBe(0);
      expect(atmosphere.state.model, 'zooming keeps the same model').toBe(model);
      expect(
        ground.every(row => row.every(value => value === 255)),
        'tiles near the ground are fully lit'
      ).toBe(true);
      expect(deck.pickObject({x: SIZE / 2, y: SIZE / 2})?.layer.id).not.toBe('atmosphere');
    } finally {
      deck.finalize();
      framebuffer.destroy();
      texture.destroy();
      device.destroy();
      parent.remove();
    }
  },
  30_000
);
