import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // ES-module workers so the worker can import the WebAssembly engine.
  worker: { format: 'es' },
  server: { port: 5173, strictPort: true },
});
