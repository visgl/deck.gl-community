// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

/** The shader module props of a draw, as far as they show the shadow caster pass. */
type ShadowPassModuleProps = {
  deckShadowMap?: {caster?: number | boolean};
  shadow?: {drawToShadowMap?: boolean};
  viewshed?: {caster?: number | boolean};
};

/**
 * Returns whether a draw renders shadow casters. deck.gl 10's `LightingEffect` draws every
 * casting layer into each cascade of its shadow maps with `deckShadowMap.caster` set, and the
 * `deckShadowMap` shader plugin moves positions into the light's view. An effect built on
 * deck.gl's deprecated `shadow` module sets `shadow.drawToShadowMap` instead. `ViewshedEffect` draws
 * the depth maps of its observers with `viewshed.caster` set.
 * @param shaderModuleProps The `shaderModuleProps` of the layer's draw options.
 */
export function isShadowCasterPass(shaderModuleProps?: ShadowPassModuleProps | null): boolean {
  return Boolean(
    shaderModuleProps?.deckShadowMap?.caster ||
      shaderModuleProps?.shadow?.drawToShadowMap ||
      shaderModuleProps?.viewshed?.caster
  );
}
