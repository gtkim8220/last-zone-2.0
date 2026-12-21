// 빌드 후 dist/game.js 를 줄여요. 전역 이름(onclick 에서 부르는 함수)은 그대로 두고 공백·문법만 줄입니다.
import { transform } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
const f = 'dist/game.js';
const src = await readFile(f, 'utf8');
const out = await transform(src, { minifyWhitespace: true, minifySyntax: true, minifyIdentifiers: false, target: 'es2020', legalComments: 'none', charset: 'utf8' });
await writeFile(f, out.code);
console.log(`game.js: ${(src.length / 1024) | 0}KB → ${(out.code.length / 1024) | 0}KB`);
