// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {describe, expect, it} from 'vitest';

import {fastTextUniforms} from './fast-text-layer';
import fastTextWGSL from './fast-text-layer.wgsl';

/** The uniformTypes entry that matches each GLSL std140 member type. A GLSL bool reflects as i32. */
const GLSL_TO_UNIFORM_TYPE: Record<string, string> = {
  bool: 'i32',
  int: 'i32',
  float: 'f32',
  vec2: 'vec2<f32>',
  ivec2: 'vec2<i32>'
};

function parseGlslBlock(source: string): Record<string, string> {
  const block = /uniform fastTextUniforms \{([^}]*)\}/.exec(source)?.[1] ?? '';
  return Object.fromEntries(
    [...block.matchAll(/^\s*(?:highp\s+|mediump\s+|lowp\s+)?(\w+)\s+(\w+);/gm)].map(match => [
      match[2],
      match[1]
    ])
  );
}

function parseWgslStruct(source: string): Record<string, string> {
  const struct = /struct FastTextUniforms \{([^}]*)\}/.exec(source)?.[1] ?? '';
  return Object.fromEntries(
    [...struct.matchAll(/^\s*(\w+):\s*([\w<>]+),/gm)].map(match => [match[1], match[2]])
  );
}

describe('FastTextLayer uniform block', () => {
  const uniformTypes = fastTextUniforms.uniformTypes as Record<string, string>;

  it('declares the same uniformTypes as the GLSL block in both shader stages', () => {
    for (const source of [fastTextUniforms.vs, fastTextUniforms.fs]) {
      const glsl = parseGlslBlock(source);
      expect(Object.keys(glsl)).toEqual(Object.keys(uniformTypes));
      for (const [name, glslType] of Object.entries(glsl)) {
        expect(GLSL_TO_UNIFORM_TYPE[glslType], name).toBe(uniformTypes[name]);
      }
    }
  });

  it('declares the same types in the WGSL struct as in uniformTypes', () => {
    const wgsl = parseWgslStruct(fastTextWGSL);
    expect(Object.keys(wgsl)).toEqual(Object.keys(uniformTypes));
    for (const [name, wgslType] of Object.entries(wgsl)) {
      expect(wgslType, name).toBe(uniformTypes[name]);
    }
  });

  it('declares the boolean flags as i32', () => {
    for (const name of ['billboard', 'sdfEnabled', 'flipY']) {
      expect(uniformTypes[name], name).toBe('i32');
    }
  });
});
