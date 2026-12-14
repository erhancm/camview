import { defineConfig } from 'vite';

// Second Vite pass, run after the workbench build into the same outDir:
// bundles only the CAMView solver bridge page. Kept in the CAMView repo so
// third_party/noburf stays an unmodified upstream checkout.
export default defineConfig({
  base: '/noburf/',
  build: {
    target: 'es2022',
    outDir: '/out',
    emptyOutDir: false,
    rollupOptions: { input: { camview: 'camview.html' } },
  },
  worker: { format: 'es' },
} as never);
