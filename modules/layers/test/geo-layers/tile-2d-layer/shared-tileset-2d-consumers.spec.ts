// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

// Consumers of one `SharedTileset2D` share its requests and decoded tiles: each tile is loaded
// once, also through a switch between a map and a globe, and the tiles stop being held when the
// last consumer releases them.
import {describe, expect, it} from 'vitest';
import {WebMercatorViewport, _GlobeViewport as GlobeViewport, type Viewport} from '@deck.gl/core';
import {SharedTileset2D} from '../../../src/geo-layers';
import {SharedTile2DView} from '../../../src/geo-layers/shared-tile-2d-layer/shared-tile-2d-view';
import type {TileLoadProps} from '../../../src/geo-layers/tileset/types';

const VIEW = {width: 512, height: 512, longitude: 10, latitude: 50, zoom: 3};

/** Lets pending tile loads settle. */
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

type TileData = {decoded: string};

/** A tile loader that counts the loads (fetch and decode) of each tile id. */
function createCountingLoader() {
  const loads = new Map<string, number>();
  const getTileData = ({id}: TileLoadProps): TileData => {
    loads.set(id, (loads.get(id) ?? 0) + 1);
    return {decoded: id};
  };
  return {loads, getTileData};
}

/** Updates each view with the viewport until its selected tiles are loaded. */
async function loadAll(views: SharedTile2DView<TileData>[], viewport: Viewport): Promise<void> {
  for (let i = 0; i < 5; i++) {
    for (const view of views) {
      view.update(viewport);
    }
    await settle();
  }
}

describe('SharedTileset2D with two consumers', () => {
  it('loads each tile once for both consumers, and keeps the tiles through a map/globe switch', async () => {
    const {loads, getTileData} = createCountingLoader();
    const tileset = new SharedTileset2D<TileData, Viewport>({getTileData});
    const first = new SharedTile2DView(tileset);
    const second = new SharedTile2DView(tileset);
    try {
      await loadAll([first, second], new WebMercatorViewport(VIEW));
      const mapTiles = first.selectedTiles!;
      expect(mapTiles.length).toBeGreaterThan(0);
      expect(second.selectedTiles!.map(tile => tile.id).sort()).toEqual(
        mapTiles.map(tile => tile.id).sort()
      );
      // The two consumers get the same tile objects, with the same decoded content.
      const mapTileSet = new Set(mapTiles);
      expect(
        second.selectedTiles!.every(tile => mapTileSet.has(tile)),
        'same tile objects'
      ).toBe(true);
      expect(mapTiles.every(tile => tile.content?.decoded === tile.id)).toBe(true);
      expect(
        [...loads.values()].every(count => count === 1),
        JSON.stringify([...loads])
      ).toBe(true);
      expect(loads.size).toBe(mapTiles.length);

      // Switch both consumers to a globe of the same place.
      await loadAll([first, second], new GlobeViewport(VIEW));
      const globeTiles = first.selectedTiles!;
      expect(globeTiles.length).toBeGreaterThan(0);
      expect(globeTiles.every(tile => tile.content)).toBe(true);
      // Tiles that both views select are reused, not loaded again.
      const reused = globeTiles.filter(tile => mapTileSet.has(tile));
      expect(reused.length, 'the globe reuses tiles of the map').toBeGreaterThan(0);
      expect(
        [...loads.values()].every(count => count === 1),
        JSON.stringify([...loads])
      ).toBe(true);

      // And back to the map: no tile is loaded again.
      await loadAll([first, second], new WebMercatorViewport(VIEW));
      expect(
        [...loads.values()].every(count => count === 1),
        JSON.stringify([...loads])
      ).toBe(true);
    } finally {
      second.finalize();
      first.finalize();
      tileset.finalize();
    }
  });

  it('holds each tile while any consumer selects it, and frees the tiles after the last release', async () => {
    const {getTileData} = createCountingLoader();
    // With no spare cache, the tileset keeps only the tiles that a consumer holds.
    const tileset = new SharedTileset2D<TileData, Viewport>({getTileData, maxCacheSize: 0});
    const first = new SharedTile2DView(tileset);
    const second = new SharedTile2DView(tileset);
    const unloaded = new Set<string>();
    const unsubscribe = tileset.subscribe({
      onTileUnload: tile => void unloaded.add(tile.id)
    });
    const ids = (tiles: {id: string}[]) => tiles.map(tile => tile.id).sort();
    try {
      // The consumers look at different places, so each one holds its own tiles.
      await loadAll([first], new WebMercatorViewport(VIEW));
      await loadAll([second], new WebMercatorViewport({...VIEW, longitude: VIEW.longitude + 120}));
      const firstIds = ids(first.selectedTiles!);
      const secondIds = ids(second.selectedTiles!);
      expect(firstIds.length).toBeGreaterThan(0);
      expect(secondIds.length).toBeGreaterThan(0);
      expect(
        firstIds.some(id => secondIds.includes(id)),
        'no common tiles'
      ).toBe(false);
      expect(ids(tileset.tiles)).toEqual([...firstIds, ...secondIds].sort());
      expect([...unloaded]).toEqual([]);

      // Releasing the first consumer frees only its tiles.
      first.finalize();
      expect(ids(tileset.tiles)).toEqual(secondIds);
      expect([...unloaded].sort()).toEqual(firstIds);

      // Releasing the last consumer frees the rest.
      second.finalize();
      expect(tileset.tiles.length).toBe(0);
      expect(tileset.selectedTiles.length).toBe(0);
      expect([...unloaded].sort()).toEqual([...firstIds, ...secondIds].sort());
    } finally {
      unsubscribe();
      tileset.finalize();
    }
  });
});
