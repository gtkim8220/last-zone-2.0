import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { writeFile, mkdir, readFile } from 'node:fs/promises';

// 개발 서버 전용: tools/convert.html 이 만든 glb 를 public/models 에 저장하는 엔드포인트,
// assets-src(원본 FBX) 를 읽게 해 주는 경로
function modelTools() {
  return {
    name: 'lz-model-tools',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__save', async (req, res) => {
        const name = new URL(req.url, 'http://x').searchParams.get('name') || '';
        if (req.method !== 'POST' || !/^[a-z0-9_-]+\.glb$/.test(name)) { res.statusCode = 400; return res.end('bad'); }
        const chunks = []; for await (const c of req) chunks.push(c);
        await mkdir(resolve('public/models'), { recursive: true });
        await writeFile(resolve('public/models', name), Buffer.concat(chunks));
        res.end('ok');
      });
      server.middlewares.use('/__src/', async (req, res) => {
        const f = decodeURIComponent(new URL(req.url, 'http://x').pathname.replace(/^\//, ''));
        if (!/^[\w .-]+\.fbx$/.test(f)) { res.statusCode = 400; return res.end('bad'); }
        try { res.end(await readFile(resolve('assets-src/mixamo', f))); } catch { res.statusCode = 404; res.end('nf'); }
      });
    },
  };
}

export default defineConfig({
  plugins: [modelTools()],
  build: { target: 'es2020', chunkSizeWarningLimit: 2000, assetsInlineLimit: 0 },
  server: { port: 5193, proxy: { '/ws': { target: 'ws://localhost:8080', ws: true } } },
});
