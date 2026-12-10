// المشهد، والتنقل بين المحطات، والواجهة.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { chapters, skies, islands } from './data.js';
import { makeSky, makeClouds, makeRoute, buildIslands, loadModels } from './world.js';

// ---------- المحرك ----------
const canvas = document.getElementById('scene');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (e) {
  location.replace('plain.html');
  throw e;
}
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2('#d9a877', 0.004);
const camera = new THREE.PerspectiveCamera(48, innerWidth / innerHeight, 0.5, 4000);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.55, 0.6, 0.92);
composer.addPass(bloom);
composer.addPass(new OutputPass());

// ---------- الضوء والسماء ----------
const sun = new THREE.DirectionalLight('#ffffff', 3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -48, right: 48, top: 48, bottom: -48, near: 10, far: 400 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight('#ffffff', '#444444', 1);
scene.add(hemi);

const { sky, stars, moon, uniforms } = makeSky();
scene.add(sky, stars, moon);
const clouds = makeClouds();
scene.add(clouds);
const { groups, fx, hit } = buildIslands(scene);
const route = makeRoute();
scene.add(route.ghost, route.tube, route.orb);

// حالة السماء الحالية، تُمزج بين فصل وآخر
const toState = (s) => ({
  top: new THREE.Color(s.top), mid: new THREE.Color(s.mid), bottom: new THREE.Color(s.bottom), fog: new THREE.Color(s.fog),
  fogDensity: s.fogDensity, sunColor: new THREE.Color(s.sun[0]), sunI: s.sun[1], elev: s.sun[2], azim: s.sun[3],
  hemiSky: new THREE.Color(s.hemi[0]), hemiGround: new THREE.Color(s.hemi[1]), hemiI: s.hemi[2], stars: s.stars, exposure: s.exposure,
});
const lerpState = (a, b, t) => {
  const o = {};
  for (const k in a) o[k] = a[k].isColor ? a[k].clone().lerp(b[k], t) : a[k] + (b[k] - a[k]) * t;
  return o;
};
let skyNow = toState(skies.makkah), skyFrom = skyNow, skyTo = skyNow;
const sunDir = new THREE.Vector3();
function applySky(s, focus) {
  uniforms.top.value.copy(s.top); uniforms.mid.value.copy(s.mid); uniforms.bottom.value.copy(s.bottom);
  uniforms.sunColor.value.copy(s.sunColor);
  const e = THREE.MathUtils.degToRad(s.elev), a = THREE.MathUtils.degToRad(s.azim);
  sunDir.set(Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a));
  uniforms.sunDir.value.copy(sunDir);
  scene.fog.color.copy(s.fog); scene.fog.density = s.fogDensity;
  sun.color.copy(s.sunColor); sun.intensity = s.sunI;
  sun.target.position.copy(focus);
  sun.position.copy(focus).addScaledVector(sunDir.clone().setY(Math.max(sunDir.y, 0.35)).normalize(), 160);
  hemi.color.copy(s.hemiSky); hemi.groundColor.copy(s.hemiGround); hemi.intensity = s.hemiI;
  stars.material.opacity = s.stars; moon.material.opacity = Math.min(1, s.stars * 1.4);
  renderer.toneMappingExposure = s.exposure;
  clouds.material.color.copy(s.hemiSky).lerp(new THREE.Color('#ffffff'), 0.55);
}

// ---------- الكاميرا ----------
const V = (a) => new THREE.Vector3(...a);
function viewOf(i) {
  if (i < 0) return { pos: V([260, 120, 200]), look: V([0, -5, -60]) };
  const c = chapters[i], base = c.island ? V(islands[c.island].pos) : new THREE.Vector3();
  // على الشاشات الطولية تبتعد الكاميرا حتى تظهر الجزيرة كاملة
  const aspect = innerWidth / innerHeight, k = aspect < 1 ? 1 + (1 - aspect) * 1.1 : 1;
  const look = base.clone().add(V(c.look));
  return { pos: look.clone().add(V(c.cam).sub(V(c.look)).multiplyScalar(k)), look };
}
let current = -1;
const cam = { pos: viewOf(-1).pos, look: viewOf(-1).look };
let flight = null; // { from, to, t, dur, lift }
let routeU = 0, routeTarget = 0;

function go(i, instant = false) {
  i = Math.max(0, Math.min(chapters.length - 1, i));
  if (i === current && !instant) return;
  const to = viewOf(i);
  const dist = cam.pos.distanceTo(to.pos);
  flight = { from: { pos: cam.pos.clone(), look: cam.look.clone() }, to, t: 0,
    dur: instant || reduced ? 0.001 : Math.min(1.4 + dist / 160, 3.6), lift: Math.min(dist * 0.22, 70) };
  skyFrom = skyNow; skyTo = toState(skies[chapters[i].sky]);
  current = i;
  routeTarget = i < 5 ? route.stops[i] : 1;
  if (chapters[i].id === 'return') routeTarget = 1;
  renderPanel(i);
  localStorage.setItem('myworld-chapter', chapters[i].id);
  history.replaceState(null, '', '#' + chapters[i].id);
}
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

// ---------- الواجهة ----------
const panel = document.getElementById('panel');
const hotbar = document.getElementById('hotbar');
const place = document.getElementById('place');
const accents = { makkah: '#e7bf6a', kc: '#f08a6c', dammam: '#5fd3c6', jeddah: '#f0915f', return: '#f5c36a', law: '#e7bf6a' };

chapters.forEach((c, i) => {
  const b = document.createElement('button');
  b.innerHTML = `<small>${i + 1}</small><b>${c.glyph}</b>${c.short}`;
  b.style.setProperty('--c', accents[c.id]);
  b.addEventListener('click', () => go(i));
  b.setAttribute('aria-label', `${c.kicker}: ${c.title}`);
  hotbar.appendChild(b);
});

const esc = (s) => s.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
function renderPanel(i) {
  const c = chapters[i];
  document.documentElement.style.setProperty('--accent', accents[c.id]);
  [...hotbar.children].forEach((b, j) => b.classList.toggle('on', i === j));
  place.textContent = c.title;
  panel.classList.add('swap');
  setTimeout(() => {
    const story = c.story.map((p) => `<p>${esc(p).replace('(In-house Lawyer)', '(<bdi dir="ltr" class="nw">In-house Lawyer</bdi>)')}</p>`).join('');
    const facts = (c.facts || []).map(([k, v, s]) => `<div class="fact"><div class="k">${k}</div><div class="v"><bdi>${v}</bdi></div><div class="s">${s}</div></div>`).join('');
    const badges = c.badges ? `<div class="badges">${c.badges.map((b) => `<span class="badge">${b}</span>`).join('')}</div>` : '';
    const verse = c.verse.map(([a, b]) => `<span>${a}</span><i></i><span>${b}</span>`).join('');
    const nextBtn = i < chapters.length - 1
      ? `<button class="next" data-next>المحطة التالية: ${chapters[i + 1].short} ←</button>`
      : `<button class="next" data-first>من البداية: مكة ↺</button>`;
    panel.innerHTML = `
      <div class="kicker">${c.kicker}${c.years ? `<span>${c.years}</span>` : ''}</div>
      <h2>${c.title}</h2><div class="en">${c.en}</div>
      <div class="tagline">${c.tagline}</div>
      ${story}${facts ? `<div class="facts">${facts}</div>` : ''}${badges}
      <div class="verse">${verse}</div>
      ${nextBtn}`;
    panel.scrollTop = 0;
    panel.classList.remove('swap');
  }, current === i ? 280 : 0);
}
panel.addEventListener('click', (e) => {
  if (e.target.closest('[data-next]')) go(current + 1);
  if (e.target.closest('[data-first]')) go(0);
});

// أسماء الجزر فوق كل جزيرة
const labelsEl = document.getElementById('labels');
const labelHeight = { makkah: 38, kc: 34, dammam: 18, jeddah: 22 };
const labels = Object.entries(islands).map(([key, c]) => {
  const el = document.createElement('div');
  el.className = 'label'; el.innerHTML = `<b>${c.label}</b><small>${c.labelEn.toUpperCase()}</small>`;
  el.addEventListener('click', () => goIsland(key));
  labelsEl.appendChild(el);
  return { el, key, at: V(c.pos).add(new THREE.Vector3(0, labelHeight[key], 0)) };
});
function goIsland(key) {
  if (key === 'makkah') return go(current === 4 || current === 0 ? current : 0);
  go(chapters.findIndex((c) => c.island === key));
}

// ---------- الإدخال ----------
let started = false, lastWheel = 0;
addEventListener('wheel', (e) => {
  if (!started || panel.contains(e.target) && panel.scrollHeight > panel.clientHeight) return;
  const now = performance.now();
  if (now - lastWheel < 1100 || Math.abs(e.deltaY) < 12) return;
  lastWheel = now; go(current + (e.deltaY > 0 ? 1 : -1));
}, { passive: true });
addEventListener('keydown', (e) => {
  if (!started) { if (e.key === 'Enter') enter(); return; }
  const digits = '١٢٣٤٥٦';
  if (['ArrowDown', 'ArrowLeft', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); go(current + 1); }
  else if (['ArrowUp', 'ArrowRight', 'PageUp'].includes(e.key)) { e.preventDefault(); go(current - 1); }
  else if (/^[1-6]$/.test(e.key)) go(+e.key - 1);
  else if (digits.includes(e.key)) go(digits.indexOf(e.key));
});
let touchY = null;
addEventListener('touchstart', (e) => { touchY = panel.contains(e.target) ? null : e.touches[0].clientY; }, { passive: true });
addEventListener('touchend', (e) => {
  if (!started || touchY === null) return;
  const dy = touchY - e.changedTouches[0].clientY;
  if (Math.abs(dy) > 50) go(current + (dy > 0 ? 1 : -1));
  touchY = null;
});
const mouse = new THREE.Vector2(), ray = new THREE.Raycaster();
let pointer = { x: 0, y: 0 };
addEventListener('pointermove', (e) => { pointer = { x: e.clientX / innerWidth - 0.5, y: e.clientY / innerHeight - 0.5 }; });
canvas.addEventListener('click', (e) => {
  if (!started) return;
  mouse.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const h = ray.intersectObjects(hit, false)[0];
  if (h) goIsland(h.object.userData.island);
});

// ---------- البداية ----------
const enterBtn = document.getElementById('enter');
const bar = document.getElementById('bar');
function enter() {
  if (started || enterBtn.disabled) return;
  started = true;
  document.getElementById('title').classList.add('hidden');
  for (const el of ['panel', 'hotbar', 'hint']) document.getElementById(el).classList.remove('hidden');
  document.querySelector('.top').classList.remove('hidden');
  setTimeout(() => document.getElementById('hint').classList.add('hidden'), 7000);
  const fromHash = chapters.findIndex((c) => '#' + c.id === location.hash);
  const saved = chapters.findIndex((c) => c.id === localStorage.getItem('myworld-chapter'));
  go(fromHash >= 0 ? fromHash : saved >= 0 ? saved : 0);
}
enterBtn.addEventListener('click', enter);
if (localStorage.getItem('myworld-chapter') && !location.hash) {
  const c = chapters.find((x) => x.id === localStorage.getItem('myworld-chapter'));
  if (c && c.id !== 'makkah') enterBtn.textContent = `أكمل الرحلة: ${c.short}`;
}
let placed = {};
loadModels(groups, (p) => { bar.style.width = Math.round(p * 100) + '%'; }).then((m) => {
  placed = m;
  enterBtn.disabled = false;
  document.querySelector('.load').style.opacity = 0;
  if (new URLSearchParams(location.search).has('go')) enter();
});

// ---------- الحلقة ----------
const clock = new THREE.Clock();
const tmp = new THREE.Vector3(), focus = new THREE.Vector3();
let offsetNow = 0, offsetYNow = 0;
function frame() {
  const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime;

  if (flight) {
    flight.t = Math.min(flight.t + dt / flight.dur, 1);
    const k = ease(flight.t);
    cam.pos.lerpVectors(flight.from.pos, flight.to.pos, k);
    cam.pos.y += Math.sin(Math.PI * k) * flight.lift;
    cam.look.lerpVectors(flight.from.look, flight.to.look, k);
    skyNow = lerpState(skyFrom, skyTo, k);
    if (flight.t >= 1) flight = null;
  }
  if (!started) { // دوران بطيء حول العالم خلف شاشة البداية
    const a = t * 0.04;
    cam.pos.set(Math.sin(a) * 280, 110, -60 + Math.cos(a) * 280);
  }
  // تمايل خفيف ومتابعة المؤشر
  const sway = started ? 1 : 0;
  tmp.copy(cam.pos).sub(cam.look).applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.sin(t * 0.15) * 0.05 * sway - pointer.x * 0.08 * sway);
  camera.position.copy(cam.look).add(tmp);
  camera.position.y += -pointer.y * 3 * sway + Math.sin(t * 0.4) * 0.4;
  camera.lookAt(cam.look);
  // تُزاح الصورة لتبقى الجزيرة بجانب اللوحة لا تحتها
  const w = innerWidth, h = innerHeight, shift = started ? 1 : 0;
  offsetNow += ((w > 760 ? 0.18 * w : 0) * shift - offsetNow) * Math.min(dt * 3, 1);
  offsetYNow += ((w > 760 ? 0 : 0.24 * h) * shift - offsetYNow) * Math.min(dt * 3, 1);
  camera.setViewOffset(w, h, offsetNow, offsetYNow, w, h);

  focus.copy(cam.look);
  applySky(skyNow, focus);

  // طريق الرحلة والنجمة التي تمشي عليه
  routeU += (routeTarget - routeU) * Math.min(dt * 1.6, 1);
  route.setProgress(routeU);
  route.orb.position.copy(route.curve.getPointAt(Math.min(Math.max(routeU, 0), 1)));
  route.orb.scale.setScalar(1 + Math.sin(t * 3) * 0.15);

  // حركة صغيرة: صخور طافية، ومراكب، ونوارس، وجسيمات
  for (const g of Object.values(groups)) {
    g.position.y = g.userData.baseY ??= g.position.y;
    g.position.y = g.userData.baseY + Math.sin(t * 0.5 + g.position.x) * 0.35;
    for (const o of g.children) {
      if (o.userData.float) o.position.y = o.userData.float.base + Math.sin(t * 0.6 + o.userData.float.phase) * o.userData.float.amp;
      if (o.userData.bob) { o.position.y = -0.6 + Math.sin(t * 1.2) * 0.12; o.rotation.z = Math.sin(t * 0.9) * 0.04; }
    }
    if (g.userData.gulls) for (const b of g.userData.gulls.children) {
      const u = b.userData.gull, a = t * u.speed + u.phase;
      b.position.set(Math.cos(a) * u.r, u.h + Math.sin(t * 2 + u.phase) * 0.6, Math.sin(a) * u.r);
      b.rotation.y = -a; b.scale.y = 0.6 + Math.abs(Math.sin(t * 6 + u.phase));
    }
  }
  for (const f of fx) f(dt);

  // أسماء الجزر
  for (const l of labels) {
    tmp.copy(l.at).add(groups[l.key].position).sub(V(islands[l.key].pos));
    tmp.project(camera);
    const here = current >= 0 && chapters[current].island === l.key;
    const far = camera.position.distanceTo(groups[l.key].position) > 330;
    const vis = started && !here && !far && tmp.z < 1 && Math.abs(tmp.x) < 1.1 && Math.abs(tmp.y) < 1.1;
    l.el.style.opacity = vis ? 1 : 0;
    l.el.style.pointerEvents = vis ? 'auto' : 'none';
    if (vis) l.el.style.left = `${(tmp.x * 0.5 + 0.5) * innerWidth}px`, l.el.style.top = `${(-tmp.y * 0.5 + 0.5) * innerHeight}px`;
  }

  composer.render(dt);
  requestAnimationFrame(frame);
}
applySky(skyNow, cam.look);
frame();

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight);
});
