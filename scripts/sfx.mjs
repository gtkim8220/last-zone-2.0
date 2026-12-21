// 녹음 소리 만들기: assets-src/sfx/<이름>/ 안의 wav·ogg·flac·mp3 → public/sfx/<이름>_N.mp3 + index.json
//
// 이름(폴더): gun_pistol gun_magnum gun_smg gun_rifle gun_shotgun gun_mg gun_sniper boom boom_big step
// 폴더 하나에 여러 파일을 넣으면 게임이 무작위로 골라 씀 (발소리는 4~8개 추천).
// 없는 폴더는 게임이 코드로 만든 소리를 그대로 씀.
// 필요: ffmpeg (brew install ffmpeg)
import { execFileSync } from 'node:child_process';
import { readdirSync, mkdirSync, writeFileSync, rmSync, existsSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

const SRC = 'assets-src/sfx', OUT = 'public/sfx';
// 이름별 최대 길이(초): 앞쪽 무음을 자르고 이 길이에서 서서히 줄임
const MAX = { step: 0.45, boom: 3.5, boom_big: 5, gun_smg: 0.7, gun_mg: 0.75, gun_rifle: 1.0, gun_pistol: 1.0, gun_magnum: 1.2, gun_shotgun: 1.3, gun_sniper: 1.8 };
const maxOf = (k) => MAX[k] ?? 1.6;

if (!existsSync(SRC)) { console.error(`${SRC} 폴더가 없어요`); process.exit(1); }
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const files = {};
let bytes = 0;
for (const k of readdirSync(SRC)) {
  const dir = join(SRC, k);
  if (!statSync(dir).isDirectory()) continue;
  const ins = readdirSync(dir).filter((f) => /\.(wav|ogg|flac|mp3|aif|aiff)$/i.test(f)).sort();
  ins.forEach((f, i) => {
    const out = `${k}_${i + 1}.mp3`, len = maxOf(k);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', join(dir, f), '-ac', '1', '-ar', '44100',
      '-af', `silenceremove=start_periods=1:start_threshold=-45dB,atrim=0:${len},afade=t=out:st=${Math.max(0, len - Math.min(0.4, len / 3))}:d=${Math.min(0.4, len / 3)},loudnorm=I=-14:TP=-1:LRA=11`,
      '-b:a', '96k', join(OUT, out)]);
    (files[k] ||= []).push(out);
    bytes += statSync(join(OUT, out)).size;
    console.log(`${k.padEnd(12)} ${f} → ${out}`);
  });
}
writeFileSync(join(OUT, 'index.json'), JSON.stringify({ files }, null, 1));
console.log(`\n${Object.keys(files).length}종류, ${Object.values(files).flat().length}개, ${(bytes / 1024).toFixed(0)} KB`);
