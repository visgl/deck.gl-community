// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {Deck, OrbitView, type Color, type DeckProps, type OrbitViewState} from '@deck.gl/core';
import {PathLayer} from '@deck.gl/layers';
import {
  CelestialBodyLayer,
  getClipDistances,
  type CelestialBodyPickingInfo
} from '@deck.gl-community/layers/space-layers/celestial-body-layer';
import {AstroTime} from 'astronomy-engine';
import earthImage from './images/earth.jpg';
import moonImage from './images/moon.jpg';
import type {BodyId} from './positions';
import {
  BODY_IDS,
  createOrbitPath,
  DOT_LIMIT,
  EVENTS,
  FOVY,
  getBodies,
  getEventCamera,
  getMarkers,
  getStartCamera,
  getZoomLimits,
  NEAR_POINT_COUNT,
  sortBodiesByDistance,
  type SceneBody
} from './scene';
import './style.css';

const BODIES: Record<
  BodyId,
  {name: string; color: [number, number, number]; image: string | null}
> = {
  sun: {name: 'Sun', color: [255, 226, 158], image: null},
  earth: {name: 'Earth', color: [88, 132, 196], image: earthImage},
  moon: {name: 'Moon', color: [176, 172, 168], image: moonImage}
};
const SECONDS_PER_DAY = 86400;
const PATH_POINT_COUNT = 180;
const SPEEDS = [
  {label: '10 minutes per second', value: 600},
  {label: '6 hours per second', value: 21600},
  {label: '5 days per second', value: 5 * SECONDS_PER_DAY}
];
/** The orientation of the bodies ends in 2100. */
const FIRST_DATE = Date.UTC(1973, 0, 1);
const LAST_DATE = Date.UTC(2099, 11, 31);
/**
 * deck.gl multiplies the width of a billboard path by the camera distance in view units. This factor
 * removes the error.
 */
const PATH_WIDTH_FACTOR = 2 * Math.tan((FOVY * Math.PI) / 360);
/** The largest apparent radius with a name, pixels. */
const NAME_LIMIT = 40;

const SCENE_LABEL =
  'Scene. Drag to turn it, or use Shift and an arrow key. Use the wheel or the plus and minus keys to change the distance.';

// deck.gl gets its events from the element with the class `deck-events-root`. Without it, the markers
// block the wheel and the pointer.
const TEMPLATE = `
  <div class="view deck-events-root" role="group" aria-label="${SCENE_LABEL}"><div class="markers">${BODY_IDS.map(
    id =>
      `<button class="marker" data-body="${id}" aria-label="Show the ${BODIES[id].name}"><span></span></button>`
  ).join('')}</div><p class="error" role="alert" hidden></p></div>
  <section class="panel" aria-label="Controls">
    <h1>Earth, Moon and Sun</h1>
    <fieldset class="targets">
      <legend>Center of the view</legend>
      ${BODY_IDS.map(
        id =>
          `<label><input type="radio" name="target" value="${id}"><span>${BODIES[id].name}</span></label>`
      ).join('')}
    </fieldset>
    <label class="field time">Date and time (UTC)
      <input type="datetime-local" min="${toInputValue(FIRST_DATE)}" max="${toInputValue(LAST_DATE)}">
    </label>
    <button class="now" type="button">Now</button>
    <label class="field speed">Speed
      <select>${SPEEDS.map(({label, value}) => `<option value="${value}">${label}</option>`).join('')}</select>
    </label>
    <button class="play" type="button">Play</button>
    <div class="events">${EVENTS.map(
      ({id, label}) => `<button type="button" data-event="${id}">${label}</button>`
    ).join('')}</div>
    <p class="readout" role="status">Select a point on a body to read its position.</p>
    <p class="credits">Images: NASA Earth Observatory, NASA GIBS, NASA’s Scientific Visualization Studio.
      Positions: Astronomy Engine.</p>
  </section>`;

export type App = {
  deck: Deck<OrbitView>;
  /** True when the images are loaded. */
  isLoaded: () => boolean;
  finalize: () => void;
};

export type CelestialBodiesExampleProps = {
  /** A device of the caller. Without it, the example makes one. */
  device?: DeckProps['device'];
  /** Type of the device that the example makes. The default is `webgl`. */
  deviceType?: 'webgl' | 'webgpu';
  /** The start time. The default is the present time. */
  date?: Date;
  onDeckInitialized?: (deck: Deck<OrbitView>) => void;
};

/** Mounts the example and returns its cleanup function. */
export function mountCelestialBodiesExample(
  container: HTMLElement,
  props?: CelestialBodiesExampleProps
): () => void {
  const root = container.ownerDocument.createElement('div');
  container.append(root);
  const app = createApp(root, props);
  return () => {
    app.finalize();
    root.remove();
  };
}

/** Creates the example and gives access to its deck.gl instance, for tests. */
export function createApp(
  root: HTMLElement,
  {
    device,
    deviceType = 'webgl',
    date = new Date(),
    onDeckInitialized
  }: CelestialBodiesExampleProps = {}
): App {
  root.classList.add('celestial-bodies');
  root.innerHTML = TEMPLATE;
  const find = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const container = find('.view');
  const timeInput = find<HTMLInputElement>('.time input');
  const speedInput = find<HTMLSelectElement>('.speed select');
  const playButton = find<HTMLButtonElement>('.play');
  const readout = find('.readout');
  const errorText = find('.error');

  const paths = [
    {
      id: 'earth-path',
      center: 'sun',
      color: BODIES.earth.color,
      getPath: createOrbitPath({
        body: 'earth',
        center: 'sun',
        period: 365.25636,
        count: PATH_POINT_COUNT
      })
    },
    {
      id: 'moon-path',
      center: 'earth',
      color: BODIES.moon.color,
      getPath: createOrbitPath({
        body: 'moon',
        center: 'earth',
        period: 27.32166,
        count: PATH_POINT_COUNT
      })
    }
  ].map(path => ({...path, colors: getPathColors(path.color)}));

  let size = {width: container.clientWidth || 1, height: container.clientHeight || 1};
  let now = clampDate(date.getTime());
  let target: BodyId = 'earth';
  let bodies: SceneBody[];
  let pathData: {id: string; colors: Color[]; data: Float64Array[]}[];
  let camera: OrbitViewState;
  let view: OrbitView | undefined;
  let animation = 0;

  const deck = new Deck<OrbitView>({
    parent: container as HTMLDivElement,
    ...(device ? {device} : {deviceProps: {type: deviceType}}),
    views: new OrbitView({id: 'space'}),
    layers: [],
    onViewStateChange: ({viewState}) => {
      const {zoom, rotationX, rotationOrbit} = viewState as OrbitViewState;
      // The body stays in the middle, also when the pointer is not on it.
      camera = {target: [0, 0, 0], zoom, rotationX, rotationOrbit};
      draw();
    },
    onResize: ({width, height}) => {
      if (width && height) {
        // Keep the camera distance.
        camera = {...camera, zoom: camera.zoom + Math.log2(height / size.height)};
        size = {width, height};
        draw();
      }
    },
    onClick: info => {
      const {layer, lngLat} = info as CelestialBodyPickingInfo;
      if (lngLat && layer && layer.id !== 'sun') {
        readout.textContent = `${BODIES[layer.id as BodyId].name}: ${formatPosition(lngLat)}`;
      }
    },
    onError: (error, layer) => {
      errorText.hidden = false;
      errorText.textContent =
        layer && layer.id in BODIES
          ? `The image of the ${BODIES[layer.id as BodyId].name} did not load.`
          : `The browser cannot draw this scene. ${error.message}`;
      console.error(error);
    }
  });

  /** Calculates the scene for the time and the target. */
  function calculate() {
    const time = new AstroTime(new Date(now));
    bodies = getBodies({time, target});
    pathData = paths.map(({id, center, colors, getPath}) => {
      const origin = bodies.find(body => body.id === center)!.position;
      const path = getPath(time);
      for (let i = 0; i < path.length; i++) {
        path[i] += origin[i % 3];
      }
      return {id, colors, data: [path]};
    });
    if (document.activeElement !== timeInput) {
      timeInput.value = toInputValue(now);
    }
  }

  /** Draws the scene for the camera. */
  function draw() {
    const {near, far} = getClipDistances({
      viewState: camera,
      width: size.width,
      height: size.height,
      fovy: FOVY,
      bodies,
      points: pathData.map(({data}) => data[0])
    });
    if (!view || view.props.near !== near || view.props.far !== far) {
      view = new OrbitView({
        id: 'space',
        orbitAxis: 'Z',
        fovy: FOVY,
        near,
        far,
        controller: {dragPan: false}
      });
    }
    const viewState = {...camera, ...getZoomLimits(target, size.height)};
    const viewport = view.makeViewport({...size, viewState})!;
    deck.setProps({
      views: view,
      viewState,
      layers: [
        ...sortBodiesByDistance(bodies, viewport.cameraPosition).map(
          ({id, ...body}) =>
            new CelestialBodyLayer({
              id,
              ...body,
              color: BODIES[id].color,
              image: BODIES[id].image,
              pickable: true
            })
        ),
        ...pathData.map(
          ({id, colors, data}) =>
            new PathLayer<Float64Array>({
              id,
              data,
              getPath: path => path,
              positionFormat: 'XYZ',
              getColor: () => colors as unknown as Color,
              getWidth: 1.5 * PATH_WIDTH_FACTOR,
              widthUnits: 'pixels',
              billboard: true,
              jointRounded: true,
              // The default moves a path in front of the body that hides it.
              autoDepthBias: false
            })
        )
      ]
    });

    for (const {id, x, y, radius, isVisible} of getMarkers(viewport, bodies)) {
      const marker = find(`.marker[data-body=${id}]`);
      marker.hidden = !isVisible || radius > NAME_LIMIT;
      marker.classList.toggle('dot', radius < DOT_LIMIT);
      marker.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      marker.style.setProperty('--radius', `${Math.max(radius, DOT_LIMIT).toFixed(1)}px`);
    }
  }

  function setTarget(id: BodyId) {
    target = id;
    find<HTMLInputElement>(`input[value=${id}]`).checked = true;
    calculate();
    camera = getStartCamera(target, bodies, size);
    draw();
  }

  function setDate(value: number) {
    now = clampDate(value);
    calculate();
    draw();
  }

  function setPlaying(isPlaying: boolean) {
    cancelAnimationFrame(animation);
    animation = 0;
    playButton.textContent = isPlaying ? 'Pause' : 'Play';
    if (!isPlaying) {
      return;
    }
    let last = performance.now();
    const advance = (timestamp: number) => {
      animation = requestAnimationFrame(advance);
      // A hidden page gets no frames. Do not jump after it.
      const seconds = Math.min(Math.max(timestamp - last, 0) / 1000, 0.1);
      last = timestamp;
      setDate(now + seconds * Number(speedInput.value) * 1000);
      if (now === LAST_DATE) {
        setPlaying(false);
      }
    };
    animation = requestAnimationFrame(advance);
  }

  root.querySelectorAll<HTMLInputElement>('input[name=target]').forEach(input => {
    input.addEventListener('change', () => setTarget(input.value as BodyId));
  });
  root.querySelectorAll<HTMLElement>('.marker').forEach(marker => {
    marker.lastElementChild!.textContent = BODIES[marker.dataset.body as BodyId].name;
    marker.style.setProperty('--color', `rgb(${BODIES[marker.dataset.body as BodyId].color})`);
    marker.addEventListener('click', () => {
      const id = marker.dataset.body as BodyId;
      // The marker disappears when its body becomes large.
      find(`input[value=${id}]`).focus();
      setTarget(id);
    });
  });
  root.querySelectorAll<HTMLElement>('[data-event]').forEach(button => {
    button.addEventListener('click', () => {
      const event = EVENTS.find(({id}) => id === button.dataset.event)!;
      setPlaying(false);
      speedInput.value = String(SPEEDS[0].value);
      now = Date.parse(event.date);
      setTarget(event.target);
      camera = getEventCamera(event, bodies, size);
      draw();
    });
  });
  playButton.addEventListener('click', () => setPlaying(!animation));
  find('.now').addEventListener('click', () => setDate(Date.now()));
  timeInput.addEventListener('input', () => {
    const value = Date.parse(`${timeInput.value}Z`);
    // While the user types a year, the field gives a year such as 202 first.
    if (value >= FIRST_DATE && value <= LAST_DATE) {
      setPlaying(false);
      setDate(value);
    }
  });
  timeInput.addEventListener('blur', () => {
    timeInput.value = toInputValue(now);
  });

  onDeckInitialized?.(deck);
  setTarget(target);

  return {
    deck,
    isLoaded: () => deck.props.layers.every(layer => (layer as CelestialBodyLayer).isLoaded),
    finalize: () => {
      cancelAnimationFrame(animation);
      deck.finalize();
      root.replaceChildren();
      root.classList.remove('celestial-bodies');
    }
  };
}

const clampDate = (value: number) => Math.min(Math.max(value, FIRST_DATE), LAST_DATE);

function toInputValue(date: number): string {
  return new Date(date).toISOString().slice(0, 16);
}

/** The path becomes darker with its age. Transparent segments show dots where they overlap. */
function getPathColors(color: readonly number[]): Color[] {
  return Array.from({length: PATH_POINT_COUNT + NEAR_POINT_COUNT + 1}, (_, i) => {
    const brightness = 0.12 + 0.68 * Math.min(i / PATH_POINT_COUNT, 1);
    return color.map(value => Math.round(value * brightness)) as [number, number, number];
  });
}

function formatPosition([longitude, latitude]: readonly number[]): string {
  const latitudeText = `${Math.abs(latitude).toFixed(1)}° ${latitude < 0 ? 'S' : 'N'}`;
  return `${latitudeText}, ${Math.abs(longitude).toFixed(1)}° ${longitude < 0 ? 'W' : 'E'}`;
}
