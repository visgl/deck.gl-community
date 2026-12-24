// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {describe, expect, it, vi} from 'vitest';
import {RainLayer} from '../../../src/wind-layers/rain-layer/rain-layer';

function drawRain(shaderModuleProps: Record<string, unknown>) {
  const model = {
    draw: vi.fn(),
    setParameters: vi.fn(),
    parameters: {},
    shaderInputs: {setProps: vi.fn()}
  };
  const layer = new RainLayer({id: 'rain', shadowEnabled: true});
  Object.defineProperty(layer, 'state', {value: {model}});
  vi.spyOn(layer, 'getNumInstances').mockReturnValue(256);
  vi.spyOn(layer, 'getModelDrawOptions').mockReturnValue({});
  layer.draw({renderPass: {}, shaderModuleProps} as Parameters<RainLayer['draw']>[0]);
  return model.draw;
}

describe('RainLayer shadow passes', () => {
  it('draws nothing into deck.gl 10 or deprecated-module shadow maps', () => {
    expect(drawRain({deckShadowMap: {caster: 1}})).not.toHaveBeenCalled();
    expect(drawRain({shadow: {drawToShadowMap: true}})).not.toHaveBeenCalled();
    expect(drawRain({deckShadowMap: {caster: 0}})).toHaveBeenCalledOnce();
  });
});
