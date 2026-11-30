// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {readFileSync} from 'fs';
import {fileURLToPath} from 'node:url';
import {BoxPanelContainer, SidebarPanelContainer} from '@deck.gl-community/panels';
import {build} from 'esbuild';
import {describe, expect, it} from 'vitest';
import {DeckCanvas as StandaloneDeckCanvas} from './deck-canvas';
import {DeckCanvas, DeviceTabs, Panel} from './index';
import * as legacy from './legacy';

const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

describe('@deck.gl-community/react entry points', () => {
  it('preserves the root DeckCanvas export and provides an isolated entry point', () => {
    expect(StandaloneDeckCanvas).toBeTypeOf('function');
    expect(DeckCanvas).toBe(StandaloneDeckCanvas);
    expect(packageJson.exports['./deck-canvas']).toEqual({
      types: './dist/deck-canvas.d.ts',
      require: './dist/deck-canvas.cjs',
      import: './dist/deck-canvas.js'
    });
  });

  it('does not import Fiber peers from the DeckCanvas entry point', async () => {
    const {metafile} = await build({
      entryPoints: [fileURLToPath(new URL('./deck-canvas.ts', import.meta.url))],
      bundle: true,
      packages: 'external',
      jsx: 'automatic',
      metafile: true,
      write: false
    });
    const imports = Object.values(metafile!.outputs).flatMap(output =>
      output.imports.map(entry => entry.path)
    );
    expect([...new Set(imports)].sort()).toEqual(['react', 'react/jsx-runtime']);
  });

  it('exports DeviceTabs from the package root', () => {
    expect(DeviceTabs).toBeTypeOf('function');
  });

  it('provides the supported React DOM exports from the legacy subpath', () => {
    expect(Object.keys(legacy).sort()).toEqual(['Panel', 'useReactPanel']);
    expect(packageJson.exports['./legacy']).toEqual({
      types: './dist/legacy.d.ts',
      require: './dist/legacy.cjs',
      import: './dist/legacy.js'
    });
  });

  it('wraps a chosen panel component as a native Fiber widget', () => {
    const box = Panel({
      type: BoxPanelContainer,
      id: 'box',
      viewId: 'main-map',
      title: 'Tools',
      widthPx: 320
    });
    expect(box).toMatchObject({
      type: 'deckWidget',
      props: {
        widget: {
          id: 'box',
          viewId: 'main-map',
          component: expect.any(BoxPanelContainer),
          props: {title: 'Tools', widthPx: 320}
        }
      }
    });

    const sidebar = Panel({type: SidebarPanelContainer, id: 'sidebar', side: 'right'});
    expect(sidebar).toMatchObject({
      type: 'deckWidget',
      props: {widget: {id: 'sidebar', component: expect.any(SidebarPanelContainer)}}
    });
  });
});
