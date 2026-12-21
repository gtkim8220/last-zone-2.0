// 움직이지 않는 물체 자동 고정 (auto-static)
//
// 게임 월드에는 건물·나무·바위처럼 한 번 놓이면 움직이지 않는 물체가 1만 개 넘게 있어요.
// three.js 는 기본으로 매 프레임 모든 물체의 위치 행렬을 다시 계산해서 CPU 시간이 많이 듭니다.
// 여기서는 일정 시간 위치·회전·크기가 그대로인 물체를 찾아 matrixAutoUpdate 를 끄고,
// 나중에 게임 코드가 그 물체를 움직이면(position.x = …, rotation.y = …, lookAt …) 바로 다시 켭니다.
// 물체의 position/rotation/quaternion/scale 객체는 그대로 두고(다른 코드가 참조를 들고 있어도 안전),
// 그 객체의 x/y/z 값에만 감시를 붙여요.

const CHECKS_TO_FREEZE = 3;   // 연속 몇 번 같아야 고정할지
const MIN_GAP_MS = 400;       // 같은 물체를 다시 확인하는 최소 간격
const PER_FRAME = 2500;       // 한 프레임에 확인하는 물체 수
const REBUILD_MS = 2000;      // 물체 목록을 다시 모으는 간격

const snap = new WeakMap();   // obj -> { p:[], q:[], s:[], n, t }
let list = [], cursor = 0, lastRebuild = 0, lastFrame = -1;
export const stats = { frozen: 0, thawed: 0 };

function same(o, d) {
  const p = o.position, q = o.quaternion, s = o.scale;
  return d.p[0] === p.x && d.p[1] === p.y && d.p[2] === p.z &&
    d.q[0] === q._x && d.q[1] === q._y && d.q[2] === q._z && d.q[3] === q._w &&
    d.s[0] === s.x && d.s[1] === s.y && d.s[2] === s.z;
}
function record(o, d) {
  const p = o.position, q = o.quaternion, s = o.scale;
  d.p[0] = p.x; d.p[1] = p.y; d.p[2] = p.z;
  d.q[0] = q._x; d.q[1] = q._y; d.q[2] = q._z; d.q[3] = q._w;
  d.s[0] = s.x; d.s[1] = s.y; d.s[2] = s.z;
}

// Vector3 인스턴스의 x/y/z 를 감시 접근자로 바꾸기 (값 변경 시 thaw)
function watchVec(v, o) {
  const x = v.x, y = v.y, z = v.z;
  v.__lzO = o;
  Object.defineProperty(v, 'x', { configurable: true, enumerable: true, get() { return x; }, set(n) { if (n !== x) { thaw(o); this.x = n; } } });
  Object.defineProperty(v, 'y', { configurable: true, enumerable: true, get() { return y; }, set(n) { if (n !== y) { thaw(o); this.y = n; } } });
  Object.defineProperty(v, 'z', { configurable: true, enumerable: true, get() { return z; }, set(n) { if (n !== z) { thaw(o); this.z = n; } } });
}
function unwatchVec(v) {
  const x = v.x, y = v.y, z = v.z;
  Object.defineProperty(v, 'x', { configurable: true, enumerable: true, writable: true, value: x });
  Object.defineProperty(v, 'y', { configurable: true, enumerable: true, writable: true, value: y });
  Object.defineProperty(v, 'z', { configurable: true, enumerable: true, writable: true, value: z });
  v.__lzO = null;
}

function freeze(o) {
  o.updateMatrix();
  o.matrixAutoUpdate = false;
  o.__lzFrozen = true;
  watchVec(o.position, o);
  watchVec(o.scale, o);
  // 회전은 Euler ↔ Quaternion 이 서로 _onChange 로 맞추므로, 그 콜백을 감싸요.
  const q = o.quaternion, r = o.rotation;
  o.__lzQcb = q._onChangeCallback; o.__lzRcb = r._onChangeCallback;
  q._onChangeCallback = function () { thaw(o); o.__lzQcbRun(); };
  r._onChangeCallback = function () { thaw(o); o.__lzRcbRun(); };
  o.__lzQcbRun = o.__lzQcb; o.__lzRcbRun = o.__lzRcb;
  stats.frozen++;
}

export function thaw(o) {
  if (!o.__lzFrozen) return;
  o.__lzFrozen = false;
  unwatchVec(o.position);
  unwatchVec(o.scale);
  o.quaternion._onChangeCallback = o.__lzQcb;
  o.rotation._onChangeCallback = o.__lzRcb;
  o.matrixAutoUpdate = true;
  o.matrixWorldNeedsUpdate = true;
  const d = snap.get(o); if (d) d.n = -5; // 한동안 다시 고정하지 않기
  stats.frozen--; stats.thawed++;
}

function rebuild(scene) {
  list = [];
  scene.traverse(o => {
    if (o.isCamera || o.isLight || o.isBone || o.isSkinnedMesh) return;
    if (!o.matrixAutoUpdate && !o.__lzFrozen) return; // 게임이 직접 관리하는 물체
    list.push(o);
  });
  cursor = 0;
}

// 매 프레임 렌더 전에 한 번 불러요.
export function step(scene, now) {
  if (now === lastFrame) return; lastFrame = now;
  if (now - lastRebuild > REBUILD_MS) { lastRebuild = now; rebuild(scene); }
  const n = Math.min(PER_FRAME, list.length);
  for (let k = 0; k < n; k++) {
    if (cursor >= list.length) cursor = 0;
    const o = list[cursor++];
    if (o.__lzFrozen || !o.matrixAutoUpdate) continue;
    let d = snap.get(o);
    if (!d) { d = { p: [0, 0, 0], q: [0, 0, 0, 1], s: [1, 1, 1], n: 0, t: now }; record(o, d); snap.set(o, d); continue; }
    if (now - d.t < MIN_GAP_MS) continue;
    d.t = now;
    if (same(o, d)) { if (++d.n >= CHECKS_TO_FREEZE) freeze(o); }
    else { d.n = Math.min(d.n, 0); record(o, d); }
  }
}
