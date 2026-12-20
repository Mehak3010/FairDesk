import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Vite build for the entrant and verify pages. Output goes to dist/ and is
// published to S3 behind CloudFront.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    sourcemap: false,
    assetsDir: '',
  },
});
