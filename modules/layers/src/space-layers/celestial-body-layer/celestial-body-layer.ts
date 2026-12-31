// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {
  Layer,
  log,
  picking,
  type Color,
  type DefaultProps,
  type GetPickingInfoParams,
  type LayerContext,
  type LayerDrawOptions,
  type LayerProps,
  type PickingInfo,
  type TextureSource
} from '@deck.gl/core';
import type {Texture} from '@luma.gl/core';
import {Model} from '@luma.gl/engine';
import type {NumberArray3} from '@math.gl/core/matrix';
import {getBodyLight, MAX_CASTER_COUNT, type BodyCaster, type SunLight} from './body-light';
import {getLngLat, getSurfacePoint} from './body-picking';
import {celestialBody, FRAGMENT_SHADER, SOURCE, VERTEX_SHADER} from './body-shaders';
import {alignToPixels, getBodyView, getClipBounds} from './body-view';
import type {BodyRadii} from './clip-distances';
import {bodyLight} from './light-shaders';

/** Props of `CelestialBodyLayer`. */
export type CelestialBodyLayerProps = LayerProps & {
  /** Center of the body relative to the scene center, m. */
  position: NumberArray3;
  /** Radii of the ellipsoid, m. `getBodyRadii` from `@math.gl/earth/celestial` gives them. */
  radii: BodyRadii;
  /**
   * Rotation from body-fixed axes to scene axes, 3 x 3, column-major. The third column is the
   * direction of the north pole. The default is no rotation.
   */
  orientation?: readonly number[];
  /** Color of a body without an image, and of the transparent parts of its image. */
  color?: Color;
  /**
   * Equirectangular image of the full surface. The first row is north, longitude 0 is in the middle,
   * and east is to the right. The latitude is geodetic. A luma.gl `Texture` keeps its own sampler,
   * which must have `addressModeU: 'repeat'`. Without it, a line can show at longitude 180°.
   */
  image?: string | TextureSource | null;
  /** The Sun. Without it, each point has the full color, for example for the Sun itself. */
  light?: SunLight | null;
  /**
   * Bodies that can hide the Sun, relative to the center of this body. The layer uses at most four.
   * They have no effect without `light`.
   */
  casters?: readonly BodyCaster[] | null;
};

/** The result of picking a `CelestialBodyLayer`. */
export type CelestialBodyPickingInfo = PickingInfo<
  null,
  {
    /**
     * Longitude (-180 to 180, east is positive) and geodetic latitude under the pointer, degrees.
     * `coordinate` is then the same point in the scene, m. For `onClick` on WebGL, this needs
     * `pickable: '3d'`. Without it, deck.gl replaces `coordinate` with a point on the target plane.
     *
     * `null` when the pointer is beside the body, for example with a picking radius, or when the pick
     * has no pointer (`pickObjects`).
     */
    lngLat: [longitude: number, latitude: number] | null;
  }
>;

const defaultProps: DefaultProps<CelestialBodyLayerProps> = {
  position: {type: 'array', value: [0, 0, 0], compare: true},
  radii: {type: 'object', value: {equatorialRadius: 1, polarRadius: 1}},
  orientation: {type: 'array', value: [1, 0, 0, 0, 1, 0, 0, 0, 1], compare: true},
  color: {type: 'color', value: [255, 255, 255]},
  image: {type: 'image', value: null, async: true, parameters: {addressModeU: 'repeat'}},
  light: {type: 'object', value: null, optional: true},
  casters: {type: 'array', value: null, optional: true, compare: true}
};

/**
 * Draws one body as an exact ellipsoid in a perspective `OrbitView` with metres as its unit.
 *
 * The layer has no mesh. A shader calculates where the ray of each pixel hits the body, and writes
 * the depth of that point. Thus the body and other layers hide each other correctly. The layer
 * draws nothing when the camera is inside the body.
 *
 * With `light`, the layer shows day and night, and the shadows of `casters` in an eclipse. The light
 * is that of a matt surface. The night side is black and hides the objects behind it.
 *
 * `position` and `orientation` place the body. The layer does not use `modelMatrix`,
 * `coordinateSystem` and `coordinateOrigin`.
 *
 * Put the body layers in the list from far to near. The pixels at the edge of a body are partly
 * transparent, and a farther body that is drawn later does not show through them.
 *
 * Set `autoDepthBias: false` on each other layer in the scene. The deck.gl default moves a layer
 * nearer by 100 depth steps per layer index. In a solar system scene that can be thousands of
 * kilometres, and then an orbit shows through the body that hides it.
 */
export class CelestialBodyLayer extends Layer<Required<CelestialBodyLayerProps>> {
  static override layerName = 'CelestialBodyLayer';
  static override defaultProps = defaultProps;

  declare state: {
    model: Model;
    emptyTexture: Texture;
    hasWarned?: boolean;
    hasWarnedCasters?: boolean;
  };

  override getAttributeManager() {
    return null;
  }

  override initializeState({device}: LayerContext): void {
    this.setState({
      // A shader needs a texture also when there is no image. This one is transparent.
      emptyTexture: device.createTexture({width: 1, height: 1, data: new Uint8Array(4)}),
      model: new Model(device, {
        ...this.getShaders({
          source: SOURCE,
          vs: VERTEX_SHADER,
          fs: FRAGMENT_SHADER,
          modules: [picking, celestialBody, bodyLight]
        }),
        id: `${this.id}-model`,
        vertexCount: 4,
        topology: 'triangle-strip',
        parameters: {
          depthCompare: 'less-equal',
          depthWriteEnabled: true,
          cullMode: 'none',
          blend: true,
          blendColorSrcFactor: 'one',
          blendColorDstFactor: 'one-minus-src-alpha',
          blendAlphaSrcFactor: 'one',
          blendAlphaDstFactor: 'one-minus-src-alpha'
        }
      })
    });
  }

  override getModels(): Model[] {
    return this.state?.model ? [this.state.model] : [];
  }

  override draw(options: LayerDrawOptions): void {
    const {model} = this.state;
    const {position, radii, orientation, color, image, opacity, light, casters} = this.props;
    const view = getBodyView(this.context.viewport, {position, radii, orientation});
    if (!view) {
      if (!this.state.hasWarned) {
        this.state.hasWarned = true;
        log.warn(
          `${this.id}: the layer needs a perspective OrbitView, not an orthographic or map view`
        )();
      }
      return;
    }
    if (Math.hypot(...view.camera) <= 1) {
      return;
    }
    // The soft edge of a body is not wider than one pixel. The second pixel is for the derivatives.
    const pixelRatio = this.context.device.canvasContext?.cssToDeviceRatio() || 1;
    const width = this.context.viewport.width * pixelRatio;
    const height = this.context.viewport.height * pixelRatio;
    const bounds = getClipBounds(view, 4 / width, 4 / height);
    if (!bounds) {
      return;
    }
    if (casters && casters.length > MAX_CASTER_COUNT && !this.state.hasWarnedCasters) {
      this.state.hasWarnedCasters = true;
      log.warn(`${this.id}: the layer uses only the first ${MAX_CASTER_COUNT} casters`)();
    }
    const [red, green, blue, alpha = 255] = color;
    model.shaderInputs.setProps({
      celestialBody: {
        ...view,
        poleScale: radii.equatorialRadius / radii.polarRadius,
        bodyTexture: (image as Texture | null) ?? this.state.emptyTexture,
        color: [red / 255, green / 255, blue / 255, alpha / 255],
        opacity: opacity ** (1 / 2.2),
        tangentLengthSquared: view.camera.reduce((sum, value) => sum + value * value, -1),
        bounds: alignToPixels(bounds, width, height)
      },
      bodyLight: getBodyLight({position, radii, orientation}, light, casters)
    });
    model.draw(options.renderPass, this.getModelDrawOptions(model, options));
  }

  override getPickingInfo({info}: GetPickingInfoParams): CelestialBodyPickingInfo {
    const result = info as CelestialBodyPickingInfo;
    result.lngLat = null;
    const {viewport, picked, x, y} = info;
    const {position, radii, orientation} = this.props;
    const view = picked && viewport && getBodyView(viewport, {position, radii, orientation});
    const point =
      view &&
      getSurfacePoint(
        view,
        ((x - viewport.x) / viewport.width) * 2 - 1,
        1 - ((y - viewport.y) / viewport.height) * 2
      );
    if (point) {
      const {equatorialRadius, polarRadius} = radii;
      result.lngLat = getLngLat(point, equatorialRadius / polarRadius);
      result.coordinate = position.map(
        (value, i) =>
          value +
          (orientation[i] * point[0] + orientation[i + 3] * point[1]) * equatorialRadius +
          orientation[i + 6] * point[2] * polarRadius
      );
    }
    return result;
  }

  override finalizeState(context: LayerContext): void {
    this.state.model?.destroy();
    this.state.emptyTexture?.destroy();
    super.finalizeState(context);
  }
}
