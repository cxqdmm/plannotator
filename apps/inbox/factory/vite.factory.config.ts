/**
 * The digital-factory page（owner 2026-12-09「全新页面模块,不动现有管家页」）: one
 * self-contained HTML file at /factory, mounting only the factory app
 * (packages/inbox/factory). Built beside the window into dist/
 * (build:hook copies it to apps/hook/dist/factory.html), with the window's
 * shared plugins and aliases. Everything stays inline (viteSingleFile), like
 * the surface and the Shape page.
 */
import path from 'path';
import { defineConfig, mergeConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { sharedConfig } from '../vite.config';

export default mergeConfig(
  sharedConfig,
  defineConfig({
    esbuild: { charset: 'ascii' },
    plugins: [viteSingleFile()],
    resolve: {
      alias: [{ find: /^@plannotator\/inbox\/(.+)$/, replacement: path.resolve(__dirname, '../../../packages/inbox/$1') }],
    },
    build: {
      emptyOutDir: false,
      rollupOptions: {
        input: path.resolve(__dirname, 'factory.html'),
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  }),
);
