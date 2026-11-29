// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {describe, expect, it, vi} from 'vitest';

import {
  mountSatelliteOrbitsExample,
  type SatelliteOrbitsHandle
} from '../../../../../examples/geo-layers/satellite-orbits/app';
import fixture from '../../../../../examples/geo-layers/satellite-orbits/data/gp-fixture.omm.json';

type LayerProps = {
  id: string;
  data: unknown;
  currentTime: number;
  selectedNoradId: number | null;
  onSelectedPositionChange: (position: [number, number, number]) => void;
  onDataLoad: (stats: {satellites: number; rejected: number}) => void;
};

const deckProps: {
  layers?: {props: LayerProps}[];
  viewState?: {longitude: number; latitude: number; zoom: number};
} = {};

vi.mock('@deck.gl/core', async importOriginal => ({
  ...(await importOriginal<object>()),
  Deck: class {
    finalize = vi.fn();
    setProps(props: typeof deckProps) {
      Object.assign(deckProps, props);
    }
  },
  GlobeView: class {}
}));

vi.mock('@deck.gl-community/layers/space-layers', async importOriginal => ({
  ...(await importOriginal<object>()),
  OrbitLayer: class {
    constructor(public props: LayerProps) {}
  }
}));

describe('satellite orbits example', () => {
  it('switches away from a stale load and recenters on the paused fixture', async () => {
    let resolveLive: (response: Response) => void;
    const slowLive = new Promise<Response>(resolve => {
      resolveLive = resolve;
    });
    const liveBody = JSON.stringify(fixture.slice(1, 2));
    const fetchGroup = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(liveBody))
      .mockReturnValueOnce(slowLive);

    const controls = new Map<
      string,
      {
        value?: string;
        onchange?: () => void;
        onclick?: () => void;
        textContent?: string;
        disabled?: boolean;
      }
    >();
    const panel = {
      style: {},
      remove: vi.fn(),
      querySelector(selector: string) {
        if (!controls.has(selector)) controls.set(selector, {});
        return controls.get(selector);
      }
    };
    const getControl = (id: string) => controls.get(`[data-id="${id}"]`)!;
    const container = {style: {}, appendChild: vi.fn()} as unknown as HTMLElement;

    let renderFrame: () => void = () => {};
    const getOrbitLayer = () => {
      renderFrame();
      return deckProps.layers!.find(layer => layer.props.id === 'orbits')!;
    };

    vi.useFakeTimers();
    vi.stubGlobal('document', {createElement: () => panel});
    vi.stubGlobal('localStorage', {getItem: () => null, setItem: vi.fn()});
    vi.stubGlobal('fetch', fetchGroup);
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
      renderFrame = callback;
      return 0;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    let handle: SatelliteOrbitsHandle;
    let cleanup: (() => void) | undefined;
    try {
      cleanup = mountSatelliteOrbitsExample(container, {
        group: 'gps-ops',
        selectNoradId: fixture[1].NORAD_CAT_ID,
        onReady: value => {
          handle = value;
        }
      });
      await vi.advanceTimersByTimeAsync(0);
      const staleLayer = getOrbitLayer();
      expect(staleLayer.props.data).toBe(liveBody);
      const iss = getControl('iss');
      expect(iss.disabled).toBe(true);
      iss.onclick!();
      expect(getOrbitLayer().props.selectedNoradId).toBe(fixture[1].NORAD_CAT_ID);

      // While a load runs, each frame passes the same `data`: a new array would reload the layer.
      const group = getControl('group');
      group.value = 'stations';
      group.onchange!();
      expect(fetchGroup).toHaveBeenLastCalledWith(expect.stringContaining('GROUP=stations'));
      const loadingData = getOrbitLayer().props.data;
      expect(getOrbitLayer().props.data).toBe(loadingData);
      group.value = 'fixture';
      group.onchange!();
      expect(getOrbitLayer().props.data).toBe(loadingData);
      await vi.advanceTimersByTimeAsync(0);

      // The old data load of the layer reports after the switch: the app drops it.
      staleLayer.props.onDataLoad({satellites: 1, rejected: 0});
      expect(getControl('status').textContent).toBe('Loading fixture...');
      expect(handle!.stats.count).toBe(0);

      const fixtureLayer = getOrbitLayer();
      expect(fixtureLayer.props.data).toBe(fixture);
      fixtureLayer.props.onDataLoad({satellites: fixture.length, rejected: 0});
      expect(getControl('status').textContent).toBe(`${fixture.length} satellites`);
      // The fixture has GEO satellites, so the GEO button is on.
      expect(getControl('geo').disabled).toBe(false);

      resolveLive!(new Response(liveBody));
      await vi.advanceTimersByTimeAsync(0);
      expect(group.value).toBe('fixture');
      expect(getOrbitLayer().props.data).toBe(fixture);
      expect(getControl('status').textContent).toBe(`${fixture.length} satellites`);
      expect(handle!.stats.count).toBe(fixture.length);
      expect(iss.disabled).toBe(false);
      handle!.setPlaying(false);
      iss.onclick!();
      const selected = getOrbitLayer();
      expect(selected.props.selectedNoradId).toBe(25544);
      selected.props.onSelectedPositionChange([12, 34, 400_000]);
      getOrbitLayer();

      // Panning the camera does not change the paused time or the selected satellite.
      Object.assign(deckProps.viewState!, {longitude: 0, latitude: 0, zoom: 1});
      iss.onclick!();
      const repeated = getOrbitLayer();
      expect(repeated.props.currentTime).toBe(selected.props.currentTime);
      expect(repeated.props.selectedNoradId).toBe(25544);
      expect(deckProps.viewState).toMatchObject({longitude: 12, latitude: 34, zoom: 4});
    } finally {
      cleanup?.();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});
