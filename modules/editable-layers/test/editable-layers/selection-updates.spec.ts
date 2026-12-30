// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {LayerManager, WebMercatorViewport} from '@deck.gl/core';
import {PathStyleExtension} from '@deck.gl/extensions';
import {NullDevice} from '@luma.gl/core/test-utils';
import {expect, onTestFinished, test, vi} from 'vitest';
import {ModifyMode} from '../../src/edit-modes/modify-mode';
import {SnappableMode} from '../../src/edit-modes/snappable-mode';
import {TranslateMode} from '../../src/edit-modes/translate-mode';
import {ViewMode} from '../../src/edit-modes/view-mode';
import {EditableGeoJsonLayer} from '../../src/editable-layers/editable-geojson-layer';
import {createFeatureCollection, createPointerMoveEvent} from '../edit-modes/test-utils';

// Exercise deck.gl's prop diff, tessellation and attribute updates without a GPU.
function mountLayer() {
  const device = new NullDevice({});
  const viewport = new WebMercatorViewport({width: 400, height: 400, zoom: 3});
  const manager = new LayerManager(device, {
    viewport,
    deck: {getEventManager: () => ({on() {}, off() {}}), getViewports: () => [viewport]}
  } as never);
  manager.setProps({
    onError: (error: Error) => {
      throw error;
    }
  });
  onTestFinished(() => {
    manager.finalize();
    device.destroy();
  });
  const data = createFeatureCollection();
  const child = (suffix: string) =>
    manager.getLayers().find(layer => layer.id === `edit-${suffix}`)!;
  return {
    data,
    child,
    manager,
    render(props = {}) {
      const layer = new EditableGeoJsonLayer({
        id: 'edit',
        data,
        selectedFeatureIndexes: [1],
        mode: ModifyMode,
        ...props
      });
      // The empty tooltip layer requires a browser canvas for its font atlas.
      layer.createTooltipsLayers = () => [];
      manager.setLayers([layer]);
      return layer;
    },
    move(layer: EditableGeoJsonLayer, x?: number) {
      const picks = x === undefined ? [] : [{object: data.features[1], index: 1}];
      layer.onPointerMove(createPointerMoveEvent([x ?? 0, 2], picks));
      manager.updateLayers();
    }
  };
}

test('equal selections reuse membership and real selection or mode changes only restyle paths', () => {
  const {render, data, child} = mountLayer();
  const getLineColor = vi.fn((_feature, selected) => (selected ? [255, 0, 0] : [0, 0, 0]));
  const selection = render({getLineColor}).state.selectedFeatures;
  const paths = ['geojson-linestrings', 'geojson-polygons-stroke'].map(id =>
    vi.spyOn(child(id).state.pathTesselator, 'updateGeometry')
  );
  getLineColor.mockClear();
  const next = render({getLineColor, opacity: 0.5});
  expect(next.state.selectedFeatures).toBe(selection);
  expect(getLineColor).not.toHaveBeenCalled();

  const selected = render({getLineColor, selectedFeatureIndexes: [2]});
  expect(selected.isFeatureSelected(data.features[1])).toBe(false);
  expect(getLineColor).toHaveBeenCalledWith(data.features[2], true, ModifyMode);
  render({getLineColor, selectedFeatureIndexes: [2], mode: ViewMode});
  expect(getLineColor).toHaveBeenCalledWith(data.features[2], true, ViewMode);
  for (const update of paths) expect(update).not.toHaveBeenCalled();

  render({getLineColor, updateTriggers: {all: 1}});
  for (const update of paths) expect(update).toHaveBeenCalled();
});

test('selection moves extension dashes between paths without rebuilding either geometry', () => {
  const {render, child, data} = mountLayer();
  const extensions = [new PathStyleExtension({dash: true})];
  const draw = (selected: number) =>
    render({
      extensions,
      selectedFeatureIndexes: [selected],
      getDashArray: feature => (feature === data.features[selected] ? [5, 2] : [0, 0])
    });
  const paths = ['geojson-linestrings', 'geojson-polygons-stroke'];
  const dashes = () =>
    paths.map(id =>
      Array.from(
        child(id).getAttributeManager().getAttributes().instanceDashArrays.value.slice(0, 2)
      )
    );
  draw(1);
  expect(dashes()).toEqual([
    [5, 2],
    [0, 0]
  ]);
  const updates = paths.map(id => vi.spyOn(child(id).state.pathTesselator, 'updateGeometry'));
  draw(2);
  expect(dashes()).toEqual([
    [0, 0],
    [5, 2]
  ]);
  for (const update of updates) expect(update).not.toHaveBeenCalled();
});

test('new inline style functions leave unchanged features alone until a trigger changes', () => {
  const {render} = mountLayer();
  const selectedFeatureIndexes = [1];
  const read = vi.fn();
  const draw = (theme: number) =>
    render({
      selectedFeatureIndexes,
      getLineColor: () => read('line') ?? [theme, 0, 0],
      getFillColor: () => read('fill') ?? [0, 0, 0],
      getLineWidth: () => read('width') ?? 2,
      getRadius: () => read('radius') ?? 3,
      updateTriggers: {getLineColor: [theme]}
    });
  draw(0);
  expect(new Set(read.mock.calls.flat())).toEqual(new Set(['line', 'fill', 'width', 'radius']));
  read.mockClear();
  for (let i = 0; i < 5; i++) draw(0);
  expect(read).not.toHaveBeenCalled();
  draw(25);
  expect(new Set(read.mock.calls.flat())).toEqual(new Set(['line']));
});

test('shallow feature copies preserve the insertion handle on the picked geometry', () => {
  const {render, data, child, move} = mountLayer();
  move(render(), 1.5);
  const insertion = () => child('guides').props.data.features[3];
  const handle = insertion();
  expect(handle.properties.editHandleType).toBe('intermediate');
  render({data: {...data, features: data.features.map(feature => ({...feature}))}});
  expect(insertion()).toEqual(handle);
});

test('custom accessors and their triggers invalidate styles with unchanged data and selection', () => {
  const {render} = mountLayer();
  const getRadius = vi.fn(() => 5);
  const getEditHandlePointColor = vi.fn(() => [0, 0, 0, 255]);
  const props = {getRadius, getEditHandlePointColor};
  render(props);
  getRadius.mockClear();
  getEditHandlePointColor.mockClear();
  render({...props, updateTriggers: {getRadius: [1], getEditHandlePointColor: [1]}});
  expect(getRadius).toHaveBeenCalled();
  expect(getEditHandlePointColor).toHaveBeenCalled();

  getRadius.mockClear();
  getEditHandlePointColor.mockClear();
  render({...props, opacity: 0.5, updateTriggers: {getRadius: [1], getEditHandlePointColor: [1]}});
  expect(getRadius).not.toHaveBeenCalled();
  expect(getEditHandlePointColor).not.toHaveBeenCalled();

  const getLineWidth = vi.fn(() => 4);
  const getEditHandlePointRadius = vi.fn(() => 3);
  render({...props, getLineWidth, getEditHandlePointRadius, updateTriggers: {getLineWidth: [1]}});
  expect(getLineWidth).toHaveBeenCalled();
  expect(getEditHandlePointRadius).toHaveBeenCalled();
});

test('pointer moves update only the intermediate handle and remove it on exit', () => {
  const {render, move, child} = mountLayer();
  const radius = vi.fn(() => 5);
  let layer = render({getEditHandlePointRadius: radius});
  const guides = () => child('guides').props.data;
  const points = () => child('guides-points-circle').props.data;
  const original = guides();
  const selection = layer.state.selectedFeatures;
  radius.mockClear();
  move(layer);
  expect(layer.state.selectedFeatures).toBe(selection);
  expect(guides()).toBe(original);
  expect(radius).not.toHaveBeenCalled();
  move(layer, 1.25);
  expect(points()).toHaveLength(4);
  expect(radius).toHaveBeenCalledTimes(1);
  layer = render({getEditHandlePointRadius: radius});
  expect(radius).toHaveBeenCalledTimes(1);
  const intermediate = guides().features[3];
  expect(intermediate.properties.editHandleType).toBe('intermediate');
  move(layer, 2.75);
  expect(radius).toHaveBeenCalledTimes(2);
  expect(points()[3].geometry.coordinates).not.toEqual(intermediate.geometry.coordinates);
  move(layer);
  expect(guides()).toBe(original);
  expect(points()).toHaveLength(3);
  expect(radius).toHaveBeenCalledTimes(2);
});

test('replacing data refreshes existing handles and preserves feature identity semantics', () => {
  const {render, child, data, move} = mountLayer();
  move(render(), 1.5);
  expect(child('guides').props.data.features).toHaveLength(4);
  const replacement = structuredClone(data);
  replacement.features[1].geometry.coordinates[0] = [12, 34];
  const layer = render({data: replacement});
  expect(layer.isFeatureSelected(replacement.features[1])).toBe(true);
  expect(layer.isFeatureSelected(data.features[1])).toBe(false);
  expect(child('guides').props.data.features[0].geometry.coordinates).toEqual([12, 34]);
  // The insertion point was picked against the old geometry.
  expect(child('guides').props.data.features).toHaveLength(3);
  render({selectedFeatureIndexes: []});
  expect(child('guides')).toBeUndefined();
});

test('switching from modify to snap guides keeps source and target updates live', () => {
  const {render, child, manager, move} = mountLayer();
  render();
  const layer = render({
    mode: new SnappableMode(new TranslateMode()),
    modeConfig: {enableSnapping: true}
  });
  const guides = () => child('guides').props.data.features;
  const source = guides()[0];
  expect(source.properties.editHandleType).toBe('snap-source');
  layer.onPointerMove({
    ...createPointerMoveEvent([1, 2]),
    pointerDownPicks: [{index: 0, isGuide: true, object: source}]
  });
  manager.updateLayers();
  expect(guides()[0].properties.editHandleType).toBe('snap-target');
  expect(guides().at(-1).properties.editHandleType).toBe('snap-source');
  move(layer);
  expect(guides()).toHaveLength(3);
  expect(guides()[0].properties.editHandleType).toBe('snap-source');
});

test('a data comparator cannot leave selection membership tied to old feature objects', () => {
  const {render, data, move, child} = mountLayer();
  const getLineColor = vi.fn((_feature, selected) => (selected ? [255, 0, 0] : [0, 0, 0]));
  const props = {dataComparator: () => true, getLineColor};
  render(props);
  const replacement = structuredClone(data);
  const layer = render({...props, data: replacement});
  // A comparator can defer rendering the replacement until the next pointer move.
  getLineColor.mockClear();
  move(layer);
  const guides = child('guides').props;
  // An empty array is a valid previous GeoJsonLayer data source with no shared rows.
  expect(guides._dataDiff(guides.data, [])).toBeNull();
  expect(layer.isFeatureSelected(replacement.features[1])).toBe(true);
  expect(getLineColor).toHaveBeenCalledWith(replacement.features[1], true, ModifyMode);
});
