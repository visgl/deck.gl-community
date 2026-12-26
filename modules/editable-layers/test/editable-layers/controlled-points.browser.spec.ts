// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {OrthographicView} from '@deck.gl/core';
import {DeckGL} from '@deck.gl/react';
import {createElement, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, test} from 'vitest';
import {DrawPointMode} from '../../src/edit-modes/draw-point-mode';
import {EditableGeoJsonLayer} from '../../src/editable-layers/editable-geojson-layer';
import type {SimpleFeatureCollection} from '../../src/utils/geojson-types';

test.for([
  'setState',
  'next frame',
  'promise'
] as const)('two quick point clicks survive a controlled React update (%s)', {
  timeout: 20000
}, async timing => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const edits: SimpleFeatureCollection[] = [];
  const errors: Error[] = [];
  const view = new OrthographicView();
  let rendered: SimpleFeatureCollection | undefined;
  let frame = 0;

  function Editor() {
    const [data, setData] = useState<SimpleFeatureCollection>({
      type: 'FeatureCollection',
      features: []
    });
    const layer = new EditableGeoJsonLayer({
      id: 'points',
      coordinateSystem: 'cartesian',
      mode: DrawPointMode,
      data,
      // Accepting a point can also select it while another click is queued.
      selectedFeatureIndexes: data.features.length ? [data.features.length - 1] : [],
      onEdit: ({updatedData}) => {
        edits.push(updatedData);
        if (timing === 'setState') {
          setData(updatedData);
        } else if (timing === 'next frame') {
          frame = requestAnimationFrame(() => setData(updatedData));
        } else {
          return new Promise<void>(resolve => {
            frame = requestAnimationFrame(() => {
              setData(updatedData);
              resolve();
            });
          });
        }
      }
    });
    return createElement(DeckGL<OrthographicView>, {
      width: 256,
      height: 256,
      deviceProps: {type: 'webgl'},
      pickAsync: 'async',
      views: view,
      initialViewState: {target: [0, 0, 0], zoom: 0},
      layers: [layer],
      onAfterRender: () => {
        rendered = data;
      },
      onError: error => errors.push(error)
    });
  }

  try {
    root.render(createElement(Editor));
    await expect.poll(() => rendered, {timeout: 10000}).toBeDefined();
    const canvas = container.querySelector('canvas')!;
    const {left, top} = canvas.getBoundingClientRect();
    for (const x of [64, 192]) {
      const event = {clientX: left + x, clientY: top + 128, bubbles: true, button: 0};
      const pointer = {...event, pointerId: 1, pointerType: 'mouse', isPrimary: true};
      canvas.dispatchEvent(new PointerEvent('pointerdown', {...pointer, buttons: 1}));
      canvas.dispatchEvent(new PointerEvent('pointerup', pointer));
      canvas.dispatchEvent(new MouseEvent('click', {...event, detail: 1}));
    }
    await expect.poll(() => edits.length).toBe(2);
    await expect.poll(() => rendered === edits[1]).toBe(true);
    expect(errors).toEqual([]);
    expect(edits.map(edit => edit.features.length)).toEqual([1, 2]);
    expect(rendered!.features.map(feature => feature.geometry.coordinates)).toEqual([
      [-64, 0],
      [64, 0]
    ]);
  } finally {
    cancelAnimationFrame(frame);
    root.unmount();
    container.remove();
  }
});
