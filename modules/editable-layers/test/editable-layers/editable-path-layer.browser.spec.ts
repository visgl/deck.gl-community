// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {Deck, OrthographicView} from '@deck.gl/core';
import {Buffer, luma, Texture} from '@luma.gl/core';
import {webgpuAdapter} from '@luma.gl/core/webgpu';
import {expect, test} from 'vitest';
import {requireWebGPUAdapter} from '../../../layers/test/common-layers/webgpu-test-utils';
import {EditablePathLayer} from '../../src/editable-layers/editable-path-layer';

for (const type of ['webgl', 'webgpu'] as const) {
  test(`EditablePathLayer widens only the picking stroke on ${type}`, async ({skip}) => {
    if (type === 'webgpu') await requireWebGPUAdapter(skip);
    const parent = document.createElement('div');
    parent.style.cssText = 'width:128px;height:128px';
    document.body.append(parent);

    // At zoom 2 one common unit is four pixels. Check both paths through PathLayer.
    const layers = [false, true].map(billboard => {
      const y = billboard ? 8 : -8;
      return new EditablePathLayer({
        id: billboard ? 'billboard' : 'flat',
        data: [
          {
            path: [
              [-12, y],
              [12, y]
            ]
          }
        ],
        billboard,
        pickable: true,
        widthUnits: 'pixels',
        getWidth: 4,
        pickingLineWidthExtraPixels: 6
      });
    });
    const errors: Error[] = [];
    // Read an explicit render target on WebGPU. Linux SwiftShader can return a
    // transparent canvas snapshot before the compositor presents the frame.
    const device =
      type === 'webgpu'
        ? await luma.createDevice({
            type,
            adapters: [webgpuAdapter],
            createCanvasContext: {
              container: parent,
              width: 128,
              height: 128,
              useDevicePixels: false
            }
          })
        : undefined;
    const color = device?.createTexture({
      width: 128,
      height: 128,
      format: 'rgba8unorm',
      usage: Texture.RENDER_ATTACHMENT | Texture.COPY_SRC
    });
    const framebuffer =
      color &&
      device?.createFramebuffer({
        width: 128,
        height: 128,
        colorAttachments: [color],
        depthStencilAttachment: 'depth24plus'
      });
    const buffer = device?.createBuffer({
      byteLength: 128 * 128 * 4,
      usage: Buffer.COPY_DST | Buffer.MAP_READ
    });
    const snapshot = document.createElement('canvas').getContext('2d')!;
    let rendered: string | undefined;
    const deck = new Deck({
      parent,
      width: 128,
      height: 128,
      useDevicePixels: 1,
      views: new OrthographicView(),
      initialViewState: {target: [0, 0, 0], zoom: 2},
      deviceProps: {type},
      device,
      _framebuffer: framebuffer,
      layers,
      onAfterRender: ({device}) => {
        if (device.type === 'webgl') snapshot.drawImage(deck.getCanvas()!, 0, 0);
        rendered = device.type;
      },
      onError: error => errors.push(error)
    });

    try {
      await expect.poll(() => rendered, {timeout: 15000}).toBe(type);
      let pixels: Uint8Array | undefined;
      if (color && buffer && device) {
        await expect
          .poll(
            () =>
              layers.every(layer => layer.getModels().every(model => !model.pipeline.isPending)),
            {timeout: 15000}
          )
          .toBe(true);
        deck.redraw('capture visible strokes');
        device.submit();
        pixels = await color.readBuffer({}, buffer).readAsync();
      }
      expect(errors).toEqual([]);
      const alpha = (y: number) =>
        pixels ? pixels[(128 * y + 64) * 4 + 3] : snapshot.getImageData(64, y, 1, 1).data[3];
      const pick = (y: number) =>
        type === 'webgpu' ? deck.pickObjectAsync({x: 64, y}) : deck.pickObject({x: 64, y});
      for (const layer of layers) {
        const y = layer.props.billboard ? 96 : 32;
        expect(alpha(y)).toBe(255);
        expect(alpha(y + 5)).toBe(0);
        expect((await pick(y + 5))?.layer?.id).toBe(layer.id);
        expect(await pick(y + 10)).toBeNull();
      }
      expect(errors).toEqual([]);
    } finally {
      deck.finalize();
      buffer?.destroy();
      framebuffer?.destroy();
      color?.destroy();
      device?.destroy();
      parent.remove();
    }
  }, 60000);
}
