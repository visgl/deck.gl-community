// luma.gl
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: Copyright (c) vis.gl contributors

import {CompositeLayer, GlobeViewport, type LayerProps, type UpdateParameters} from '@deck.gl/core';
import type {NumberArray3} from '@math.gl/core/matrix';
import {
  getSunPosition,
  getSkyDirection,
  skyDirectionToGlobe,
  type SkyObserver
} from '@math.gl/earth/sun';
import type {CloudProps, GlobeCloudProps} from '@luma.gl/shaders';
import {SunLayer, type SunLayerProps} from './sun-layer';
import {MoonLayer, type MoonLayerProps} from './moon-layer';
import {StarfieldLayer, type StarfieldLayerProps} from './starfield-layer';
import {AtmosphereLayer, type AtmosphereLayerProps} from './atmosphere-layer';
import {CloudLayer} from './cloud-layer';
import {GlobeCloudLayer} from './globe-cloud-layer';
import {GlobeAtmosphereLayer, type GlobeAtmosphereLayerProps} from './globe-atmosphere-layer';
import {getSkyObserver} from './sky-coordinates';

export type SkyLayerProps = LayerProps & {
  /** One astronomy clock for every component. Animation remains controlled by the application. */
  timestamp?: number | Date;
  observer?: SkyObserver;
  /** Cloud elapsed seconds, separate from astronomical time. */
  time?: number;
  sun?: boolean | Partial<SunLayerProps>;
  moon?: boolean | Partial<MoonLayerProps>;
  stars?: boolean | Partial<StarfieldLayerProps>;
  clouds?: boolean | (CloudProps & GlobeCloudProps);
  /**
   * Local scattering sky on flat maps. On a globe, {@link GlobeAtmosphereLayer} draws a sunlit
   * limb, a soft Earth-like halo and night-side shading over earlier layers. Set `haloHeight: 0`
   * to remove the halo or `enabled: 0` to turn the atmosphere off. `sunDirection` applies only
   * on a globe as a globe-centered vector. Flat maps always use the computed local sun.
   */
  atmosphere?: boolean | Partial<AtmosphereLayerProps & GlobeAtmosphereLayerProps>;
};

/** One observer and clock for sun, moon, stars, atmosphere and view-appropriate clouds.
 * Celestial components keep foreground depth occlusion, so the sky may be drawn before or after
 * opaque geometry. On a globe, draw it after the globe surface or tiles so that the atmosphere
 * can shade their night side.
 */
export class SkyLayer extends CompositeLayer<SkyLayerProps> {
  static override layerName = 'SkyLayer';
  static override defaultProps = {
    timestamp: undefined,
    observer: undefined,
    time: 0,
    sun: {type: 'object', value: true, compare: 1},
    moon: {type: 'object', value: true, compare: 1},
    stars: {type: 'object', value: true, compare: 1},
    clouds: {type: 'object', value: true, compare: 1},
    atmosphere: {type: 'object', value: true, compare: 1},
    pickable: false
  };
  override shouldUpdateState({changeFlags}: UpdateParameters<this>): boolean {
    return changeFlags.somethingChanged;
  }
  override renderLayers() {
    const {sun, moon, stars, clouds, atmosphere, time} = this.props;
    const observer = getSkyObserver(
      this.context.viewport,
      this.props.observer,
      this.props.coordinateOrigin
    );
    const timestamp = this.props.timestamp ?? Date.now();
    const position = getSunPosition(timestamp, observer.latitude, observer.longitude);
    const direction: NumberArray3 =
      typeof sun === 'object' && sun.direction
        ? [...sun.direction]
        : getSkyDirection(position.altitude, position.azimuth);
    const globe = this.context.viewport instanceof GlobeViewport;
    const sunDirection = globe ? skyDirectionToGlobe(direction, observer) : direction;
    const shared = {timestamp, observer};
    const atmosphereProps = typeof atmosphere === 'object' ? atmosphere : {};
    return [
      atmosphere && !globe
        ? new AtmosphereLayer(this.getSubLayerProps({id: 'atmosphere'}), atmosphereProps, {
            sunDirection: direction
          })
        : null,
      stars
        ? new StarfieldLayer(
            this.getSubLayerProps({id: 'stars'}),
            typeof stars === 'object' ? stars : {},
            shared
          )
        : null,
      sun
        ? new SunLayer(
            this.getSubLayerProps({id: 'sun'}),
            typeof sun === 'object' ? sun : {},
            shared
          )
        : null,
      moon
        ? new MoonLayer(
            this.getSubLayerProps({id: 'moon'}),
            typeof moon === 'object' ? moon : {},
            shared
          )
        : null,
      clouds
        ? globe
          ? new GlobeCloudLayer(
              this.getSubLayerProps({id: 'globe-clouds'}),
              typeof clouds === 'object' ? clouds : {},
              {time, sunDirection}
            )
          : new CloudLayer(
              this.getSubLayerProps({id: 'clouds'}),
              typeof clouds === 'object' ? clouds : {},
              {time, sunDirection}
            )
        : null,
      // Last, so that night shading also covers globe clouds, stars and the surface below.
      atmosphere && globe && (atmosphereProps.enabled ?? 1)
        ? new GlobeAtmosphereLayer(
            this.getSubLayerProps({id: 'globe-atmosphere'}),
            // The computed sun is the default; an explicit `atmosphere.sunDirection` overrides it.
            {sunDirection},
            atmosphereProps
          )
        : null
    ];
  }
}
