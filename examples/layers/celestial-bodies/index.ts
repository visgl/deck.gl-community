// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {mountStandaloneExample} from '../../mount-example';
import {mountCelestialBodiesExample, type CelestialBodiesExampleProps} from './app';

// Add `?device=webgpu` to the address to use WebGPU.
const device = new URLSearchParams(window.location.search).get('device');

mountStandaloneExample<CelestialBodiesExampleProps>(mountCelestialBodiesExample, {
  deviceType: device === 'webgpu' ? 'webgpu' : 'webgl'
});
