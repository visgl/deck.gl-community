// deck.gl
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {
  _compareProps,
  _LayersPass,
  type Effect,
  type EffectContext,
  type Layer,
  type PreRenderOptions,
  type ProjectProps,
  type Viewport
} from '@deck.gl/core';
import type {RenderPipelineParameters} from '@luma.gl/core';
import {
  ShadowMapRenderer,
  type ShadowRenderView,
  type ShadowShaderProps
} from '@luma.gl/engine/lighting';
import {Matrix4} from '@math.gl/core/matrix';
import {
  getLayerFrameProps,
  getObserverCone,
  getObserverLight,
  getViewshedFrame,
  isFaceInCone,
  type ViewshedFrame,
  type ViewshedObserver
} from './viewshed-frame';
import {MAX_VIEWSHED_OBSERVERS, viewshedPlugin} from './viewshed-shader-module';

export type {ViewshedObserver} from './viewshed-frame';

type Color = [number, number, number, number];

/** Settings of the {@link ViewshedEffect}. */
export type ViewshedEffectProps = {
  /** One to four viewpoints. */
  observers: readonly ViewshedObserver[];
  /** Default distance in meters beyond which observers do not see. Default 500. */
  range?: number;
  /** Distance in meters around each observer that is not tested. Default 1. */
  nearPlane?: number;
  /** Tint where one observer sees the surface, normalized RGBA. Alpha is the tint strength. */
  visibleColor?: Color;
  /** Tint where no observer sees the surface, normalized RGBA. */
  hiddenColor?: Color;
  /**
   * Tint by the number of observers that see the surface: index 0 for none, index `n` for `n`
   * observers. Overrides `visibleColor` and `hiddenColor`. Missing entries repeat the last one.
   */
  countColors?: readonly Color[];
  /** Size in pixels of each of the six depth map faces of each observer. Default 1024. */
  mapSize?: number;
  /** Offset in meters of each receiver along its normal before the test. Default 0.5. */
  normalBias?: number;
  /**
   * Keep the depth maps until the observers, these props or the casting layers change.
   * Default true. Set false if casting layers change in ways that props do not show, for
   * example geometry in pixel units, which changes with zoom.
   */
  cacheMaps?: boolean;
  /** Change this value to draw the depth maps again in the next frame. */
  updateTrigger?: unknown;
};

/** Counters for tests and benchmarks. */
export type ViewshedStats = {
  /** Frames that drew the depth maps. */
  mapRenders: number;
  /** Frames that used the depth maps of an earlier frame. */
  cacheHits: number;
  /** Cube faces drawn, summed over all frames. */
  facesDrawn: number;
  /** Cube faces left empty because they are outside every view cone. */
  facesSkipped: number;
};

const DEFAULT_HIDDEN: Color = [0.9, 0.1, 0.1, 0.45];
const DEFAULT_VISIBLE: Color = [0.1, 0.9, 0.3, 0.55];
/** Tints for 0 to 4 observers when there is more than one observer. */
const DEFAULT_COUNT_COLORS: Color[] = [
  DEFAULT_HIDDEN,
  [0.95, 0.75, 0.1, 0.5],
  [0.1, 0.9, 0.3, 0.55],
  [0.1, 0.75, 0.95, 0.55],
  [0.35, 0.3, 1, 0.6]
];

/** Any valid camera. Point lights do not use it, but the renderer validates it. */
const UNUSED_CAMERA = {
  viewMatrix: new Matrix4(),
  projectionMatrix: new Matrix4(),
  near: 0.1,
  far: 1
};

/** Key of the prop types that deck.gl adds to layer props. Accessors compare equal through them. */
const PROP_TYPES = Symbol.for('propTypes');
/** Key of the default values of the asynchronous props, such as `data` and `mesh`. */
const ASYNC_DEFAULTS = Symbol.for('asyncPropDefaults');

type MapState = {
  shadow: ShadowShaderProps;
  frame: ViewshedFrame;
  cones: [number, number, number, number][];
  key: string;
};

/**
 * Tints every layer by what one to four observers can see. For each observer a six-face depth
 * map is drawn (a shadow-casting point light), and surfaces that the "light" reaches are visible.
 * With several observers, the tint shows how many observers see the surface.
 * Layers with `shadowEnabled: false` do not block the view. Layers with
 * `viewshedEnabled: false` keep their colors.
 * @experimental Do not combine with `ShadowMapEffect` or `LightingEffect` shadows.
 */
export class ViewshedEffect implements Effect {
  readonly id = 'viewshed';
  /** Picking passes then draw without the tint, and do not use the uniforms of the last frame. */
  readonly useInPicking = true;
  readonly stats: ViewshedStats = {mapRenders: 0, cacheHits: 0, facesDrawn: 0, facesSkipped: 0};
  private renderer?: ShadowMapRenderer;
  /** Owns the 1-pixel maps of `emptyShadowProps`, which layers bind when there is no viewshed. */
  private emptyRenderer?: ShadowMapRenderer;
  private emptyShadowProps?: ShadowShaderProps;
  private casterPass?: ViewshedCasterPass;
  private sceneTracker = new CasterSceneTracker();
  /** Maps of the last frame that drew them. */
  private maps?: MapState;
  /** Maps to bind in the current frame, if any. */
  private current?: MapState;

  constructor(public props: ViewshedEffectProps) {}

  setup({device, deck}: EffectContext): void {
    this.renderer = new ShadowMapRenderer(device, getRendererProps(this.props));
    this.emptyRenderer = new ShadowMapRenderer(device, {
      directionalLightCapacity: 0,
      directionalMapSize: 1,
      spotLightCapacity: 0,
      spotMapSize: 1,
      pointLightCapacity: 0,
      pointMapSize: 1
    });
    this.emptyShadowProps = this.emptyRenderer.render({
      camera: UNUSED_CAMERA,
      drawShadowCasters: () => {}
    });
    this.casterPass = new ViewshedCasterPass(device);
    deck._addDefaultShaderPlugin(viewshedPlugin);
  }

  setProps(props: ViewshedEffectProps): void {
    // preRender gives the props to the renderer. A new map size destroys the present maps, so
    // that must not occur before the next maps are drawn.
    this.props = props;
  }

  preRender(options: PreRenderOptions): void {
    this.current = undefined;
    const viewport = options.viewports[0];
    const observers = this.props.observers.slice(0, MAX_VIEWSHED_OBSERVERS);
    if (
      options.isPicking ||
      !this.renderer ||
      !viewport ||
      options.viewports.length !== 1 ||
      observers.length === 0
    ) {
      return;
    }
    const frame = getViewshedFrame(viewport, observers[0].position);
    const defaults = {
      range: this.props.range ?? 500,
      nearPlane: this.props.nearPlane ?? 1,
      normalBias: this.props.normalBias ?? 0.5
    };
    const lights = observers.map(observer => getObserverLight(viewport, frame, observer, defaults));
    const cones = observers.map(observer => getObserverCone(viewport, observer));
    const key = getMapKey(frame, lights, cones, this.props, viewport);
    const casterPass = this.casterPass!;
    const casters = casterPass.getCasters(viewport, options);
    const sceneChanged = this.sceneTracker.update(casters);

    if (this.props.cacheMaps !== false && !sceneChanged && this.maps?.key === key) {
      this.stats.cacheHits++;
      this.current = this.maps;
      return;
    }

    const {device} = this.renderer;
    this.renderer.setProps(getRendererProps(this.props));
    const shadow = this.renderer.render({
      camera: UNUSED_CAMERA,
      pointLights: lights,
      drawShadowCasters: (view: ShadowRenderView) => {
        // Faces outside every view cone stay cleared: nothing there is tested.
        if (view.pointFace && !isFaceInCone(view.pointFace, cones[view.lightIndex])) {
          this.stats.facesSkipped++;
          return;
        }
        this.stats.facesDrawn++;
        casterPass.drawInFrame(view, viewport, options, this.emptyShadowProps!, frame);
        // Each face updates the same layer uniform buffers, so submit before the next face.
        view.renderPass.end();
        device.submit();
      }
    });
    casterPass.resetCasterState(casters, this.emptyShadowProps!);
    this.stats.mapRenders++;
    // A viewshed has hard edges (source radius 0): every soft-shadow sample reads the same
    // texel. One blocker sample and one filter sample give the same answer at a lower cost.
    this.maps = {
      shadow: {...shadow, blockerSampleCount: 1, filterSampleCount: 1},
      frame,
      cones,
      key
    };
    this.current = this.maps;
  }

  getShaderModuleProps(
    layer: Layer,
    otherShaderModuleProps: Record<string, unknown>,
    pass = 'screen'
  ) {
    const maps = pass === 'screen' && isReceiver(layer) ? this.current : undefined;
    const project = otherShaderModuleProps.project as ProjectProps | undefined;
    const frameProps =
      maps && project?.viewport
        ? getLayerFrameProps(project, maps.frame)
        : {
            commonOrigin: [0, 0, 0],
            unitsPerMeter: 1,
            originOffset: [0, 0, 0],
            originLngLat: [0, 0, 0]
          };
    return {
      shadow: maps?.shadow ?? this.emptyShadowProps,
      viewshed: {
        caster: 0,
        ...frameProps,
        enabled: maps ? 1 : 0,
        countColors: getCountColors(this.props),
        cones: padCones(maps?.cones ?? [])
      }
    };
  }

  cleanup({deck}: EffectContext): void {
    this.renderer?.destroy();
    this.renderer = undefined;
    this.emptyRenderer?.destroy();
    this.emptyRenderer = undefined;
    this.emptyShadowProps = undefined;
    this.casterPass = undefined;
    this.maps = undefined;
    this.current = undefined;
    this.sceneTracker = new CasterSceneTracker();
    deck._removeDefaultShaderPlugin(viewshedPlugin);
  }
}

/**
 * Draws casters into one cube face, in the frame of the observers. Each layer gets its own frame
 * offset (see {@link getLayerFrameProps}), so the pass sets it per layer, not for the pass.
 */
class ViewshedCasterPass extends _LayersPass {
  private frame?: ViewshedFrame;
  /** Raster state that the renderer asks for in the current view, such as depth bias. */
  private rasterParameters: Readonly<RenderPipelineParameters> = {};

  /** Returns the layers that `drawInFrame` draws, after the layer filters of the application. */
  getCasters(viewport: Viewport, options: PreRenderOptions): Layer[] {
    const params = this._getDrawLayerParams(viewport, {...options, pass: 'shadow'}, true);
    return options.layers.filter((layer, i) => !layer.isComposite && params[i].shouldDrawLayer);
  }

  drawInFrame(
    view: ShadowRenderView,
    viewport: Viewport,
    options: PreRenderOptions,
    emptyShadow: ShadowShaderProps,
    frame: ViewshedFrame
  ): void {
    this.frame = frame;
    this.rasterParameters = view.rasterParameters;
    this._drawIntoPass(view.renderPass, viewport, {
      ...options,
      pass: 'shadow',
      framebuffer: view.framebuffer,
      effects: undefined,
      shaderModuleProps: {
        // A depth attachment cannot be bound for sampling in the same pass.
        shadow: emptyShadow,
        viewshed: {caster: 1, matrix: view.viewProjectionMatrix}
      }
    });
  }

  /**
   * Turns the caster flag off on the layers that were drawn. Module props persist on a layer's
   * models, and passes that do not include the effect would otherwise draw those layers from the
   * observer.
   */
  resetCasterState(casters: readonly Layer[], emptyShadow: ShadowShaderProps): void {
    for (const layer of casters) {
      layer.setShaderModuleProps({shadow: emptyShadow, viewshed: {caster: 0}});
    }
  }

  shouldDrawLayer(layer: Layer): boolean {
    return isCaster(layer);
  }

  protected getLayerParameters(layer: Layer): RenderPipelineParameters {
    return {...layer.props.parameters, ...this.rasterParameters, blend: false, cullMode: 'none'};
  }

  protected getShaderModuleProps(
    _layer: Layer,
    _effects: unknown,
    otherShaderModuleProps: Record<string, unknown>
  ) {
    const projectProps = otherShaderModuleProps.project as ProjectProps;
    return {viewshed: getLayerFrameProps(projectProps, this.frame!)};
  }
}

type CasterEntry = {
  props: Layer['props'];
  /** Values of the asynchronous props, which can change without new props. */
  asyncProps: Record<string, unknown>;
  /** True while the layer loads or animates. The maps are then drawn again in the next frame. */
  unsettled: boolean;
};

/**
 * Finds out if the casting layers changed since the last frame. It compares props the way the
 * layer manager does, so layers that the application creates again with the same props do not
 * count as changed.
 */
export class CasterSceneTracker {
  private layers = new Map<string, CasterEntry>();

  /** Records the casting layers of this frame. Returns true if they differ from the last frame. */
  update(layers: readonly Layer[]): boolean {
    const next = new Map<string, CasterEntry>();
    let changed = false;
    for (const layer of layers) {
      if (!isCaster(layer)) continue;
      const entry: CasterEntry = {
        props: layer.props,
        asyncProps: getAsyncProps(layer.props),
        unsettled: isUnsettled(layer)
      };
      next.set(layer.id, entry);
      const last = this.layers.get(layer.id);
      if (!last) {
        changed = true;
      } else if (!changed) {
        changed = hasCasterChanged(entry, last);
      }
    }
    changed ||= next.size !== this.layers.size;
    this.layers = next;
    return changed;
  }
}

function isCaster(layer: Layer): boolean {
  const {props} = layer;
  return (
    !layer.isComposite &&
    props.visible &&
    (props as {shadowEnabled?: boolean}).shadowEnabled !== false &&
    props.operation.includes('draw')
  );
}

/**
 * Layers with `viewshedEnabled: false` keep their own colors, for example markers. Composite layers
 * do not pass this prop to their sublayers, so the parents are read too.
 */
function isReceiver(layer: Layer): boolean {
  for (let current: Layer | null = layer; current; current = current.parent) {
    if ((current.props as {viewshedEnabled?: boolean}).viewshedEnabled === false) return false;
  }
  return true;
}

function hasCasterChanged({props, asyncProps, unsettled}: CasterEntry, last: CasterEntry): boolean {
  // Draw while a layer loads or animates, and once more for its final state.
  if (unsettled || last.unsettled) return true;
  // After an update, the old props give the new values of the asynchronous props. So compare the
  // values that were read in the last frame.
  if (Object.keys(asyncProps).some(name => asyncProps[name] !== last.asyncProps[name])) return true;
  if (props === last.props) return false;
  return Boolean(
    _compareProps({
      newProps: props,
      oldProps: last.props,
      propTypes: (props as unknown as Record<symbol, object>)[PROP_TYPES],
      ignoreProps: {data: null, updateTriggers: null, extensions: null, transitions: null}
    }) ||
      haveUpdateTriggersChanged(props.updateTriggers, last.props.updateTriggers) ||
      haveExtensionsChanged(props.extensions, last.props.extensions)
  );
}

function isUnsettled(layer: Layer): boolean {
  return Boolean(
    layer.hasUniformTransition() ||
      hasAttributeTransition(layer) ||
      layer.internalState?.isAsyncPropLoading()
  );
}

function getAsyncProps(props: Layer['props']): Record<string, unknown> {
  const names = Object.keys((props as unknown as Record<symbol, object>)[ASYNC_DEFAULTS]);
  return Object.fromEntries(names.map(name => [name, props[name as keyof typeof props]]));
}

/** Reads the new trigger names only, as deck.gl does: a removed name does not update the layer. */
function haveUpdateTriggersChanged(
  triggers: Layer['props']['updateTriggers'],
  last: Layer['props']['updateTriggers']
): boolean {
  return Object.keys(triggers).some(name =>
    _compareProps({newProps: triggers[name] ?? {}, oldProps: last[name] ?? {}})
  );
}

function haveExtensionsChanged(
  extensions: Layer['props']['extensions'],
  last: Layer['props']['extensions']
): boolean {
  if (extensions === last) return false;
  return (
    extensions.length !== last.length ||
    extensions.some((extension, i) => !extension.equals(last[i]))
  );
}

/** `getAttributes` returns the animated attribute instead of the source while a transition runs. */
function hasAttributeTransition(layer: Layer): boolean {
  const attributeManager = layer.getAttributeManager();
  if (!attributeManager) return false;
  const current = attributeManager.getAttributes();
  return Object.keys(current).some(name => current[name] !== attributeManager.attributes[name]);
}

function getRendererProps(props: ViewshedEffectProps) {
  return {
    quality: 'low' as const,
    directionalLightCapacity: 0,
    directionalMapSize: 1,
    spotLightCapacity: 0,
    spotMapSize: 1,
    pointLightCapacity: Math.max(1, Math.min(props.observers.length || 1, MAX_VIEWSHED_OBSERVERS)),
    pointMapSize: props.mapSize ?? 1024
  };
}

/** Returns a value that changes when the maps must be drawn again. */
function getMapKey(
  frame: ViewshedFrame,
  lights: unknown[],
  cones: unknown[],
  props: ViewshedEffectProps,
  viewport: Viewport
): string {
  // Heights in common space scale with the viewport center, not with the frame origin.
  const heightScale = viewport.getDistanceScales().unitsPerMeter[2] / frame.unitsPerMeter;
  // Round to 1 cm and 1e-6: tiny changes from the viewport scale must not clear the cache.
  const round = (_key: string, value: unknown) =>
    typeof value === 'number' ? Math.round(value * 1e6) / 1e6 : value;
  const roundedLights = lights.map(light => ({
    ...(light as {position: number[]}),
    position: (light as {position: number[]}).position.map(value => Math.round(value * 100))
  }));
  return JSON.stringify(
    [
      frame.commonOrigin,
      frame.unitsPerMeter,
      roundedLights,
      cones,
      props.mapSize ?? 1024,
      Math.round(heightScale * 1000),
      viewport.projectionMode,
      props.updateTrigger ?? null
    ],
    round
  );
}

/** Returns the tint for 0 to 4 observers that see a surface. */
export function getCountColors(props: ViewshedEffectProps): Color[] {
  const colors: readonly Color[] = props.countColors?.length
    ? props.countColors
    : props.observers.length > 1
      ? DEFAULT_COUNT_COLORS
      : [props.hiddenColor ?? DEFAULT_HIDDEN, props.visibleColor ?? DEFAULT_VISIBLE];
  return Array.from(
    {length: MAX_VIEWSHED_OBSERVERS + 1},
    (_, i) => colors[Math.min(i, colors.length - 1)]
  );
}

function padCones(cones: [number, number, number, number][]): [number, number, number, number][] {
  return Array.from(
    {length: MAX_VIEWSHED_OBSERVERS},
    (_, i) => cones[i] ?? ([0, 0, 1, -2] as [number, number, number, number])
  );
}
