// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors
import {getShaderAssembler, picking, project32} from '@deck.gl/core';
import {
  phongMaterial,
  type ShaderModule,
  type GLSLShaderAssembler,
  type PlatformInfo
} from '@luma.gl/shaders';
import {describe, expect, it, vi} from 'vitest';
import {SplatPrimitiveLayer} from '../../../src/splat-layers/splat-layer/splat-primitive-layer';
import {
  SPLAT_FRAGMENT,
  SPLAT_VERTEX,
  splatUniforms
} from '../../../src/splat-layers/splat-layer/splat-shaders';
import {type TreeSpec} from '../../../src';
import {TreePhotorealCropLayer} from '../../../src/vegetation-layers/tree-layer/tree-photoreal-crop-layer';
import {TreePhotorealLeafLayer} from '../../../src/vegetation-layers/tree-layer/tree-photoreal-leaf-layer';
import {TreePhotorealWoodLayer} from '../../../src/vegetation-layers/tree-layer/tree-photoreal-wood-layer';
import {mountTreeScene} from './tree-layer-test-utils';
import {getTreeCropShaders} from '../../../src/vegetation-layers/tree-layer/tree-photoreal-shaders';
import {isShadowCasterPass} from '../../../src/utils/shadow-pass';

const GLSL_PLATFORM = {
  type: 'webgl',
  shaderLanguage: 'glsl',
  shaderLanguageVersion: 300,
  gpu: 'test-webgl',
  features: new Set<string>()
} as const;

// deck.gl 10 does not export its `deckShadowMap` plugin module, and LightingEffect builds it only
// on a GPU device. This stand-in declares the uniforms the splat shader reads, under the same name,
// so the assembler defines MODULE_DECKSHADOWMAP as it does for the real plugin.
const DECK_SHADOW_MAP_UNIFORMS = /* glsl */ `
layout(std140) uniform deckShadowMapUniforms {
  mat4 matrix;
  int caster;
  float unitsPerMeter;
} deckShadowMap;
`;
const deckShadowMapStandIn: ShaderModule = {
  name: 'deckShadowMap',
  vs: DECK_SHADOW_MAP_UNIFORMS,
  fs: DECK_SHADOW_MAP_UNIFORMS
};

function assembleGLSL(vs: string, fs: string, modules: ShaderModule[]) {
  const assembler = getShaderAssembler('glsl') as GLSLShaderAssembler;
  return assembler.assembleGLSLShaderPair({
    vs,
    fs,
    modules,
    platformInfo: GLSL_PLATFORM as PlatformInfo
  });
}

describe('TreeLayer shadow casting', () => {
  it('casts from every wood, crop and canopy sublayer unless shadowEnabled is false', () => {
    const data: TreeSpec[] = [
      {
        species: 'citrus',
        position: [0, 0, 0],
        height: 10,
        crownRadius: 4,
        crop: {count: 4, droppedCount: 2, radius: 0.25, color: [200, 100, 30, 255]}
      }
    ];
    const scene = mountTreeScene<TreeSpec>();
    for (const shadowEnabled of [true, false]) {
      scene.render({data, lodBias: -2, shadowEnabled});
      const children = scene.children();
      for (const Part of [TreePhotorealWoodLayer, TreePhotorealLeafLayer, TreePhotorealCropLayer]) {
        expect(children.some(child => child instanceof Part && child.props.visible)).toBe(true);
      }
      for (const child of children) expect(child.props.shadowEnabled).toBe(shadowEnabled);
    }
  });
});

describe('SplatPrimitiveLayer shadow pass', () => {
  function makeLayer(type: 'webgl' | 'webgpu') {
    const model = {shaderInputs: {setProps: vi.fn()}, setInstanceCount: vi.fn(), draw: vi.fn()};
    const layer = Object.assign(Object.create(SplatPrimitiveLayer.prototype), {
      context: {
        viewport: {projectionMode: 1},
        device: {type, setParametersWebGL: vi.fn()},
        timeline: {getTime: () => 0}
      },
      state: {model, effect: {resolve: vi.fn()}},
      props: {...SplatPrimitiveLayer.defaultProps, source: {}},
      getNumInstances: () => 3,
      setNeedsRedraw: vi.fn()
    });
    return {layer, model};
  }
  const renderPass = {};
  const shadowPass = {
    picking: {isActive: false},
    project: {viewport: {id: 'map'}},
    deckShadowMap: {caster: 1}
  };

  it('draws its Gaussians into the WebGL2 shadow map with the ordinary model', () => {
    const {layer, model} = makeLayer('webgl');
    const modelDrawOptions = {pipelineParameters: {}};
    layer.draw({shaderModuleProps: shadowPass, renderPass, modelDrawOptions});
    expect(model.draw).toHaveBeenCalledWith(renderPass, modelDrawOptions);
    expect(model.setInstanceCount).toHaveBeenCalledWith(3);
    expect(model.shaderInputs.setProps.mock.lastCall![0].splat.mode).toBe(0);
  });

  it('skips the shadow pass on WebGPU', () => {
    const {layer, model} = makeLayer('webgpu');
    layer.draw({shaderModuleProps: shadowPass, renderPass});
    expect(model.draw).not.toHaveBeenCalled();
  });

  it('projects and alpha-tests Gaussians in light space with deck.gl 10 shadow maps', () => {
    const modules = [
      project32,
      picking as ShaderModule,
      phongMaterial,
      splatUniforms,
      deckShadowMapStandIn
    ];
    const {vs, fs} = assembleGLSL(SPLAT_VERTEX, SPLAT_FRAGMENT, modules);
    // The footprint uses the light's matrix and is expanded after deck's position filter.
    expect(vs).toMatch(
      /mat4 light = deckShadowMap\.matrix;[\s\S]*rowX = vec3\(light\[0\]\.x, light\[1\]\.x, light\[2\]\.x\) \* metresPerUnit[\s\S]*DECKGL_FILTER_GL_POSITION\(gl_Position, geometry\);[\s\S]*if \(deckShadowMap\.caster != 0\) \{\n {4}gl_Position\.xy \+= offset/
    );
    expect(fs).toMatch(
      /if \(alpha <= splatShadowThreshold\) discard;\n {4}fragColor = vec4\(0\.0\);/
    );
  });
});

describe('shadow caster pass detection', () => {
  it('recognizes deck.gl 10 and deprecated-module caster passes', () => {
    expect(isShadowCasterPass({deckShadowMap: {caster: 1}})).toBe(true);
    expect(isShadowCasterPass({shadow: {drawToShadowMap: true}})).toBe(true);
    expect(isShadowCasterPass({viewshed: {caster: 1}})).toBe(true);
    expect(isShadowCasterPass({viewshed: {caster: 0}})).toBe(false);
    expect(isShadowCasterPass({deckShadowMap: {caster: 0}, shadow: {drawToShadowMap: false}})).toBe(
      false
    );
    expect(isShadowCasterPass(undefined)).toBe(false);
  });

  it('lets every crop cast under deck.gl 10, whatever its size or ground contact', () => {
    const {vs} = getTreeCropShaders('fruit', 1);
    expect(vs).toMatch(
      /#if defined\(MODULE_DECKSHADOWMAP\)\n#define TREE_SHADOW_PASS \(deckShadowMap\.caster != 0\)/
    );
    // The size limits of each mesh level apply to the camera, not to the light.
    expect(vs).toMatch(
      /bool treeCropInLevel\(vec3 point\) \{[\s\S]{0,120}if \(TREE_SHADOW_PASS\) return true;/
    );
    // A contact patch is the crop's own soft ground shadow, and casts nothing.
    expect(vs).toMatch(/picking\.isActive > 0\.5\) return;\n {4}if \(TREE_SHADOW_PASS\) return;/);
    expect(vs).not.toMatch(/if \(shadow\.drawShadowMap\) return true;/);
  });
});
