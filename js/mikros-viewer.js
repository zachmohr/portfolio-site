// ============================================
// MIKROS VIEWER - realistic, rigged GLB viewer
// Drives the four mechanisms baked into mikros-animated.glb:
//   CanopyLower, HatchOpen, RearDoorOpen, CouchToBed
// Usage: <div class="mikros-viewer" data-src="…/mikros-animated.glb"></div>
// Needs the same three@0.161 import map the project pages already have.
// ============================================
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const CSS = `
.mikros-viewer{border:1px solid #E0E0E0;background:#fff;color:#0A0A0A;margin-bottom:1rem;font-family:'IBM Plex Mono',ui-monospace,monospace}
.mikros-stage{position:relative;aspect-ratio:16/10;overflow:hidden;background:#fff}
.mikros-stage canvas{position:absolute;inset:0;width:100%!important;height:100%!important;display:block;touch-action:pan-y;cursor:grab}
.mikros-stage canvas:active{cursor:grabbing}
.mikros-load{position:absolute;inset:auto 1rem 1rem;font-size:.8125rem;color:#555}
.mikros-bar{display:flex;flex-wrap:wrap;gap:.5rem;padding:.75rem;border-top:1px solid #E0E0E0}
.mikros-bar button{font:500 .8125rem/1.2 'IBM Plex Mono',ui-monospace,monospace;min-height:44px;padding:0 .9rem;background:#fff;color:#0A0A0A;border:1px solid #0A0A0A;border-radius:0;cursor:pointer}
.mikros-bar button:hover{background:#F0F0F0}
.mikros-bar button[aria-pressed=true]{background:#2563EB;border-color:#2563EB;color:#fff}
.mikros-bar button:focus-visible{outline:3px solid #2563EB;outline-offset:2px}
.mikros-bar button:disabled{opacity:.45;cursor:default}
.mikros-gap{flex:1 1 0}
@media(max-width:600px){.mikros-stage{aspect-ratio:1/1}.mikros-gap{flex-basis:100%;height:0}.mikros-bar button{flex:1 1 40%}}`;

// [camera xyz, target xyz, vertical fov] in metres, Y up
const VIEWS = {
  outside: [[6.3, 1.5, 8.7], [-1.8, 0.7, 0], 19.5],
  rear: [[-11.6, 1.9, 7.2], [-2.75, 1.02, 0], 20.5],
  couch: [[-6.7, 2.45, 1.25], [-2.7, 0.62, -0.1], 38],
  inside: [[-4.3, 1.56, 0.28], [-1.35, 1.0, -0.05], 62]
};

function softboxEnvironment(renderer) {
  // The same idea as the studio stills: a grey room with a few bright panels.
  const s = new THREE.Scene();
  s.background = new THREE.Color(0.40, 0.41, 0.42);
  const panel = (x, y, z, w, h, v) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    m.material.color.setScalar(v);
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    s.add(m);
  };
  panel(0, 6, 1, 8, 4, 4.2);
  panel(6, 2.4, 6, 4, 6, 3.6);
  panel(-7, 2.2, 5, 3.4, 6, 3.0);
  panel(5, 2, -7, 3, 6, 2.6);
  panel(-6, 2, -6, 3, 6, 2.2);
  panel(0, -5, 0, 14, 14, 0.42);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const tex = pmrem.fromScene(s, 0.02).texture;
  pmrem.dispose();
  return tex;
}

function floorShadowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.filter = 'blur(22px)';
  g.fillStyle = 'rgba(0,0,0,.62)';
  g.fillRect(62, 84, 132, 88);
  return new THREE.CanvasTexture(c);
}

export function initMikrosViewer(root) {
  if (root.dataset.ready) return;
  root.dataset.ready = '1';
  if (!document.getElementById('mikros-viewer-css')) {
    const st = document.createElement('style');
    st.id = 'mikros-viewer-css';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  root.innerHTML = `
    <div class="mikros-stage"><p class="mikros-load" role="status">Loading model…</p></div>
    <div class="mikros-bar" role="group" aria-label="Camper mechanisms">
      <button type="button" data-part="canopy" aria-pressed="false">Raise canopy</button>
      <button type="button" data-part="hatch" aria-pressed="false">Open hatch</button>
      <button type="button" data-part="door" aria-pressed="false">Open rear door</button>
      <button type="button" data-part="bed" aria-pressed="false">Couch to bed</button>
      <span class="mikros-gap"></span>
      <button type="button" data-tour aria-pressed="false">Play all</button>
      <button type="button" data-view="outside">Outside</button>
      <button type="button" data-view="inside">Inside</button>
    </div>`;
  const stage = root.querySelector('.mikros-stage');
  const status = root.querySelector('.mikros-load');
  const buttons = [...root.querySelectorAll('button')];
  buttons.forEach((b) => { b.disabled = true; });

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch (err) {
    status.textContent = 'This browser can’t show the 3D model.';
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;   // keeps the finish colours true on white
  renderer.domElement.setAttribute('role', 'img');
  renderer.domElement.setAttribute('aria-label', root.getAttribute('aria-label') || 'Interactive 3D model of the Mikros camper. Drag to orbit.');
  stage.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  scene.environment = softboxEnvironment(renderer);
  const camera = new THREE.PerspectiveCamera(24, 1.6, 0.05, 80);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.enablePan = false;
  controls.enableZoom = false;                  // never trap page scroll
  controls.maxPolarAngle = Math.PI * 0.515;

  const sun = new THREE.DirectionalLight(0xfff8ef, 1.55);
  sun.position.set(2.2, 7.5, 5.2);
  sun.target.position.set(-2.2, 0.4, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 1, far: 18 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 5;
  scene.add(sun, sun.target);

  const GROUND = -0.48;
  const catcher = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), new THREE.ShadowMaterial({ opacity: 0.2 }));
  catcher.rotation.x = -Math.PI / 2;
  catcher.position.set(-2.4, GROUND, 0);
  catcher.receiveShadow = true;
  const contact = new THREE.Mesh(new THREE.PlaneGeometry(6.6, 5.4), new THREE.MeshBasicMaterial({ map: floorShadowTexture(), transparent: true, depthWrite: false }));
  contact.rotation.x = -Math.PI / 2;
  contact.position.set(-2.45, GROUND + 0.002, 0);
  scene.add(catcher, contact);

  // ---------- mechanisms. t: 0 = first frame of the clip, 1 = last
  const part = {
    canopy: { clip: 'CanopyLower', t: 1, goal: 1, on: 0, labels: ['Raise canopy', 'Lower canopy'] },
    hatch: { clip: 'HatchOpen', t: 0, goal: 0, on: 1, labels: ['Open hatch', 'Close hatch'] },
    door: { clip: 'RearDoorOpen', t: 0, goal: 0, on: 1, labels: ['Open rear door', 'Close rear door'] },
    bed: { clip: 'CouchToBed', t: 0, goal: 0, on: 1, labels: ['Couch to bed', 'Bed to couch'] }
  };
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let mixer = null;
  let view = null;
  let dirty = true;
  let visible = true;
  let tour = null;

  function sync() {
    for (const [k, p] of Object.entries(part)) {
      const b = root.querySelector(`[data-part="${k}"]`);
      const on = p.goal === p.on;
      b.setAttribute('aria-pressed', String(on));
      b.textContent = p.labels[on ? 1 : 0];
    }
    const t = root.querySelector('[data-tour]');
    t.setAttribute('aria-pressed', String(Boolean(tour)));
    t.textContent = tour ? 'Stop' : 'Play all';
  }
  function set(k, on) {
    const p = part[k];
    p.goal = on ? p.on : 1 - p.on;
    // The hatch skirt overlaps the rear door, so the hatch always opens first and closes last.
    if (k === 'door' && on) part.hatch.goal = 1;
    if (k === 'hatch' && !on) part.door.goal = 0;
    dirty = true;
    sync();
  }
  function go(name) {
    const v = VIEWS[name];
    const wide = camera.aspect < 1.25 && name !== 'inside' ? 1.4 : 1;
    view = {
      t: reduced.matches ? 1 : 0,
      p0: camera.position.clone(), q0: controls.target.clone(), f0: camera.fov,
      p1: new THREE.Vector3(...v[0]), q1: new THREE.Vector3(...v[1]), f1: v[2] * wide
    };
    controls.minPolarAngle = name === 'inside' ? 1.1 : 0.15;
    dirty = true;
  }
  const settled = () => Object.values(part).every((p) => p.t === p.goal) && !view;

  // ---------- "Play all": raise, open, make the bed, then pack it all away
  const TOUR = [
    [() => { set('canopy', true); go('outside'); }, 700],
    [() => { set('hatch', true); go('rear'); }, 300],
    [() => { set('door', true); }, 300],
    [() => { go('couch'); }, 300],
    [() => { set('bed', true); }, 1200],
    [() => { set('bed', false); }, 400],
    [() => { go('rear'); set('hatch', false); }, 300],
    [() => { go('outside'); set('canopy', false); }, 0]
  ];
  function stopTour() { if (tour) { tour = null; sync(); } }
  function stepTour(dt) {
    if (!tour || !settled()) return;
    if ((tour.wait -= dt * 1000) > 0) return;
    const s = TOUR[tour.i++];
    if (!s) { stopTour(); return; }
    s[0]();
    tour.wait = s[1];
  }

  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.tour !== undefined) {
      if (tour) stopTour(); else { tour = { i: 0, wait: 0 }; sync(); }
      return;
    }
    stopTour();
    if (b.dataset.view === 'inside') { set('canopy', true); set('door', true); go('inside'); return; }
    if (b.dataset.view) { go(b.dataset.view); return; }
    const k = b.dataset.part;
    const on = part[k].goal !== part[k].on;
    set(k, on);
    if (k === 'bed') { set('canopy', true); set('door', true); go('couch'); }
    if ((k === 'hatch' || k === 'door') && on) go('rear');
    if (k === 'canopy') go('outside');
  });
  controls.addEventListener('start', () => { view = null; stopTour(); });
  controls.addEventListener('change', () => { dirty = true; });

  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    dirty = true;
  }
  new ResizeObserver(resize).observe(stage);
  new IntersectionObserver((en) => { visible = en[0].isIntersecting; dirty = true; }, { rootMargin: '100px' }).observe(stage);

  const smooth = (x) => x * x * (3 - 2 * x);
  let last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!visible || !mixer) return;
    stepTour(dt);
    for (const [k, p] of Object.entries(part)) {
      if (p.t === p.goal) continue;
      const up = p.goal > p.t;
      if (k === 'door' && up && part.hatch.t < 0.6) continue;
      if (k === 'hatch' && !up && part.door.t > 0.02) continue;
      const d = reduced.matches ? 1 : dt / p.action.getClip().duration;
      p.t = up ? Math.min(p.goal, p.t + d) : Math.max(p.goal, p.t - d);
      p.action.time = p.t * p.action.getClip().duration;
      dirty = true;
    }
    if (view) {
      view.t = Math.min(1, view.t + dt / 1.7);
      const e = smooth(view.t);
      camera.position.lerpVectors(view.p0, view.p1, e);
      controls.target.lerpVectors(view.q0, view.q1, e);
      camera.fov = view.f0 + (view.f1 - view.f0) * e;
      camera.updateProjectionMatrix();
      if (view.t === 1) view = null;
      dirty = true;
    }
    controls.update();
    if (!dirty) return;
    dirty = false;
    mixer.update(0);
    renderer.render(scene, camera);
  }

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  // Load embedded textures through <img>, not fetch(): the site's connect-src policy blocks blob: fetches.
  loader.register((parser) => {
    parser.textureLoader = new THREE.TextureLoader(parser.options.manager);
    return { name: 'MIKROS_img_textures' };
  });
  loader.load(root.dataset.src, (gltf) => {
    const model = gltf.scene;
    model.traverse((o) => {
      if (!o.isMesh) return;
      const m = o.material;
      const glass = m.name.startsWith('Glass');
      o.castShadow = !glass && !m.name.startsWith('LED');
      o.receiveShadow = !glass;
      if (m.sheen) m.sheen = 0;
      if (glass) { m.depthWrite = false; m.envMapIntensity = 1.2; }
      if (m.aoMap) m.aoMapIntensity = 1;
      for (const t of [m.map, m.normalMap]) if (t) t.anisotropy = 8;
      m.envMapIntensity = glass ? 1.2 : 0.95;
    });
    scene.add(model);
    mixer = new THREE.AnimationMixer(model);
    for (const p of Object.values(part)) {
      p.action = mixer.clipAction(THREE.AnimationClip.findByName(gltf.animations, p.clip));
      p.action.play();
      p.action.paused = true;
      p.action.time = p.t * p.action.getClip().duration;
    }
    resize();
    go('outside');
    view.t = 1;
    status.remove();
    buttons.forEach((b) => { b.disabled = false; });
    sync();
    set('canopy', true);                        // arrive in road mode, then pop up
    root.dispatchEvent(new CustomEvent('mikros:ready'));
  }, (e) => {
    status.textContent = `Loading model… ${(e.loaded / 1048576).toFixed(1)} MB`;
  }, () => { status.textContent = 'The 3D model didn’t load. Refresh to try again.'; });

  requestAnimationFrame(frame);
  root.mikros = { set, go, part, camera, controls };
}

// Start each viewer (and its 3.6 MB model) only when it scrolls near the screen.
const near = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) { near.unobserve(e.target); initMikrosViewer(e.target); }
}, { rootMargin: '400px' });
const boot = () => document.querySelectorAll('.mikros-viewer[data-src]:not([data-seen])').forEach((el) => {
  el.dataset.seen = '1';
  near.observe(el);
});
boot();
new MutationObserver(boot).observe(document.documentElement, { childList: true, subtree: true });
