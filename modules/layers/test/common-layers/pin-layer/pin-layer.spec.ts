// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {_GlobeViewport as GlobeViewport, WebMercatorViewport} from '@deck.gl/core';
import type {Position} from '@deck.gl/core';
import {expect, it} from 'vitest';
import {PinLayer} from '../../../src/common-layers/pin-layer/pin-layer';

it('renders every map pin and culls pins on the far side of a globe', () => {
  const front: Position = [0, 0];
  const back: Position = [180, 0];
  const data = [front, back];
  const layer = new PinLayer({
    data,
    getPosition: position => position,
    updateTriggers: {getPosition: 1},
    pickable: true
  });

  const map = new WebMercatorViewport({width: 800, height: 600, zoom: 4});
  layer.context = {...layer.context, viewport: map};
  const mapMesh = layer.renderLayers();
  expect(mapMesh.props.data).toBe(data);
  expect(mapMesh.props.getOrientation).toEqual([0, 0, -45]);
  expect(mapMesh.props.sizeScale).toBe(24 * map.metersPerPixel);
  expect(mapMesh.props.pickable).toBe(true);
  expect(mapMesh.props.updateTriggers.getPosition).toBe(1);

  const globe = new GlobeViewport({width: 800, height: 600, longitude: 0, latitude: 0});
  layer.context = {...layer.context, viewport: globe};
  const globeMesh = layer.renderLayers();
  expect(globeMesh.props.data).toEqual([front]);
  expect(globeMesh.props.getOrientation).toEqual([0, 0, 0]);
  expect(globeMesh.props.mesh).toBe(mapMesh.props.mesh);
});
