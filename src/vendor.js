// 라스트 존 2.0 — three.js 를 인터넷(CDN) 대신 함께 묶어서 내보내고,
// 게임 코드(public/game.js)가 쓰던 r128 시절 동작과 같게 보이도록 맞춘 뒤 게임을 불러와요.
import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import * as Freeze from './freeze.js';
import { createQuality } from './quality.js';
import * as Chars from './characters.js';

// 1) 색: r128 은 '#ff0000' 같은 색을 그대로 썼어요. 최신 판은 자동으로 바꾸므로 끕니다.
//    (게임 코드가 필요한 곳에서 직접 convertSRGBToLinear() 를 불러요)
T.ColorManagement.enabled = false;

// 2) 조명: r128(legacy)은 빛 세기에 π 를 곱하고, 거리 감쇠를 "끝 거리까지 서서히" 방식으로 계산했어요.
//    최신 판은 물리 단위라 같은 숫자면 훨씬 어둡게 보여요. 게임 코드의 숫자를 그대로 쓰도록 맞춥니다.
let rendering = false;
const LZ_STATE = { env: 0, freeze: true };
{
  // 렌더링하는 동안에만 세기를 π 배로 돌려줘요. 게임 코드가 읽고 쓰는 값은 원래 숫자 그대로예요.
  for (const C of [T.AmbientLight, T.HemisphereLight, T.DirectionalLight, T.PointLight, T.SpotLight]) {
    Object.defineProperty(C.prototype, 'intensity', {
      configurable: true,
      get() { const v = this._lzI ?? 1; return rendering ? v * Math.PI : v; },
      set(v) { this._lzI = v; },
    });
  }
  // 거리 감쇠를 r128 legacy 공식으로 되돌려요.
  const K = 'lights_pars_begin', src = T.ShaderChunk[K];
  const i0 = src.indexOf('float getDistanceAttenuation('), i1 = src.indexOf('float getSpotAttenuation(');
  if (i0 >= 0 && i1 > i0) {
    T.ShaderChunk[K] = src.slice(0, i0) +
      'float getDistanceAttenuation( const in float lightDistance, const in float cutoffDistance, const in float decayExponent ) {\n' +
      '\tif ( cutoffDistance > 0.0 && decayExponent > 0.0 ) return pow( saturate( - lightDistance / cutoffDistance + 1.0 ), decayExponent );\n' +
      '\treturn 1.0;\n}\n\n' + src.slice(i1);
  } else console.warn('[last-zone] lights_pars_begin 모양이 달라서 감쇠 보정을 건너뜁니다');
}

// 3) 투명 + 양면 재질: 최신 판은 두 번(뒷면, 앞면) 그려서 그리기 횟수가 크게 늘어요. r128 처럼 한 번만 그립니다.
Object.defineProperty(T.Material.prototype, 'forceSinglePass', { configurable: true, get() { return true; }, set() {} });

// 렌더러의 render/compile 은 인스턴스마다 만들어지는 함수라서, 하위 클래스에서 감싸요.
class LZRenderer extends T.WebGLRenderer {
  constructor(p) {
    super(p);
    const r0 = this.render;
    // 큰 장면(게임 월드)을 그릴 때마다 움직이지 않는 물체를 찾아 고정해요.
    this.render = function (scene, camera) {
      if (LZ_STATE.freeze && scene && scene.children.length > 40) Freeze.step(scene, performance.now());
      if (scene && scene.children.length > 40 && camera) Chars.state.cam = camera.position;
      return r0.call(this, scene, camera);
    };
    for (const k of ['render', 'compile']) {
      const f = this[k];
      this[k] = function (...a) {
        const was = rendering; rendering = true;
        try { return f.apply(this, a); } finally { rendering = was; }
      };
    }
    // 화질 설정(해상도 상한, 그림자, 후처리)
    this.render = Quality.attach(this, this.render);
  }
}
const Quality = createQuality(LZ_STATE);

// 4) 환경광(scene.environment): r128 에서는 게임이 만든 환경 맵이 실제로는 빛을 주지 않았고(검은 맵),
//    조명 숫자도 그 상태에 맞춰져 있어요. 최신 판에서는 제대로 동작해서 모든 표면이 하늘색으로 날아가요.
//    기본은 r128 처럼 끄고, 화질 '높음'에서만 약하게 켭니다 (window.LZ3D.env 로 조절).
Object.defineProperty(T.Scene.prototype, 'environment', {
  configurable: true,
  get() { return LZ_STATE.env > 0 ? (this._lzEnv ?? null) : null; },
  set(v) { this._lzEnv = v; },
});
Object.defineProperty(T.Scene.prototype, 'environmentIntensity', {
  configurable: true,
  get() { return (this._lzEnvI ?? 1) * LZ_STATE.env; },
  set(v) { this._lzEnvI = v; },
});

// 5) 게임에서 쓸 추가 도구 (캐릭터 모델, 후처리)
const LZ = {
  GLTFLoader, MeshoptDecoder, SkeletonUtils, mergeGeometries,
  EffectComposer, RenderPass, UnrealBloomPass, GTAOPass, SMAAPass, OutputPass, RoomEnvironment,
  Freeze, Quality, chars: Chars, get freeze() { return LZ_STATE.freeze; }, set freeze(v) { LZ_STATE.freeze = !!v; },
  get env() { return LZ_STATE.env; }, set env(v) { LZ_STATE.env = +v || 0; },
};

// 게임 코드는 전역 THREE 를 쓰는 일반 스크립트예요 (HTML 의 onclick 이 전역 함수를 불러서 모듈로 바꾸지 않아요)
window.THREE = Object.freeze({ ...T, WebGLRenderer: LZRenderer });
window.LZ3D = LZ;

const s = document.createElement('script');
s.src = (import.meta.env.BASE_URL || '/') + 'game.js';
s.async = false;
document.body.appendChild(s);
Quality.mountUI();
// 화질 '낮음'에서는 가벼운 원래 모양을 써요
Object.defineProperty(Chars.state, 'enabled', { get: () => Quality.name !== 'low' });
// 병사 모델은 처음 쓸 때 받아요 (characters.js attach)
