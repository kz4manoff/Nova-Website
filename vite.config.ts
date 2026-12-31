import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  const disableHmr = process.env.DISABLE_HMR === 'true';
  const useSecureProxyWs =
    process.env.VITE_HMR_PROTOCOL === 'wss' || Boolean(process.env.K_SERVICE);

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // Honor DISABLE_HMR=true (set by managed dev environments to prevent flickering).
      // Use Vite 8's server.ws.* API instead of deprecated server.hmr.* socket fields.
      hmr: !disableHmr,
      ws: disableHmr
        ? (false as const)
        : useSecureProxyWs
        ? {
            protocol: 'wss',
            clientPort: 443,
          }
        : {},
      watch: disableHmr ? null : {},
    },
  };
});
