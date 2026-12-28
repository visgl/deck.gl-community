// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

// `onTileUnload` is the place to release resources that `getTileData` created. It must see every
// tile that leaves a `SharedTileset2D`: when the tileset is finalized, when a tile finishes loading
// after it left the cache, and when a layer releases the tileset that it owns.
import {describe, expect, it} from 'vitest';
import {WebMercatorViewport, type Viewport} from '@deck.gl/core';
import {SharedTile2DLayer, SharedTileset2D} from '../../../src/geo-layers';
import {SharedTile2DView} from '../../../src/geo-layers/shared-tile-2d-layer/shared-tile-2d-view';
import type {TileLoadProps} from '../../../src/geo-layers/tileset/types';

type TileData = {id: string};

const VIEW = {width: 512, height: 512, longitude: 10, latitude: 50, zoom: 3};

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

/** Updates the view until its selected tiles are loaded. */
async function loadAll(view: SharedTile2DView<TileData>, viewport: Viewport): Promise<void> {
  for (let i = 0; i < 5; i++) {
    view.update(viewport);
    await settle();
  }
}

/** Tile ids sorted, for comparisons. */
const ids = (tiles: {id: string}[]) => tiles.map(tile => tile.id).sort();

describe('SharedTileset2D onTileUnload', () => {
  it('unloads every cached tile when the tileset is finalized, loaded or loading', async () => {
    const pending: string[] = [];
    const unloadedByOption: string[] = [];
    const unloadedByListener: string[] = [];
    const tileset = new SharedTileset2D<TileData, Viewport>({
      // Tiles of zoom 3 load at once. The other tiles never finish loading.
      getTileData: ({id}: TileLoadProps) => {
        if (id.startsWith('3-')) return {id};
        pending.push(id);
        return new Promise<TileData>(() => {});
      },
      onTileUnload: tile => unloadedByOption.push(tile.id)
    });
    tileset.subscribe({onTileUnload: tile => void unloadedByListener.push(tile.id)});
    const view = new SharedTile2DView(tileset);
    await loadAll(view, new WebMercatorViewport(VIEW));
    await loadAll(view, new WebMercatorViewport({...VIEW, zoom: 4}));
    const cached = ids(tileset.tiles);
    expect(
      tileset.tiles.some(tile => tile.isLoaded),
      'some tiles are loaded'
    ).toBe(true);
    expect(pending.length, 'some tiles are loading').toBeGreaterThan(0);
    expect(unloadedByOption).toEqual([]);

    view.finalize();
    tileset.finalize();
    expect(unloadedByOption.sort()).toEqual(cached);
    expect(unloadedByListener.sort()).toEqual(cached);
    expect(tileset.tiles).toEqual([]);
  });

  it('unloads a tile that finishes loading after it left the cache, and does not report it loaded', async () => {
    const resolvers = new Map<string, (data: TileData) => void>();
    const loaded: string[] = [];
    const unloads: {id: string; content: unknown}[] = [];
    const tileset = new SharedTileset2D<TileData, Viewport>({
      getTileData: ({id}: TileLoadProps) =>
        new Promise<TileData>(resolve => resolvers.set(id, resolve)),
      maxCacheSize: 0
    });
    tileset.subscribe({
      onTileLoad: tile => void loaded.push(tile.id),
      onTileUnload: tile => void unloads.push({id: tile.id, content: tile.content})
    });
    const view = new SharedTile2DView(tileset);
    try {
      view.update(new WebMercatorViewport(VIEW));
      const first = ids(view.selectedTiles!);
      expect(first.length).toBeGreaterThan(0);
      // The request scheduler starts the requests on a later tick.
      await settle();

      // The view moves away while the first tiles load. With no spare cache, they leave it.
      view.update(new WebMercatorViewport({...VIEW, longitude: VIEW.longitude + 120}));
      const cachedIds = new Set(ids(tileset.tiles));
      expect(
        first.some(id => cachedIds.has(id)),
        'the first tiles left the cache'
      ).toBe(false);

      // Only the tiles that were requested before the move have a pending request.
      const requested = first.filter(id => resolvers.has(id));
      expect(requested.length, 'requested first tiles').toBeGreaterThan(0);
      for (const id of requested) resolvers.get(id)!({id});
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(
        loaded.filter(id => first.includes(id)),
        'no load is reported'
      ).toEqual([]);
      // Each first tile is unloaded once it has its content, so a listener can release it.
      for (const id of requested) {
        expect(
          unloads.some(unload => unload.id === id && unload.content !== null),
          `${id} is unloaded with its content`
        ).toBe(true);
      }
    } finally {
      view.finalize();
      tileset.finalize();
    }
  });

  it('unloads the tiles that a reload drops, and removes them from the tile list', async () => {
    const unloaded: string[] = [];
    const tileset = new SharedTileset2D<TileData, Viewport>({
      getTileData: ({id}: TileLoadProps) => ({id})
    });
    const view = new SharedTile2DView(tileset);
    try {
      await loadAll(view, new WebMercatorViewport({...VIEW, longitude: VIEW.longitude + 120}));
      await loadAll(view, new WebMercatorViewport(VIEW));
      const selected = ids(view.selectedTiles!);
      const dropped = ids(tileset.tiles).filter(id => !selected.includes(id));
      expect(dropped.length, 'cached tiles that are not selected').toBeGreaterThan(0);

      tileset.subscribe({onTileUnload: tile => void unloaded.push(tile.id)});
      tileset.reloadAll();
      expect(ids(tileset.tiles)).toEqual(selected);
      expect(unloaded.sort()).toEqual(dropped);
    } finally {
      view.finalize();
      tileset.finalize();
    }
  });
});

describe('SharedTile2DLayer onTileUnload', () => {
  /** A layer with a tileset in its state, and one view that has loaded tiles. */
  async function createLayer(ownsTileset: boolean) {
    const unloaded: string[] = [];
    const layer = new SharedTile2DLayer<TileData>({
      id: 'tiles',
      data: 'https://tiles.example.com/{z}/{x}/{y}.png',
      onTileUnload: tile => void unloaded.push(tile.id)
    }) as any;
    const tileset = new SharedTileset2D<TileData, Viewport>({
      getTileData: ({id}: TileLoadProps) => ({id})
    });
    const view = new SharedTile2DView(tileset);
    layer.state = {
      tileset,
      ownsTileset,
      tilesetViews: new Map([['view', view]]),
      tileLayers: new Map(),
      unsubscribeTilesetEvents: tileset.subscribe({onTileUnload: layer._onTileUnload.bind(layer)})
    };
    await loadAll(view, new WebMercatorViewport(VIEW));
    return {layer, tileset, unloaded};
  }

  it('calls onTileUnload for the tiles of an owned tileset when the layer is finalized', async () => {
    const {layer, tileset, unloaded} = await createLayer(true);
    const cached = ids(tileset.tiles);
    expect(cached.length).toBeGreaterThan(0);

    layer.finalizeState();
    expect(unloaded.sort()).toEqual(cached);
  });

  it('calls onTileUnload for a tile of an owned tileset that loads after the layer is finalized', async () => {
    const unloads: {id: string; content: unknown}[] = [];
    const resolvers = new Map<string, (data: TileData) => void>();
    const layer = new SharedTile2DLayer<TileData>({
      id: 'tiles',
      data: 'https://tiles.example.com/{z}/{x}/{y}.png',
      onTileUnload: tile => void unloads.push({id: tile.id, content: tile.content})
    }) as any;
    // This loader ignores the abort signal, so its data arrives after the release.
    const tileset = new SharedTileset2D<TileData, Viewport>({
      getTileData: ({id}: TileLoadProps) =>
        new Promise<TileData>(resolve => resolvers.set(id, resolve))
    });
    const view = new SharedTile2DView(tileset);
    layer.state = {
      tileset,
      ownsTileset: true,
      tilesetViews: new Map([['view', view]]),
      tileLayers: new Map(),
      unsubscribeTilesetEvents: tileset.subscribe({onTileUnload: layer._onTileUnload.bind(layer)})
    };
    view.update(new WebMercatorViewport(VIEW));
    // The request scheduler starts the requests on a later tick.
    await settle();
    const requested = [...resolvers.keys()];
    expect(requested.length, 'pending requests').toBeGreaterThan(0);

    layer.finalizeState();
    for (const [id, resolve] of resolvers) resolve({id});
    await new Promise(resolve => setTimeout(resolve, 50));

    for (const id of requested) {
      expect(
        unloads.some(unload => unload.id === id && unload.content !== null),
        `${id} is unloaded with its late content`
      ).toBe(true);
    }
  });

  it('keeps the tiles of a shared tileset that it does not own', async () => {
    const {layer, tileset, unloaded} = await createLayer(false);
    const cached = ids(tileset.tiles);

    layer.finalizeState();
    expect(unloaded).toEqual([]);
    expect(ids(tileset.tiles)).toEqual(cached);
    tileset.finalize();
    expect(unloaded, 'the layer no longer listens').toEqual([]);
  });

  it('ignores the late result of a request that a second reload replaces', async () => {
    let version = 1;
    let blocked = false;
    const finish: (() => void)[] = [];
    // The loader ignores the abort signal.
    const tileset = new SharedTileset2D<TileData & {version: number}, Viewport>({
      getTileData: ({id}: TileLoadProps) => {
        const data = {id, version};
        return blocked ? new Promise(resolve => finish.push(() => resolve(data))) : data;
      }
    });
    const view = new SharedTile2DView(tileset);
    try {
      await loadAll(view, new WebMercatorViewport(VIEW));
      blocked = true;
      version = 2;
      tileset.reloadAll();
      view.update(new WebMercatorViewport(VIEW));
      await settle();
      view.update(new WebMercatorViewport({...VIEW, zoom: 4}));
      const selected = new Set(view.selectedTiles!);
      const placeholders = tileset.visibleTiles.filter(tile => !selected.has(tile));
      expect(placeholders.length, 'visible parent tiles').toBeGreaterThan(0);
      expect(placeholders.every(tile => tile.isLoading)).toBe(true);

      version = 3;
      tileset.reloadAll();
      const loaded: string[] = [];
      tileset.subscribe({onTileLoad: tile => void loaded.push(tile.id)});
      finish.forEach(resolve => resolve());
      await settle();
      expect(loaded.filter(id => placeholders.some(tile => tile.id === id))).toEqual([]);
      expect(placeholders.map(tile => tile.content?.version)).toEqual(placeholders.map(() => 1));

      blocked = false;
      await loadAll(view, new WebMercatorViewport(VIEW));
      expect(placeholders.map(tile => tile.content?.version)).toEqual(placeholders.map(() => 3));
    } finally {
      view.finalize();
      tileset.finalize();
    }
  });
});
