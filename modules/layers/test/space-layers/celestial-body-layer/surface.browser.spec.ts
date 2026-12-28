// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {OrbitView, type Deck} from '@deck.gl/core';
import {Matrix4, type NumberArray3} from '@math.gl/core/matrix';
import {describe, expect, test, vi} from 'vitest';
import {userEvent} from 'vitest/browser';
import {
  CelestialBodyLayer,
  getClipDistances,
  type CelestialBodyLayerProps,
  type CelestialBodyPickingInfo
} from '@deck.gl-community/layers/space-layers/celestial-body-layer';
import {DEVICE_TYPES, render, skipWithoutAdapter} from './render';
import {
  EARTH,
  getExactLight,
  getExactNormal,
  getExactNormals,
  getNormal,
  getOrbitCamera,
  getSurfacePosition,
  MOON
} from './scene';

const width = 400;
const height = 300;
const SATURN = {equatorialRadius: 60268000, polarRadius: 54364000};
const DEGREES = 180 / Math.PI;
const POSITION: NumberArray3 = [3.1e8, -1.9e8, 0.8e8];

const m = new Matrix4().rotateZ(0.7).rotateX(0.873).rotateZ(1.9);
const TILTED = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];

type Rgba = [number, number, number, number];
/** An equirectangular image. The function gives the color for the normal at the center of a texel. */
function createImage(size: number, getColor: (normal: NumberArray3, x: number, y: number) => Rgba) {
  const image = new ImageData(size * 2, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size * 2; x++) {
      const lngLat = [((x + 0.5) / size) * 180 - 180, 90 - ((y + 0.5) / size) * 180];
      image.data.set(getColor(getNormal(lngLat), x, y), (y * size * 2 + x) * 4);
    }
  }
  return image;
}
const toColor = (normal: readonly number[]) => normal.map(value => (value + 1) * 127.5);
/** The color of each point is its normal. The image is continuous at the poles and at 180°. */
const NORMALS = createImage(1024, normal => [...(toColor(normal) as NumberArray3), 255]);

type Scene = Pick<CelestialBodyLayerProps, 'radii' | 'orientation'>;

/** A camera above a point of the body. `distance` is from the center, in equatorial radii. */
function getScene(
  options: Scene & {above: number[]; distance: number; fovy?: number; aim?: NumberArray3}
) {
  const {radii, orientation, above, distance, fovy = 50, aim = [0, 0, 0]} = options;
  const body = {position: POSITION, radii, ...(orientation && {orientation})};
  const direction = getSurfacePosition(above, {...body, position: [0, 0, 0]});
  const scale = (distance * radii.equatorialRadius) / Math.hypot(...direction);
  const viewState = getOrbitCamera({
    camera: POSITION.map((value, i) => value + direction[i] * scale) as NumberArray3,
    target: POSITION.map((value, i) => value + aim[i] * radii.equatorialRadius) as NumberArray3,
    height,
    fovy
  });
  const view = new OrbitView({
    fovy,
    ...getClipDistances({viewState, height, fovy, bodies: [body]})
  });
  return {view, viewState, body, viewport: view.makeViewport({width, height, viewState})!};
}

const VIEWS = [
  {name: 'longitude 0', radii: EARTH, above: [0, 0], distance: 3},
  {name: 'longitude 180', radii: EARTH, orientation: TILTED, above: [180, 10], distance: 3},
  {name: 'north pole', radii: EARTH, orientation: TILTED, above: [40, 80], distance: 3},
  {name: 'south pole', radii: EARTH, above: [-100, -75], distance: 3},
  {name: 'flattened body', radii: SATURN, orientation: TILTED, above: [120, 35], distance: 3},
  {
    name: 'near the surface at the pole',
    radii: MOON,
    orientation: TILTED,
    above: [170, 88],
    distance: 1.05
  },
  {name: 'small body', radii: MOON, orientation: TILTED, above: [175, 70], distance: 21}
];

/** The index of each pixel whose neighbours at two pixels are also on the body. */
function getInnerPixels(normals: (NumberArray3 | undefined)[]): number[] {
  return [...normals.keys()].filter(
    i =>
      i % width > 1 &&
      i % width < width - 2 &&
      [0, -2, 2, -2 * width, 2 * width].every(offset => normals[i + offset])
  );
}

const getAngle = (a: readonly number[], b: readonly number[]) =>
  2 * Math.asin(Math.min(1, Math.hypot(...a.map((value, i) => value - b[i])) / 2)) * DEGREES;

describe.each(DEVICE_TYPES)('image of CelestialBodyLayer on %s', type => {
  skipWithoutAdapter(type);

  test.each(VIEWS)('each pixel shows its longitude and latitude: $name', async options => {
    const {view, viewState, viewport, body} = getScene(options);
    const image = await createImageBitmap(NORMALS);
    const layers = [new CelestialBodyLayer({id: 'body', ...body, image, color: [255, 0, 255]})];
    const {data} = await render({type, width, height, view, viewState, layers});
    const normals = getExactNormals(viewport, body);
    const inner = getInnerPixels(normals);
    let largest = 0;
    for (const i of inner) {
      toColor(normals[i]!).forEach((value, channel) => {
        largest = Math.max(largest, Math.abs(data[i * 4 + channel] - value));
      });
      if (data[i * 4 + 3] !== 255) throw new Error('The body must be opaque');
    }
    expect(inner.length).toBeGreaterThan(400);
    // Each mipmap level of the small body adds a rounding to 8 bits. 3 levels are less than half a pixel.
    expect(largest).toBeLessThanOrEqual(options.name === 'small body' ? 3 : 2.5);
  });

  test.each([
    [[0, 0]],
    [[90, 0]],
    [[180, 0]],
    [[-90, 45]],
    [[-179.5, -60]],
    [[33, 70]],
    [[0, 90]],
    [[0, -90]]
  ])('a mark at %j is at the pixel of viewport.project', async lngLat => {
    const center = getNormal(lngLat);
    const mark = createImage(1024, normal =>
      getAngle(normal, center) < 3 ? [255, 255, 255, 255] : [0, 0, 0, 255]
    );
    const above = [lngLat[0] + 25, lngLat[1] * 0.75];
    const {view, viewState, viewport, body} = getScene({
      radii: SATURN,
      orientation: TILTED,
      above,
      distance: 3
    });
    const layers = [new CelestialBodyLayer({id: 'body', ...body, image: mark})];
    const {data} = await render({type, width, height, view, viewState, layers});
    let [sum, x, y] = [0, 0, 0];
    for (let i = 0; i < width * height; i++) {
      const value = data[i * 4];
      sum += value;
      x += value * ((i % width) + 0.5);
      y += value * (Math.floor(i / width) + 0.5);
    }
    const expected = viewport.project(getSurfacePosition(lngLat, body));
    expect(sum / 255).toBeGreaterThan(80);
    expect(Math.hypot(x / sum - expected[0], y / sum - expected[1])).toBeLessThanOrEqual(0.5);
  });

  test('a fine pattern on a small body has its mean color', async () => {
    const pattern = createImage(1024, (_, x, y) =>
      (x + y) % 2 ? [255, 255, 255, 255] : [0, 0, 0, 255]
    );
    const {view, viewState, viewport, body} = getScene({
      radii: MOON,
      above: [30, 40],
      distance: 21
    });
    const layers = [new CelestialBodyLayer({id: 'body', ...body, image: pattern})];
    const {data} = await render({type, width, height, view, viewState, layers});
    const values = getInnerPixels(getExactNormals(viewport, body)).map(i => data[i * 4]);
    expect(Math.min(...values)).toBeGreaterThanOrEqual(127 - 8);
    expect(Math.max(...values)).toBeLessThanOrEqual(128 + 8);
  });

  test('the color shows without an image and through its transparent parts', async () => {
    const half = createImage(256, ([x]) => (x > 0 ? [0, 0, 255, 255] : [0, 0, 0, 0]));
    const {view, viewState, viewport, body} = getScene({radii: EARTH, above: [90, 0], distance: 3});
    const draw = (image: CelestialBodyLayerProps['image']) => {
      const layers = [new CelestialBodyLayer({id: 'body', ...body, color: [255, 128, 0], image})];
      return render({type, width, height, view, viewState, layers});
    };
    const [withImage, withoutImage] = [await draw(half), await draw(null)];
    const normals = getExactNormals(viewport, body);
    for (const i of getInnerPixels(normals)) {
      const [x] = normals[i]!;
      const pixel = [...withImage.data.subarray(i * 4, i * 4 + 4)];
      if (Math.abs(x) > 0.05 && String(pixel) !== (x > 0 ? '0,0,255,255' : '255,128,0,255')) {
        throw new Error(`Wrong color ${pixel} at x = ${x}`);
      }
      const plain = [...withoutImage.data.subarray(i * 4, i * 4 + 4)];
      if (String(plain) !== '255,128,0,255')
        throw new Error(`Wrong color ${plain} without an image`);
    }
  });

  test('the alpha of the color applies only to the transparent parts of the image', async () => {
    const half = createImage(256, ([x]) => (x > 0 ? [0, 0, 255, 255] : [0, 0, 0, 0]));
    const {view, viewState, viewport, body} = getScene({radii: EARTH, above: [90, 0], distance: 3});
    const draw = (color: CelestialBodyLayerProps['color']) => {
      const layers = [new CelestialBodyLayer({id: 'body', ...body, color, image: half})];
      return render({type, width, height, view, viewState, layers});
    };
    const [clear, translucent] = [await draw([255, 128, 0, 0]), await draw([255, 128, 0, 102])];
    const normals = getExactNormals(viewport, body);
    for (const i of getInnerPixels(normals)) {
      const [x] = normals[i]!;
      if (Math.abs(x) <= 0.05) continue;
      const alphas = [clear, translucent].map(({data}) => data[i * 4 + 3]);
      if (String(alphas) !== (x > 0 ? '255,255' : '0,102')) {
        throw new Error(`Wrong alphas ${alphas} at x = ${x}`);
      }
      if (x > 0 && clear.data[i * 4 + 2] !== 255) throw new Error('Wrong color of the image');
    }
  });

  test('the light multiplies the image', async () => {
    const {view, viewState, viewport, body} = getScene({
      radii: EARTH,
      orientation: TILTED,
      above: [20, 30],
      distance: 3
    });
    const light = {
      position: getSurfacePosition([60, 20], {
        ...body,
        radii: {equatorialRadius: 1.5e11, polarRadius: 1.5e11}
      }),
      radius: 6.957e8
    };
    const layers = [new CelestialBodyLayer({id: 'body', ...body, image: NORMALS, light})];
    const {data} = await render({type, width, height, view, viewState, layers});
    const normals = getExactNormals(viewport, body);
    const exact = getExactLight(viewport, {...body, light, casters: []});
    let largest = 0;
    for (const i of getInnerPixels(normals)) {
      toColor(normals[i]!).forEach((value, channel) => {
        largest = Math.max(
          largest,
          Math.abs(data[i * 4 + channel] - value * exact[i] ** (1 / 2.2))
        );
      });
    }
    expect(largest).toBeLessThanOrEqual(2);
  });
});

/** Draws the next frame and returns the color in the middle of the canvas. */
async function getCenterColor(deck: Deck<OrbitView>): Promise<string> {
  const context = new OffscreenCanvas(1, 1).getContext('2d')!;
  for (let i = 0; i < 5; i++) {
    await new Promise(resolve => requestAnimationFrame(resolve));
    deck.redraw('test');
    context.drawImage(deck.getCanvas()!, -width / 2, -height / 2);
  }
  return String(context.getImageData(0, 0, 1, 1).data.slice(0, 3));
}

describe.each(DEVICE_TYPES)('changes of CelestialBodyLayer on %s', type => {
  skipWithoutAdapter(type);

  test('the image can change', async () => {
    const {view, viewState, body} = getScene({radii: EARTH, above: [0, 0], distance: 3});
    const makeLayer = (image: CelestialBodyLayerProps['image']) =>
      new CelestialBodyLayer({id: 'body', ...body, color: [255, 128, 0], image});
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [2, 1];
    const context = canvas.getContext('2d')!;
    context.fillStyle = 'rgb(0, 255, 0)';
    context.fillRect(0, 0, 2, 1);

    const first = makeLayer(createImage(8, () => [255, 0, 0, 255]));
    const inspect = async (deck: Deck<OrbitView>) => {
      const showImage = async (image: CelestialBodyLayerProps['image']) => {
        const layer = makeLayer(image);
        deck.setProps({layers: [layer]});
        await vi.waitFor(() => expect(layer.isLoaded).toBe(true));
        return getCenterColor(deck);
      };
      expect(await getCenterColor(deck)).toBe('255,0,0');
      const texture = first.context.device.createTexture({
        width: 1,
        height: 1,
        data: new Uint8Array([0, 0, 255, 255])
      });
      expect(await showImage(canvas.toDataURL())).toBe('0,255,0');
      expect(await showImage(null)).toBe('255,128,0');
      expect(await showImage(texture)).toBe('0,0,255');
      expect(await showImage(createImage(8, () => [255, 0, 255, 255]))).toBe('255,0,255');
      // The application keeps its texture.
      expect(texture.destroyed).toBe(false);
      texture.destroy();
    };
    await render({type, width, height, view, viewState, layers: [first], inspect});
  });
});

describe.each(DEVICE_TYPES)('picking of CelestialBodyLayer on %s', type => {
  skipWithoutAdapter(type);

  const pick = async (deck: Deck<OrbitView>, x: number, y: number, options = {}) =>
    (await deck.pickObjectAsync({x, y, ...options})) as CelestialBodyPickingInfo | null;

  test.each(VIEWS)('gives the longitude and latitude: $name', async options => {
    const {view, viewState, viewport, body} = getScene(options);
    const normals = getExactNormals(viewport, body);
    const inner = getInnerPixels(normals);
    const layers = [new CelestialBodyLayer({id: 'body', ...body, pickable: true})];
    let largest = 0;
    let largestOffset = 0;
    const inspect = async (deck: Deck<OrbitView>) => {
      for (let sample = 0; sample < 25; sample++) {
        const i = inner[Math.floor(((sample + 0.5) / 25) * inner.length)];
        const [x, y] = [i % width, Math.floor(i / width)];
        const info = (await pick(deck, x, y))!;
        expect(info.layer!.id).toBe('body');
        largest = Math.max(
          largest,
          getAngle(getNormal(info.lngLat!), getExactNormal(viewport, body, x, y)!)
        );
        const exact = getSurfacePosition(info.lngLat!, body);
        const offset = Math.hypot(...exact.map((value, axis) => value - info.coordinate![axis]));
        largestOffset = Math.max(largestOffset, offset);
      }
    };
    await render({type, width, height, view, viewState, layers, inspect});
    expect(largest).toBeLessThanOrEqual(0.1);
    // `coordinate` is the same point, m.
    expect(largestOffset).toBeLessThanOrEqual(1);
  });

  test('a click gives the longitude, the latitude and the point on the surface', async () => {
    const {view, viewState, body} = getScene({
      radii: EARTH,
      orientation: TILTED,
      above: [20, 30],
      distance: 3
    });
    let result: CelestialBodyPickingInfo | undefined;
    const layer = new CelestialBodyLayer({
      id: 'body',
      ...body,
      // With `true`, deck.gl replaces `coordinate` on WebGL.
      pickable: '3d',
      onClick: info => {
        result = info as CelestialBodyPickingInfo;
      }
    });
    const inspect = async (deck: Deck<OrbitView>) => {
      await userEvent.click(deck.getCanvas()!, {position: {x: width / 2 + 30, y: height / 2 - 20}});
      await vi.waitFor(() => expect(result).toBeDefined());
    };
    await render({type, width, height, view, viewState, layers: [layer], inspect});
    const exact = getSurfacePosition(result!.lngLat!, body);
    expect(
      Math.hypot(...exact.map((value, axis) => value - result!.coordinate![axis]))
    ).toBeLessThan(1);
  });

  test('a pixel is part of the body when the ray through its center hits the body', async () => {
    const {view, viewState, viewport, body} = getScene({radii: EARTH, above: [0, 0], distance: 3});
    const normals = getExactNormals(viewport, body);
    const getFirst = (row: number) =>
      normals.slice(row * width, (row + 1) * width).findIndex(Boolean);
    const row = 90;
    const first = getFirst(row);
    const layers = [new CelestialBodyLayer({id: 'body', ...body, pickable: true})];
    const inspect = async (deck: Deck<OrbitView>) => {
      for (let x = first - 4; x < first + 4; x++) {
        const info = await pick(deck, x, row);
        expect(Boolean(info)).toBe(x >= first);
        // The position of the pointer is the corner of the pixel.
        expect(Boolean(info?.lngLat)).toBe(Boolean(getExactNormal(viewport, body, x, row)));
      }
      // Many of these outer pixels are partly covered, and thus visible.
      for (let edgeRow = 60; edgeRow < 90; edgeRow += 3) {
        const x = getFirst(edgeRow);
        expect(await pick(deck, x - 1, edgeRow)).toBeNull();
        expect(await pick(deck, x, edgeRow)).not.toBeNull();
      }
      const near = (await pick(deck, first - 3, row, {radius: 8}))!;
      expect(near.layer!.id).toBe('body');
      expect(near.lngLat).toBeNull();
      const [all] = (await deck.pickObjectsAsync({
        x: first,
        y: row,
        width: 9,
        height: 9
      })) as CelestialBodyPickingInfo[];
      expect(all.layer!.id).toBe('body');
      expect(all.lngLat).toBeNull();
    };
    await render({type, width, height, view, viewState, layers, inspect});
  });

  test('gives the nearer of two bodies, and each body alone', async () => {
    const {view, viewState, viewport, body} = getScene({radii: EARTH, above: [0, 0], distance: 3});
    const far = {
      ...body,
      position: getSurfacePosition([180, 0], {
        ...body,
        radii: {equatorialRadius: 4e8, polarRadius: 4e8}
      }),
      radii: SATURN
    };
    const layers = ['far', 'near'].map(
      id => new CelestialBodyLayer({id, ...(id === 'far' ? far : body), pickable: true})
    );
    const [x, y] = [210, 140];
    const [exactNear, exactFar] = [body, far].map(item => getExactNormal(viewport, item, x, y)!);
    const inspect = async (deck: Deck<OrbitView>) => {
      const near = (await pick(deck, x, y))!;
      expect(near.layer!.id).toBe('near');
      expect(getAngle(getNormal(near.lngLat!), exactNear)).toBeLessThan(0.1);
      const alone = (await pick(deck, x, y, {layerIds: ['far']}))!;
      expect(alone.layer!.id).toBe('far');
      expect(getAngle(getNormal(alone.lngLat!), exactFar)).toBeLessThan(0.1);
      if (type === 'webgl') {
        const all = deck.pickMultipleObjects({x, y});
        expect(all.map(info => info.layer!.id)).toEqual(['near', 'far']);
        // The exclusion of a body ends after the call.
        expect((await pick(deck, x, y))!.layer!.id).toBe('near');
      }
    };
    await render({type, width, height, view, viewState, layers, inspect});
  });
});
