// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {Deck, OrthographicView} from '@deck.gl/core';
import {webgl2Adapter} from '@luma.gl/core/webgl';
import {expect, test, vi} from 'vitest';
import {MeasureDistanceMode} from '../../src/edit-modes/measure-distance-mode';
import {EditableGeoJsonLayer} from '../../src/editable-layers/editable-geojson-layer';

test('canvas double-click finishes one measurement and its endpoint can start the next', async () => {
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  const mode = new MeasureDistanceMode();
  const measurementCallback = vi.fn();
  const onEdit = vi.fn();
  const errors: Error[] = [];
  const layer = new EditableGeoJsonLayer({
    id: 'distance',
    coordinateSystem: 'cartesian',
    data: {type: 'FeatureCollection', features: []},
    mode,
    modeConfig: {turfOptions: {units: 'meters'}, measurementCallback},
    onEdit
  });
  const deck = new Deck({
    canvas,
    width: 256,
    height: 256,
    views: new OrthographicView(),
    initialViewState: {target: [0, 0, 0], zoom: 0},
    deviceProps: {type: 'webgl', adapters: [webgl2Adapter]},
    layers: [layer],
    onError: error => errors.push(error)
  });
  try {
    await expect.poll(() => layer.state?.mode, {timeout: 5000}).toBe(mode);
    const rect = canvas.getBoundingClientRect();
    const click = (x: number, detail = 1) => {
      const event = {
        clientX: rect.left + x,
        clientY: rect.top + 100,
        button: 0,
        bubbles: true,
        detail
      };
      canvas.dispatchEvent(
        new PointerEvent('pointerdown', {...event, isPrimary: true, buttons: 1})
      );
      canvas.dispatchEvent(new PointerEvent('pointerup', {...event, isPrimary: true, buttons: 0}));
      canvas.dispatchEvent(new MouseEvent('click', event));
      if (detail === 2) canvas.dispatchEvent(new MouseEvent('dblclick', event));
    };
    click(40);
    click(100);
    click(100, 2);
    expect(onEdit).toHaveBeenCalledTimes(2);
    expect(measurementCallback).toHaveBeenCalledExactlyOnceWith(expect.closeTo(60));
    const getLabels = () =>
      mode.getTooltips(layer.getModeProps(layer.props)).map(tooltip => tooltip.text);
    expect(getLabels()).toEqual(['60.00 units']);
    // Wait for the old endpoint to be pickable before reusing it.
    await expect
      .poll(() => deck.pickObject({x: 100, y: 100})?.object?.properties?.guideType, {timeout: 5000})
      .toBe('editHandle');
    click(100);
    expect(mode.getClickSequence()).toHaveLength(1);
    click(130);
    expect(getLabels()).toEqual(['30.00 units']);
    expect(onEdit).toHaveBeenCalledTimes(4);
    expect(measurementCallback).toHaveBeenCalledTimes(2);
    expect(measurementCallback).toHaveBeenLastCalledWith(expect.closeTo(30));
    expect(errors).toEqual([]);
  } finally {
    deck.finalize();
    canvas.remove();
  }
}, 20000);
