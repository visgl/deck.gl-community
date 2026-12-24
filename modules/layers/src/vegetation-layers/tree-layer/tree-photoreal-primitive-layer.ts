// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {
  GlobeViewport,
  Layer,
  type Accessor,
  type DefaultProps,
  type LayerExtension,
  type LayerProps,
  type UpdateParameters
} from '@deck.gl/core';
import {Buffer, type Device, type Texture} from '@luma.gl/core';
import {GPUGeometry, Model} from '@luma.gl/engine';
import type {PhongMaterialProps, ShaderModule, ShaderPlugin} from '@luma.gl/shaders';
import {INSTANCE_COLOR_PLUGIN} from '../../extensions/selection-pulse-extension/selection-pulse-shaders';
import type {TreeType} from './tree-layer';
import {
  getTreeDeckShadowWgsl,
  getTreeShadowWgsl,
  getTreeViewshedWgsl,
  treeUnshadowedWgsl
} from './tree-photoreal-shadow-wgsl';
import {
  isMatureLeafRejected,
  TREE_TEMPLATE_TEXTURE_WIDTH,
  type TreeGrowthModel
} from './tree-photoreal-layout';
import {TREE_WIND_STRONG_FROM} from './tree-wind';
import {
  getTreeLeafPaleness,
  TREE_BARK_STYLES,
  type TreePhotorealUniforms
} from './tree-photoreal-shaders';
import {isShadowCasterPass} from '../../utils/shadow-pass';

/** GPU resources of one template, shared by all sub-layers and layers that use it on a device. */
export type TreeTemplateResources = {
  /** Interleaved `center`, `previous`, `radial`, `bark` and `shade`. */
  woodVertices: Buffer;
  woodIndices: Buffer;
  /** `TREE_LEAF_STRIDE` floats per leaf. */
  leaves: Texture;
  matureLeafIndices?: Map<string, MatureTreeLeafIndices | null>;
  /** `TREE_CROP_ANCHOR_STRIDE` floats per anchor. */
  cropAnchors: Texture;
  /** `TREE_LIMB_STRIDE` floats per limb. */
  limbs: Texture;
};

type TemplateEntry = TreeTemplateResources & {references: number};

const TEMPLATES = new WeakMap<Device, Map<TreeGrowthModel, TemplateEntry>>();

/** Lays records out in the shared width of the template textures. */
export function createTreeTemplateTexture(
  device: Device,
  id: string,
  records: Float32Array,
  format: 'r32float' | 'rgba32float' = 'rgba32float'
): Texture {
  const components = format === 'r32float' ? 1 : 4;
  const rowLength = TREE_TEMPLATE_TEXTURE_WIDTH * components;
  const height = Math.max(1, Math.ceil(records.length / rowLength));
  const data = new Float32Array(rowLength * height);
  data.set(records);
  return device.createTexture({
    id,
    format,
    width: TREE_TEMPLATE_TEXTURE_WIDTH,
    height,
    data,
    mipLevels: 1,
    sampler: {minFilter: 'nearest', magFilter: 'nearest', mipmapFilter: 'none'}
  });
}

/** Geometry with buffers owned by a shared resource cache. */
export class SharedTreeGeometry extends GPUGeometry {
  destroy(): void {}
}

/** Interleaves the wood arrays, one vec4 each per vertex. */
function createWoodVertexData(model: TreeGrowthModel): Float32Array {
  const {vertexCount, center, previous, radial, bark, shade} = model.wood;
  const data = new Float32Array(vertexCount * 20);
  for (let vertex = 0; vertex < vertexCount; vertex++) {
    const out = vertex * 20;
    const from = vertex * 4;
    for (let i = 0; i < 4; i++) {
      data[out + i] = center[from + i];
      data[out + 4 + i] = previous[from + i];
      data[out + 8 + i] = radial[from + i];
      data[out + 12 + i] = bark[from + i];
      data[out + 16 + i] = shade[from + i];
    }
  }
  return data;
}

/** A counted lease on a template's buffers and textures. Pair with `releaseTreeTemplateResources`. */
export function acquireTreeTemplateResources(
  device: Device,
  model: TreeGrowthModel
): TreeTemplateResources {
  let cache = TEMPLATES.get(device);
  if (!cache) {
    cache = new Map();
    TEMPLATES.set(device, cache);
  }
  let entry = cache.get(model);
  if (!entry) {
    entry = {
      references: 0,
      woodVertices: device.createBuffer({
        id: `tree-wood-${model.key}`,
        usage: Buffer.VERTEX,
        data: createWoodVertexData(model)
      }),
      woodIndices: device.createBuffer({
        id: `tree-wood-indices-${model.key}`,
        usage: Buffer.INDEX,
        data: model.wood.indices
      }),
      leaves: createTreeTemplateTexture(device, `tree-leaves-${model.key}`, model.leaves),
      cropAnchors: createTreeTemplateTexture(
        device,
        `tree-crop-anchors-${model.key}`,
        model.cropAnchors
      ),
      limbs: createTreeTemplateTexture(device, `tree-limbs-${model.key}`, model.limbs)
    };
    cache.set(model, entry);
  }
  entry.references++;
  return entry;
}

export function releaseTreeTemplateResources(device: Device, model: TreeGrowthModel): void {
  const cache = TEMPLATES.get(device);
  const entry = cache?.get(model);
  if (!cache || !entry || --entry.references > 0) return;
  cache.delete(model);
  entry.woodVertices.destroy();
  entry.woodIndices.destroy();
  entry.leaves.destroy();
  for (const indices of entry.matureLeafIndices?.values() ?? []) indices?.buffer.destroy();
  entry.cropAnchors.destroy();
  entry.limbs.destroy();
}

export type MatureTreeLeafIndices = {buffer: Buffer; indexCounts: Uint32Array};

/** Compact the leaves rejected at growth 1 while retaining their original vertex IDs. */
export function getMatureTreeLeafIndices(
  device: Device,
  resources: TreeTemplateResources,
  template: TreeGrowthModel,
  layout: {key: string; corners: number; pattern: readonly number[]},
  leaves: number
): MatureTreeLeafIndices | null {
  const {key, corners, pattern} = layout;
  resources.matureLeafIndices ??= new Map();
  const cache = resources.matureLeafIndices;
  const cacheKey = `${key}-${leaves}`;
  const existing = cache.get(cacheKey);
  if (existing !== undefined) return existing;

  const indexCounts = new Uint32Array(leaves + 1);
  for (let leaf = 0; leaf < leaves; leaf++) {
    const inactive = isMatureLeafRejected(template.leaves, leaf);
    indexCounts[leaf + 1] = indexCounts[leaf] + (inactive ? 0 : pattern.length);
  }
  const count = indexCounts[leaves];
  if (count === 0 || count === leaves * pattern.length) {
    cache.set(cacheKey, null);
    return null;
  }

  const indices = new Uint32Array(count);
  for (let leaf = 0; leaf < leaves; leaf++) {
    const start = indexCounts[leaf];
    if (start === indexCounts[leaf + 1]) continue;
    for (let i = 0; i < pattern.length; i++) indices[start + i] = leaf * corners + pattern[i];
  }
  const result = {
    buffer: device.createBuffer({
      id: `tree-mature-leaf-indices-${template.key}-${cacheKey}`,
      usage: Buffer.INDEX,
      data: indices
    }),
    indexCounts
  };
  cache.set(cacheKey, result);
  return result;
}

type LeafIndexEntry = {
  buffer: Buffer;
  /** Leaves the buffer holds. */
  capacity: number;
  /** Smaller buffers some model may still have bound. */
  retired: Buffer[];
  references: number;
};

const LEAF_INDICES = new WeakMap<Device, Map<string, LeafIndexEntry>>();

/**
 * A counted lease on the index buffer of a blade pattern. Every template shares it: indices only say
 * which corner of which leaf comes next, so any leaf count is a prefix of a larger buffer. A buffer
 * that turns out too small for a later template stays alive until its users are gone.
 */
export function acquireTreeLeafIndices(
  device: Device,
  key: string,
  corners: number,
  pattern: readonly number[],
  leaves: number
): Buffer {
  let cache = LEAF_INDICES.get(device);
  if (!cache) {
    cache = new Map();
    LEAF_INDICES.set(device, cache);
  }
  let entry = cache.get(key);
  if (!entry || entry.capacity < leaves) {
    const indices = new Uint32Array(pattern.length * leaves);
    for (let leaf = 0; leaf < leaves; leaf++) {
      const start = leaf * pattern.length;
      const first = leaf * corners;
      for (let i = 0; i < pattern.length; i++) indices[start + i] = first + pattern[i];
    }
    const buffer = device.createBuffer({
      id: `tree-leaf-indices-${key}`,
      usage: Buffer.INDEX,
      data: indices
    });
    entry = {
      buffer,
      capacity: leaves,
      retired: entry ? [...entry.retired, entry.buffer] : [],
      references: entry ? entry.references : 0
    };
    cache.set(key, entry);
  }
  entry.references++;
  return entry.buffer;
}

export function releaseTreeLeafIndices(device: Device, key: string): void {
  const cache = LEAF_INDICES.get(device);
  const entry = cache?.get(key);
  if (!cache || !entry || --entry.references > 0) return;
  cache.delete(key);
  entry.buffer.destroy();
  for (const buffer of entry.retired) buffer.destroy();
}

const TREE_SHADOW_UNIFORM_BLOCK = /* glsl */ `
layout(std140) uniform shadowUniforms {
  bool drawShadowMap;
  bool useShadowMap;
  vec4 color;
  highp int lightId;
  float lightCount;
  mat4 viewProjectionMatrix0;
  mat4 viewProjectionMatrix1;
  vec4 projectCenter0;
  vec4 projectCenter1;
} shadow;
`;

const TREE_SHADOW_MODULE_VS = /* glsl */ `${TREE_SHADOW_UNIFORM_BLOCK}
vec4 shadow_setVertexPosition(vec4 position_commonspace) {
  if (!shadow.drawShadowMap) return gl_Position;
  return shadow.lightId == 0
    ? project_common_position_to_clipspace(position_commonspace, shadow.viewProjectionMatrix0, shadow.projectCenter0)
    : project_common_position_to_clipspace(position_commonspace, shadow.viewProjectionMatrix1, shadow.projectCenter1);
}
`;

const TREE_SHADOW_MODULE_FS = /* glsl */ `${TREE_SHADOW_UNIFORM_BLOCK}
vec4 shadow_filterShadowColor(vec4 color) {
  if (!shadow.drawShadowMap) return color;
  const vec4 bitPackShift = vec4(1.0, 255.0, 65025.0, 16581375.0);
  const vec4 bitMask = vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
  vec4 rgbaDepth = fract(gl_FragCoord.z * bitPackShift);
  return rgbaDepth - rgbaDepth.gbaa * bitMask;
}
`;

const TREE_SHADOW_MODULES = new WeakMap<object, unknown>();

/**
 * deck.gl's shadow module with what the photoreal layers do not use taken out, as they read the maps
 * through samplers of their own. Its vertex stage copies both matrices into an array for every vertex and
 * has two more varyings, which together cost as much as the rest of a far leaf's vertex stage. The uniforms
 * and what it injects are the same, and so is the depth it packs in a shadow pass.
 */
function getTreeShadowModule<ModuleT extends {name: string}>(module: ModuleT): ModuleT {
  if (module.name !== 'shadow') return module;
  let slim = TREE_SHADOW_MODULES.get(module) as ModuleT | undefined;
  if (!slim) {
    const {getUniforms} = module as unknown as {
      getUniforms: (...args: unknown[]) => Record<string, unknown>;
    };
    slim = {
      ...module,
      vs: TREE_SHADOW_MODULE_VS,
      fs: TREE_SHADOW_MODULE_FS,
      getUniforms: (...args: unknown[]) => {
        const {
          shadow_uShadowMap0: _map0,
          shadow_uShadowMap1: _map1,
          ...uniforms
        } = getUniforms(...args);
        return uniforms;
      }
    };
    TREE_SHADOW_MODULES.set(module, slim);
  }
  return slim;
}

// Picking omits LightingEffect, but the effect's shadow shader remains a deck default module. Keep its
// fallback samplers from a draw pass so the pick pass can bind the module.
const PICKING_SHADOW_BINDINGS = new WeakMap<object, Record<string, any>>();

function withPickingShadowBindings(owner: object, props: Record<string, any>) {
  if (props.shadow?.dummyShadowMap) PICKING_SHADOW_BINDINGS.set(owner, props.shadow);
  const previous = PICKING_SHADOW_BINDINGS.get(owner);
  return props.picking?.isActive && previous
    ? {
        ...props,
        shadow: {...previous, project: props.project, shadowEnabled: false, drawToShadowMap: false}
      }
    : props;
}

/** What `TreeLayer` gives each photoreal primitive layer. */
export type TreePhotorealLayerProps<DataT = unknown> = LayerProps & {
  data: DataT[];
  /** The template all rows of this layer use. */
  template: TreeGrowthModel;
  /** Its species, which chooses the bark. */
  species: TreeType;
  /** Level of detail of this layer, 0-3. */
  lod: number;
  /** RGBA32F state rows, read with `texelFetch`. */
  stateTexture: Texture | null;
  /** @internal CPU copy of state rows for conservative geometry submission bounds. */
  _stateData?: Float32Array | null;
  /** @internal Revision of the parent data seen by extension accessors. */
  _sourceDataRevision?: number;
  /** Row of a tree in `stateTexture`. */
  getTreeRow?: Accessor<DataT, number>;
  windStrength?: number;
  /** Unit vector the wind blows along, or null for isotropic sway. */
  windDirection?: readonly [number, number] | null;
  windTime?: number | (() => number) | null;
  /** Layer position gust phases are measured from. */
  windOrigin?: readonly [number, number];
  /** Metres per layer unit along x and y. */
  windUnits?: readonly [number, number];
  /** Standard Phong material. */
  material?: PhongMaterialProps;
  shadowEnabled?: boolean;
  /** Keep a dedicated caster draw independent of the color and picking batches. */
  _shadowPass?: 'only' | 'skip' | null;
};

const defaultProps: DefaultProps<TreePhotorealLayerProps> = {
  template: {type: 'object', value: null, compare: false, ignore: true},
  species: 'citrus',
  lod: 0,
  stateTexture: {type: 'object', value: null, compare: false, ignore: true},
  _stateData: {type: 'object', value: null, compare: false, ignore: true, optional: true},
  _sourceDataRevision: 0,
  getTreeRow: {type: 'accessor', value: (row: any) => row.stateRow},
  windStrength: 0,
  windDirection: {type: 'array', value: null, optional: true, compare: true},
  windTime: null,
  windOrigin: {type: 'array', value: [0, 0], compare: true},
  windUnits: {type: 'array', value: [1, 1], compare: true},
  material: {type: 'object', value: null, compare: 2, optional: true},
  shadowEnabled: true,
  _shadowPass: null
};

/**
 * Shared base of the wood, leaf and crop layers: the state texture, template leases, the `instanceTreeRow`
 * attribute, the `treePhotoreal` uniforms, and the shadow module's handling. A subclass supplies
 * `createModel` and `prepareDraw`, and the state row of each tree stays the only per-tree data.
 *
 * Picking returns the source row: `gl_InstanceID` indexes this layer's `data`, and the composite parent
 * unwraps it.
 */
export abstract class TreePhotorealPrimitiveLayer<DataT = unknown> extends Layer<
  Required<TreePhotorealLayerProps<DataT>>
> {
  static layerName = 'TreePhotorealPrimitiveLayer';
  static instanceColorFilters = true;
  static defaultProps = defaultProps;

  declare state: {
    model?: Model;
    resources?: TreeTemplateResources;
    resourcesOf?: TreeGrowthModel;
    /** The shadow color's alpha: how much of direct light a shadow takes. 0 with no shadow to read. */
    shadowStrength: number;
    shadowHistoryWeight: number;
    /** Shadow maps to read in the next draw pass. */
    shadowMaps: Texture[];
    dummyShadowMap?: Texture;
    /** The model was compiled with the shadow module, so it has the samplers to bind. */
    modelReadsShadows: boolean;
  };

  initializeState(): void {
    this.state.shadowStrength = 0;
    this.state.shadowHistoryWeight = 0;
    this.state.shadowMaps = [];
    this.state.modelReadsShadows = false;
    this.getAttributeManager()!.addInstanced({
      instanceTreeRow: {size: 1, accessor: 'getTreeRow'}
    });
  }

  updateState(params: UpdateParameters<this>): void {
    super.updateState(params);
    const {props, oldProps, changeFlags} = params;
    if (props._sourceDataRevision !== oldProps._sourceDataRevision) {
      // Source objects can change inside retained rows and binary instance lists. Only extension
      // accessors need to read those objects again. Keep the geometry attributes resident.
      const attributes = this.getAttributeManager()!;
      for (const extension of props.extensions) {
        const {defaultProps: definitions} = extension.constructor as typeof LayerExtension;
        for (const [accessor, definition] of Object.entries(definitions)) {
          if (
            definition &&
            typeof definition === 'object' &&
            'type' in definition &&
            definition.type === 'accessor' &&
            typeof props[accessor] === 'function'
          ) {
            attributes.invalidate(accessor);
          }
        }
      }
    }
    const templateChanged = props.template !== oldProps.template;
    if (templateChanged || changeFlags.extensionsChanged || !this.state.model) {
      this.state.model?.destroy();
      this.onModelReleased();
      this.state.model = undefined;
      if (this.state.resourcesOf && this.state.resourcesOf !== this.props.template) {
        releaseTreeTemplateResources(this.context.device, this.state.resourcesOf);
        this.state.resources = undefined;
        this.state.resourcesOf = undefined;
      }
      if (!this.state.resources) {
        this.state.resources = acquireTreeTemplateResources(
          this.context.device,
          this.props.template
        );
        this.state.resourcesOf = this.props.template;
      }
      this.state.model = this.createModel(this.state.resources);
      this.state.modelReadsShadows =
        this.context.device.type === 'webgpu'
          ? this.state.model.pipeline.shaderLayout.bindings.some(
              binding => binding.name === 'treeShadowMap0'
            )
          : this.readsShadowMaps();
      this.getAttributeManager()!.invalidateAll();
    }
  }

  finalizeState(context: Parameters<Layer['finalizeState']>[0]): void {
    this.onModelReleased();
    super.finalizeState(context);
    if (this.state.resourcesOf) {
      releaseTreeTemplateResources(this.context.device, this.state.resourcesOf);
      this.state.resources = undefined;
      this.state.resourcesOf = undefined;
    }
  }

  getShaders(shaders: unknown): any {
    const merged = super.getShaders(shaders) as {modules: ShaderModule[]; plugins: ShaderPlugin[]};
    if (this.context.device.type === 'webgpu') {
      // deck.gl 10's LightingEffect adds the `deckShadowMap` plugin; a custom effect may add
      // deck.gl's deprecated `shadow` module instead. `ViewshedEffect` adds the `viewshed` plugin.
      const deckShadowMap = merged.plugins.find(plugin => plugin.name === 'deckShadowMap')?.module;
      const viewshed = merged.plugins.find(plugin => plugin.name === 'viewshed')?.module;
      const shadow =
        merged.plugins.find(plugin => plugin.name === 'shadow')?.module ??
        merged.modules.find(module => module.name === 'shadow');
      const modules = [
        ...merged.modules.filter(module => module.name !== 'shadow'),
        deckShadowMap
          ? getTreeDeckShadowWgsl(deckShadowMap)
          : viewshed
            ? getTreeViewshedWgsl(viewshed)
            : shadow && this.readsShadowMaps()
              ? getTreeShadowWgsl(shadow)
              : treeUnshadowedWgsl
      ];
      return {
        ...merged,
        modules,
        plugins: [
          ...merged.plugins.filter(plugin => plugin.name !== 'shadow'),
          INSTANCE_COLOR_PLUGIN
        ]
      };
    }
    const modules = merged.modules.map(getTreeShadowModule);
    return {
      ...merged,
      modules,
      plugins: merged.plugins.map(plugin =>
        plugin.name === 'shadow' && plugin.module
          ? {...plugin, module: getTreeShadowModule(plugin.module)}
          : plugin
      )
    };
  }

  /** Builds the model. It holds a lease from `acquireTreeTemplateResources` through `resources`. */
  protected abstract createModel(resources: TreeTemplateResources): Model;

  /** Releases what the last model held, other than template resources. */
  protected onModelReleased(): void {}

  /** Sets this draw's index count, and returns its `treePhotoreal` shape, look and next level's look. */
  protected abstract prepareDraw(
    model: Model,
    shadowPass: boolean
  ): Pick<TreePhotorealUniforms, 'shape' | 'look'> & {
    nextLook?: readonly [number, number];
    /** The `leafBlades` uniform of a leaf layer. */
    leafBlades?: TreePhotorealUniforms['leafBlades'];
    /** The `woodLevel` uniform of a wood layer. */
    woodLevel?: TreePhotorealUniforms['woodLevel'];
  };

  /**
   * Takes the shadow maps away from the shadow module. Its matrices stay, and it no longer darkens the
   * final color or looks up the map for every vertex and fragment: the shaders shadow direct light
   * alone, reading the maps through their own samplers.
   */
  setShaderModuleProps(props: Parameters<Model['shaderInputs']['setProps']>[0]): void {
    const next = withPickingShadowBindings(this, props);
    const shadow = next.shadow;
    if (!shadow) {
      super.setShaderModuleProps(next);
      return;
    }
    if (shadow.dummyShadowMap) this.state.dummyShadowMap = shadow.dummyShadowMap;
    const maps: Texture[] = !next.picking?.isActive && shadow.shadowMaps ? shadow.shadowMaps : [];
    this.state.shadowMaps = maps;
    this.state.shadowStrength = maps.length ? (shadow.shadowColor?.[3] ?? 1) : 0;
    this.state.shadowHistoryWeight = maps.length > 1 ? (shadow.historyWeight ?? 0) : 0;
    super.setShaderModuleProps(
      this.context.device.type === 'webgpu' ? next : {...next, shadow: {...shadow, shadowMaps: []}}
    );
  }

  protected getDrawModel(_params: Parameters<Layer['draw']>[0]): Model | undefined {
    return this.state.model;
  }

  draw(params: Parameters<Layer['draw']>[0]): void {
    const {shaderModuleProps} = params;
    const {resources} = this.state;
    if (!resources || !this.props.stateTexture || !this.getNumInstances()) return;
    const shadowPass = isShadowCasterPass(shaderModuleProps);
    const mode = this.props._shadowPass;
    if ((mode === 'only' && !shadowPass) || (mode === 'skip' && shadowPass)) return;
    const model = this.getDrawModel(params);
    if (!model) return;
    const {windStrength, windDirection, windTime, windOrigin, windUnits, species} = this.props;
    const time =
      (typeof windTime === 'function' ? windTime() : windTime) ??
      this.context.timeline.getTime() / 1000;
    const {shape, look, nextLook, leafBlades, woodLevel} = this.prepareDraw(model, shadowPass);
    const stormy = Boolean(windDirection) && windStrength > TREE_WIND_STRONG_FROM;
    model.shaderInputs.setProps({
      treePhotoreal: {
        wind: [
          windStrength,
          windDirection?.[0] ?? 0,
          windDirection?.[1] ?? 0,
          windDirection ? 1 : 0
        ],
        clock: [
          time,
          nextLook?.[0] ?? 0,
          nextLook?.[1] ?? 0,
          shaderModuleProps?.project?.viewport instanceof GlobeViewport ? 1 : 0
        ],
        world: [windOrigin[0], windOrigin[1], windUnits[0], windUnits[1]],
        shape,
        look,
        shadowHistoryWeight: this.state.shadowHistoryWeight,
        leafBlades: leafBlades ?? [0, 0, 0, 0],
        woodLevel: woodLevel ?? [0, 0, 0, 0],
        // How much of a flip's paleness shows: more where a storm holds a blade over and shows its underside. That
        // it is more says a storm's terms are to come in, which is all they ask before they cost anything.
        leafPaleness: getTreeLeafPaleness(stormy ? windStrength : 0),
        ...TREE_BARK_STYLES[species]
      } satisfies TreePhotorealUniforms
    });
    model.setBindings({treeState: this.props.stateTexture});
    if (model.pipeline.shaderLayout.bindings.some(binding => binding.name === 'treeLimbs')) {
      model.setBindings({treeLimbs: resources.limbs});
    }
    const {shadowMaps, dummyShadowMap, modelReadsShadows} = this.state;
    if (dummyShadowMap && modelReadsShadows) {
      // Never the map being drawn: a shadow pass has none here.
      model.setBindings({
        treeShadowMap0: shadowMaps[0] ?? dummyShadowMap,
        treeShadowMap1: shadowMaps[1] ?? dummyShadowMap
      });
    }
    this.setTemplateBindings(model, resources);
    model.setInstanceCount(this.getNumInstances());
    this.drawPreparedModel(model, params, shadowPass);
    if (windStrength > 0 && windTime === null) this.setNeedsRedraw();
  }

  /** Draw the already-bound model; specialized parts may split its visible geometry into batches. */
  protected drawPreparedModel(
    model: Model,
    params: Parameters<Layer['draw']>[0],
    _shadowPass: boolean
  ): void {
    model.draw(params.renderPass, this.getModelDrawOptions(model, params));
  }

  /** Binds the textures only this part reads. */
  protected setTemplateBindings(_model: Model, _resources: TreeTemplateResources): void {}

  /** Whether this part's shaders sample the shadow maps, which then must be bound. */
  protected readsShadowMaps(): boolean {
    return this.context.defaultShaderPlugins.some(plugin => plugin.name === 'shadow');
  }
}
