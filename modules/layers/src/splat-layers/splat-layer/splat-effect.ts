// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors
import {
  _LayersPass,
  type Effect,
  type EffectContext,
  type Layer,
  type PreRenderOptions
} from '@deck.gl/core';
import type {Device, Framebuffer, Texture, Parameters, Sampler, RenderPass} from '@luma.gl/core';
import {ClipSpace, type Model} from '@luma.gl/engine';
import {SplatSortedRenderer} from './splat-sorted-renderer';
import type {SplatPrimitiveLayer} from './splat-primitive-layer';
import type {ShaderModule} from '@luma.gl/shaders';

const getLayerName = (layer: Layer) => (layer.constructor as {layerName?: string}).layerName;
const isSplat = (layer: Layer) => getLayerName(layer) === 'SplatPrimitiveLayer';
type RasterSelectionLayer = Layer & {requestSplatRenderPixelRatio: (pixelRatio: number) => number};
function isRasterSelectionLayer(layer: Layer): layer is RasterSelectionLayer {
  return (
    'requestSplatRenderPixelRatio' in layer &&
    typeof layer.requestSplatRenderPixelRatio === 'function'
  );
}
const EFFECTS = new WeakMap<object, SplatEffect>();
const compositeUniforms = {
  name: 'splatComposite',
  fs: 'uniform splatCompositeUniforms { vec2 size; } splatComposite;',
  source:
    'struct SplatCompositeUniforms { size: vec2<f32> }; @group(0) @binding(auto) var<uniform> splatComposite: SplatCompositeUniforms;',
  uniformTypes: {size: 'vec2<f32>'}
} as const satisfies ShaderModule;

class SplatPass extends _LayersPass {
  constructor(
    device: Device,
    private readonly mode: number,
    private readonly last: Map<string, string>
  ) {
    super(device);
  }
  shouldDrawLayer(layer: Layer) {
    return this.mode === 0
      ? !isSplat(layer) &&
          getLayerName(layer) !== 'SplatSceneLayer' &&
          layer.props.operation.includes('draw')
      : isSplat(layer) &&
          layer.props.operation.includes('draw') &&
          (this.mode === 4 ||
            (layer.props as SplatPrimitiveLayer['props']).transparency !== 'sorted');
  }
  protected getLayerParameters(layer: Layer): Parameters {
    if (this.mode === 0) return layer.props.parameters;
    const additive = this.mode === 1 || this.mode === 2;
    return {
      ...layer.props.parameters,
      depthWriteEnabled: false,
      depthCompare: 'less-equal',
      blend: true,
      blendColorOperation: 'add',
      blendAlphaOperation: 'add',
      blendColorSrcFactor: additive ? 'one' : 'zero',
      blendColorDstFactor: additive ? 'one' : 'one-minus-src-alpha',
      blendAlphaSrcFactor: additive ? 'one' : 'zero',
      blendAlphaDstFactor: additive ? 'one' : 'one-minus-src-alpha',
      cullMode: 'none'
    };
  }
  protected getShaderModuleProps(layer: Layer, _effects, props) {
    if (this.mode === 4) this.last.set(props.project.viewport.id, layer.id);
    return {splat: {mode: this.mode}};
  }
}

/** Shared offscreen Gaussian accumulation, resolved in the ordinary depth-bearing draw pass. */
export class SplatEffect implements Effect {
  static get(deck: EffectContext['deck']): SplatEffect {
    let effect = EFFECTS.get(deck);
    if (!effect) {
      effect = new SplatEffect();
      EFFECTS.set(deck, effect);
      deck._addDefaultEffect(effect);
    }
    return effect;
  }
  id = 'gaussian-splat-transparency';
  props = {};
  order = 10;
  private device!: Device;
  private passes!: SplatPass[];
  private targets: Framebuffer[] = [];
  private textures: Texture[] = [];
  private viewportTargets = new Map<string, {targets: Framebuffer[]; textures: Texture[]}>();
  private model?: ClipSpace;
  private ready = false;
  private sampler?: Sampler;
  private last = new Map<string, string>();
  private sorted = new Map<string, SplatSortedRenderer>();
  private collecting?: SplatSortedRenderer;

  collect(layer: SplatPrimitiveLayer, model: Model) {
    this.collecting?.collect(layer, model);
  }

  setup({device}: EffectContext) {
    this.device = device;
    if (device.type === 'webgpu')
      this.sampler = device.createSampler({minFilter: 'linear', magFilter: 'linear'});
    this.passes = [0, 1, 2, 4].map(mode => new SplatPass(device, mode, this.last));
    this.model = new ClipSpace(device, {
      id: 'gaussian-splat-composite',
      modules: [compositeUniforms],
      fs: `#version 300 es
precision highp float;
uniform sampler2D accumulationMap;
uniform sampler2D transmissionMap;
uniform sampler2D sortedMap;
out vec4 color;
void main() {
  vec2 uv = gl_FragCoord.xy / splatComposite.size;
  vec4 accum = texture(accumulationMap, uv);
  float alpha = 1.0 - exp(-max(texture(transmissionMap, uv).r, 0.0));
  vec4 sorted = texture(sortedMap, uv);
  color = sorted + vec4(accum.rgb / max(accum.a, 0.00001) * alpha, alpha) * (1.0 - sorted.a);
}`,
      source: `@group(0) @binding(auto) var accumulationMap: texture_2d<f32>;
@group(0) @binding(auto) var transmissionMap: texture_2d<f32>;
@group(0) @binding(auto) var sortedMap: texture_2d<f32>;
@group(0) @binding(auto) var linearSampler: sampler;
@fragment fn fragmentMain(v: FragmentInputs) -> @location(0) vec4<f32> {
  let uv = v.Position.xy / splatComposite.size;
  let accum = textureSample(accumulationMap, linearSampler, uv);
  let alpha = 1.0 - exp(-max(textureSample(transmissionMap, linearSampler, uv).r, 0.0));
  let sorted = textureSample(sortedMap, linearSampler, uv);
  return sorted + vec4<f32>(accum.rgb / max(accum.a, 0.00001) * alpha, alpha) * (1.0 - sorted.a);
}`,
      parameters: {
        depthWriteEnabled: false,
        depthCompare: 'always',
        blend: true,
        blendColorOperation: 'add',
        blendColorSrcFactor: 'one',
        blendColorDstFactor: 'one-minus-src-alpha',
        blendAlphaOperation: 'add',
        blendAlphaSrcFactor: 'one',
        blendAlphaDstFactor: 'one-minus-src-alpha'
      }
    });
  }

  private resize(width: number, height: number, viewportId: string) {
    const cached = this.viewportTargets.get(viewportId);
    this.targets = cached?.targets ?? [];
    this.textures = cached?.textures ?? [];
    if (this.targets[0]?.width === width && this.targets[0]?.height === height) return;
    this.destroyTargets(this.targets, this.textures);
    this.viewportTargets.delete(viewportId);
    const color = (format: 'rgba8unorm' | 'rgba16float' | 'r16float') =>
      this.device.createTexture({
        format,
        width,
        height,
        sampler: {minFilter: 'linear', magFilter: 'linear'}
      });
    const opaque = color('rgba8unorm'),
      accum = color('rgba16float'),
      transmission = color('r16float'),
      sorted = color('rgba16float');
    const depth = this.device.createTexture({format: 'depth24plus', width, height});
    this.textures = [opaque, accum, transmission, depth, sorted];
    // WebGL applies a blend state to every MRT attachment. luma's WebGPU mapper currently
    // applies it only to attachment zero, so optical depth gets its own additive target there.
    const accumulationAttachments = this.device.type === 'webgpu' ? [accum] : [accum, transmission];
    this.targets = [
      this.device.createFramebuffer({
        width,
        height,
        colorAttachments: [opaque],
        depthStencilAttachment: depth
      }),
      this.device.createFramebuffer({
        width,
        height,
        colorAttachments: accumulationAttachments,
        depthStencilAttachment: depth
      }),
      this.device.createFramebuffer({
        width,
        height,
        colorAttachments: [sorted],
        depthStencilAttachment: depth
      }),
      this.device.createFramebuffer({
        width,
        height,
        colorAttachments: [transmission],
        depthStencilAttachment: depth
      })
    ];
    this.viewportTargets.set(viewportId, {targets: this.targets, textures: this.textures});
  }

  preRender(options: PreRenderOptions) {
    this.ready = false;
    this.last.clear();
    const visibleDrawLayers = options.layers.filter(
      layer => layer.props.visible && layer.props.operation.includes('draw')
    );
    const selectionLayers = visibleDrawLayers.filter(isRasterSelectionLayer);
    const splatLayers = visibleDrawLayers.filter(isSplat);
    if (!selectionLayers.length && !splatLayers.length) {
      for (const renderer of this.sorted.values()) renderer.destroy();
      this.sorted.clear();
      return;
    }
    if (
      splatLayers.length &&
      this.device.type === 'webgpu' &&
      options.viewports.some(viewport => options.views?.[viewport.id]?.props.clear)
    )
      throw new Error(
        'WebGPU SplatLayer does not support View.clear: deck.gl opens a nested render pass.'
      );
    const [width, height] = (
      options.canvasContext ?? this.device.canvasContext!
    ).getDrawingBufferSize();
    const pixelLimit = [...selectionLayers, ...splatLayers].reduce(
      (limit, layer) =>
        Math.min(limit, (layer.props as unknown as {maxRenderPixels: number}).maxRenderPixels),
      Infinity
    );
    const viewportIds = new Set(options.viewports.map(viewport => viewport.id));
    for (const [id, cached] of this.viewportTargets)
      if (!viewportIds.has(id)) {
        this.destroyTargets(cached.targets, cached.textures);
        this.viewportTargets.delete(id);
        this.sorted.get(id)?.destroy();
        this.sorted.delete(id);
      }
    // Keep the aggregate accumulation pixel budget across independent view targets.
    let scale = Math.min(
      1,
      Math.sqrt(Math.max(1, pixelLimit) / (width * height * Math.max(1, viewportIds.size)))
    );
    const pixelRatio = (options.canvasContext ?? this.device.canvasContext!).cssToDeviceRatio();
    const desiredDensity = pixelRatio * scale;
    // A lower raster density broadens the filter. Keep this frame within the existing
    // BVH selection until every parent has queried the wider screen-space margin.
    for (const layer of selectionLayers)
      scale = Math.max(scale, layer.requestSplatRenderPixelRatio(desiredDensity) / pixelRatio);
    if (!splatLayers.length) {
      for (const renderer of this.sorted.values()) renderer.destroy();
      this.sorted.clear();
      return;
    }
    this.model!.shaderInputs.setProps({splatComposite: {size: [width, height]}});
    for (const viewport of options.viewports) {
      this.resize(
        Math.max(1, Math.floor(width * scale)),
        Math.max(1, Math.floor(height * scale)),
        viewport.id
      );
      const scaledOptions = {
        ...options,
        views: undefined,
        viewports: [viewport],
        shaderModuleProps: {
          ...options.shaderModuleProps,
          project: {
            ...options.shaderModuleProps?.project,
            devicePixelRatio: pixelRatio * scale
          }
        }
      };
      // Each view owns its opaque depth and optical accumulation. Overlapping views
      // must not count a Gaussian twice or inherit another camera's color/depth.
      // Interleaved basemap hosts draw with clearCanvas: false; that preserves only their own
      // canvas. This private depth must restart every frame, or a previous camera occludes it.
      this.passes[0].render({
        ...scaledOptions,
        pass: 'splat-opaque-depth',
        framebuffer: this.targets[0],
        clearCanvas: true,
        clearColor: [0, 0, 0, 0]
      });
      const clear = this.device.beginRenderPass({
        framebuffer: this.targets[1],
        clearColor: [0, 0, 0, 0],
        clearDepth: false
      });
      clear.end();
      this.passes[1].render({
        ...scaledOptions,
        pass: 'splat-accumulation',
        framebuffer: this.targets[1],
        clearCanvas: false
      });
      if (this.device.type === 'webgpu') {
        const clearTransmission = this.device.beginRenderPass({
          framebuffer: this.targets[3],
          clearColor: [0, 0, 0, 0],
          clearDepth: false
        });
        clearTransmission.end();
        this.passes[2].render({
          ...scaledOptions,
          pass: 'splat-optical-depth',
          framebuffer: this.targets[3],
          clearCanvas: false
        });
      }
      let renderer = this.sorted.get(viewport.id);
      if (!renderer) {
        renderer = new SplatSortedRenderer(this.device);
        this.sorted.set(viewport.id, renderer);
      }
      renderer.begin(viewport);
      this.collecting = renderer;
      // This pass visits only eligible primitives and captures their evaluated uniforms.
      // It also chooses the last eligible primitive for the ordinary-pass resolve.
      this.passes[3].render({
        ...scaledOptions,
        pass: 'splat-sort-collection',
        framebuffer: this.targets[2],
        clearCanvas: false
      });
      this.collecting = undefined;
      const clearSorted = this.device.beginRenderPass({
        framebuffer: this.targets[2],
        clearColor: [0, 0, 0, 0],
        clearDepth: false
      });
      clearSorted.end();
      renderer.render(this.targets[2], pixelRatio * scale);
    }
    this.ready = true;
  }

  getShaderModuleProps(layer: Layer, props) {
    return {splat: {resolve: this.ready && this.last.get(props.project.viewport.id) === layer.id}};
  }

  resolve(renderPass: RenderPass, viewportId: string) {
    const cached = this.viewportTargets.get(viewportId);
    if (!this.ready || !cached) return;
    this.model!.setBindings({
      accumulationMap: cached.textures[1],
      transmissionMap: cached.textures[2],
      sortedMap: cached.textures[4],
      ...(this.device.type === 'webgpu' ? {linearSampler: this.sampler!} : {})
    });
    this.model!.draw(renderPass);
  }

  private destroyTargets(targets: Framebuffer[], textures: Texture[]) {
    for (const target of targets) target.destroy();
    for (const texture of textures) texture.destroy();
  }
  cleanup({deck}: EffectContext) {
    EFFECTS.delete(deck);
    this.sampler?.destroy();
    this.model?.destroy();
    for (const cached of this.viewportTargets.values())
      this.destroyTargets(cached.targets, cached.textures);
    this.viewportTargets.clear();
    for (const renderer of this.sorted.values()) renderer.destroy();
    this.sorted.clear();
    this.targets = [];
    this.textures = [];
  }
}
