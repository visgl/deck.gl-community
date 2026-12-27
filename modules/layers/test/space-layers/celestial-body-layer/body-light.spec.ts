// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {expect, test} from 'vitest';
import {getBodyLight} from '../../../src/space-layers/celestial-body-layer/body-light';

/** Body-fixed x is scene y, body-fixed y is scene z, body-fixed z is scene x. */
const orientation = [0, 1, 0, 0, 0, 1, 1, 0, 0];
const body = {
  position: [1e11, 2e11, 3e11] as [number, number, number],
  radii: {equatorialRadius: 2e6, polarRadius: 1e6},
  orientation
};

test('getBodyLight gives lengths in radii, relative to the body and in body-fixed axes', () => {
  const light = getBodyLight(body, {position: [1e11 + 6e6, 2e11 + 2e6, 3e11 + 4e6], radius: 1e6}, [
    {position: [0, 0, 8e6], radius: 4e6}
  ]);
  expect(light).toEqual({
    sun: [1, 2, 3, 0.5],
    options: [1, 0, 2, 0],
    caster0: [0, 4, 0, 2],
    caster1: [0, 0, 0, 0],
    caster2: [0, 0, 0, 0],
    caster3: [0, 0, 0, 0]
  });
});

test('getBodyLight without a light switches the light off', () => {
  const {options} = getBodyLight(body, null, [{position: [0, 0, 8e6], radius: 4e6}]);
  expect(options[0]).toBe(0);
});

test('getBodyLight uses at most four casters and accepts null', () => {
  const light = {position: [0, 0, 0] as [number, number, number], radius: 1e6, ambient: 0.25};
  const casters = [1, 2, 3, 4, 5].map(i => ({
    position: [0, 0, 0] as [number, number, number],
    radius: i * 2e6
  }));
  const {options, caster0, caster3, ...rest} = getBodyLight(body, light, casters);
  expect([options[1], caster0[3], caster3[3]]).toEqual([0.25, 1, 4]);
  expect(Object.keys(rest)).toEqual(['sun', 'caster1', 'caster2']);
  expect(getBodyLight(body, light, null).caster0).toEqual([0, 0, 0, 0]);
});
