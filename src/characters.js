// 사실적인 병사 모델 (Mixamo → public/models/soldier.glb)
//
// 게임의 병사는 soldier() 가 공·원기둥으로 만든 몸에 humAnim()/humDeath() 가 관절을 돌려서 움직여요.
// 여기서는 그 병사 그룹 안에 glTF 모델을 넣고 원래 몸 메시를 숨긴 뒤,
// humAnim/humDeath 가 불릴 때 속도·상태에 맞는 애니메이션을 재생해요.
// - 하체: 서기 / 걷기 / 뛰기 (속도에 따라 섞음)
// - 상체: 소총 조준 자세 (걷거나 뛰어도 총을 들고 있게)
// - 죽음: 쓰러지는 애니메이션 1회
// 총(u.rifle)은 오른손 위치에 붙여 왼손 쪽을 향하게 매 프레임 맞춰요.
// 이름표·체력바 같은 스프라이트와 총구 섬광은 그대로 써요.
import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

const URL_ = (import.meta.env.BASE_URL || '/') + 'models/soldier.glb';
const HEIGHT = 41;              // 게임 병사 키 (발 0 ~ 머리 꼭대기)
const SRC_HEIGHT = 178;         // 모델 키 (cm)
const SCALE = HEIGHT / SRC_HEIGHT;
const UPPER = /Spine|Neck|Head|Shoulder|Arm|Hand/; // 상체 뼈
const MAX_ACTIVE = 24;
export const GRIP = { x: -2, y: -0.8, z: 0 };          // 동시에 모델을 쓰는 병사 수 상한 (넘으면 원래 몸 사용)

let gltf = null, loading = null, failed = false;
const clips = {};
const active = new Set();
const _v = new T.Vector3(), _w = new T.Vector3(), _m = new T.Matrix4(), _q = new T.Quaternion();

export const state = { enabled: true, count: 0, cam: null };

export function load() {
  if (loading) return loading;
  const l = new GLTFLoader(); l.setMeshoptDecoder(MeshoptDecoder);
  loading = l.loadAsync(URL_).then(g => {
    gltf = g;
    g.scene.traverse(o => {
      if (o.isMesh) {
        o.castShadow = true; o.receiveShadow = false; o.frustumCulled = false;
        for (const m of [].concat(o.material)) { m.envMapIntensity = 0.6; }
      }
    });
    const by = Object.fromEntries(g.animations.map(a => [a.name, a]));
    const part = (c, upper, name) => { const k = c.clone(); k.name = name; k.tracks = k.tracks.filter(t => UPPER.test(t.name) === upper); return k; };
    // 하체용(상체 트랙 제거), 상체용(조준 자세의 상체만)
    for (const n of ['idle', 'walk', 'run']) if (by[n]) clips[n] = part(by[n], false, n + 'L');
    if (by.aim) clips.aimU = part(by.aim, true, 'aimU');
    if (by.death) clips.death = by.death;
    if (by.hit) clips.hitU = part(by.hit, true, 'hitU');
  }).catch(e => { failed = true; console.warn('[last-zone] 병사 모델을 못 불러왔어요. 원래 모양을 써요.', e); });
  return loading;
}

function attach(u) {
  if (!gltf && !failed) { load(); return false; } // 처음 필요할 때 받아요 (화질 '낮음'이면 받지 않음)
  if (!gltf || failed || u.__gl || u.__glNo || active.size >= MAX_ACTIVE) return false;
  const model = SkeletonUtils.clone(gltf.scene);
  model.scale.setScalar(SCALE);
  model.rotation.y = Math.PI / 2; // 모델은 +z, 게임 병사는 +x 를 봐요
  // 원래 몸 메시 숨기기 (총·섬광·스프라이트는 남김)
  const keep = new Set();
  for (const k of ['rifle', 'blade', 'flash']) if (u[k]) u[k].traverse(o => keep.add(o));
  const hidden = [];
  u.traverse(o => { if (o.isMesh && !o.isSprite && !keep.has(o) && o.visible) { o.visible = false; hidden.push(o); } });
  u.add(model);
  const mixer = new T.AnimationMixer(model);
  const A = {};
  for (const n of ['idle', 'walk', 'run']) if (clips[n]) { A[n] = mixer.clipAction(clips[n]); A[n].play(); A[n].setEffectiveWeight(n === 'idle' ? 1 : 0); }
  if (clips.aimU) { A.aimU = mixer.clipAction(clips.aimU); A.aimU.play(); }
  if (clips.death) { A.death = mixer.clipAction(clips.death); A.death.setLoop(T.LoopOnce, 1); A.death.clampWhenFinished = true; }
  const rh = model.getObjectByName('mixamorigRightHand'), lh = model.getObjectByName('mixamorigLeftHand');
  // 총을 붙일 손잡이(오른손 위치에서 왼손을 향함)
  let holder = null;
  if (u.rifle && rh && lh) {
    holder = new T.Group(); u.add(holder);
    const kids = [...u.rifle.children];
    // 원래 총의 손잡이 위치(오른손)를 원점으로 옮겨서 붙여요
    // 총 모델의 손잡이가 오른손에 오도록 살짝 뒤·아래로 (화면 보고 맞춘 값)
    for (const c of kids) { holder.add(c); c.position.set(GRIP.x, GRIP.y, GRIP.z); }
    u.rifle.__lzHolder = holder;
  }
  u.__gl = { model, mixer, A, hidden, rh, lh, holder, t: performance.now(), sp: 0, dead: false };
  active.add(u); state.count = active.size;
  return true;
}

export function detach(u) {
  const g = u.__gl; if (!g) return;
  u.remove(g.model); for (const o of g.hidden) o.visible = true;
  if (g.holder && u.rifle) { for (const c of [...g.holder.children]) { u.rifle.add(c); } u.remove(g.holder); }
  g.mixer.stopAllAction(); u.__gl = null; active.delete(u); state.count = active.size;
}

function dtOf(g) { const now = performance.now(), dt = Math.min(0.25, (now - g.t) / 1000); g.t = now; return dt; }

// 멀리 있는 병사는 애니메이션을 덜 자주 계산해요 (가까우면 매 프레임, 300 넘으면 2프레임, 700 넘으면 4프레임마다)
function skip(u, g) {
  const c = state.cam; if (!c) return false;
  const e = u.matrixWorld.elements, d = Math.hypot(e[12] - c.x, e[14] - c.z);
  const every = d < 300 ? 1 : d < 700 ? 2 : 4;
  g.n = (g.n || 0) + 1;
  return g.n % every !== 0;
}

function fitGun(u, g) {
  if (!g.holder) return;
  // 손 위치를 병사 그룹(u) 좌표로
  u.updateMatrixWorld(true);
  _m.copy(u.matrixWorld).invert();
  _v.setFromMatrixPosition(g.rh.matrixWorld).applyMatrix4(_m);
  _w.setFromMatrixPosition(g.lh.matrixWorld).applyMatrix4(_m);
  g.holder.position.copy(_v);
  // 총은 +x 가 총구 방향. 오른손 → 왼손 방향으로 돌려요
  _w.sub(_v).normalize();
  _q.setFromUnitVectors(new T.Vector3(1, 0, 0), _w);
  g.holder.quaternion.copy(_q);
  g.holder.visible = u.rifle ? u.rifle.visible !== false : true;
}

// humAnim(o, sp, opt) 에서 불러요. true 를 돌려주면 원래 관절 애니메이션을 건너뛰어요.
export function anim(u, sp, opt) {
  if (!state.enabled) { if (u.__gl) detach(u); return false; }
  if (!u.__gl && !attach(u)) return false;
  const g = u.__gl;
  if (!g.dead && skip(u, g)) return true;
  const dt = dtOf(g);
  if (g.dead) { g.dead = false; g.A.death && g.A.death.stop(); for (const n of ['idle', 'walk', 'run']) g.A[n] && g.A[n].play(); g.A.aimU && g.A.aimU.play(); }
  g.sp += ((sp || 0) - g.sp) * Math.min(1, dt * 8);
  const s = opt && opt.sit ? 0 : g.sp;
  // 속도 → 섞는 비율 (게임 단위/초: 걷기 ~25, 뛰기 ~60)
  const wWalk = s < 4 ? 0 : s < 30 ? (s - 4) / 26 : Math.max(0, 1 - (s - 30) / 25);
  const wRun = s < 30 ? 0 : Math.min(1, (s - 30) / 25);
  const wIdle = Math.max(0, 1 - wWalk - wRun);
  g.A.idle && g.A.idle.setEffectiveWeight(wIdle);
  g.A.walk && (g.A.walk.setEffectiveWeight(wWalk), g.A.walk.setEffectiveTimeScale(Math.max(0.6, Math.min(1.6, s / 25))));
  g.A.run && (g.A.run.setEffectiveWeight(wRun), g.A.run.setEffectiveTimeScale(Math.max(0.8, Math.min(1.4, s / 60))));
  g.mixer.update(dt);
  fitGun(u, g);
  return true;
}

// humDeath(o, ft) 에서 불러요.
export function death(u) {
  const g = u.__gl; if (!g) return false;
  const dt = dtOf(g);
  if (!g.dead) {
    g.dead = true;
    for (const n of ['idle', 'walk', 'run', 'aimU']) g.A[n] && g.A[n].stop();
    g.A.death && g.A.death.reset().play();
  }
  g.mixer.update(dt);
  fitGun(u, g);
  return true;
}
