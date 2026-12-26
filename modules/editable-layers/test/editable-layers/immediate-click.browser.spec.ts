import {expect, test} from 'vitest';
import {Deck, OrthographicView} from '@deck.gl/core';
import {EditableGeoJsonLayer} from '../../src/editable-layers/editable-geojson-layer';
import {DrawPolygonMode} from '../../src/edit-modes/draw-polygon-mode';

test('real canvas clicks deliver vertices in order and double-click finishes once', async () => {
  const canvas = document.createElement('canvas');
  Object.assign(canvas.style, {
    width: '256px',
    height: '256px',
    marginLeft: '35px',
    marginTop: '70px',
    transform: 'scale(0.8)',
    transformOrigin: 'top left'
  });
  document.body.append(canvas);
  let deck: Deck<OrthographicView>;
  let data: any = {type: 'FeatureCollection', features: []};
  const actions: any[] = [];
  const makeLayer = () =>
    new EditableGeoJsonLayer({
      id: 'draw-polygon',
      coordinateSystem: 'cartesian',
      data,
      mode: DrawPolygonMode,
      selectedFeatureIndexes: [],
      onEdit: action => {
        actions.push(action);
        data = action.updatedData;
        deck.setProps({layers: [makeLayer()]});
      }
    });
  try {
    await new Promise<void>((resolve, reject) => {
      deck = new Deck({
        deviceProps: {type: 'webgl'},
        canvas,
        width: 256,
        height: 256,
        views: new OrthographicView(),
        initialViewState: {target: [0, 0, 0], zoom: 0},
        layers: [makeLayer()],
        onAfterRender: () => resolve(),
        onError: reject
      });
    });
    const rect = canvas.getBoundingClientRect();
    const points = [
      [40, 40],
      [160, 40],
      [160, 160]
    ];
    // The viewport can resize between input and the pick resolving.
    const expected = points.map(point => deck.getViewports()[0].unproject(point));
    for (const [x, y] of points) {
      const event = {
        clientX: Math.round(rect.left + x * (rect.width / canvas.offsetWidth)),
        clientY: Math.round(rect.top + y * (rect.height / canvas.offsetHeight)),
        button: 0,
        bubbles: true
      };
      canvas.dispatchEvent(
        new PointerEvent('pointerdown', {...event, pointerId: 1, isPrimary: true, buttons: 1})
      );
      canvas.dispatchEvent(
        new PointerEvent('pointerup', {...event, pointerId: 1, isPrimary: true, buttons: 0})
      );
      canvas.dispatchEvent(new MouseEvent('click', {...event, detail: 1}));
    }
    const vertices = () => actions.filter(action => action.editType === 'addTentativePosition');
    expect(vertices()).toHaveLength(0);
    await expect.poll(vertices).toHaveLength(points.length);
    for (const [index, action] of vertices().entries()) {
      const position = action.editContext.position;
      expect(position[0]).toBeCloseTo(expected[index][0]);
      expect(position[1]).toBeCloseTo(expected[index][1]);
    }
    const end = {
      clientX: Math.round(rect.left + 160 * (rect.width / canvas.offsetWidth)),
      clientY: Math.round(rect.top + 160 * (rect.height / canvas.offsetHeight)),
      button: 0,
      detail: 2,
      bubbles: true
    };
    canvas.dispatchEvent(new MouseEvent('click', end));
    canvas.dispatchEvent(new MouseEvent('dblclick', end));
    await expect
      .poll(() => actions.filter(action => action.editType === 'addFeature'))
      .toHaveLength(1);
    expect(vertices()).toHaveLength(points.length);
    expect(data.features).toHaveLength(1);
  } finally {
    deck?.finalize();
    canvas.remove();
  }
}, 20000);

test('clicks on React DeckGL children reach the layer through the events root', async () => {
  // Mirror @deck.gl/react: a base map rendered as a child covers the canvas inside the events root.
  const eventsRoot = document.createElement('div');
  eventsRoot.className = 'deck-events-root';
  Object.assign(eventsRoot.style, {position: 'relative', width: '256px', height: '256px'});
  const canvas = document.createElement('canvas');
  Object.assign(canvas.style, {position: 'absolute', left: '0', top: '0'});
  const child = document.createElement('div');
  Object.assign(child.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    width: '100%',
    height: '100%'
  });
  eventsRoot.append(canvas, child);
  document.body.append(eventsRoot);
  let deck: Deck<OrthographicView>;
  let data: any = {type: 'FeatureCollection', features: []};
  const actions: any[] = [];
  const makeLayer = () =>
    new EditableGeoJsonLayer({
      id: 'draw-polygon',
      coordinateSystem: 'cartesian',
      data,
      mode: DrawPolygonMode,
      selectedFeatureIndexes: [],
      onEdit: action => {
        actions.push(action);
        data = action.updatedData;
        deck.setProps({layers: [makeLayer()]});
      }
    });
  try {
    await new Promise<void>((resolve, reject) => {
      deck = new Deck({
        deviceProps: {type: 'webgl'},
        canvas,
        width: 256,
        height: 256,
        views: new OrthographicView(),
        initialViewState: {target: [0, 0, 0], zoom: 0},
        layers: [makeLayer()],
        onAfterRender: () => resolve(),
        onError: reject
      });
    });
    const rect = canvas.getBoundingClientRect();
    const [x, y] = [40, 60];
    const event = {clientX: rect.left + x, clientY: rect.top + y, button: 0, bubbles: true};
    const expected = deck.getViewports()[0].unproject([x, y]);
    expect(document.elementFromPoint(event.clientX, event.clientY)).toBe(child);
    child.dispatchEvent(
      new PointerEvent('pointerdown', {...event, pointerId: 1, isPrimary: true, buttons: 1})
    );
    child.dispatchEvent(
      new PointerEvent('pointerup', {...event, pointerId: 1, isPrimary: true, buttons: 0})
    );
    child.dispatchEvent(new MouseEvent('click', {...event, detail: 1}));
    const added = () => actions.filter(action => action.editType === 'addTentativePosition');
    await expect.poll(added).toHaveLength(1);
    const position = added()[0].editContext.position;
    expect(position[0]).toBeCloseTo(expected[0]);
    expect(position[1]).toBeCloseTo(expected[1]);
  } finally {
    deck?.finalize();
    eventsRoot.remove();
  }
}, 20000);
