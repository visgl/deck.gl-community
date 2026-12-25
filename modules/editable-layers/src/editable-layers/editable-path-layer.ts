// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import type {PathLayerProps} from '@deck.gl/layers';
import {PathLayer} from '@deck.gl/layers';
import type {ShaderModule, ShaderPlugin} from '@luma.gl/shaders';

const uniformBlock = `\
uniform pickingLineWidthUniforms {
  float extraPixels;
} pickingLineWidth;
`;

const uniformBlockWGSL = /* wgsl */ `\
struct PickingLineWidthUniforms {
  extraPixels: f32,
};

@group(0) @binding(auto) var<uniform> pickingLineWidth: PickingLineWidthUniforms;
`;

export type PickingLineWidthProps = {
  extraPixels: number;
};

export const pickingUniforms = {
  name: 'pickingLineWidth',
  source: uniformBlockWGSL,
  vs: uniformBlock,
  fs: uniformBlock,
  uniformTypes: {
    extraPixels: 'f32'
  }
} as const satisfies ShaderModule<PickingLineWidthProps>;

const PICKING_LINE_WIDTH_PLUGIN = {
  name: 'pickingLineWidth',
  module: pickingUniforms,
  injections: {
    // PathLayer calls this hook in pixels on WebGPU, before either extrusion path.
    'wgsl:vs:DECKGL_FILTER_SIZE': /* wgsl */ `
      if (picking.isActive > 0.5) {
        *size += vec3<f32>(pickingLineWidth.extraPixels, pickingLineWidth.extraPixels, 0.0);
      }
    `,
    // On WebGL the non-billboard path has already converted pixels to common units.
    'glsl:vs:DECKGL_FILTER_SIZE': /* glsl */ `
      if (bool(picking.isActive)) {
        float extraPixels = pickingLineWidth.extraPixels;
        size.xy += path.billboard ? extraPixels : project_pixel_size(extraPixels);
      }
    `
  }
} satisfies ShaderPlugin;

interface EditablePathLayerProps extends PathLayerProps<any> {
  pickingLineWidthExtraPixels?: number;
}

const defaultProps = {
  ...PathLayer.defaultProps,
  pickingLineWidthExtraPixels: {type: 'number', min: 0, value: Number.MAX_SAFE_INTEGER}
};

export class EditablePathLayer extends PathLayer<any, EditablePathLayerProps> {
  getShaders() {
    const shaders = super.getShaders();
    return {
      ...shaders,
      plugins: [PICKING_LINE_WIDTH_PLUGIN, ...shaders.plugins]
    };
  }

  draw(props) {
    const {pickingLineWidthExtraPixels} = this.props;
    const pickingProps: PickingLineWidthProps = {extraPixels: pickingLineWidthExtraPixels};
    const model = this.state.model;
    model.shaderInputs.setProps({pickingLineWidth: pickingProps});
    super.draw(props);
  }
}

EditablePathLayer.defaultProps = defaultProps;
EditablePathLayer.layerName = 'EditablePathLayer';
