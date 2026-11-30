import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// A API serve o build em /garcom (no Taaki: taakidelivery.com.br/garcom/). Em dev, /api (e o
// Socket.IO em /api/socket.io) vai para a API local pelo proxy. VITE_API_URL = servidor da API
// quando o app tiver domínio próprio (vazio = o mesmo domínio em que o app está aberto).
const API_LOCAL = process.env.API_LOCAL ?? 'http://localhost:3000';

export default defineConfig({
  base: '/garcom/',
  plugins: [react()],
  server: {
    port: 5175,
    // host: true deixa abrir pelo celular na mesma rede (http://<ip do computador>:5175/garcom/).
    host: true,
    proxy: { '/api': { target: API_LOCAL, ws: true } },
  },
});
