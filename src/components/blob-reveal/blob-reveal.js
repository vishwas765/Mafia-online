/**
 * BlobReveal v2: the LandoNorris.com hero mask, rebuilt from scratch.
 * No dependencies. Raw WebGL1, so it runs anywhere WebGL does.
 *
 * What the original does (from Syntax's breakdown, 0:38 to 3:41):
 *   - a photo of the subject, nudged by a depth map so it shifts slightly in 3D with the pointer
 *   - a second, darker "shadow" photo and a live 3D render (the helmet) sitting underneath
 *   - a fluid cursor (like React Bits' Fluid Cursor) whose smoke is used as a mask:
 *     where the smoke is thick you see the alternate layers, elsewhere the normal photo
 *
 * How this engine does it
 *   1. One low-res RGBA buffer holds the "smoke": R = density, G/B = velocity.
 *      Every frame the buffer is advected along its own velocity (semi-Lagrangian),
 *      a little curl noise is added so it swirls, density fades, and a soft capsule of
 *      density + velocity is splatted along the pointer's last move. That's what gives the
 *      stretched, flowing tails instead of plain dots.
 *   2. The final pass thresholds the smoke with animated noise and a 1px antialiased edge,
 *      which turns it into liquid blobs that merge and split like metaballs.
 *   3. Inside the blobs: `reveal`, with `overlay` (transparent PNG or a live canvas such as a
 *      three.js renderer) composited on top. Outside: `base`. Optional `depth` map moves
 *      every layer a few pixels with the pointer. Optional `ghost` tints the smoke faintly
 *      on the base layer, like the grey wisps visible on the real site.
 *
 * Usage
 *   import { BlobReveal } from './blob-reveal.js';
 *   const fx = new BlobReveal(el, { base: '/hero.webp', reveal: '/hero-shadow.webp',
 *                                   overlay: helmetCanvas, liveOverlay: true, depth: '/hero-depth.webp' });
 *   fx.destroy();
 *
 * The container needs a size and position: relative. Images must be same-origin or CORS-enabled.
 */

const DEFAULTS = {
  base: null,            // URL | <img> | <canvas> | CSS colour. Shown outside the blobs.
  reveal: null,          // same types. Shown inside the blobs.
  overlay: null,         // optional RGBA layer drawn over `reveal` inside the blobs (PNG or canvas)
  liveOverlay: false,    // true = re-upload `overlay` every frame (use for a three.js/Rive canvas)
  depth: null,           // optional greyscale depth map (white = near) matching `base`
  depthStrength: 0.012,  // parallax amount in uv; keep it subtle (0.008 to 0.02)
  depthEase: 0.06,       // how lazily the parallax follows the pointer

  radius: 0.08,          // blob size as a fraction of the shorter side
  velocityBoost: 1.6,    // faster pointer moves = bigger, stronger blobs
  decay: 0.96,           // density fade per frame (closer to 1 = longer trail)
  fadeFloor: 0.003,      // constant fade so the trail fully clears
  flow: 1.0,             // 0 = no fluid motion (dots that fade), 1 = smoky tails, 2 = very fluid
  swirl: 0.6,            // curl noise in the flow; adds lazy eddies
  velocityDecay: 0.96,   // how quickly the smoke stops moving

  threshold: 0.3,        // where the mask switches on; higher = smaller, tighter blobs
  softness: 0.0,         // extra edge feather; 0 = crisp liquid edge
  wobble: 0.2,           // noise on the blob edges
  noiseScale: 3.2,
  noiseSpeed: 0.35,
  edgeColor: null,       // e.g. '#d2ff00' for a neon rim
  edgeWidth: 0.05,
  ghost: 0.0,            // 0..1 faint smoke visible on the base layer (try 0.12)
  ghostColor: '#000000',

  trailScale: 0.3,       // smoke buffer resolution relative to the canvas
  maxDpr: 2,
  idle: true,            // a slow ambient blob drifts until the pointer first arrives
  listenTarget: null,    // element receiving pointer events (default: window)
  // Mafia Online addition, press-and-hold mode: no pointer tracking. Call hold(x, y) / move(x, y) /
  // release(). While held, the smoke pours from the fingertip and swirls outward until it fills
  // the card; on release it closes on a timer, not a frame count, so slow phones close just as fast.
  mode: 'trail',         // 'trail' | 'hold'
  holdMs: 900,           // time to grow from fingertip to full cover
  holdMaxRadius: 1.25,   // final splat radius (fraction of the shorter side) so corners are covered
  releaseDecay: 0.84,    // per-60fps-frame fade after release (lower = closes faster)
};

const VERT = `
attribute vec2 p;
varying vec2 vUv;
void main(){ vUv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

const NOISE = `
vec3 permute(vec3 x){ return mod(((x*34.0)+1.0)*x, 289.0); }
float snoise(vec2 v){
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz; x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0,x0), dot(x12.xy,x12.xy), dot(x12.zw,x12.zw)), 0.0);
  m = m*m; m = m*m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0*a0 + h*h);
  vec3 g; g.x = a0.x*x0.x + h.x*x0.y; g.yz = a0.yz*x12.xz + h.yz*x12.yw;
  return 130.0 * dot(m, g);
}`; // 2D simplex noise, Ashima Arts / Ian McEwan, MIT

// velocity is stored in G/B as v/VMAX*0.5+0.5, in uv-per-second
const SIM_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uPrev;
uniform vec2 uA, uB, uDir, uAspect;
uniform float uRadius, uStrength, uDecay, uFloor, uFlow, uSwirl, uVelDecay, uDt, uTime;
const float VMAX = 1.5;
${NOISE}
vec2 decodeV(vec4 c){ vec2 v = (c.gb - 0.5) * 2.0 * VMAX; return mix(v, vec2(0.0), step(length(v), 0.025)); }
float segDist(vec2 p, vec2 a, vec2 b){
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h);
}
void main(){
  vec2 v0 = decodeV(texture2D(uPrev, vUv)) * uFlow;
  vec4 adv = texture2D(uPrev, vUv - v0 * uDt);     // semi-Lagrangian advection
  float dens = adv.r;
  vec2 vel = decodeV(adv) * uVelDecay;
  // curl of a noise field: divergence-free swirl, scaled by how much smoke is here
  vec2 q = vUv * uAspect * 3.0 + uTime * 0.15; float e = 0.01;
  float n1 = snoise(q + vec2(0.0, e)), n2 = snoise(q - vec2(0.0, e));
  float n3 = snoise(q + vec2(e, 0.0)), n4 = snoise(q - vec2(e, 0.0));
  vec2 curl = vec2(n1 - n2, -(n3 - n4)) / (2.0 * e);
  vel += curl * 0.004 * uSwirl * smoothstep(0.0, 0.4, dens) * uFlow;
  dens = max(dens * uDecay - uFloor, 0.0);
  // splat along the pointer segment
  float d = segDist(vUv * uAspect, uA * uAspect, uB * uAspect);
  float w = smoothstep(uRadius, 0.0, d);
  dens = min(dens + uStrength * w, 1.0);
  vel = mix(vel, uDir, clamp(w * 1.2, 0.0, 1.0) * step(0.0001, uStrength));
  vel = clamp(vel, -VMAX, VMAX);
  gl_FragColor = vec4(dens, vel / VMAX * 0.5 + 0.5, 1.0);
}`;

const FINAL_FRAG = `
#ifdef GL_OES_standard_derivatives
#extension GL_OES_standard_derivatives : enable
#endif
precision highp float;
varying vec2 vUv;
uniform sampler2D uTrail, uBase, uReveal, uOverlay, uDepth;
uniform vec4 uBaseColor, uRevealColor;   // a > 0.5 = flat colour instead of texture
uniform vec2 uBaseCover, uRevealCover, uOverlayCover, uDepthCover, uAspect, uParallax;
uniform float uHasOverlay, uHasDepth, uDepthStrength;
uniform float uTime, uThreshold, uSoftness, uWobble, uNoiseScale, uEdgeWidth, uGhost;
uniform vec4 uEdge;                      // rgb + enabled
uniform vec3 uGhostColor;
${NOISE}
vec2 coverUv(vec2 uv, vec2 s){ return (uv - 0.5) * s + 0.5; }
void main(){
  // depth parallax: every layer shifts by the same depth-weighted offset so they stay registered
  vec2 off = vec2(0.0);
  if (uHasDepth > 0.5) {
    float dep = texture2D(uDepth, coverUv(vUv, uDepthCover)).r;
    off = uParallax * uDepthStrength * (dep - 0.5);
  }
  vec3 a = uBaseColor.a > 0.5 ? uBaseColor.rgb : texture2D(uBase, coverUv(vUv + off, uBaseCover)).rgb;
  vec3 b = uRevealColor.a > 0.5 ? uRevealColor.rgb : texture2D(uReveal, coverUv(vUv + off, uRevealCover)).rgb;
  if (uHasOverlay > 0.5) {
    vec4 o = texture2D(uOverlay, coverUv(vUv + off, uOverlayCover));
    b = mix(b, o.rgb, o.a);
  }
  vec2 q = vUv * uAspect * uNoiseScale;
  float n = snoise(q + vec2(uTime * 0.7, -uTime * 0.5)) * 0.6
          + snoise(q * 2.1 - vec2(uTime * 0.4, uTime * 0.9)) * 0.4;
  float t = texture2D(uTrail, vUv).r;
  float field = t + n * uWobble * smoothstep(0.0, 0.25, t);
#ifdef GL_OES_standard_derivatives
  float aa = fwidth(field) * 0.75 + uSoftness;
#else
  float aa = 0.02 + uSoftness;
#endif
  float mask = smoothstep(uThreshold - aa, uThreshold + aa, field);
  a = mix(a, uGhostColor, uGhost * smoothstep(0.02, uThreshold, t));
  vec3 col = mix(a, b, mask);
  if (uEdge.a > 0.5) {
    float lo = uThreshold - uEdgeWidth;
    float rim = smoothstep(lo - aa, lo + aa, field) * (1.0 - mask);
    col = mix(col, uEdge.rgb, rim);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

const _colorCache = new Map();
function parseColor(str) {
  if (_colorCache.has(str)) return _colorCache.get(str);
  const c = document.createElement('canvas').getContext('2d');
  c.fillStyle = str; c.fillRect(0, 0, 1, 1);
  const d = c.getImageData(0, 0, 1, 1).data;
  const out = [d[0] / 255, d[1] / 255, d[2] / 255];
  _colorCache.set(str, out);
  return out;
}
const isColor = v => typeof v === 'string' && /^(#|rgb|hsl|oklch|[a-z]+$)/i.test(v.trim());

function loadImage(src) {
  if (src instanceof HTMLCanvasElement || (typeof OffscreenCanvas !== 'undefined' && src instanceof OffscreenCanvas)) return Promise.resolve(src);
  if (typeof HTMLVideoElement !== 'undefined' && src instanceof HTMLVideoElement) return Promise.resolve(src);
  if (src instanceof HTMLImageElement) return src.complete ? Promise.resolve(src) : new Promise((r, j) => { src.onload = () => r(src); src.onerror = j; });
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('BlobReveal: could not load ' + src));
    img.src = src;
  });
}
const sizeOf = s => [s.naturalWidth || s.videoWidth || s.width || 1, s.naturalHeight || s.videoHeight || s.height || 1];

export class BlobReveal {
  constructor(container, options = {}) {
    this.o = { ...DEFAULTS, ...options };
    this.container = container;
    this.canvas = document.createElement('canvas');
    Object.assign(this.canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', display: 'block' });
    container.appendChild(this.canvas);
    const gl = this.canvas.getContext('webgl', { antialias: false, premultipliedAlpha: false });
    if (!gl) { this._fallback(); return; }
    this.gl = gl;
    this.reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    this.pointer = { x: 0.5, y: 0.5, px: 0.5, py: 0.5, active: false, moved: false };
    this.par = [0, 0];
    this.time = 0;
    this._init();
    if (this.o.mode === 'hold') { this.held = null; this._bindHold(); } else this._bind();
    this._resize();
    this.ready = this._loadLayers();
    this._raf = requestAnimationFrame(this._frame);
  }

  _fallback() {
    const { base } = this.o;
    this.canvas.remove();
    if (isColor(base)) this.container.style.background = base;
    else if (typeof base === 'string') this.container.style.background = `center / cover no-repeat url("${base}")`;
  }

  _program(fs) {
    const gl = this.gl;
    const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram();
    gl.attachShader(p, mk(gl.VERTEX_SHADER, VERT));
    gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'p');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
    return { p, u };
  }

  _tex(w = 1, h = 1, data = null) {
    const gl = this.gl;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    return t;
  }

  _init() {
    const gl = this.gl;
    gl.getExtension('OES_standard_derivatives');
    this.simProg = this._program(SIM_FRAG);
    this.finalProg = this._program(FINAL_FRAG);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.sim = [0, 1].map(() => ({ tex: this._tex(), fb: gl.createFramebuffer() }));
    const blank = () => ({ tex: this._tex(1, 1, new Uint8Array([0, 0, 0, 0])), color: null, w: 1, h: 1, src: null, set: false });
    this.layers = { base: blank(), reveal: blank(), overlay: blank(), depth: blank() };
  }

  _loadLayers() {
    return Promise.all(['base', 'reveal', 'overlay', 'depth'].map(k => this._setLayer(k, this.o[k]).catch(e => console.warn(e))));
  }

  async _setLayer(key, src) {
    const L = this.layers[key];
    if (src == null) { L.set = false; L.src = null; L.color = key === 'base' || key === 'reveal' ? [0, 0, 0] : null; return; }
    if (isColor(src)) { L.color = parseColor(src); L.set = true; L.src = null; return; }
    const img = await loadImage(src);
    if (!this.gl) return;
    L.src = img; L.color = null; L.set = true;
    [L.w, L.h] = sizeOf(img);
    this._upload(L);
  }

  _upload(L) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, L.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, L.src); } catch (e) { /* tainted or not ready */ }
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  }

  /** Swap layers at runtime: fx.setLayers({ reveal: '/helmet-2-shadow.webp' }) */
  setLayers(layers = {}) {
    return Promise.all(Object.entries(layers).filter(([k]) => k in this.layers).map(([k, v]) => this._setLayer(k, v)));
  }
  setImages(l) { return this.setLayers(l); }   // v1 name

  /** Change options live (radius, decay, flow, threshold, ghost, edgeColor...) */
  set(opts) { Object.assign(this.o, opts); }

  _bind() {
    const target = this.o.listenTarget || window;
    this._onMove = e => {
      const r = this.canvas.getBoundingClientRect();
      const pt = e.touches ? e.touches[0] : e;
      const x = (pt.clientX - r.left) / r.width;
      const y = 1 - (pt.clientY - r.top) / r.height;
      const inside = x >= -0.1 && x <= 1.1 && y >= -0.1 && y <= 1.1;
      if (!this.pointer.active || !inside) { this.pointer.px = x; this.pointer.py = y; }
      this.pointer.x = x; this.pointer.y = y;
      this.pointer.active = inside;
      if (inside) this.pointer.moved = true;
    };
    this._onLeave = () => { this.pointer.active = false; };
    target.addEventListener('pointermove', this._onMove, { passive: true });
    target.addEventListener('touchmove', this._onMove, { passive: true });
    document.addEventListener('pointerleave', this._onLeave);
    this._ro = new ResizeObserver(() => this._resize());
    this._ro.observe(this.container);
    this._io = new IntersectionObserver(([en]) => { this.visible = en.isIntersecting; });
    this._io.observe(this.container);
    this.visible = true;
  }

  _bindHold() {
    this._ro = new ResizeObserver(() => this._resize());
    this._ro.observe(this.container);
    this.visible = true;
  }

  _toUv(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    return [(clientX - r.left) / r.width, 1 - (clientY - r.top) / r.height];
  }

  /** Hold mode: start pouring smoke from this screen point. */
  hold(clientX, clientY) {
    const [x, y] = this._toUv(clientX, clientY);
    this.held = { x, y, start: performance.now() };
  }

  /** Hold mode: the finger slid; the source follows it. */
  move(clientX, clientY) {
    if (!this.held) return;
    const [x, y] = this._toUv(clientX, clientY);
    this.held.x = x; this.held.y = y;
  }

  /** Hold mode: let go; the reveal closes. */
  release() { this.held = null; }

  _resize() {
    const gl = this.gl;
    const dpr = Math.min(window.devicePixelRatio || 1, this.o.maxDpr);
    const w = Math.max(1, Math.round(this.container.clientWidth * dpr));
    const h = Math.max(1, Math.round(this.container.clientHeight * dpr));
    this.canvas.width = w; this.canvas.height = h;
    this.tw = Math.max(2, Math.round(w * this.o.trailScale));
    this.th = Math.max(2, Math.round(h * this.o.trailScale));
    const neutral = new Uint8Array(this.tw * this.th * 4);
    for (let i = 0; i < neutral.length; i += 4) { neutral[i + 1] = 128; neutral[i + 2] = 128; neutral[i + 3] = 255; }
    for (const t of this.sim) {
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, this.tw, this.th, 0, gl.RGBA, gl.UNSIGNED_BYTE, neutral);
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  _cover(L) {
    if (L.color || !L.set) return [1, 1];
    const ca = this.canvas.width / this.canvas.height, ia = L.w / L.h;
    return ca > ia ? [1, ia / ca] : [ca / ia, 1];
  }

  _frame = (now) => {
    this._raf = requestAnimationFrame(this._frame);
    if (!this.visible || !this.gl) return;
    const gl = this.gl, o = this.o, P = this.pointer;
    const dt = Math.min((now - (this._last || now)) / 1000, 0.05) || 1 / 60;
    this._last = now;
    this.time += dt * (this.reduced ? 0 : o.noiseSpeed);
    const aspect = this.canvas.width >= this.canvas.height
      ? [this.canvas.width / this.canvas.height, 1] : [1, this.canvas.height / this.canvas.width];

    // pointer (or idle drifter) for this frame
    let ax = P.px, ay = P.py, bx = P.x, by = P.y, strength = 0, radius = o.radius;
    let decay = o.decay;
    let holdDir = null;
    if (o.mode === 'hold') {
      // The reveal is the point of this control, so it works with reduced motion too
      // (only the flow, swirl and edge churn are switched off there).
      if (this.held) {
        const H = this.held;
        const p = Math.min((now - H.start) / o.holdMs, 1);
        // slow start, so the first blobs are visible pouring out of the fingertip, then a fast fill
        const e = Math.pow(p, 1.7);
        const t = now / 1000;
        const ang = t * 5.2;
        const reach = (0.05 + e * 0.55) / Math.max(aspect[0], aspect[1]);
        ax = H.x; ay = H.y;
        bx = H.x + Math.cos(ang) * reach / aspect[0];
        by = H.y + Math.sin(ang) * reach / aspect[1];
        radius = o.radius + e * (o.holdMaxRadius - o.radius);
        // per-second, not per-frame, so a 60fps phone and a 20fps phone pour at the same speed
        strength = (0.1 + 0.35 * e) * Math.min(Math.max(dt, 1 / 120) * 60, 3);
        decay = 0.99;
        // push the smoke round the orbit so it pours out in curling arms
        holdDir = [-Math.sin(ang) * 0.9, Math.cos(ang) * 0.9];
      } else {
        decay = Math.pow(o.releaseDecay, Math.max(dt, 1 / 120) * 60);
      }
    } else if (P.active && !this.reduced) {
      const speed = Math.hypot((bx - ax) * aspect[0], (by - ay) * aspect[1]) / dt;
      const boost = Math.min(speed * 0.08, 1) * o.velocityBoost;
      radius = o.radius * (1 + boost * 0.6);
      strength = 0.35 + boost * 0.4;
    } else if (o.idle && !P.moved && !this.reduced) {
      const t = now / 1000;
      bx = 0.5 + Math.sin(t * 0.6) * 0.18 + Math.sin(t * 1.3) * 0.05;
      by = 0.5 + Math.cos(t * 0.45) * 0.14;
      ax = this._idleX ?? bx; ay = this._idleY ?? by;
      this._idleX = bx; this._idleY = by;
      strength = 0.22; radius = o.radius * 1.1;
    }
    const dir = holdDir || [(bx - ax) / dt * 0.6, (by - ay) / dt * 0.6];
    P.px = P.x; P.py = P.y;

    // smoothed parallax target, -1..1
    const tx = P.moved ? (P.x - 0.5) * 2 : 0, ty = P.moved ? (P.y - 0.5) * 2 : 0;
    this.par[0] += (tx - this.par[0]) * o.depthEase;
    this.par[1] += (ty - this.par[1]) * o.depthEase;

    if (o.liveOverlay && this.layers.overlay.src) this._upload(this.layers.overlay);

    // 1) smoke sim (ping-pong)
    const [src, dst] = this.sim;
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
    gl.viewport(0, 0, this.tw, this.th);
    gl.useProgram(this.simProg.p);
    const su = this.simProg.u;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.tex); gl.uniform1i(su.uPrev, 0);
    gl.uniform2f(su.uA, ax, ay); gl.uniform2f(su.uB, bx, by);
    gl.uniform2f(su.uDir, dir[0], dir[1]);
    gl.uniform2f(su.uAspect, aspect[0], aspect[1]);
    gl.uniform1f(su.uRadius, radius);
    gl.uniform1f(su.uStrength, strength);
    gl.uniform1f(su.uDecay, decay);
    gl.uniform1f(su.uFloor, o.fadeFloor);
    gl.uniform1f(su.uFlow, this.reduced ? 0 : o.flow);
    gl.uniform1f(su.uSwirl, o.swirl);
    gl.uniform1f(su.uVelDecay, o.velocityDecay);
    gl.uniform1f(su.uDt, dt);
    gl.uniform1f(su.uTime, this.time);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.sim = [dst, src];

    // 2) composite
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.finalProg.p);
    const fu = this.finalProg.u, L = this.layers;
    const bindTex = (unit, tex, name) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(fu[name], unit); };
    bindTex(0, dst.tex, 'uTrail');
    bindTex(1, L.base.tex, 'uBase');
    bindTex(2, L.reveal.tex, 'uReveal');
    bindTex(3, L.overlay.tex, 'uOverlay');
    bindTex(4, L.depth.tex, 'uDepth');
    gl.uniform4f(fu.uBaseColor, ...(L.base.color || [0, 0, 0]), L.base.color ? 1 : 0);
    gl.uniform4f(fu.uRevealColor, ...(L.reveal.color || [0, 0, 0]), L.reveal.color ? 1 : 0);
    gl.uniform2f(fu.uBaseCover, ...this._cover(L.base));
    gl.uniform2f(fu.uRevealCover, ...this._cover(L.reveal));
    gl.uniform2f(fu.uOverlayCover, ...this._cover(L.overlay));
    gl.uniform2f(fu.uDepthCover, ...this._cover(L.depth));
    gl.uniform1f(fu.uHasOverlay, L.overlay.set && !L.overlay.color ? 1 : 0);
    gl.uniform1f(fu.uHasDepth, L.depth.set && !L.depth.color ? 1 : 0);
    gl.uniform1f(fu.uDepthStrength, this.reduced ? 0 : o.depthStrength);
    gl.uniform2f(fu.uParallax, this.par[0], this.par[1]);
    gl.uniform2f(fu.uAspect, aspect[0], aspect[1]);
    gl.uniform1f(fu.uTime, this.time);
    gl.uniform1f(fu.uThreshold, o.threshold);
    gl.uniform1f(fu.uSoftness, o.softness);
    gl.uniform1f(fu.uWobble, o.wobble);
    gl.uniform1f(fu.uNoiseScale, o.noiseScale);
    gl.uniform1f(fu.uGhost, o.ghost);
    gl.uniform3f(fu.uGhostColor, ...parseColor(o.ghostColor));
    gl.uniform4f(fu.uEdge, ...(o.edgeColor ? parseColor(o.edgeColor) : [0, 0, 0]), o.edgeColor ? 1 : 0);
    gl.uniform1f(fu.uEdgeWidth, o.edgeWidth);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };

  destroy() {
    cancelAnimationFrame(this._raf);
    const target = this.o.listenTarget || window;
    if (this._onMove && this.o.mode !== 'hold') {
      target.removeEventListener('pointermove', this._onMove);
      target.removeEventListener('touchmove', this._onMove);
      document.removeEventListener('pointerleave', this._onLeave);
    }
    this._ro?.disconnect(); this._io?.disconnect();
    this.gl?.getExtension('WEBGL_lose_context')?.loseContext();
    this.canvas.remove();
    this.gl = null;
  }
}

export default BlobReveal;
