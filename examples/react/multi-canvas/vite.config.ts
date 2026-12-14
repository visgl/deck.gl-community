import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {fileURLToPath} from 'node:url';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@deck.gl-community/react/deck-canvas': fileURLToPath(
        new URL('../../../modules/react/src/deck-canvas.ts', import.meta.url)
      ),
      '@deck.gl-community/widgets': fileURLToPath(
        new URL('../../../modules/widgets/src/index.ts', import.meta.url)
      ),
      '@deck.gl-community/panels': fileURLToPath(
        new URL('../../../modules/panels/src/index.ts', import.meta.url)
      )
    },
    dedupe: [
      'react',
      'react-dom',
      '@deck.gl/core',
      '@deck.gl/layers',
      '@deck.gl/geo-layers',
      '@luma.gl/core',
      '@luma.gl/engine'
    ]
  }
});
