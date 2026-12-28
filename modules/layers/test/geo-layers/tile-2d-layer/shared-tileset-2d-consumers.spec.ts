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

type TileData = {decoded: string; source: string};

/** A tile loader that counts the loads (fetch and decode) of each tile id. */
function createCountingLoader(source = 'old') {
  const loads = new Map<string, number>();
  const getTileData = ({id}: TileLoadProps): TileData => {
    loads.set(id, (loads.get(id) ?? 0) + 1);
    return {decoded: id, source};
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
      // The views overlap: some tiles are shared, and each consumer also has tiles of its own.
      await loadAll([first], new WebMercatorViewport(VIEW));
      await loadAll([second], new WebMercatorViewport({...VIEW, longitude: VIEW.longitude + 30}));
      const firstIds = ids(first.selectedTiles!);
      const secondIds = ids(second.selectedTiles!);
      const sharedIds = firstIds.filter(id => secondIds.includes(id));
      const firstOnlyIds = firstIds.filter(id => !secondIds.includes(id));
      expect(sharedIds.length, 'shared tiles').toBeGreaterThan(0);
      expect(firstOnlyIds.length, 'tiles of the first consumer only').toBeGreaterThan(0);
      expect(secondIds.length, 'tiles of the second consumer only').toBeGreaterThan(
        sharedIds.length
      );
      expect(ids(tileset.tiles)).toEqual([...new Set([...firstIds, ...secondIds])].sort());
      expect([...unloaded]).toEqual([]);

      // Releasing the first consumer frees only the tiles that the second does not select.
      first.finalize();
      expect(ids(tileset.tiles)).toEqual(secondIds);
      expect([...unloaded].sort()).toEqual(firstOnlyIds);
      expect(
        second.selectedTiles!.every(tile => tile.isLoaded),
        'the shared tiles stay loaded'
      ).toBe(true);

      // Releasing the last consumer frees the rest.
      second.finalize();
      expect(tileset.tiles.length).toBe(0);
      expect(tileset.selectedTiles.length).toBe(0);
      expect([...unloaded].sort()).toEqual([...new Set([...firstIds, ...secondIds])].sort());
    } finally {
      unsubscribe();
      tileset.finalize();
    }
  });

  it('drops stale tiles after a source change, and loads the selected tiles again from the new source', async () => {
    const oldSource = createCountingLoader();
    const newSource = createCountingLoader('new');
    const tileset = new SharedTileset2D<TileData, Viewport>({getTileData: oldSource.getTileData});
    const first = new SharedTile2DView(tileset);
    const second = new SharedTile2DView(tileset);
    const ids = (tiles: {id: string}[]) => tiles.map(tile => tile.id).sort();
    try {
      // The first consumer leaves tiles in the cache that no consumer selects any more.
      await loadAll([first], new WebMercatorViewport({...VIEW, longitude: VIEW.longitude + 120}));
      await loadAll([first, second], new WebMercatorViewport(VIEW));
      const selectedIds = ids(first.selectedTiles!);
      const staleIds = ids(tileset.tiles).filter(id => !selectedIds.includes(id));
      expect(staleIds.length, 'unselected tiles in the cache').toBeGreaterThan(0);

      // The owner changes the source, as SharedTile2DLayer does when its data changes.
      const unloaded = new Set<string>();
      const unsubscribe = tileset.subscribe({onTileUnload: tile => void unloaded.add(tile.id)});
      tileset.setOptions({getTileData: newSource.getTileData});
      tileset.reloadAll();
      unsubscribe();
      expect(ids(tileset.tiles), 'the stale tiles leave the tile list').toEqual(selectedIds);
      expect([...unloaded].sort(), 'the stale tiles are unloaded').toEqual(staleIds);

      await loadAll([first, second], new WebMercatorViewport(VIEW));
      expect(ids(second.selectedTiles!)).toEqual(selectedIds);
      expect(ids(tileset.tiles), 'the stale tiles are dropped').toEqual(selectedIds);
      expect(
        first.selectedTiles!.every(tile => tile.isLoaded && tile.content?.source === 'new'),
        'the content comes from the new source'
      ).toBe(true);
      expect([...newSource.loads.keys()].sort()).toEqual(selectedIds);
      expect(
        [...newSource.loads.values()].every(count => count === 1),
        JSON.stringify([...newSource.loads])
      ).toBe(true);
    } finally {
      second.finalize();
      first.finalize();
      tileset.finalize();
    }
  });

  it('keeps the visible placeholder tiles at a reload until their replacements are loaded', async () => {
    let blocked = false;
    const tileset = new SharedTileset2D<TileData, Viewport>({
      getTileData: ({id}: TileLoadProps) =>
        blocked ? new Promise<TileData>(() => {}) : {decoded: id, source: 'old'}
    });
    const view = new SharedTile2DView(tileset);
    const ids = (tiles: {id: string}[]) => tiles.map(tile => tile.id).sort();
    try {
      await loadAll([view], new WebMercatorViewport(VIEW));
      const parentIds = ids(view.selectedTiles!);

      // The tiles of the next zoom level never load, so their parents stay on the screen.
      blocked = true;
      view.update(new WebMercatorViewport({...VIEW, zoom: VIEW.zoom + 1}));
      const selected = new Set(view.selectedTiles!);
      const placeholders = tileset.visibleTiles.filter(tile => !selected.has(tile));
      expect(placeholders.length, 'visible parent tiles').toBeGreaterThan(0);
      expect(placeholders.every(tile => parentIds.includes(tile.id))).toBe(true);

      const unloaded: string[] = [];
      const unsubscribe = tileset.subscribe({onTileUnload: tile => void unloaded.push(tile.id)});
      tileset.reloadAll();
      unsubscribe();
      const cached = new Set(tileset.tiles);
      expect(ids(placeholders.filter(tile => !cached.has(tile))), 'removed placeholders').toEqual(
        []
      );
      expect(unloaded.filter(id => placeholders.some(tile => tile.id === id))).toEqual([]);
      expect(placeholders.every(tile => tile.content?.source === 'old')).toBe(true);
    } finally {
      view.finalize();
      tileset.finalize();
    }
  });

  it('keeps the content of the visible placeholder tiles when a reload fails', async () => {
    let mode: 'load' | 'block' | 'fail' = 'load';
    const requests: string[] = [];
    const tileset = new SharedTileset2D<TileData, Viewport>({
      getTileData: ({id}: TileLoadProps) => {
        requests.push(id);
        if (mode === 'fail') throw new Error('The server is not available');
        return mode === 'block' ? new Promise<TileData>(() => {}) : {decoded: id, source: 'old'};
      },
      onTileError: () => {}
    });
    const view = new SharedTile2DView(tileset);
    try {
      await loadAll([view], new WebMercatorViewport(VIEW));
      // The tiles of the next zoom level do not load, so their parents stay on the screen.
      mode = 'block';
      view.update(new WebMercatorViewport({...VIEW, zoom: VIEW.zoom + 1}));
      const selected = new Set(view.selectedTiles!);
      const placeholders = tileset.visibleTiles.filter(tile => !selected.has(tile));
      expect(placeholders.length, 'visible parent tiles').toBeGreaterThan(0);

      mode = 'fail';
      requests.length = 0;
      tileset.reloadAll();
      await settle();
      const placeholderIds = placeholders.map(tile => tile.id);
      expect(requests.filter(id => placeholderIds.includes(id))).toEqual([]);
      expect(placeholders.every(tile => tile.content?.source === 'old')).toBe(true);

      // A placeholder loads again when a view selects it.
      mode = 'load';
      await loadAll([view], new WebMercatorViewport(VIEW));
      expect(requests).toEqual(expect.arrayContaining(placeholderIds));
      expect(placeholders.every(tile => tile.isLoaded)).toBe(true);
    } finally {
      view.finalize();
      tileset.finalize();
    }
  });
});
