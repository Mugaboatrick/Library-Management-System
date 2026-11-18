import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const workspaceRoot = fileURLToPath(new URL('../', import.meta.url));

// SWC transformer plugin would need separate install
// For now, using standard React plugin

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    fs: { allow: [workspaceRoot] },
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
  },
});