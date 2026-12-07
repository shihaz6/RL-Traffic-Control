import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    // The WebAssembly package lives in ../bindings/wasm/pkg, outside this folder.
    // Allow Vite to serve files from the repository root.
    fs: { allow: ['..'] },
  },
});
