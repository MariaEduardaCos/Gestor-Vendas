import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

export default defineConfig(({ mode }) => {
  // HTTPS liga um certificado local autoassinado: o navegador do celular só libera
  // a câmera em conexão segura. Use `npm run dev:celular` (modo "celular") para testar
  // o leitor no celular. HTTPS=1 continua funcionando, para quem já usava assim.
  const comHttps = mode === 'celular' || process.env.HTTPS === '1';

  // Para onde o Vite encaminha /api e /ws. Os testes de navegador usam uma API separada.
  const alvoApi = process.env.API_PROXY_URL || 'http://localhost:3333';

  return {
    plugins: [react(), ...(comHttps ? [basicSsl()] : [])],
    server: {
      port: Number(process.env.WEB_PORT) || 3000,
      host: true,
      proxy: {
        '/api': {
          target: alvoApi,
          changeOrigin: true
        },
        '/ws': {
          target: alvoApi.replace(/^http/, 'ws'),
          ws: true
        }
      }
    }
  };
});
