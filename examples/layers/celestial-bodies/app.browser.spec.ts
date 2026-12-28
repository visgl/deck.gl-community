// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import {page, userEvent} from 'vitest/browser';
import {requireWebGPUAdapter} from '../../../modules/layers/test/common-layers/webgpu-test-utils';
import {createApp, mountCelestialBodiesExample, type App} from './app';

let app: App;
let root: HTMLElement;
const errors: string[] = [];
const onWindowError = (event: ErrorEvent | PromiseRejectionEvent) =>
  errors.push('message' in event ? event.message : String(event.reason));

/** Adds an element of the size of the window. */
function createRoot(): HTMLElement {
  document.body.style.margin = '0';
  document.body.style.height = '100vh';
  const element = document.createElement('div');
  document.body.append(element);
  return element;
}

const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
const getInput = () => root.querySelector<HTMLInputElement>('input[type=datetime-local]')!;
const getMarker = (name: string) =>
  page.getByRole('button', {name: `Show the ${name}`, includeHidden: true});

/** Waits until the images are loaded and the picture is drawn, and returns its pixels. */
async function getPicture(): Promise<ImageData> {
  await vi.waitFor(() => expect(app.deck.props.layers.length).toBeGreaterThan(0));
  await vi.waitFor(() => expect(app.deck.isInitialized && app.isLoaded()).toBe(true), {
    timeout: 15000
  });
  const canvas = root.querySelector('canvas')!;
  const {clientWidth: width, clientHeight: height} = canvas;
  const context = new OffscreenCanvas(width, height).getContext('2d', {willReadFrequently: true})!;
  for (let i = 0; i < 5; i++) {
    // The browser clears a WebGPU canvas after the task, so copy it immediately.
    await nextFrame();
    app.deck.redraw('test');
    context.clearRect(0, 0, width, height);
    context.drawImage(canvas, 0, 0, width, height);
  }
  return context.getImageData(0, 0, width, height);
}

function getMeanDifference(a: ImageData, b: ImageData) {
  let sum = 0;
  for (let i = 0; i < a.data.length; i++) sum += Math.abs(a.data[i] - b.data[i]);
  return sum / a.data.length;
}

/** The colors in the middle of the picture. */
function getCenterColors({data, width, height}: ImageData, radius: number) {
  const colors = new Set<number>();
  for (let y = height / 2 - radius; y < height / 2 + radius; y++) {
    for (let x = width / 2 - radius; x < width / 2 + radius; x++) {
      const i = (Math.floor(y) * width + Math.floor(x)) * 4;
      colors.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    }
  }
  return colors;
}

describe.each(['webgl', 'webgpu'] as const)('celestial-bodies example on %s', type => {
  beforeEach(async ({skip}) => {
    if (type === 'webgpu') await requireWebGPUAdapter(skip);
    errors.length = 0;
    window.addEventListener('error', onWindowError);
    window.addEventListener('unhandledrejection', onWindowError);
    vi.spyOn(console, 'error').mockImplementation((...parts) => void errors.push(parts.join(' ')));
    await page.viewport(1000, 640);
    root = createRoot();
    app = createApp(root, {deviceType: type, date: new Date('2026-12-27T12:00:00Z')});
  });

  afterEach(() => {
    app?.finalize();
    root?.remove();
    window.removeEventListener('error', onWindowError);
    window.removeEventListener('unhandledrejection', onWindowError);
    vi.restoreAllMocks();
    expect(errors).toEqual([]);
  });

  test('shows the image of the Earth on the device', async () => {
    const picture = await getPicture();
    expect(
      root.querySelector('canvas')!.getContext(type === 'webgl' ? 'webgl2' : 'webgpu')
    ).not.toBeNull();
    // Without the image, the light gives only a few hundred colors.
    expect(getCenterColors(picture, 80).size).toBeGreaterThan(2000);
    expect(getInput().value).toBe('2026-12-27T12:00');
  });

  test('a change of the target shows the Moon and then the Sun', async () => {
    const earth = await getPicture();
    await page.getByRole('radio', {name: 'Moon'}).click();
    const moon = await getPicture();
    expect(getMeanDifference(earth, moon)).toBeGreaterThan(5);
    expect(getCenterColors(moon, 80).size).toBeGreaterThan(1000);

    await page.getByRole('radio', {name: 'Sun'}).click();
    const sun = await getPicture();
    expect(getMeanDifference(moon, sun)).toBeGreaterThan(5);
    await expect.element(getMarker('Sun')).toBeVisible();
    // The Moon is too near to the Earth on the screen.
    await expect.element(getMarker('Moon')).not.toBeVisible();
    // The Earth is smaller than a pixel. Its marker shows it, and selects it.
    await getMarker('Earth').click();
    // The marker disappears. The keyboard focus goes to the control of the same body.
    expect(document.activeElement).toBe(root.querySelector('input[value=earth]'));
    expect(root.querySelector<HTMLInputElement>('input[type=radio]:checked')!.value).toBe('earth');
    expect(getMeanDifference(earth, await getPicture())).toBeLessThan(0.5);
  });

  test('play moves the time, and pause stops it', async () => {
    const before = await getPicture();
    await page.getByRole('combobox', {name: 'Speed'}).selectOptions('6 hours per second');
    await page.getByRole('button', {name: 'Play'}).click();
    await vi.waitFor(() => expect(getInput().value > '2026-12-27T15:00').toBe(true), {
      // A software GPU draws only a few frames per second.
      timeout: 10000
    });
    await page.getByRole('button', {name: 'Pause'}).click();
    const {value} = getInput();
    const after = await getPicture();
    expect(getInput().value).toBe(value);
    expect(getMeanDifference(before, after)).toBeGreaterThan(1);
  });

  test('the time field sets the time, and an empty field changes nothing', async () => {
    const before = await getPicture();
    await userEvent.fill(getInput(), '2026-06-21T00:00');
    const after = await getPicture();
    expect(getMeanDifference(before, after)).toBeGreaterThan(1);
    await userEvent.clear(getInput());
    expect(getMeanDifference(after, await getPicture())).toBe(0);
    getInput().blur();
    expect(getInput().value).toBe('2026-06-21T00:00');
    // While the user types a year, the field gives the years 2, 20 and 202 first.
    for (const value of ['0202-06-21T00:00', '2150-01-01T00:00']) {
      await userEvent.fill(getInput(), value);
      expect(getMeanDifference(after, await getPicture())).toBe(0);
      getInput().blur();
      expect(getInput().value).toBe('2026-06-21T00:00');
    }
  });

  test('a click gives the longitude and latitude', async () => {
    await page.getByRole('button', {name: 'Solar eclipse, April 2024'}).click();
    await getPicture();
    expect(getInput().value).toBe('2024-04-08T18:18');
    const canvas = root.querySelector('canvas')!;
    const position = {
      x: Math.round(canvas.clientWidth / 2),
      y: Math.round(canvas.clientHeight / 2)
    };
    await userEvent.click(canvas, {position});
    // The camera is above 27 N, 98 W. The normal and the center line differ by at most 0.2 degree.
    await expect
      .element(page.getByRole('status'))
      .toHaveTextContent(/^Earth: 2[67]\.\d° N, 9[78]\.\d° W$/);
  });

  test('the Earth hides the part of its orbit path that is behind the surface', async () => {
    await page.getByRole('button', {name: 'Solar eclipse, April 2024'}).click();
    const {data, width, height} = await getPicture();
    // The path goes from the center to the right, a few pixels down.
    const getMaximumBlue = (offset: number) => {
      let maximum = 0;
      for (let y = height / 2 - 10; y < height / 2 + 25; y++) {
        maximum = Math.max(maximum, data[(y * width + width / 2 + offset) * 4 + 2]);
      }
      return maximum;
    };
    // The Atlantic Ocean is dark here. Its largest value is 85, and that of the path is 129 or more.
    for (let offset = 180; offset <= 260; offset += 10) {
      expect(getMaximumBlue(offset)).toBeLessThan(110);
    }
    // The path is visible next to the Earth.
    for (let offset = 310; offset <= 400; offset += 10) {
      expect(getMaximumBlue(offset)).toBeGreaterThan(110);
    }
  });

  test('the lunar eclipse shows a Moon that is partly dark', async () => {
    await page.getByRole('button', {name: 'Lunar eclipse, March 2025'}).click();
    const {data, width, height} = await getPicture();
    let [dark, bright] = [0, 0];
    for (let y = height / 2 - 100; y < height / 2 + 100; y++) {
      for (let x = width / 2 - 100; x < width / 2 + 100; x++) {
        const green = data[(y * width + x) * 4 + 1];
        if (green < 60) dark++;
        if (green > 90) bright++;
      }
    }
    expect(dark).toBeGreaterThan(4000);
    expect(bright).toBeGreaterThan(4000);
  });

  test('the wheel changes the distance, but not the center', async () => {
    await getPicture();
    const canvas = root.querySelector('canvas')!;
    const [{zoom}] = app.deck.getViewports();
    for (let i = 0; i < 5; i++) {
      canvas.dispatchEvent(
        new WheelEvent('wheel', {
          deltaY: 400,
          clientX: 700,
          clientY: 100,
          bubbles: true,
          cancelable: true
        })
      );
      await nextFrame();
    }
    await vi.waitFor(() => expect(app.deck.getViewports()[0].zoom).toBeLessThan(zoom));
    const [viewport] = app.deck.getViewports();
    const [x, y] = viewport.project([0, 0, 0]);
    expect(x).toBeCloseTo(viewport.width / 2, 3);
    expect(y).toBeCloseTo(viewport.height / 2, 3);
  });

  test('the wheel works when the pointer is on a marker', async () => {
    await page.getByRole('radio', {name: 'Sun'}).click();
    await getPicture();
    const [{zoom}] = app.deck.getViewports();
    const marker = root.querySelector('[data-body=earth]')!;
    const {left, top} = marker.getBoundingClientRect();
    marker.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: 400,
        clientX: left + 14,
        clientY: top + 14,
        bubbles: true,
        cancelable: true
      })
    );
    await vi.waitFor(() => expect(app.deck.getViewports()[0].zoom).toBeLessThan(zoom));
  });

  test('the scene has a name for a screen reader, and shows the keyboard focus', async () => {
    await getPicture();
    const scene = root.querySelector<HTMLElement>('[tabindex="0"]')!;
    expect(scene.getAttribute('aria-label')).toMatch(/Shift/);
    await userEvent.tab();
    expect(document.activeElement).toBe(scene);
    expect(getComputedStyle(scene, '::after').borderTopWidth).toBe('2px');
  });

  test.each([
    [844, 390],
    [568, 320],
    [320, 568]
  ])('all controls are accessible in a view of %i x %i', async (width, height) => {
    await page.viewport(width, height);
    await getPicture();
    const view = root.querySelector('.view')!.getBoundingClientRect();
    expect(view.height).toBeGreaterThanOrEqual(120);
    for (const control of root.querySelectorAll('.panel input, .panel select, .panel button')) {
      control.scrollIntoView({block: 'nearest'});
      const box = control.getBoundingClientRect();
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.bottom).toBeLessThanOrEqual(height);
    }
    // Only the panel moves.
    expect(root.scrollTop).toBe(0);
    expect(root.querySelector('.view')!.getBoundingClientRect().top).toBe(0);
  });

  test('a view without a size keeps the camera', async () => {
    await getPicture();
    const getDistance = () => Math.hypot(...app.deck.getViewports()[0].cameraPosition);
    const distance = getDistance();
    root.style.display = 'none';
    for (let i = 0; i < 5; i++) await nextFrame();
    root.style.display = '';
    root.style.height = '400px';
    await vi.waitFor(() => expect(app.deck.getViewports()[0].height).toBe(400));
    expect(getDistance() / distance).toBeCloseTo(1, 6);
  });

  test('the end of the app stops the animation, also before the device is ready', async () => {
    await getPicture();
    await page.getByRole('button', {name: 'Play'}).click();
    app.finalize();
    app = createApp(root, {deviceType: type});
    app.finalize();
    // An error in this time makes the test fail.
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(root.childElementCount).toBe(0);
  });
});

test('an image that does not load gives a message, and the scene stays', async () => {
  const root = createRoot();
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  const {fetch} = window;
  const fetchMock = vi
    .spyOn(window, 'fetch')
    .mockImplementation((resource, options) =>
      String(resource).includes('earth')
        ? Promise.resolve(new Response('', {status: 404}))
        : fetch(resource, options)
    );
  const app = createApp(root);
  const alert = page.getByRole('alert');
  await expect.element(alert).toHaveTextContent(/^The image of the Earth did not load/);
  const {left, top, width, height} = alert.element().getBoundingClientRect();
  expect(document.elementFromPoint(left + width / 2, top + height / 2)).toBe(alert.element());
  app.finalize();
  root.remove();
  consoleError.mockRestore();
  fetchMock.mockRestore();
});

test('the cleanup function removes only the elements of the example', () => {
  const container = document.createElement('div');
  const other = document.createElement('p');
  container.append(other);
  document.body.append(container);
  const cleanup = mountCelestialBodiesExample(container);
  expect(container.childElementCount).toBe(2);
  cleanup();
  expect([...container.children]).toEqual([other]);
  container.remove();
});
