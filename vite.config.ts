import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  base: './',
  server: { port: 5177 },
  build: { target: 'es2022', rolldownOptions: { input: ['index.html','render.html'] } },
})
