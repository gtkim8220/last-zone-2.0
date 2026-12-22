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
const MAX_ACTIVE = 32;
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

// 자리 반납: 화면에서 빠진 병사(죽어서 치운 적 등)의 모델 자리를 돌려받고,
// 그래도 꽉 차면 새 병사보다 확실히 먼 병사(쓰러진 병사 먼저)에게서 넘겨받아요.
function inScene(o) { while (o) { if (o.isScene) return true; o = o.parent; } return false; }
function distOf(o) { const c = state.cam; if (!c) return 0; o.updateWorldMatrix(true, false); const e = o.matrixWorld.elements; return Math.hypot(e[12] - c.x, e[14] - c.z); }
let lastFree = 0;
function free(u) {
  for (const o of [...active]) if (!inScene(o)) detach(o);
  if (active.size < MAX_ACTIVE) return true;
  const now = performance.now();
  // 1) 쓰러진 지 2.5초 넘은 시체: 가장 먼 것부터 자리를 내주고 사라져요 (원래 몸으로 바뀌어 보이지 않게)
  let corpse = null, cd = -1;
  for (const o of active) { const g = o.__gl; if (g.dead && now - g.deadAt > 2500) { const d = distOf(o); if (d > cd) { cd = d; corpse = o; } } }
  if (corpse) { detach(corpse); corpse.visible = false; corpse.__glGone = 1; return true; }
  if (now - lastFree < 250) return false; // 산 병사끼리 넘겨받기는 0.25초에 한 번만 (자리를 계속 주고받지 않게)
  lastFree = now;
  // 2) 살아 있는 병사끼리는 새 병사보다 확실히 먼 병사에게서 넘겨받아요
  const du = distOf(u);
  let worst = null, wd = -1;
  for (const o of active) { if (o.__gl.dead) continue; const d = distOf(o); if (d > wd) { wd = d; worst = o; } }
  if (!worst || wd < du + 150) return false;
  detach(worst); return true;
}

// ---------- 옷 색: 위장복(Ch15_body) 재질에 꾸미기 옷 색·팀 색을 곱해요 ----------
const tints = new Map();
export function clothMat(src, hex) {
  if (!hex) return src;
  const key = src.uuid + hex; let m = tints.get(key);
  if (!m) {
    m = src.clone(); const c = new T.Color(hex).convertSRGBToLinear();
    // 회색 위장 무늬 × 옷 색 (무늬가 남도록 살짝 밝게)
    m.color.setRGB(Math.min(1.6, .12 + c.r * 1.9), Math.min(1.6, .12 + c.g * 1.9), Math.min(1.6, .12 + c.b * 1.9));
    tints.set(key, m);
  }
  return m;
}
function tint(model, hex) { model.traverse(o => { if (o.isMesh && o.material && o.material.name === 'Ch15_body') o.material = clothMat(o.material, hex); }); }

// ---------- 모자·가방: 원래 병사의 모자(hatG)·가방(bagG)을 모델의 머리·등뼈에 붙여요 ----------
const _qa = new T.Quaternion(), _qb = new T.Quaternion(), _pa = new T.Vector3();
function boneInU(u, bone, pos, quat) {
  u.updateWorldMatrix(true, false); bone.updateWorldMatrix(true, false);
  _m.copy(u.matrixWorld).invert();
  pos.setFromMatrixPosition(bone.matrixWorld).applyMatrix4(_m);
  if (quat) { u.getWorldQuaternion(_qa).invert(); bone.getWorldQuaternion(quat); quat.premultiply(_qa); }
}
function pinPrep(u, g, grp, bone, center, lift) {
  if (!grp || !bone) return null;
  const P = { grp, bone, parent: grp.parent, pos: grp.position.clone(), quat: grp.quaternion.clone(), off: new T.Vector3(), qb: new T.Quaternion(), lift };
  const p = new T.Vector3(); boneInU(u, bone, p, P.qb);
  P.off.set(0, center, 0).sub(p).applyQuaternion(P.qb.clone().invert()); // 뼈 기준 자리
  u.add(grp); grp.position.set(0, center, 0); grp.quaternion.identity();
  return P;
}
function pinFit(u, P) {
  if (!P) return;
  boneInU(u, P.bone, _pa, _qb);
  P.grp.position.copy(P.off).applyQuaternion(_qb).add(_pa); P.grp.position.y += P.lift;
  P.grp.quaternion.copy(_qb).multiply(_qa.copy(P.qb).invert());
}
function pinUndo(P) { if (!P) return; P.parent.add(P.grp); P.grp.position.copy(P.pos); P.grp.quaternion.copy(P.quat); P.grp.visible = true; }

function attach(u) {
  if (!gltf && !failed) { load(); return false; } // 처음 필요할 때 받아요 (화질 '낮음'이면 받지 않음)
  if (!gltf || failed || u.__gl || u.__glNo) return false;
  if (active.size >= MAX_ACTIVE && !free(u)) return false;
  const model = SkeletonUtils.clone(gltf.scene);
  model.scale.setScalar(SCALE);
  model.rotation.y = Math.PI / 2; // 모델은 +z, 게임 병사는 +x 를 봐요
  // 원래 몸 메시 숨기기 (총·섬광·스프라이트는 남김)
  const keep = new Set();
  for (const k of ['rifle', 'blade', 'flash', 'hatG', 'bagG']) if (u[k]) u[k].traverse(o => keep.add(o));
  const hidden = [];
  u.traverse(o => { if (o.isMesh && !o.isSprite && !keep.has(o) && o.visible) { o.visible = false; hidden.push(o); } });
  u.add(model);
  tint(model, u.userData && u.userData.cloth);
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
  model.updateMatrixWorld(true);
  const head = model.getObjectByName('mixamorigHead'), sp2 = model.getObjectByName('mixamorigSpine2');
  const hat = pinPrep(u, null, u.hatG, head, 37.4, 1.0), bag = pinPrep(u, null, u.bagG, sp2, 27.4, 0);
  if (hat && u.userData && u.userData.hat === 'helmet') u.hatG.visible = false; // 모델이 이미 헬멧을 써요
  u.__gl = { model, mixer, A, hidden, rh, lh, holder, hat, bag, t: performance.now(), sp: 0, dead: false };
  active.add(u); state.count = active.size;
  return true;
}

export function detach(u) {
  const g = u.__gl; if (!g) return;
  u.remove(g.model); for (const o of g.hidden) o.visible = true;
  if (g.holder && u.rifle) { for (const c of [...g.holder.children]) { u.rifle.add(c); } u.remove(g.holder); }
  pinUndo(g.hat); pinUndo(g.bag);
  g.mixer.stopAllAction(); g.mixer.uncacheRoot(g.model); u.__gl = null; active.delete(u); state.count = active.size;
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
  if (u.__glGone) { u.__glGone = 0; u.visible = true; } // 다시 살아난 경우 (부활·재사용)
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
  fitGun(u, g); pinFit(u, g.hat); pinFit(u, g.bag);
  return true;
}

// humDeath(o, ft) 에서 불러요.
export function death(u) {
  if (u.__glGone) { u.visible = false; return true; } // 자리를 내주고 치운 시체
  const g = u.__gl; if (!g) return false;
  const dt = dtOf(g);
  if (!g.dead) {
    g.dead = true; g.deadAt = performance.now();
    for (const n of ['idle', 'walk', 'run', 'aimU']) g.A[n] && g.A[n].stop();
    g.A.death && g.A.death.reset().play();
  }
  g.mixer.update(dt);
  fitGun(u, g); pinFit(u, g.hat); pinFit(u, g.bag);
  return true;
}

// ---------- 1인칭 팔: 모델의 오른쪽 아래팔·장갑 낀 손을 조준 자세 그대로 잘라 내요 ----------
// game.js 의 fpArm() 좌표계에 맞춰요: 손목이 원점 근처, 손가락은 -z, 팔은 +z (화면으로 보며 맞춤).
// (왼팔은 fpArm 이 x 를 뒤집어서 같은 모양을 거울처럼 써요)
let fpParts = null;
export const FP = { len: 5.6, wrist: 0.8, reach: 9.5 }; // 손 길이(손목~가운데 손끝), 손목 자리, 팔 길이(게임 단위)
export function fpArm() {
  if (!gltf) return null;
  if (fpParts) return fpParts;
  const sc = SkeletonUtils.clone(gltf.scene);
  sc.updateMatrixWorld(true);
  const W0 = n => new T.Vector3().setFromMatrixPosition(sc.getObjectByName('mixamorig' + n).matrixWorld);
  const handLen = W0('RightHand').distanceTo(W0('RightHandMiddle4')); // 손가락을 편 기본 자세에서 길이를 재요
  if (clips.aimU) { const mx = new T.AnimationMixer(sc); mx.clipAction(clips.aimU).play(); mx.update(0.2); }
  sc.updateMatrixWorld(true);
  const B = n => sc.getObjectByName('mixamorig' + n), W = (o, v = new T.Vector3()) => v.setFromMatrixPosition(o.matrixWorld);
  const o = W(B('RightHand')), mid = W(B('RightHandMiddle1')), tip = W(B('RightHandMiddle4')), ix = W(B('RightHandIndex1')), pk = W(B('RightHandPinky1'));
  const el = W(B('RightForeArm'));
  const zf = el.clone().sub(o).normalize();                     // 손목 → 팔꿈치 방향 → +z (원래 1인칭 팔처럼 곧게)
  const sx = pk.clone().sub(ix); sx.sub(zf.clone().multiplyScalar(sx.dot(zf))).normalize(); // 새끼 쪽 → +x
  const yf = new T.Vector3().crossVectors(zf, sx);              // 오른손 좌표계
  const k = FP.len / handLen;
  const toFp = (p, out) => { const d = p.clone().sub(o); return out.set(-d.dot(sx) * k, -d.dot(yf) * k, d.dot(zf) * k + FP.wrist); }; // x·y 를 뒤집어 원래 1인칭 손과 같은 방향(손등 위)
  const parts = [], v = new T.Vector3(), q = new T.Vector3();
  sc.traverse(m => {
    if (!m.isSkinnedMesh) return;
    const want = new Set(m.skeleton.bones.map((b, i) => /RightForeArm|RightHand/.test(b.name) ? i : -1).filter(i => i >= 0));
    const g = m.geometry, P = g.attributes.position, UV = g.attributes.uv, SI = g.attributes.skinIndex, SW = g.attributes.skinWeight, I = g.index;
    const ok = new Uint8Array(P.count), out = new Float32Array(P.count * 3);
    for (let i = 0; i < P.count; i++) {
      let w = 0; for (let j = 0; j < 4; j++) if (want.has(SI.getComponent(i, j))) w += SW.getComponent(i, j);
      if (w < 0.5) continue;
      m.getVertexPosition(i, v); v.applyMatrix4(m.matrixWorld); toFp(v, q);
      if (q.z > FP.reach) continue; // 팔꿈치 근처까지만
      ok[i] = 1; out.set([q.x, q.y, q.z], i * 3);
    }
    const map = new Map(), pos = [], uv = [], idx = [];
    const add = i => { let n = map.get(i); if (n === undefined) { n = map.size; map.set(i, n); pos.push(out[i * 3], out[i * 3 + 1], out[i * 3 + 2]); uv.push(UV.getX(i), UV.getY(i)); } return n; };
    for (let t = 0; t < I.count; t += 3) { const a = I.getX(t), b = I.getX(t + 1), c = I.getX(t + 2); if (ok[a] && ok[b] && ok[c]) idx.push(add(a), add(b), add(c)); }
    if (!idx.length) return;
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx); geo.computeVertexNormals();
    const mat = m.material.clone(); mat.envMapIntensity = 0.6;
    parts.push({ geo, mat, body: m.material.name === 'Ch15_body' });
  });
  fpParts = parts;
  return parts;
}
export const ready = () => !!gltf;
