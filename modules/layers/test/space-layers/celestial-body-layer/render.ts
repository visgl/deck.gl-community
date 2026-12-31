// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {Deck, type Layer, type OrbitView, type OrbitViewState} from '@deck.gl/core';
import {webgl2Adapter} from '@luma.gl/core/webgl';
import {webgpuAdapter} from '@luma.gl/core/webgpu';
import {beforeEach} from 'vitest';
import {requireWebGPUAdapter} from '../../common-layers/webgpu-test-utils';

export type DeviceType = 'webgl' | 'webgpu';
export const DEVICE_TYPES: DeviceType[] = ['webgl', 'webgpu'];

/** Skips the WebGPU tests of a suite in a browser without a WebGPU adapter. */
export function skipWithoutAdapter(type: DeviceType) {
  beforeEach(async ({skip}) => {
    if (type === 'webgpu') await requireWebGPUAdapter(skip);
  });
}

/** Frames to draw before the copy. WebGPU can compile a pipeline after the first frame. */
const FRAME_COUNT = 10;

const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));

/**
 * Draws the layers and returns the pixels, with a transparent background and one device pixel per
 * CSS pixel.
 */
export async function render(options: {
  type: DeviceType;
  width: number;
  height: number;
  view: OrbitView;
  viewState: OrbitViewState;
  layers: Layer[];
  /** Runs after the last frame, for example to pick. */
  inspect?: (deck: Deck<OrbitView>) => Promise<void>;
}): Promise<ImageData> {
  const {type, width, height, view, viewState, layers, inspect} = options;
  const canvas = document.createElement('canvas');
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  document.body.append(canvas);
  const copy = new OffscreenCanvas(width, height);
  const context = copy.getContext('2d', {willReadFrequently: true})!;

  let deck: Deck<OrbitView> | undefined;
  try {
    let frames = 0;
    await new Promise<void>((resolve, reject) => {
      deck = new Deck<OrbitView>({
        canvas,
        width,
        height,
        useDevicePixels: false,
        deviceProps: {type, adapters: [webgl2Adapter, webgpuAdapter]},
        views: view,
        viewState,
        controller: false,
        layers,
        onDeviceInitialized: device => {
          if (device.type !== type) reject(new Error(`Expected ${type}, got ${device.type}`));
        },
        onError: reject,
        // The browser clears a WebGPU canvas after the task, so copy it here.
        onAfterRender: () => {
          context.clearRect(0, 0, width, height);
          context.drawImage(canvas, 0, 0, width, height);
          frames++;
          if (frames >= FRAME_COUNT) {
            resolve();
          } else {
            nextFrame().then(() => deck?.redraw('test'));
          }
        }
      });
    });
    const image = context.getImageData(0, 0, width, height);
    await inspect?.(deck!);
    return image;
  } finally {
    deck?.finalize();
    canvas.remove();
  }
}
