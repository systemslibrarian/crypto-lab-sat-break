import { defineConfig } from 'vitest/config';
import pyodideAssets from 'crypto-lab-hidden-bit/vite-pyodide';
import pythonKit from 'crypto-lab-hidden-bit/vite-python-kit';

export default defineConfig({
  plugins: [
    pyodideAssets(),
    pythonKit({ directory: 'python', fileName: 'sat-break-python-kit.zip', prefix: 'sat-break-python-kit' }),
  ],
  base: '/crypto-lab-sat-break/',
  build: { target: 'es2022' },
  worker: { format: 'es' },
  test: { include: ['src/**/*.test.ts'], environment: 'node', testTimeout: 120_000 },
});
