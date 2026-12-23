// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import type {RenderPipelineParameters} from '@luma.gl/core';
import type {Model} from '@luma.gl/engine';

type ModelDrawOptions = NonNullable<Parameters<Model['draw']>[1]>;

/**
 * Returns a layer's resolved draw options with `parameters` taking precedence.
 *
 * deck.gl passes its pass, view and layer parameters, such as the default blend and GlobeView's
 * back-face culling, as draw-time pipeline overrides that win over the model's own parameters.
 * Layers whose own state is part of what they draw, such as a background seen from inside a
 * cube, merge it over those overrides.
 */
export function withPipelineParameters(
  drawOptions: ModelDrawOptions | undefined,
  parameters: RenderPipelineParameters
): ModelDrawOptions {
  return {...drawOptions, pipelineParameters: {...drawOptions?.pipelineParameters, ...parameters}};
}
