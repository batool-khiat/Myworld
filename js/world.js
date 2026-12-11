// بناء العالم: السماء، والجزر الطافية، وما عليها، وطريق الرحلة.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { islands, models } from './data.js';

// عشوائية ثابتة: الشكل نفسه في كل زيارة
export function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mats = new Map();
function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!mats.has(key)) mats.set(key, new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.9, metalness: 0, ...opts }));
  return mats.get(key);
}
function glow(color, strength = 3) {
  const m = new THREE.MeshBasicMaterial({ color });
  m.color.multiplyScalar(strength); // أكثر من ١ ليتوهّج مع البلوم
  return m;
}
function mesh(geo, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
// يمدّ إحداثيات النسيج على الصندوق حتى يتكرر النقش بحسب الحجم
function tiledBox(w, h, d, tile = 4) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv, n = g.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const side = Math.abs(n.getX(i)) > 0.5 ? d : w;
    uv.setXY(i, uv.getX(i) * side / tile, uv.getY(i) * h / tile);
  }
  return g;
}
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// ================= السماء =================
export function makeSky() {
  const uniforms = {
    top: { value: new THREE.Color() }, mid: { value: new THREE.Color() }, bottom: { value: new THREE.Color() },
    sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunColor: { value: new THREE.Color() },
  };
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1600, 32, 16),
    new THREE.ShaderMaterial({
      uniforms, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `
        uniform vec3 top, mid, bottom, sunColor, sunDir; varying vec3 vDir;
        void main(){
          float h = vDir.y;
          vec3 c = h > 0.0 ? mix(mid, top, pow(smoothstep(0.0, 0.75, h), 0.8)) : mix(mid, bottom, smoothstep(0.0, -0.35, h));
          c = mix(c, bottom, exp(-abs(h) * 9.0) * 0.55);
          float s = max(dot(vDir, normalize(sunDir)), 0.0);
          c += sunColor * (pow(s, 900.0) * 6.0 + pow(s, 18.0) * 0.35);
          gl_FragColor = vec4(c, 1.0);
        }`,
    }),
  );
  sky.renderOrder = -1;

  // النجوم
  const r = rng(7), n = 1800, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const u = r() * 2 - 1, a = r() * Math.PI * 2, y = Math.abs(u) * 0.95 + 0.05;
    const s = Math.sqrt(1 - y * y);
    pos.set([Math.cos(a) * s * 1400, y * 1400, Math.sin(a) * s * 1400], i * 3);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const stars = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));

  // الهلال
  const moonTex = canvasTex(128, 128, (x, w, h) => {
    x.fillStyle = '#fff6dc'; x.beginPath(); x.arc(64, 64, 52, 0, Math.PI * 2); x.fill();
    x.globalCompositeOperation = 'destination-out'; x.beginPath(); x.arc(86, 50, 46, 0, Math.PI * 2); x.fill();
  });
  const moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: moonTex, transparent: true, fog: false, depthWrite: false }));
  moon.scale.setScalar(70); moon.position.set(-500, 520, -900);
  moon.material.color.multiplyScalar(2.2);

  return { sky, stars, moon, uniforms };
}

// ================= الجزيرة =================
function islandBase(key, cfg) {
  const g = new THREE.Group();
  const r = rng(key.length * 97 + cfg.radius), R = cfg.radius;
  // السطح
  const top = mesh(new THREE.CylinderGeometry(R, R * 0.97, 2.4, 44, 1), mat(cfg.ground), 0, -1.2, 0);
  top.userData.island = key;
  g.add(top);
  // الصخر المعلّق تحت الجزيرة
  const cone = new THREE.ConeGeometry(R * 0.98, R * 1.5, 22, 7, true);
  cone.rotateX(Math.PI); cone.translate(0, -2.4 - R * 0.75, 0);
  const p = cone.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    if (y > -2.5) continue; // الحافة العليا تبقى ملتصقة بالسطح
    const k = 1 + (r() - 0.5) * 0.35;
    p.setXYZ(i, p.getX(i) * k, y + (r() - 0.5) * 2.5, p.getZ(i) * k);
  }
  cone.computeVertexNormals();
  g.add(mesh(cone, mat(cfg.rock)));
  // طبقة تربة بين السطح والصخر
  g.add(mesh(new THREE.CylinderGeometry(R * 0.97, R * 0.9, 2.2, 22, 1), mat(new THREE.Color(cfg.rock).lerp(new THREE.Color(cfg.ground), 0.4).getStyle()), 0, -3.4, 0));
  // صخور طافية حول الجزيرة
  for (let i = 0; i < 9; i++) {
    const a = r() * Math.PI * 2, d = R * (1.25 + r() * 0.8), s = 0.8 + r() * 2.4;
    const rock = mesh(new THREE.DodecahedronGeometry(s, 0), mat(cfg.rock), Math.cos(a) * d, -6 - r() * 16, Math.sin(a) * d);
    rock.rotation.set(r() * 3, r() * 3, r() * 3);
    rock.userData.float = { base: rock.position.y, phase: r() * 6, amp: 0.6 + r() };
    g.add(rock);
  }
  // حصى وأعشاب صغيرة
  for (let i = 0; i < 40; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * R * 0.92;
    const pebble = mesh(new THREE.DodecahedronGeometry(0.15 + r() * 0.35, 0), mat(cfg.rock), Math.cos(a) * d, 0.05, Math.sin(a) * d);
    g.add(pebble);
  }
  return g;
}

function palm(r, h = 7, lean = 0.15) {
  const g = new THREE.Group();
  const trunk = new THREE.CylinderGeometry(0.22, 0.38, h, 6, 4);
  trunk.translate(0, h / 2, 0);
  const p = trunk.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setX(i, p.getX(i) + Math.pow(y / h, 2) * lean * h); }
  trunk.computeVertexNormals();
  g.add(mesh(trunk, mat('#8a6a48')));
  const crown = new THREE.Vector3(lean * h, h, 0);
  const fronds = [];
  for (let i = 0; i < 9; i++) {
    const f = new THREE.ConeGeometry(0.55, 4.2, 4); f.scale(1, 1, 0.18);
    f.translate(0, 2.1, 0); f.rotateZ(-1.15 - r() * 0.5); f.rotateY((i / 9) * Math.PI * 2 + r() * 0.3);
    f.translate(crown.x, crown.y, crown.z); fronds.push(f);
  }
  g.add(mesh(mergeGeometries(fronds), mat('#4f7f3a')));
  for (let i = 0; i < 4; i++) {
    const d = mesh(new THREE.IcosahedronGeometry(0.28, 0), mat('#c7752c'), crown.x + Math.cos(i * 1.6) * 0.45, h - 0.5, Math.sin(i * 1.6) * 0.45);
    g.add(d);
  }
  return g;
}

function tree(r, colors) {
  const g = new THREE.Group(), h = 2.5 + r() * 2;
  g.add(mesh(new THREE.CylinderGeometry(0.18, 0.3, h, 5).translate(0, h / 2, 0), mat('#5a4030')));
  for (let i = 0; i < 4; i++) {
    const c = colors[Math.floor(r() * colors.length)];
    g.add(mesh(new THREE.IcosahedronGeometry(1.1 + r() * 0.9, 0), mat(c), (r() - 0.5) * 1.6, h + 0.6 + r() * 1.4, (r() - 0.5) * 1.6));
  }
  return g;
}

function lamp(color = '#ffd27a', h = 4) {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.08, 0.12, h, 6).translate(0, h / 2, 0), mat('#2a2a30', { roughness: 0.5, metalness: 0.4 })));
  g.add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.28, 1).translate(0, h + 0.15, 0), glow(color, 4)));
  return g;
}

function placeAround(g, r, count, minD, maxD, make, avoid = []) {
  for (let i = 0, tries = 0; i < count && tries < 400; tries++) {
    const a = r() * Math.PI * 2, d = minD + r() * (maxD - minD), x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (avoid.some(([ax, az, ar]) => (x - ax) ** 2 + (z - az) ** 2 < ar * ar)) continue;
    const o = make(r, i); o.position.x += x; o.position.z += z; o.rotation.y = r() * Math.PI * 2;
    g.add(o); i++;
  }
}

// ---------- مكة ----------
const hejazWall = () => canvasTex(128, 128, (x) => {
  x.fillStyle = '#efe0c4'; x.fillRect(0, 0, 128, 128);
  x.fillStyle = '#6b4a2f';
  for (const [wx, wy] of [[22, 30], [78, 30], [22, 82], [78, 82]]) { x.fillRect(wx, wy, 28, 30); }
  x.fillStyle = '#a07a50'; x.fillRect(0, 0, 128, 6);
});
function rockyHill(r, x, z, radius, height) {
  const parts = [], n = 3 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) {
    const k = radius * (0.55 + r() * 0.5), geo = new THREE.IcosahedronGeometry(k, 1);
    const p = geo.attributes.position;
    for (let j = 0; j < p.count; j++) {
      const f = 0.8 + r() * 0.4;
      p.setXYZ(j, p.getX(j) * f, Math.max(p.getY(j) * f, -k * 0.15), p.getZ(j) * f);
    }
    geo.scale(1, (height / radius) * (0.6 + r() * 0.5), 1);
    geo.translate((r() - 0.5) * radius * 1.2, 0, (r() - 0.5) * radius * 1.2);
    parts.push(geo);
  }
  const geo = mergeGeometries(parts); geo.computeVertexNormals();
  const colors = ['#5e4a3e', '#6b5546', '#55453b', '#77604c'];
  return mesh(geo, mat(colors[Math.floor(r() * colors.length)]), x, 0, z);
}

function makkah(g) {
  const r = rng(11), wall = hejazWall();
  // جبال مكة: صخور جرانيت متكتّلة، لا قمم مدببة
  for (let i = 0; i < 7; i++) {
    const a = Math.PI * (1.02 + r() * 0.46), d = 17 + r() * 5;
    g.add(rockyHill(r, Math.cos(a) * d, Math.sin(a) * d, 4 + r() * 3, 5 + r() * 6));
  }
  // بيوت حجازية
  const houseMat = new THREE.MeshStandardMaterial({ map: wall, flatShading: true, roughness: 0.95 });
  for (const [x, z, w, h, d] of [[-14, -2, 4, 6, 4], [-10, -15, 5, 8, 4], [-17, 5, 3.5, 4.5, 3.5], [-5, -17, 4, 9, 4]]) {
    const b = mesh(tiledBox(w, h, d), houseMat, x, h / 2, z); g.add(b);
    g.add(mesh(new THREE.BoxGeometry(w + 0.3, 0.4, d + 0.3), mat('#d8c3a0'), x, h + 0.2, z));
  }
  // مئذنتان
  for (const [x, z] of [[-9, -5], [5, -4]]) {
    g.add(mesh(new THREE.CylinderGeometry(0.55, 0.7, 13, 8).translate(0, 6.5, 0), mat('#f1e6d0'), x, 0, z));
    g.add(mesh(new THREE.CylinderGeometry(0.95, 0.95, 0.5, 8), mat('#d8c3a0'), x, 9.5, z));
    g.add(mesh(new THREE.ConeGeometry(0.6, 2.2, 8), mat('#d4a64a', { metalness: 0.6, roughness: 0.35 }), x, 14.1, z));
  }
  // نخيل
  placeAround(g, r, 7, 12, 22, (rr) => palm(rr, 5 + rr() * 3, 0.08 + rr() * 0.15), [[-2, -8, 8], [12, -3, 8], [-12, 9, 5]]);
  // سجادة تحت المخطوطة
  const rug = canvasTex(256, 160, (x, w, h) => {
    x.fillStyle = '#8b1e1e'; x.fillRect(0, 0, w, h);
    x.strokeStyle = '#e2b04a'; x.lineWidth = 8; x.strokeRect(14, 14, w - 28, h - 28);
    x.fillStyle = '#1f3d3a'; x.fillRect(34, 34, w - 68, h - 68);
    x.fillStyle = '#e2b04a';
    for (let i = 0; i < 6; i++) { x.save(); x.translate(56 + i * 29, h / 2); x.rotate(Math.PI / 4); x.fillRect(-7, -7, 14, 14); x.restore(); }
  });
  const rugMesh = mesh(new THREE.BoxGeometry(6.5, 0.08, 4.2), new THREE.MeshStandardMaterial({ map: rug, roughness: 1 }), -12, 0.04, 9);
  rugMesh.rotation.y = 0.9; g.add(rugMesh);
  // فوانيس
  for (const [x, z] of [[-8, 12], [-16, 13], [-6, 4]]) { const l = lamp('#ffc46b', 2.6); l.position.set(x, 0, z); g.add(l); }
  // جلسة الأهل لمحطة العودة: أعمدة تحمل حبال إضاءة فوق المجلس
  const mc = new THREE.Vector3(5, 0, -13);
  const posts = [[-4.5, -4], [4.5, -4], [4.5, 4], [-4.5, 4]].map(([x, z]) => new THREE.Vector3(mc.x + x, 3.4, mc.z + z));
  for (const p of posts) g.add(mesh(new THREE.CylinderGeometry(0.1, 0.12, 3.4).translate(0, 1.7, 0), mat('#5a3d28'), p.x, 0, p.z));
  const bulbs = [], bg = new THREE.IcosahedronGeometry(0.11, 0);
  for (let i = 0; i < 4; i++) for (const [a, b] of [[posts[i], posts[(i + 1) % 4]], [posts[i], mc.clone().setY(4.2)]]) {
    for (let t = 0.05; t < 1; t += 0.08) {
      const p = a.clone().lerp(b, t); p.y -= Math.sin(Math.PI * t) * 0.6;
      bulbs.push(bg.clone().translate(p.x, p.y, p.z));
    }
  }
  g.add(new THREE.Mesh(mergeGeometries(bulbs), glow('#ffd98a', 4)));
  for (const [x, z] of [[-5.5, 0], [5.5, 0], [0, 5.5]]) { const l = lamp('#ffb35c', 1.4); l.position.set(mc.x + x, 0, mc.z + z); g.add(l); }
  // منصة العدل لمحطة العودة: دكّة وأعمدة
  const dais = mesh(new THREE.CylinderGeometry(6.5, 7, 0.8, 8), mat('#efe6d6', { roughness: 0.6 }), 13, 0.4, -3); g.add(dais);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    g.add(mesh(new THREE.CylinderGeometry(0.35, 0.4, 7, 8).translate(0, 4.3, 0), mat('#f3ecdf', { roughness: 0.6 }), 13 + Math.cos(a) * 5.6, 0, -3 + Math.sin(a) * 5.6));
  }
  const ring = mesh(new THREE.TorusGeometry(5.6, 0.35, 6, 24), mat('#d4a64a', { metalness: 0.7, roughness: 0.3 }), 13, 7.9, -3);
  ring.rotation.x = Math.PI / 2; g.add(ring);
  g.userData.lights = [[13, 6, -3, '#ffd28a', 25], [-9, 4, 13, '#ffb35c', 10], [5, 3.5, -13, '#ffcf8a', 30]];
}

// ---------- كانساس سيتي ----------
function kc(g, fx) {
  const r = rng(23);
  // البلازا: جدران كريمية بنوافذ مقوّسة، وقرميد أحمر، وأضواء على حواف الأسطح
  const stucco = canvasTex(128, 128, (x) => {
    x.fillStyle = '#efe2c8'; x.fillRect(0, 0, 128, 128);
    for (const cx of [32, 96]) for (const cy of [40, 96]) {
      x.fillStyle = '#ffd58a'; x.beginPath(); x.moveTo(cx - 13, cy + 16); x.lineTo(cx - 13, cy - 6); x.arc(cx, cy - 6, 13, Math.PI, 0); x.lineTo(cx + 13, cy + 16); x.fill();
      x.fillStyle = '#2f6f8f'; x.fillRect(cx - 15, cy + 16, 30, 4); // بلاط ملوّن تحت النافذة
    }
  });
  const glowWin = canvasTex(128, 128, (x) => {
    x.fillStyle = '#000'; x.fillRect(0, 0, 128, 128);
    for (const cx of [32, 96]) for (const cy of [40, 96]) {
      x.fillStyle = '#ffc66b'; x.beginPath(); x.moveTo(cx - 13, cy + 16); x.lineTo(cx - 13, cy - 6); x.arc(cx, cy - 6, 13, Math.PI, 0); x.lineTo(cx + 13, cy + 16); x.fill();
    }
  });
  const sm = new THREE.MeshStandardMaterial({ map: stucco, emissiveMap: glowWin, emissive: new THREE.Color('#ffb860'), emissiveIntensity: 1.4, flatShading: true, roughness: 0.95 });
  const tile = mat('#b4532f');
  const bulb = glow('#ffd98a', 4), bulbGeo = new THREE.IcosahedronGeometry(0.09, 0);
  const shops = [[-18, -3, 5, 5, 6], [-16, -15, 6, 6, 5], [-4, -18, 6, 5, 5], [-20, 7, 4, 4, 5], [-9, 4, 4, 4, 4]];
  for (const [x, z, w, h, d] of shops) {
    g.add(mesh(tiledBox(w, h, d, 4), sm, x, h / 2, z));
    const roof = new THREE.ConeGeometry(Math.hypot(w, d) / 2 + 0.3, 2, 4); roof.rotateY(Math.PI / 4); roof.scale(w / Math.max(w, d), 1, d / Math.max(w, d));
    g.add(mesh(roof, tile, x, h + 1, z));
    // أضواء البلازا على حواف السطح
    const pts = [];
    for (const [ax, az, bx, bz] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]]) {
      for (let t = 0; t < 1; t += 0.12) pts.push(bulbGeo.clone().translate(x + (ax + (bx - ax) * t) * w / 2, h + 0.05, z + (az + (bz - az) * t) * d / 2));
    }
    g.add(new THREE.Mesh(mergeGeometries(pts), bulb));
  }
  // أرضية البلازا: بلاط
  g.add(mesh(new THREE.CylinderGeometry(11, 11, 0.06, 32), mat('#c98f6a'), -10, 0.03, -6));

  // حرم UMKC: مرج وممرات من الطوب ورايات بالأزرق والذهبي
  g.add(mesh(new THREE.CylinderGeometry(9.5, 9.5, 0.07, 32), mat('#6fa356'), 10, 0.035, -8));
  for (const [a, l] of [[0.2, 9], [1.9, 9], [-1.3, 9]]) {
    const p = mesh(new THREE.BoxGeometry(1.4, 0.09, l), mat('#a8553c'), 10 + Math.sin(a) * l / 2, 0.05, -8 + Math.cos(a) * l / 2);
    p.rotation.y = a; g.add(p);
  }
  const banner = canvasTex(64, 128, (x) => {
    x.fillStyle = '#0a4a8f'; x.fillRect(0, 0, 64, 128);
    x.fillStyle = '#f2c230'; x.fillRect(0, 0, 64, 10); x.fillRect(0, 118, 64, 10);
    x.font = 'bold 15px sans-serif'; x.textAlign = 'center'; x.fillText('UMKC', 32, 70);
  });
  for (const [x, z] of [[2, -3], [5, 1], [17, -2], [15, 2]]) {
    g.add(mesh(new THREE.CylinderGeometry(0.07, 0.07, 5).translate(0, 2.5, 0), mat('#2a2a30'), x, 0, z));
    const b = new THREE.Mesh(new THREE.PlaneGeometry(1, 2), new THREE.MeshStandardMaterial({ map: banner, side: THREE.DoubleSide, roughness: 0.8 }));
    b.position.set(x + 0.55, 3.6, z); b.rotation.y = 0.8; g.add(b);
  }
  placeAround(g, r, 14, 6, 22, (rr) => tree(rr, ['#d96a2b', '#e8a13a', '#b8432a', '#c98a2a']),
    [[-10, -6, 12], [10, -10, 9], [3, 9, 6], ...shops.map(([x, z, w]) => [x, z, w])]);
  for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; const l = lamp('#ffd27a', 3.6); l.position.set(3 + Math.cos(a) * 6.5, 0, 9 + Math.sin(a) * 6.5); g.add(l); }
  // نافورة البلازا
  g.add(mesh(new THREE.CylinderGeometry(6, 6, 0.06, 32), mat('#c9b79a'), 3, 0.04, 9));
  fx.push(particleFountain(g, new THREE.Vector3(3, 6.2, 9), { count: 260, up: 5.5, spread: 1.6, gravity: 9, color: '#bfe6ff', size: 0.22 }));
  g.userData.lights = [[3, 5, 9, '#ffd9a0'], [-10, 7, -8, '#ffb85c'], [10, 6, -10, '#ffe0b0', 20]];
}

// ---------- الدمام ----------
function water(radius, color, opts = {}) {
  const geo = new THREE.CircleGeometry(radius, 64, opts.start || 0, opts.length || Math.PI * 2); geo.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.05, transparent: true, opacity: 0.92 }));
  m.receiveShadow = true; m.userData.water = true;
  return m;
}
function dammam(g) {
  const r = rng(37), R = islands.dammam.radius;
  const sea = water(R - 0.4, '#2bb3a8'); sea.position.y = 0.06; g.add(sea);
  // جزيرة رملية داخل الخليج
  const mound = new THREE.SphereGeometry(15, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2); mound.scale(1, 0.12, 1);
  g.add(mesh(mound, mat('#ecd9ae'), -5, 0, -4));
  // الكورنيش
  const corniche = new THREE.MeshStandardMaterial({ flatShading: true, roughness: 0.9, map: canvasTex(64, 64, (x) => {
    x.fillStyle = '#f3f1ea'; x.fillRect(0, 0, 64, 64); x.fillStyle = '#5aa7b0';
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) x.fillRect(8 + i * 18, 8 + j * 18, 10, 11);
  }) });
  for (let i = 0; i < 7; i++) {
    const w = 2.5 + r() * 2, h = 3 + r() * 6, a = Math.PI * (1.05 + i * 0.1);
    const b = mesh(tiledBox(w, h, 3, 3), corniche, -5 + Math.cos(a) * 12, h / 2 + 1.2, -4 + Math.sin(a) * 12); b.rotation.y = -a; g.add(b);
  }
  placeAround(g, r, 6, 3, 9, (rr) => palm(rr, 5 + rr() * 3, 0.12 + rr() * 0.2), [[-1, 10, 3.5]]);
  for (const c of g.children.slice(-6)) { c.position.x -= 5; c.position.z -= 4; c.position.y = 1.4; }
  // مظلة فوق المهد
  const shade = new THREE.Group();
  shade.add(mesh(new THREE.CylinderGeometry(0.08, 0.08, 4).translate(0, 2, 0), mat('#ffffff')));
  shade.add(mesh(new THREE.ConeGeometry(3, 1, 8).translate(0, 4.2, 0), mat('#f2f2ea')));
  shade.position.set(-7, 1.4, 2.8); g.add(shade);
  // نوارس
  const gulls = new THREE.Group();
  for (let i = 0; i < 6; i++) {
    const wing = new THREE.BufferGeometry();
    wing.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, -0.9, 0.3, -0.2, -0.2, 0, 0.2, 0, 0, 0, 0.9, 0.3, -0.2, 0.2, 0, 0.2], 3));
    wing.computeVertexNormals();
    const b = new THREE.Mesh(wing, new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide }));
    b.userData.gull = { r: 14 + r() * 10, h: 10 + r() * 7, speed: 0.12 + r() * 0.1, phase: r() * 6 };
    gulls.add(b);
  }
  g.add(gulls); g.userData.gulls = gulls;
  g.userData.lights = [];
}

// ---------- جدة ----------
function jeddah(g, fx) {
  const r = rng(53), R = islands.jeddah.radius;
  const sea = water(R - 0.4, '#3a9bd0', { start: -Math.PI * 0.45, length: Math.PI * 0.9 }); sea.position.y = 0.06; g.add(sea);
  // بيوت البلد بالرواشين
  const wallTex = canvasTex(128, 128, (x) => {
    x.fillStyle = '#ead6bf'; x.fillRect(0, 0, 128, 128);
    x.fillStyle = '#d9c2a6'; for (let i = 0; i < 128; i += 16) x.fillRect(0, i, 128, 2);
    x.fillStyle = '#6a3b22'; x.fillRect(30, 24, 68, 70);
    x.strokeStyle = '#c99a6a'; x.lineWidth = 2;
    for (let i = -70; i < 70; i += 8) { x.beginPath(); x.moveTo(30 + i, 24); x.lineTo(98 + i, 94); x.stroke(); x.beginPath(); x.moveTo(98 - i, 24); x.lineTo(30 - i, 94); x.stroke(); }
    x.fillStyle = '#ead6bf'; x.fillRect(0, 0, 30, 128); x.fillRect(98, 0, 30, 128); x.fillRect(0, 94, 128, 34); x.fillRect(0, 0, 128, 24);
    x.fillStyle = '#4b2716'; x.fillRect(28, 92, 72, 5); x.fillRect(28, 20, 72, 5);
  });
  const hm = new THREE.MeshStandardMaterial({ map: wallTex, flatShading: true, roughness: 0.95 });
  for (const [x, z, w, h, d] of [[-14, 2, 5, 11, 5], [-13, -10, 5, 13, 5], [2, -15, 5, 10, 4], [-18, -3, 3.5, 8, 4], [-4, 6, 4, 7, 4]]) {
    g.add(mesh(tiledBox(w, h, d, 4.5), hm, x, h / 2, z));
    // شُرفات الأسطح
    for (let i = 0; i < 4; i++) g.add(mesh(new THREE.BoxGeometry(w / 4.5, 0.7, 0.3), mat('#ead6bf'), x - w / 2 + w / 8 + i * w / 4, h + 0.35, z + d / 2 - 0.15));
  }
  // نافورة الملك فهد في البحر
  fx.push(particleFountain(g, new THREE.Vector3(12, 0.3, 4), { count: 900, up: 24, spread: 1.8, gravity: 10, color: '#e9f7ff', size: 0.35 }));
  const base = mesh(new THREE.CylinderGeometry(0.6, 0.9, 0.6, 10), mat('#e8e2d8'), 12, 0.3, 4); g.add(base);
  for (let i = 0; i < 5; i++) { const l = lamp('#ffcf8a', 3.2); l.position.set(-8 + i * 2.4, 0, 12 - i * 1.2); g.add(l); }
  placeAround(g, r, 3, 6, 10, (rr) => palm(rr, 6, 0.12), [[-6, -7, 7], [10, 5, 12]]);
  g.userData.lights = [[-6, 5, 6, '#ffb36b']];
}

// ================= الجسيمات =================
let dotTex;
const dot = () => dotTex ??= canvasTex(32, 32, (x) => {
  const gr = x.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.5, 'rgba(255,255,255,.7)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 32, 32);
});
function particleFountain(parent, origin, o) {
  const pos = new Float32Array(o.count * 3), vel = new Float32Array(o.count * 3), age = new Float32Array(o.count);
  const r = rng(o.count);
  const reset = (i) => {
    const a = r() * Math.PI * 2, s = r() * o.spread;
    vel[i * 3] = Math.cos(a) * s; vel[i * 3 + 1] = o.up * (0.85 + r() * 0.2); vel[i * 3 + 2] = Math.sin(a) * s;
    pos[i * 3] = origin.x; pos[i * 3 + 1] = origin.y; pos[i * 3 + 2] = origin.z;
  };
  for (let i = 0; i < o.count; i++) { reset(i); age[i] = r() * 10; }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const m = new THREE.PointsMaterial({ color: o.color, size: o.size, map: dot(), transparent: true, opacity: 0.85, depthWrite: false, alphaTest: 0.05 });
  const pts = new THREE.Points(geo, m); parent.add(pts);
  let warm = 0;
  return (dt) => {
    warm = Math.min(warm + dt, 10);
    for (let i = 0; i < o.count; i++) {
      if (age[i] > 0) { age[i] -= dt * 6; if (warm < 0.2) continue; }
      vel[i * 3 + 1] -= o.gravity * dt;
      pos[i * 3] += vel[i * 3] * dt; pos[i * 3 + 1] += vel[i * 3 + 1] * dt; pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      if (pos[i * 3 + 1] < origin.y - 0.3) reset(i);
    }
    geo.attributes.position.needsUpdate = true;
  };
}

// ================= السحاب =================
export function makeClouds() {
  const r = rng(99);
  const puff = mergeGeometries([0, 1, 2, 3].map((i) => new THREE.IcosahedronGeometry(1 - i * 0.12, 1).translate((i - 1.5) * 0.9, (i % 2) * 0.25, (r() - 0.5) * 0.6)));
  const n = 220;
  const inst = new THREE.InstancedMesh(puff, new THREE.MeshStandardMaterial({ color: '#ffffff', flatShading: true, roughness: 1, transparent: true, opacity: 0.93 }), n);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const low = i < 170;
    p.set((r() - 0.5) * 700, low ? -55 - r() * 25 : -10 + r() * 50, (r() - 0.5) * 600 - 50);
    // لا سحاب على الجزر نفسها
    if (!low && Object.values(islands).some((c) => Math.hypot(p.x - c.pos[0], p.z - c.pos[2]) < c.radius + 25)) p.y -= 70;
    q.setFromEuler(new THREE.Euler(0, r() * 3, 0));
    const k = low ? 10 + r() * 14 : 5 + r() * 8; s.set(k * 1.4, k * 0.55, k);
    inst.setMatrixAt(i, m.compose(p, q, s));
  }
  return inst;
}

// ================= طريق الرحلة =================
export function makeRoute() {
  const P = (k, dy = 0) => new THREE.Vector3(islands[k].pos[0], islands[k].pos[1] + 9 + dy, islands[k].pos[2]);
  const pts = [
    P('makkah', 12), new THREE.Vector3(-60, 70, -55), P('kc', 14), new THREE.Vector3(0, 85, -190),
    P('dammam', 12), new THREE.Vector3(150, 45, -20), P('jeddah', 12), new THREE.Vector3(40, 40, 50), P('makkah', 16),
  ];
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  const segs = 600;
  const geo = new THREE.TubeGeometry(curve, segs, 0.32, 6, false);
  const tube = new THREE.Mesh(geo, glow('#f0c060', 2.6));
  const ghost = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: '#f0c060', transparent: true, opacity: 0.12, depthWrite: false }));
  // نسبة كل مدينة على الطريق
  const stops = [0, 2, 4, 6, 8].map((i) => {
    let best = 0, bd = Infinity;
    for (let u = 0; u <= 1; u += 0.0005) { const d = curve.getPointAt(u).distanceTo(pts[i]); if (d < bd) { bd = d; best = u; } }
    return best;
  });
  const perSeg = 6 * 6; // مثلثات كل مقطع × ٣
  const setProgress = (u) => geo.setDrawRange(0, Math.floor(segs * Math.min(Math.max(u, 0), 1)) * perSeg);
  setProgress(0);
  const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(1.1, 2), glow('#ffe2a0', 5));
  return { tube, ghost, curve, stops, setProgress, orb };
}

// ================= بناء كل الجزر =================
export function buildIslands(scene) {
  const fx = [], groups = {}, hit = [];
  const builders = { makkah, kc: (g) => kc(g, fx), dammam, jeddah: (g) => jeddah(g, fx) };
  for (const [key, cfg] of Object.entries(islands)) {
    const g = islandBase(key, cfg);
    builders[key](g);
    g.position.set(...cfg.pos);
    for (const [x, y, z, c, i = 40] of g.userData.lights || []) {
      const l = new THREE.PointLight(c, i, 22, 1.6); l.position.set(x, y, z); g.add(l);
    }
    scene.add(g); groups[key] = g;
    g.traverse((o) => { if (o.userData.island) hit.push(o); });
  }
  return { groups, fx, hit };
}

// ================= نماذج Meshy =================
export function loadModels(groups, onProgress) {
  const draco = new DRACOLoader().setDecoderPath('vendor/three/addons/libs/draco/');
  const loader = new GLTFLoader().setDRACOLoader(draco);
  let done = 0;
  const placed = {};
  return Promise.all(models.map((m) => new Promise((resolve) => {
    loader.load(`assets/models/${m.file}.glb`, (gltf) => {
      const o = gltf.scene;
      const box = new THREE.Box3().setFromObject(o), size = box.getSize(new THREE.Vector3());
      const k = m.height / size.y; o.scale.setScalar(k);
      const c = box.getCenter(new THREE.Vector3());
      const holder = new THREE.Group();
      o.position.set(-c.x * k, -box.min.y * k, -c.z * k);
      holder.add(o);
      holder.position.set(m.at[0], (m.y ?? 0) + (m.onWater ? -0.6 : 0), m.at[2]);
      holder.rotation.y = m.rot;
      o.traverse((n) => { if (n.isMesh) { n.castShadow = true; n.receiveShadow = true; if (n.material) n.material.side = THREE.FrontSide; } });
      if (m.onWater) holder.userData.bob = true;
      groups[m.island].add(holder); placed[m.file] = holder;
      onProgress(++done / models.length); resolve();
    }, undefined, () => { onProgress(++done / models.length); resolve(); });
  }))).then(() => placed);
}
