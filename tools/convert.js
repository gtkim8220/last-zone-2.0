// assets-src/mixamo 의 캐릭터 + 애니메이션 FBX 를 하나의 glb 로 합쳐 public/models/soldier.glb 로 저장해요.
// 실행: npm run dev → http://localhost:5193/tools/convert.html → npm run model:optimize
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

const CHARACTER = 'Ch15_nonPBR.fbx';
const CLIPS = { idle: 'Idle.fbx', walk: 'Walking.fbx', run: 'Running.fbx', aim: 'Rifle Aiming Idle.fbx', hit: 'Hit Reaction.fbx', death: 'Death.fbx' };
const TEX = 1024; // 텍스처 최대 크기

const logEl = document.getElementById('log');
const log = (...a) => { logEl.textContent += a.join(' ') + '\n'; console.log(...a); };
window.__convert = { done: false, error: null, report: null };

async function loadFBX(name) {
  const manager = new THREE.LoadingManager();
  const pending = new Promise((res) => { manager.onLoad = res; });
  let started = false; manager.onStart = () => { started = true; };
  const buf = await (await fetch('/__src/' + encodeURIComponent(name))).arrayBuffer();
  const obj = new FBXLoader(manager).parse(buf, '');
  await Promise.race([started ? pending : Promise.resolve(), new Promise(r => setTimeout(r, 15000))]);
  await new Promise(r => setTimeout(r, 300));
  return { obj, bytes: buf.byteLength };
}

// FBX 는 재질 그룹이 수백 개로 쪼개져 있어요(=그리기 수백 번). 재질별로 한 그룹이 되게 인덱스를 다시 정렬해요.
function mergeGroups(g) {
  if (!g.groups || g.groups.length <= 1) return;
  if (!g.index) { const n = g.attributes.position.count, a = new Uint32Array(n); for (let i = 0; i < n; i++) a[i] = i; g.setIndex(new THREE.BufferAttribute(a, 1)); }
  const src = g.index.array, by = new Map();
  for (const gr of g.groups) { const L = by.get(gr.materialIndex) || []; L.push(gr); by.set(gr.materialIndex, L); }
  const out = new Uint32Array(src.length); let o = 0; const groups = [];
  for (const [mi, L] of [...by].sort((a, b) => a[0] - b[0])) {
    const start = o;
    for (const gr of L) { out.set(src.subarray(gr.start, gr.start + gr.count), o); o += gr.count; }
    groups.push({ start, count: o - start, materialIndex: mi });
  }
  g.setIndex(new THREE.BufferAttribute(out.subarray(0, o), 1));
  g.clearGroups(); for (const gr of groups) g.addGroup(gr.start, gr.count, gr.materialIndex);
}

// 걷기·뛰기: 제자리(In Place)로 받았어도 Hips 가 앞뒤로 조금 밀릴 수 있어 x/z 이동을 없애요.
function inPlace(clip) {
  for (const t of clip.tracks) {
    if (/Hips\.position$/.test(t.name)) {
      const v = t.values, x0 = v[0], z0 = v[2];
      for (let i = 0; i < v.length; i += 3) { v[i] = x0; v[i + 2] = z0; }
    }
  }
}

async function run() {
  try {
    log('캐릭터 불러오는 중:', CHARACTER);
    const { obj: char, bytes } = await loadFBX(CHARACTER);
    log('  원본', (bytes / 1e6).toFixed(1), 'MB');
    let meshes = 0, tris = 0, bones = 0; const texs = new Set();
    char.traverse(o => {
      if (o.isMesh) { mergeGroups(o.geometry); meshes++; tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; o.castShadow = true;
        for (const m of [].concat(o.material)) for (const k of ['map', 'normalMap', 'specularMap', 'emissiveMap']) if (m[k]) { texs.add(m[k]); m[k].userData.mimeType = 'image/jpeg'; } }
      if (o.isBone) bones++;
    });
    log('  메시', meshes, '삼각형', tris | 0, '뼈', bones, '텍스처', texs.size, [...texs].map(t => t.image ? t.image.width + 'x' + t.image.height : 'none').join(' '));
    const box = new THREE.Box3().setFromObject(char); const h = box.max.y - box.min.y;
    log('  키(원본 단위)', h.toFixed(1));

    const clips = [];
    for (const [name, file] of Object.entries(CLIPS)) {
      const { obj } = await loadFBX(file);
      const c = obj.animations[0];
      if (!c) { log('  애니메이션 없음:', file); continue; }
      c.name = name;
      if (name === 'walk' || name === 'run') inPlace(c);
      // 캐릭터에 없는 뼈를 가리키는 트랙은 버려요
      c.tracks = c.tracks.filter(t => char.getObjectByName(t.name.split('.')[0]));
      clips.push(c);
      log('  애니메이션', name, c.duration.toFixed(2) + 's', '트랙', c.tracks.length);
    }

    const ex = new GLTFExporter();
    const glb = await ex.parseAsync(char, { binary: true, animations: clips, onlyVisible: true, maxTextureSize: TEX });
    log('glb', (glb.byteLength / 1e6).toFixed(2), 'MB → 저장 중');
    const r = await fetch('/__save?name=soldier-raw.glb', { method: 'POST', body: glb });
    log('저장:', await r.text());
    window.__convert.report = { meshes, tris: tris | 0, bones, height: h, clips: clips.map(c => c.name), bytes: glb.byteLength };
  } catch (e) { log('오류:', e && e.stack || e); window.__convert.error = String(e); }
  window.__convert.done = true;
}
run();
