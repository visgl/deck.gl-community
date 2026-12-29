// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {
  Deck,
  type DeckProps,
  MapView,
  type MapViewState,
  type PickingInfo,
  type ViewStateChangeParameters
} from '@deck.gl/core';
import {BitmapLayer, LineLayer, ScatterplotLayer} from '@deck.gl/layers';
import {
  type LineOfSightResult,
  type LineOfSightStatus,
  getLineOfSight
} from '@deck.gl-community/layers/analysis';
import {SettingsPanel, type SettingsSchema} from '@deck.gl-community/panels';
import {BoxPanelWidget} from '@deck.gl-community/widgets';
import {EXAMPLE_PANEL_STYLE} from '../../utils/panel-theme';
import {renderProfile} from './profile-chart';
import {TERRAIN_ATTRIBUTION_URL, type Terrain, loadTerrain} from './terrain';
import '@deck.gl/widgets/stylesheet.css';
import './style.css';

export type CameraState = MapViewState;

type MountOptions = Pick<DeckProps<MapView>, 'device' | 'widgets'> & {
  initialViewState?: CameraState;
  onViewStateChange?: (params: ViewStateChangeParameters<CameraState>) => CameraState | null | void;
  onDeckInitialized?: (deck: Deck<MapView>) => void;
};

type Target = {position: [number, number, number]; result: LineOfSightResult};

const INITIAL_CAMERA: CameraState = {longitude: 7.69, latitude: 45.985, zoom: 11.4};
/** Gornergrat, a viewpoint above Zermatt. */
const INITIAL_OBSERVER: [number, number] = [7.785, 45.9836];
const COLORS: Record<LineOfSightStatus, [number, number, number]> = {
  visible: [38, 208, 124],
  hidden: [235, 87, 87],
  unknown: [160, 160, 160]
};
const EARTH_FACTORS: Record<string, number> = {round: 1, radio: 4 / 3, flat: Infinity};

const SETTINGS_SCHEMA: SettingsSchema = {
  sections: [
    {
      name: 'Settings',
      settings: [
        {name: 'observerHeight', label: 'Observer (m)', type: 'number', min: 2, max: 500, step: 1},
        {name: 'targetHeight', label: 'Targets (m)', type: 'number', min: 0, max: 500, step: 1},
        {
          name: 'earth',
          label: 'Earth',
          type: 'select',
          options: [
            {label: 'Round', value: 'round'},
            {label: 'Round, with radio refraction', value: 'radio'},
            {label: 'Flat', value: 'flat'}
          ]
        }
      ]
    }
  ]
};

export function mountLineOfSightExample(
  container: HTMLElement,
  options: MountOptions = {}
): () => void {
  let settings = {observerHeight: 10, targetHeight: 2, earth: 'round'};
  let camera = options.initialViewState ?? INITIAL_CAMERA;
  let observer = INITIAL_OBSERVER;
  let isDragging = false;
  let terrain: Terrain | undefined;
  let targets: Target[] = [];
  let selected: Target | undefined;
  const abortController = new AbortController();

  const {ownerDocument} = container;
  const root = ownerDocument.createElement('div');
  root.className = 'line-of-sight-demo';
  const readout = ownerDocument.createElement('div');
  readout.className = 'line-of-sight-readout';
  readout.textContent = 'Loading the terrain…';
  const attribution = ownerDocument.createElement('a');
  attribution.className = 'line-of-sight-attribution';
  attribution.href = TERRAIN_ATTRIBUTION_URL;
  attribution.textContent = 'Terrain Tiles: data sources';
  root.append(readout, attribution);
  container.append(root);

  const controls = new BoxPanelWidget({
    style: EXAMPLE_PANEL_STYLE,
    id: 'line-of-sight-controls',
    title: 'Line of sight',
    placement: 'top-left',
    widthPx: 290,
    collapsible: true,
    panel: SettingsPanel.createSectionPanels({
      schema: SETTINGS_SCHEMA,
      settings,
      onSettingsChange: next => {
        settings = next as typeof settings;
        update();
      }
    })[0]
  });

  const deck = new Deck<MapView>({
    device: options.device,
    parent: root,
    views: new MapView(),
    viewState: camera,
    controller: {dragRotate: false},
    pickingRadius: 8,
    widgets: [...(options.widgets ?? []), controls],
    getCursor: ({isHovering}) => (isDragging ? 'grabbing' : isHovering ? 'pointer' : 'grab'),
    onViewStateChange: change => {
      // A drag of the observer does not move the map.
      if (isDragging) return;
      camera = options.onViewStateChange?.(change) || change.viewState;
      deck.setProps({viewState: camera});
    }
  });
  options.onDeckInitialized?.(deck);

  loadTerrain(abortController.signal).then(
    loaded => {
      terrain = loaded;
      targets = createTargets(loaded);
      update();
    },
    error => {
      if (!abortController.signal.aborted) readout.textContent = String(error);
    }
  );

  function query(positions: Target['position'][], includeProfile = false) {
    return getLineOfSight({
      observer: [...observer, settings.observerHeight],
      targets: positions,
      getElevation: terrain!.getElevation,
      heightReference: 'ground',
      earthRadiusFactor: EARTH_FACTORS[settings.earth],
      includeProfile
    });
  }

  function update() {
    if (!terrain) return;
    const startTime = performance.now();
    const results = query(
      targets.map(({position}) => [position[0], position[1], settings.targetHeight])
    );
    const time = performance.now() - startTime;
    targets = targets.map(({position}, index) => ({position, result: results[index]}));
    const visibleCount = results.filter(({status}) => status === 'visible').length;
    const text = ownerDocument.createElement('p');
    text.textContent =
      `${visibleCount} of ${targets.length} targets visible · CPU ${time.toFixed(0)} ms. ` +
      'Drag the yellow observer. Point at a target to see its profile.';
    readout.replaceChildren(text);
    updateSelection();
  }

  function updateSelection() {
    readout.querySelector('svg')?.remove();
    if (selected) {
      const [longitude, latitude] = selected.position;
      const [result] = query([[longitude, latitude, settings.targetHeight]], true);
      readout.insertAdjacentHTML('beforeend', renderProfile(result));
      selected = {position: selected.position, result};
    }
    deck.setProps({layers: createLayers()});
  }

  function createLayers() {
    const {bounds, hillshade} = terrain!;
    const obstruction = selected?.result.obstruction;
    return [
      new BitmapLayer({id: 'terrain', image: hillshade, bounds}),
      new ScatterplotLayer<Target>({
        id: 'targets',
        data: targets,
        getPosition: ({position}) => position,
        getFillColor: ({result}) => COLORS[result.status],
        getRadius: 3.5,
        radiusUnits: 'pixels',
        pickable: true,
        onHover: ({object}: PickingInfo<Target>) => {
          if (object && !isDragging) {
            selected = object;
            updateSelection();
          }
        }
      }),
      selected &&
        new LineLayer({
          id: 'line',
          data: [selected],
          getSourcePosition: () => observer,
          getTargetPosition: ({position}) => position,
          getColor: ({result}) => COLORS[result.status],
          getWidth: 2,
          updateTriggers: {getSourcePosition: observer}
        }),
      obstruction &&
        new ScatterplotLayer({
          id: 'obstruction',
          data: [obstruction],
          getPosition: ([longitude, latitude]) => [longitude, latitude],
          getFillColor: [255, 255, 255],
          getLineColor: COLORS.hidden,
          stroked: true,
          getRadius: 6,
          radiusUnits: 'pixels',
          lineWidthUnits: 'pixels',
          getLineWidth: 3
        }),
      new ScatterplotLayer({
        id: 'observer',
        data: [observer],
        getPosition: position => position,
        getFillColor: [255, 209, 71],
        getLineColor: [30, 34, 42],
        stroked: true,
        getRadius: 10,
        radiusUnits: 'pixels',
        lineWidthUnits: 'pixels',
        getLineWidth: 2,
        pickable: true,
        onDragStart: () => {
          isDragging = true;
        },
        onDrag: ({viewport}: PickingInfo, event) => {
          if (!viewport || !('offsetCenter' in event)) return;
          const {offsetCenter} = event;
          // With asynchronous picking (WebGPU), `info.coordinate` stays at the start of the drag.
          const coordinate = viewport.unproject([
            offsetCenter.x - viewport.x,
            offsetCenter.y - viewport.y
          ]);
          const [west, south, east, north] = bounds;
          // Stay inside the terrain, so that the ground height of the observer is known.
          const margin = 0.001;
          observer = [
            Math.max(west + margin, Math.min(east - margin, coordinate[0])),
            Math.max(south + margin, Math.min(north - margin, coordinate[1]))
          ];
          update();
        },
        onDragEnd: () => {
          isDragging = false;
        }
      })
    ];
  }

  return () => {
    abortController.abort();
    deck.finalize();
    root.remove();
  };
}

/** A grid of targets over the terrain. */
function createTargets({bounds: [west, south, east, north]}: Terrain): Target[] {
  const size = 32;
  return Array.from({length: size * size}, (_, index) => ({
    position: [
      west + ((east - west) * ((index % size) + 0.5)) / size,
      south + ((north - south) * (Math.floor(index / size) + 0.5)) / size,
      0
    ],
    result: {status: 'unknown', distance: 0, clearance: null, obstruction: null}
  }));
}
