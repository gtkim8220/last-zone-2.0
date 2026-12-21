// 화질 설정 (낮음 / 보통 / 높음) + 높음에서 후처리(블룸, MSAA)
//
// - 낮음: 해상도 배율 최대 0.75, 그림자 갱신 멈춤, 후처리 없음 → 저사양 노트북·태블릿
// - 보통: 해상도 배율 최대 1.25, 원래 게임과 같은 그림자 → 기본값
// - 높음: 해상도 배율 최대 2, 블룸(밝은 빛 번짐) + 4x MSAA, 금속에 약한 환경 반사
//
// 게임은 매 프레임 ren.render(sc, cam) 을 불러요. 높음일 때는 그 호출을 가로채서
// EffectComposer 로 그린 뒤 화면에 내보냅니다. 메뉴·미니맵처럼 작은 장면은 그대로 그려요.
import * as T from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

export const PRESETS = {
  low: { label: '낮음', maxDpr: 0.75, shadows: false, post: false, env: 0 },
  mid: { label: '보통', maxDpr: 1.25, shadows: true, post: false, env: 0 },
  high: { label: '높음', maxDpr: 2, shadows: true, post: true, env: 0.2 },
};
const KEY = 'lz-quality';

export function createQuality(state) {
  let name = localStorage.getItem(KEY);
  if (!PRESETS[name]) name = (navigator.hardwareConcurrency || 4) <= 4 || /Mobi|Android|iPad|iPhone/.test(navigator.userAgent) ? 'low' : 'mid';
  let lastScene = null, setPR0 = null;
  let ren = null, composer = null, renderPass = null, bloom = null, inComposer = false;
  const preset = () => PRESETS[name];

  function apply() {
    state.env = preset().env;
    if (!ren) return;
    // 해상도 배율을 이 화질의 기본값으로 (낮음 → 높음으로 바꿀 때 다시 올라가게). 게임의 자동 조절은 이 상한 안에서 움직여요
    if (setPR0) setPR0(Math.min(window.devicePixelRatio || 1, preset().maxDpr));
    if (!preset().post && composer) { composer.dispose(); composer = null; }
    // 환경 반사·그림자 설정이 바뀌면 재질을 새로 고쳐요 (최신 three 에서 값이 안 바뀌는 경우가 있어서)
    if (lastScene) lastScene.traverse(o => { const m = o.material; if (m) for (const x of [].concat(m)) x.needsUpdate = true; });
  }

  function ensureComposer(scene, camera) {
    const size = ren.getSize(new T.Vector2()), dpr = ren.getPixelRatio();
    if (!composer) {
      const rt = new T.WebGLRenderTarget(size.x * dpr, size.y * dpr, { type: T.HalfFloatType, samples: 4 });
      composer = new EffectComposer(ren, rt);
      renderPass = new RenderPass(scene, camera);
      // strength 는 약하게: 해·불꽃·네온·총구 섬광 같은 밝은 곳만 살짝 번지게
      bloom = new UnrealBloomPass(new T.Vector2(size.x, size.y), 0.3, 0.4, 1.0);
      composer.addPass(renderPass);
      composer.addPass(bloom);
      composer.addPass(new OutputPass());
      composer.__size = '';
    }
    renderPass.scene = scene; renderPass.camera = camera;
    const key = size.x + 'x' + size.y + '@' + dpr;
    if (composer.__size !== key) { composer.__size = key; composer.setPixelRatio(dpr); composer.setSize(size.x, size.y); }
  }

  // 렌더러가 만들어질 때 불러요 (vendor.js 의 LZRenderer 에서)
  function attach(r, renderFn) {
    ren = r;
    const setPR = r.setPixelRatio.bind(r); setPR0 = setPR;
    r.setPixelRatio = (v) => setPR(Math.min(v, preset().maxDpr));
    // 낮음: 그림자 갱신을 멈춰요 (게임이 매 프레임 needsUpdate 를 켜도 무시)
    // 낮음: 그림자를 20번에 한 번만 다시 그려요 (게임이 매 프레임 needsUpdate 를 켜도)
    const sm = r.shadowMap; let nu = sm.needsUpdate, cnt = 0;
    Object.defineProperty(sm, 'needsUpdate', { configurable: true, get() { return preset().shadows ? nu : (nu && ++cnt % 20 === 0); }, set(v) { nu = v; } });
    let au = sm.autoUpdate;
    Object.defineProperty(sm, 'autoUpdate', { configurable: true, get() { return preset().shadows ? au : false; }, set(v) { au = v; } });
    apply();
    // 메인 장면을 그릴 때 높음이면 후처리로
    return function (scene, camera) {
      if (scene && scene.isScene && scene.children.length > 40) lastScene = scene;
      if (preset().post && !inComposer && r.getRenderTarget() === null && scene && scene.isScene && scene.children.length > 40 && camera && camera.isPerspectiveCamera) {
        ensureComposer(scene, camera);
        inComposer = true;
        try { composer.render(); } finally { inComposer = false; }
        return;
      }
      return renderFn.call(r, scene, camera);
    };
  }

  function set(n) { if (!PRESETS[n]) return; name = n; localStorage.setItem(KEY, n); apply(); ui && ui.update(); }

  // 화면 왼쪽 위 작은 버튼 (메뉴 화면에서만 보여요)
  let ui = null;
  function mountUI() {
    const wrap = document.createElement('div');
    wrap.id = 'lzq';
    wrap.innerHTML = '<style>#lzq{position:fixed;left:8px;top:calc(env(safe-area-inset-top,0px) + 8px);z-index:20;font:700 13px system-ui;display:flex;gap:4px;align-items:center;background:#000a;color:#fff;padding:4px 6px;border-radius:10px}#lzq button{font:700 13px system-ui;padding:4px 8px;border-radius:8px;border:1px solid #fff6;background:#fff2;color:#fff;cursor:pointer}#lzq button.on{background:#ff8c2a;border-color:#ff8c2a}</style><span>화질</span>';
    const btns = {};
    for (const k of Object.keys(PRESETS)) {
      const b = document.createElement('button'); b.textContent = PRESETS[k].label; b.onclick = () => set(k);
      wrap.appendChild(b); btns[k] = b;
    }
    const vols = [];
    // 음량: 효과음 / 음악 (game.js 의 sndVol·SVOL)
    for (const [k, label] of [['sfx', '효과음'], ['mus', '음악']]) {
      const l = document.createElement('label');
      l.style.cssText = 'display:flex;align-items:center;gap:3px;margin-left:6px';
      l.innerHTML = `<span>${label}</span>`;
      const r = document.createElement('input');
      r.type = 'range'; r.min = '0'; r.max = '1'; r.step = '0.05'; r.style.width = '64px';
      r.value = String(window.SVOL ? window.SVOL[k] : 1);
      r.oninput = () => { if (typeof window.sndVol === 'function') window.sndVol(k, +r.value); };
      l.appendChild(r); wrap.appendChild(l); vols.push([k, r]);
    }
    document.body.appendChild(wrap);
    const menu = document.getElementById('menu');
    ui = { update() { for (const k in btns) btns[k].classList.toggle('on', k === name); } };
    ui.update();
    const vis = () => { if (window.SVOL && !wrap.dataset.v) { wrap.dataset.v = 1; for (const [k, r] of vols) r.value = String(window.SVOL[k]); } wrap.style.display = menu && !menu.hidden && getComputedStyle(menu).display !== 'none' ? 'flex' : 'none'; };
    vis(); setInterval(vis, 500);
  }

  return { attach, set, mountUI, get name() { return name; }, PRESETS };
}
