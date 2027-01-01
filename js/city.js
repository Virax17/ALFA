/* Live 3D view of Thane, built from the data written by tools/build_city.py.
   World axes: model x (east) -> x, model z (up) -> y, model y (north) -> -z. */
(() => {
  const CX = 1500, CY = 5000;

  function decode(b64) {
    const s = atob(b64);
    const a = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
    return a.buffer;
  }

  const PALETTE = {
    light: {
      fog: '#ffffff', ground: '#eceee8', urban: '#e3e5de', forest: '#b9d3bd', water: '#b7caf6', road: '#fdfdfb',
      asphalt: '#c2c7c1', walk: '#e0e2db', concrete: '#d6d8d4', night: 0,
      walls: ['#fffdfa', '#eae3f7', '#dce9dd', '#f0eee6'], tin: '#b8c2d8', glass: '#a9c1f4', metal: '#c9ced2', temple: '#efdcba',
      window: '#8b9bb4', trunk: '#8a8378', leaves: ['#8fbd9b', '#76a985', '#a5c9a6'],
      rail: '#315fea', pipe: '#0f8a80', agv: '#32734d', van: '#7a63b8', flood: '#7f8ff0'
    },
    dark: {
      fog: '#171d1b', ground: '#1b2421', urban: '#222c29', forest: '#1f3a2d', water: '#1c2a55', road: '#46557a',
      asphalt: '#343d45', walk: '#3d4744', concrete: '#4a5450', night: 1,
      walls: ['#65706c', '#6a6280', '#55705f', '#6d6c66'], tin: '#525d7a', glass: '#4b66a8', metal: '#626a70', temple: '#8a7654',
      window: '#222b33', trunk: '#3c3a34', leaves: ['#35634a', '#2d5541', '#3f6f50'],
      rail: '#8ca9ff', pipe: '#5fe0d2', agv: '#98d2ad', van: '#c3b0ff', flood: '#5468d8'
    }
  };

  const COMMON = `
    uniform vec3 uSun, uFogColor;
    uniform float uFogNear, uFogFar, uNight, uFlood;
    varying vec3 vWorld;
    vec3 lit(vec3 base, vec3 n) {
      float l = max(dot(n, uSun), 0.0);
      return base * (0.70 + 0.30 * l + 0.05 * n.y) * mix(1.0, 0.74, uNight);
    }
    vec3 haze(vec3 c) {
      return mix(c, uFogColor, smoothstep(uFogNear, uFogFar, distance(cameraPosition, vWorld)));
    }
  `;

  window.createCity = async function createCity(THREE, canvas, data) {
    THREE.ColorManagement.enabled = false;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.setClearColor(0x000000, 0);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1, 2, 90000);

    const { x0, y0, span, terrainN: TN, routes } = data.meta;
    const QXY = span / 65535;
    const toWorld = (bx, by, bz = 0) => new THREE.Vector3(bx - CX, bz, -(by - CY));
    const toModel = v => ({ x: v.x + CX, y: CY - v.z, z: v.y });

    const U = {};
    for (const name of ['uSun', 'uFogColor', 'uGround', 'uUrban', 'uForest', 'uWater', 'uRoad', 'uAsphalt', 'uWalk',
      'uConcrete', 'uWall0', 'uWall1', 'uWall2', 'uWall3', 'uTin', 'uGlass', 'uMetal', 'uTemple', 'uWindow', 'uTrunk',
      'uLeaf0', 'uLeaf1', 'uLeaf2', 'uFloodColor']) U[name] = { value: new THREE.Vector3() };
    for (const name of ['uFogNear', 'uFogFar', 'uNight', 'uFlood', 'uTime', 'uMove']) U[name] = { value: 0 };
    U.uSun.value.set(-0.45, 0.72, 0.52).normalize();
    U.uMove.value = 1;

    const material = (vertexShader, fragmentShader, extra = {}, uniforms = {}) =>
      new THREE.ShaderMaterial({ uniforms: { ...U, ...uniforms }, vertexShader, fragmentShader, ...extra });

    // ---------- terrain ----------
    const heights = new Int16Array(decode(data.terrain));
    const TG = span / (TN - 1);
    function heightAt(bx, by) {
      const fx = Math.min(TN - 1.001, Math.max(0, (bx - x0) / TG));
      const fy = Math.min(TN - 1.001, Math.max(0, (by - y0) / TG));
      const ix = fx | 0, iy = fy | 0, tx = fx - ix, ty = fy - iy;
      const h = (i, j) => heights[j * TN + i] / 10;
      return (h(ix, iy) * (1 - tx) + h(ix + 1, iy) * tx) * (1 - ty) + (h(ix, iy + 1) * (1 - tx) + h(ix + 1, iy + 1) * tx) * ty;
    }

    async function texture(url) {
      const img = new Image();
      img.src = url;
      await img.decode();
      const t = new THREE.Texture(img);
      t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      t.needsUpdate = true;
      return t;
    }
    const [groundTex, roadTex] = await Promise.all([texture(data.ground), texture(data.roads)]);

    {
      const pos = new Float32Array(TN * TN * 3), uv = new Float32Array(TN * TN * 2);
      for (let j = 0, k = 0; j < TN; j++) {
        for (let i = 0; i < TN; i++, k++) {
          pos[k * 3] = x0 + i * TG - CX;
          pos[k * 3 + 1] = heights[k] / 10;
          pos[k * 3 + 2] = -(y0 + j * TG - CY);
          uv[k * 2] = i / (TN - 1);
          uv[k * 2 + 1] = j / (TN - 1);
        }
      }
      const index = new Uint32Array((TN - 1) * (TN - 1) * 6);
      for (let j = 0, k = 0; j < TN - 1; j++) {
        for (let i = 0; i < TN - 1; i++) {
          const a = j * TN + i, b = a + 1, c = a + TN, d = c + 1;
          index.set([a, b, d, a, d, c], k);
          k += 6;
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.setIndex(new THREE.BufferAttribute(index, 1));
      g.computeVertexNormals();
      scene.add(new THREE.Mesh(g, material(`
        varying vec2 vUv; varying vec3 vN; varying vec3 vWorld;
        void main() {
          vUv = uv; vN = normal; vWorld = position;
          gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
        }`, COMMON + `
        uniform sampler2D uMap, uRoads;
        uniform vec3 uGround, uUrban, uForest, uWater, uRoad, uFloodColor;
        varying vec2 vUv; varying vec3 vN;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        void main() {
          vec3 m = texture2D(uMap, vUv).rgb;
          vec3 c = mix(uGround, uUrban, m.r);
          c = mix(c, uForest, smoothstep(0.1, 0.8, m.g));
          float crown = hash(floor(vWorld.xz / 16.0));
          c *= 1.0 - 0.09 * m.g * step(0.55, crown) * (1.0 - smoothstep(1500.0, 5000.0, distance(cameraPosition, vWorld)));
          c = mix(c, uWater, smoothstep(0.25, 0.75, m.b));
          c = mix(c, uRoad, texture2D(uRoads, vUv).r * (1.0 - m.b));
          c = lit(c, normalize(vN));
          if (uFlood > 0.0 && vWorld.y < uFlood + 0.2) c = mix(c, uFloodColor, 0.55);
          gl_FragColor = vec4(haze(c), 1.0);
        }`, {}, { uMap: { value: groundTex }, uRoads: { value: roadTex } })));
    }

    // ---------- water ----------
    const water = new THREE.Mesh(new THREE.PlaneGeometry(span, span).rotateX(-Math.PI / 2), material(`
      varying vec3 vWorld;
      void main() { vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      COMMON + `
      uniform vec3 uWater, uFloodColor; uniform float uTime;
      void main() {
        float ripple = sin(vWorld.x * 0.06 + uTime * 0.9) * sin(vWorld.z * 0.045 - uTime * 0.7);
        float near = 1.0 - smoothstep(300.0, 1800.0, distance(cameraPosition, vWorld));
        vec3 c = mix(uWater, uFloodColor, smoothstep(0.0, 2.0, uFlood)) * (1.0 + 0.035 * ripple * near) * mix(1.0, 0.85, uNight);
        gl_FragColor = vec4(haze(c), 0.82);
      }`, { transparent: true, depthWrite: false }));
    water.position.set(x0 + span / 2 - CX, 0.25, -(y0 + span / 2 - CY));
    water.renderOrder = 2;
    scene.add(water);

    // ---------- instanced boxes (buildings, piers, people) ----------
    function unitBox() {
      const g = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0).toNonIndexed();
      const p = g.attributes.position.array, n = g.attributes.normal.array;
      const keepP = [], keepN = [];
      for (let t = 0; t < p.length; t += 9) {
        if (n[t + 1] < -0.5) continue;
        for (let k = 0; k < 9; k++) { keepP.push(p[t + k]); keepN.push(n[t + k]); }
      }
      const out = new THREE.BufferGeometry();
      out.setAttribute('position', new THREE.Float32BufferAttribute(keepP, 3));
      out.setAttribute('normal', new THREE.Float32BufferAttribute(keepN, 3));
      return out;
    }
    const BOX = unitBox();

    function instanced(base, count, attributes, mat) {
      const g = new THREE.InstancedBufferGeometry();
      for (const [name, attr] of Object.entries(base.attributes)) g.setAttribute(name, attr);
      if (base.index) g.setIndex(base.index);
      for (const [name, [array, size]] of Object.entries(attributes)) {
        g.setAttribute(name, new THREE.InstancedBufferAttribute(array, size));
      }
      g.instanceCount = count;
      return new THREE.Mesh(g, mat);
    }

    const buildingMat = material(`
      attribute vec3 iPos, iSize; attribute vec2 iInfo;
      varying vec3 vWorld, vN, vLocal, vSize, vLocalN; varying float vType, vSeed, vBase;
      void main() {
        float c = cos(iInfo.x), s = sin(iInfo.x);
        vec3 p = position * iSize;
        vec3 w = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c) + iPos;
        vN = vec3(normal.x * c + normal.z * s, normal.y, -normal.x * s + normal.z * c);
        vLocal = p; vLocalN = normal; vSize = iSize; vType = iInfo.y; vBase = iPos.y; vWorld = w;
        vSeed = fract(sin(dot(iPos.xz, vec2(12.9898, 78.233))) * 43758.5453);
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`, COMMON + `
      uniform vec3 uWall0, uWall1, uWall2, uWall3, uTin, uGlass, uMetal, uTemple, uWindow, uFloodColor;
      varying vec3 vN, vLocal, vSize, vLocalN; varying float vType, vSeed, vBase;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
      void main() {
        vec3 base = vSeed < 0.42 ? uWall0 : vSeed < 0.62 ? uWall1 : vSeed < 0.8 ? uWall2 : uWall3;
        if (vType > 3.5) base = uTemple; else if (vType > 2.5) base = uMetal; else if (vType > 1.5) base = uGlass; else if (vType > 0.5) base = uTin;
        bool wall = abs(vLocalN.y) < 0.5;
        float glow = 0.0;
        if (!wall) base *= 0.93;
        vec3 c = lit(base, normalize(vN));
        if (wall && vType < 2.5) {
          float across = abs(vLocalN.x) > 0.5 ? vLocal.z : vLocal.x;
          vec2 cell = vec2(across / 3.0, vLocal.y / 3.2);
          vec2 f = fract(cell), fw = fwidth(cell);
          float wx = smoothstep(0.24 - fw.x, 0.24 + fw.x, f.x) - smoothstep(0.76 - fw.x, 0.76 + fw.x, f.x);
          float wy = smoothstep(0.30 - fw.y, 0.30 + fw.y, f.y) - smoothstep(0.76 - fw.y, 0.76 + fw.y, f.y);
          float detail = 1.0 - smoothstep(0.25, 0.75, max(fw.x, fw.y));
          float pane = wx * wy * detail;
          c = mix(c, uWindow, pane * 0.62);
          float on = step(0.62, hash(floor(cell) + vSeed * 91.0));
          glow = uNight * mix(0.16 * (0.4 + vSeed), on * pane, detail);
        }
        if (wall) c *= 0.88 + 0.12 * smoothstep(0.0, 9.0, vLocal.y);
        c = mix(c, vec3(1.0, 0.80, 0.52), clamp(glow, 0.0, 0.92));
        if (uFlood > vBase + 0.1) {
          c = mix(c, vec3(0.80, 0.34, 0.30), 0.48);
          if (vWorld.y < uFlood) c = mix(c, uFloodColor, 0.7);
        }
        gl_FragColor = vec4(haze(c), 1.0);
      }`);

    const B = data.bld;
    const bx = new Uint16Array(decode(B.x)), by = new Uint16Array(decode(B.y)), bz = new Int16Array(decode(B.z));
    const bh = new Uint16Array(decode(B.h)), bw = new Uint8Array(decode(B.w)), bd = new Uint8Array(decode(B.d));
    const ba = new Uint8Array(decode(B.a)), bt = new Uint8Array(decode(B.t));
    const total = bx.length;
    const GRID = 8;
    const chunks = Array.from({ length: GRID * GRID }, () => []);
    for (let i = 0; i < total; i++) {
      const cx = Math.min(GRID - 1, (bx[i] * GRID / 65536) | 0), cy = Math.min(GRID - 1, (by[i] * GRID / 65536) | 0);
      chunks[cy * GRID + cx].push(i);
    }
    const buildingChunks = [];
    for (const list of chunks) {
      if (!list.length) continue;
      const n = list.length;
      const pos = new Float32Array(n * 3), size = new Float32Array(n * 3), info = new Float32Array(n * 2);
      const box = new THREE.Box3();
      list.forEach((i, k) => {
        const x = x0 + bx[i] * QXY - CX, z = -(y0 + by[i] * QXY - CY), y = bz[i] / 10, h = bh[i] / 10;
        pos.set([x, y, z], k * 3);
        size.set([bw[i] / 2, h, bd[i] / 2], k * 3);
        info.set([ba[i] / 255 * Math.PI / 2, bt[i]], k * 2);
        box.expandByPoint(new THREE.Vector3(x - 40, y, z - 40));
        box.expandByPoint(new THREE.Vector3(x + 40, y + h, z + 40));
      });
      const mesh = instanced(BOX, n, { iPos: [pos, 3], iSize: [size, 3], iInfo: [info, 2] }, buildingMat);
      mesh.geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      scene.add(mesh);
      buildingChunks.push({ mesh, box, pos, size, info, count: n });
    }

    const groundLevels = Float32Array.from(bz, v => v / 10).sort();
    function floodCount(level) {
      if (level <= 0) return 0;
      let lo = 0, hi = groundLevels.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (groundLevels[mid] < level - 0.1) lo = mid + 1; else hi = mid;
      }
      return lo;
    }

    const boxMat = material(`
      attribute vec3 iPos, iSize, iColor; attribute float iAngle;
      varying vec3 vWorld, vN, vColor;
      void main() {
        float c = cos(iAngle), s = sin(iAngle);
        vec3 p = position * iSize;
        vWorld = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c) + iPos;
        vN = vec3(normal.x * c + normal.z * s, normal.y, -normal.x * s + normal.z * c);
        vColor = iColor;
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
      }`, COMMON + `
      varying vec3 vN, vColor;
      void main() { gl_FragColor = vec4(haze(lit(vColor, normalize(vN)) * mix(1.0, 0.6, uNight)), 1.0); }`);

    // ---------- cargo routes ----------
    const RAIL_Z = [16, 16, 18, 24, 32, 42, 46, 48, 52, 58, 66, 56, 40, 22, 14];
    function samplePath(points, heightFor) {
      const out = [];
      let length = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const [ax, ay] = points[i], [cx, cy] = points[i + 1];
        const n = Math.max(1, Math.round(Math.hypot(cx - ax, cy - ay) / 40));
        for (let k = 0; k < n + (i === points.length - 2 ? 1 : 0); k++) {
          const t = k / n, x = ax + (cx - ax) * t, y = ay + (cy - ay) * t;
          const p = toWorld(x, y, heightFor(x, y, i, t));
          if (out.length) length += p.distanceTo(out[out.length - 1].p);
          out.push({ p, s: length, seg: i });
        }
      }
      return { pts: out, length };
    }
    function at(path, s) {
      s = ((s % path.length) + path.length) % path.length;
      let lo = 0, hi = path.pts.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (path.pts[mid].s <= s) lo = mid; else hi = mid;
      }
      const a = path.pts[lo], b = path.pts[hi], t = (s - a.s) / Math.max(1e-3, b.s - a.s);
      const dir = b.p.clone().sub(a.p).normalize();
      return { p: a.p.clone().lerp(b.p, t), angle: Math.atan2(-dir.z, dir.x), seg: a.seg };
    }
    // distance along the path of the spot closest to a point on the map
    function nearestS(path, point) {
      let best = 0, bestD = Infinity;
      for (let i = 1; i < path.pts.length; i++) {
        const a = path.pts[i - 1], b = path.pts[i];
        const dx = b.p.x - a.p.x, dz = b.p.z - a.p.z;
        const t = Math.min(1, Math.max(0, ((point.x - a.p.x) * dx + (point.z - a.p.z) * dz) / (dx * dx + dz * dz || 1)));
        const d = (a.p.x + dx * t - point.x) ** 2 + (a.p.z + dz * t - point.z) ** 2;
        if (d < bestD) { bestD = d; best = a.s + (b.s - a.s) * t; }
      }
      return best;
    }

    const paths = {
      rail: samplePath(routes.rail, (x, y, i, t) => Math.max(heightAt(x, y) + 10, RAIL_Z[i] + (RAIL_Z[i + 1] - RAIL_Z[i]) * t)),
      pipe: samplePath(routes.pipe, (x, y, i, t) => i < 2 ? 9 : i === 2 ? 9 + (heightAt(x, y) - 8 - 9) * t : heightAt(x, y) - 7),
      agv: samplePath(routes.agv, (x, y) => heightAt(x, y) + 1.4),
      van: samplePath(routes.van, (x, y) => heightAt(x, y) + 1.4)
    };

    const routeMats = [];
    function ribbon(path, from, to, width, dashed) {
      const pts = path.pts.filter(q => q.seg >= from && q.seg < to);
      const n = pts.length;
      const pos = new Float32Array(n * 6), side = new Float32Array(n * 6), along = new Float32Array(n * 2);
      const index = [];
      for (let i = 0; i < n; i++) {
        const a = pts[Math.max(0, i - 1)].p, b = pts[Math.min(n - 1, i + 1)].p;
        const s = new THREE.Vector3(b.z - a.z, 0, -(b.x - a.x)).normalize();
        for (let k = 0; k < 2; k++) {
          pos.set(pts[i].p.toArray(), (i * 2 + k) * 3);
          side.set([s.x * (k ? -1 : 1), 0, s.z * (k ? -1 : 1)], (i * 2 + k) * 3);
          along[i * 2 + k] = pts[i].s;
        }
        if (i < n - 1) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('side', new THREE.BufferAttribute(side, 3));
      g.setAttribute('along', new THREE.BufferAttribute(along, 1));
      g.setIndex(index);
      const mat = material(`
        attribute vec3 side; attribute float along; uniform float uWidth;
        varying vec3 vWorld; varying float vAlong;
        void main() {
          float w = max(uWidth, distance(cameraPosition, position) * 0.0014);
          vWorld = position + side * w; vAlong = along;
          gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
        }`, COMMON + `
        uniform vec3 uColor; uniform float uTime, uDash, uOpacity; varying float vAlong;
        void main() {
          if (uDash > 0.5 && fract((vAlong - uTime * 40.0) / 45.0) > 0.6) discard;
          gl_FragColor = vec4(haze(uColor), uOpacity);
        }`, { transparent: true, side: THREE.DoubleSide, depthWrite: false },
        { uColor: { value: new THREE.Vector3() }, uWidth: { value: width }, uDash: { value: dashed ? 1 : 0 }, uOpacity: { value: 0.95 } });
      const mesh = new THREE.Mesh(g, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 5;
      routeMats.push(mat);
      return mesh;
    }

    const routeGroup = new THREE.Group();
    const lines = {
      rail: ribbon(paths.rail, 0, 99, 0.45, false),
      pipeBridge: ribbon(paths.pipe, 0, 2, 0.5, false),
      pipeUnder: ribbon(paths.pipe, 2, 99, 0.7, true),
      agv: ribbon(paths.agv, 0, 99, 0.3, true),
      van: ribbon(paths.van, 0, 99, 0.2, true)
    };
    routeGroup.add(...Object.values(lines));
    scene.add(routeGroup);

    // rail supports
    {
      const count = Math.floor(paths.rail.length / 55);
      const pos = new Float32Array(count * 3), size = new Float32Array(count * 3), color = new Float32Array(count * 3), angle = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        const { p, angle: a } = at(paths.rail, i * 55);
        const m = toModel(p), ground = Math.max(0, heightAt(m.x, m.y));
        pos.set([p.x, ground, p.z], i * 3);
        size.set([1.6, Math.max(1, p.y - ground - 0.6), 1.6], i * 3);
        color.set([0.76, 0.79, 0.8], i * 3);
        angle[i] = a;
      }
      const piers = instanced(BOX, count, { iPos: [pos, 3], iSize: [size, 3], iColor: [color, 3], iAngle: [angle, 1] }, boxMat);
      piers.frustumCulled = false;
      routeGroup.add(piers);
    }

    // Cargo bridge over Kasheli creek: a plain deck and legs midway between the rail and the pipes.
    // The model file holding the detailed bridge is not part of the city archive.
    {
      const boxes = [];
      const mid = i => [(routes.rail[i][0] + routes.pipe[i][0]) / 2, (routes.rail[i][1] + routes.pipe[i][1]) / 2];
      for (let i = 0; i < 2; i++) {
        const a = toWorld(...mid(i)), b = toWorld(...mid(i + 1));
        const length = a.distanceTo(b), angle = Math.atan2(a.z - b.z, b.x - a.x);
        const centre = a.clone().lerp(b, 0.5);
        boxes.push({ pos: [centre.x, 10.6, centre.z], size: [length + 2, 1.2, 24], angle });
        for (let s = 30; s < length; s += 70) {
          const q = a.clone().lerp(b, s / length);
          boxes.push({ pos: [q.x, 0, q.z], size: [3, 10.6, 14], angle });
        }
      }
      const deck = instanced(BOX, boxes.length, {
        iPos: [new Float32Array(boxes.flatMap(b => b.pos)), 3],
        iSize: [new Float32Array(boxes.flatMap(b => b.size)), 3],
        iColor: [new Float32Array(boxes.flatMap(() => [0.79, 0.81, 0.8])), 3],
        iAngle: [new Float32Array(boxes.map(b => b.angle)), 1]
      }, boxMat);
      deck.frustumCulled = false;
      routeGroup.add(deck);
    }

    // moving carriers
    const solid = color => {
      const c = new THREE.Color(color);
      return material(`
        varying vec3 vWorld;
        void main() { vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
        COMMON + `
        uniform vec3 uColor;
        void main() {
          vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
          gl_FragColor = vec4(haze(lit(uColor, n) * (1.0 + 0.25 * uNight)), 1.0);
        }`, {}, { uColor: { value: new THREE.Vector3(c.r, c.g, c.b) } });
    };
    const teal = solid('#14a39a'), steel = solid('#456a9c'), white = solid('#f4f5f2'), dark = solid('#2b3238'), violet = solid('#8a72c9');
    const block = (l, h, w, x, y, mat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(l, h, w), mat);
      m.position.set(x, y, 0);
      return m;
    };
    const movers = [];
    function addMovers(path, count, speed, lead, make) {
      const list = [];
      for (let i = 0; i < count; i++) {
        const g = make();
        routeGroup.add(g);
        list.push(g);
      }
      movers.push({ path, list, speed, lead, offset: 0 });
      return movers[movers.length - 1];
    }
    addMovers(paths.rail, 28, 16, 70, () => new THREE.Group().add(
      block(12.2, 2.9, 2.6, 0, 2.6, steel), block(3.4, 3.4, 3, -7.9, 2.3, teal), block(3.4, 3.4, 3, 7.9, 2.3, teal)));
    const pods = addMovers(paths.pipe, 44, 22, 60, () => new THREE.Group().add(
      block(8, 2.4, 2.4, 0, 0, teal), block(1.6, 1.5, 2.5, 4.4, 0.2, dark)));
    addMovers(paths.agv, 5, 7, 55, () => new THREE.Group().add(block(13, 0.9, 2.8, 0, 0, dark), block(12.2, 2.9, 2.6, 0, 1.9, steel)));
    addMovers(paths.van, 5, 8, 24, () => new THREE.Group().add(
      block(4.4, 2.2, 2.2, -0.6, 0.9, violet), block(1.4, 2.4, 2.2, 2.4, 1, white), block(5.8, 0.5, 2.3, 0.2, -0.3, dark)));

    // ---------- street detail (second download) ----------
    const detail = { roads: null, decks: null, trees: null, cars: null, people: null };
    const flatMat = (colorExpr, extra = {}) => material(`
      attribute float tone; varying vec3 vWorld; varying float vTone;
      void main() { vWorld = position; vTone = tone; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
      COMMON + `
      uniform vec3 uAsphalt, uWalk, uConcrete; varying float vTone;
      void main() {
        vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        vec3 c = lit(${colorExpr}, n);
        if (uFlood > 0.0 && vWorld.y < uFlood) c = mix(c, vec3(0.45, 0.52, 0.9), 0.7);
        gl_FragColor = vec4(haze(c), 1.0);
      }`, extra);

    function indexed(vb64, ib64, toneArray, lift, mat) {
      const v = decode(vb64), u = new Uint16Array(v), z = new Int16Array(v);
      const n = u.length / 3;
      const pos = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        pos[i * 3] = x0 + u[i * 3] * QXY - CX;
        pos[i * 3 + 1] = z[i * 3 + 2] / 10 + lift;
        pos[i * 3 + 2] = -(y0 + u[i * 3 + 1] * QXY - CY);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('tone', new THREE.BufferAttribute(toneArray || new Float32Array(n), 1));
      g.setIndex(new THREE.BufferAttribute(new Uint32Array(decode(ib64)), 1));
      g.computeBoundingSphere();
      return new THREE.Mesh(g, mat);
    }

    function points(b64) {
      const buf = decode(b64), u = new Uint16Array(buf), z = new Int16Array(buf);
      return Array.from({ length: u.length / 4 }, (_, i) => ({
        x: x0 + u[i * 4] * QXY - CX, y: z[i * 4 + 2] / 10, z: -(y0 + u[i * 4 + 1] * QXY - CY),
        proto: u[i * 4 + 3] & 255, extra: u[i * 4 + 3] >> 8
      }));
    }

    function treeGeometry() {
      const trunk = new THREE.CylinderGeometry(0.05, 0.07, 0.5, 5, 1, true).translate(0, 0.25, 0).toNonIndexed();
      const crown = new THREE.IcosahedronGeometry(0.5, 0).scale(1, 0.72, 1).translate(0, 0.68, 0);
      const pos = [...trunk.attributes.position.array, ...crown.attributes.position.array];
      const part = [...Array(trunk.attributes.position.count).fill(0), ...Array(crown.attributes.position.count).fill(1)];
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('part', new THREE.Float32BufferAttribute(part, 1));
      return g;
    }

    function addDetail(d) {
      const tones = Float32Array.from(new Uint8Array(decode(d.roadC)));
      detail.roads = indexed(d.roadV, d.roadI, tones, 0.9,
        flatMat('vTone > 1.5 ? uWalk : uAsphalt', { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide }));
      detail.decks = indexed(d.deckV, d.deckI, null, 0, flatMat('uConcrete', { side: THREE.DoubleSide }));
      scene.add(detail.roads, detail.decks);

      // trees: radius and height by model species 28..34
      const SHAPE = { 28: [6, 10], 29: [2.6, 11], 30: [1.8, 10], 31: [4.2, 8], 32: [4.6, 8.5], 33: [2.8, 4], 34: [1.2, 1.6] };
      const trees = points(d.trees);
      const tPos = new Float32Array(trees.length * 3), tSize = new Float32Array(trees.length * 2), tTone = new Float32Array(trees.length);
      trees.forEach((t, i) => {
        const [r, h] = SHAPE[t.proto] || [3.5, 7], s = (t.extra || 100) / 100;
        tPos.set([t.x, t.y, t.z], i * 3);
        tSize.set([r * 2 * s, h * s], i * 2);
        tTone[i] = (i * 7919) % 3;
      });
      detail.trees = instanced(treeGeometry(), trees.length, { iPos: [tPos, 3], iSize: [tSize, 2], iTone: [tTone, 1] }, material(`
        attribute float part, iTone; attribute vec3 iPos; attribute vec2 iSize;
        varying vec3 vWorld; varying float vPart, vTone;
        void main() {
          vWorld = position * vec3(iSize.x, iSize.y, iSize.x) + iPos; vPart = part; vTone = iTone;
          gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
        }`, COMMON + `
        uniform vec3 uTrunk, uLeaf0, uLeaf1, uLeaf2; varying float vPart, vTone;
        void main() {
          vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
          vec3 base = vPart < 0.5 ? uTrunk : vTone < 0.5 ? uLeaf0 : vTone < 1.5 ? uLeaf1 : uLeaf2;
          gl_FragColor = vec4(haze(lit(base, n)), 1.0);
        }`, { side: THREE.DoubleSide }));
      detail.trees.frustumCulled = false;

      // vehicles: forward is +x in the model
      const cars = points(d.cars);
      const COLORS = [[0.19, 0.37, 0.92], [0.95, 0.95, 0.93], [0.2, 0.45, 0.3], [0.48, 0.39, 0.72], [0.78, 0.8, 0.79], [0.92, 0.7, 0.24], [0.7, 0.3, 0.24]];
      const cPos = new Float32Array(cars.length * 3), cInfo = new Float32Array(cars.length * 4), cColor = new Float32Array(cars.length * 3);
      cars.forEach((c, i) => {
        const big = c.proto >= 47 && c.proto <= 50;
        cPos.set([c.x, c.y + 1, c.z], i * 3);
        cInfo.set([c.extra / 255 * Math.PI * 2, ...(big ? [9, 3, 2.6] : [4.2, 1.5, 1.9])], i * 4);
        cColor.set(COLORS[(c.proto + i) % COLORS.length], i * 3);
      });
      detail.cars = instanced(BOX, cars.length, { iPos: [cPos, 3], iInfo: [cInfo, 4], iColor: [cColor, 3] }, material(`
        attribute vec3 iPos, iColor; attribute vec4 iInfo; uniform float uTime, uMove;
        varying vec3 vWorld, vN, vColor;
        void main() {
          float phase = fract(sin(dot(iPos.xz, vec2(3.17, 7.71))) * 913.7);
          float cycle = fract(uTime * 0.16 * (0.6 + phase * 0.8) + phase);
          float fade = smoothstep(0.0, 0.1, cycle) * (1.0 - smoothstep(0.9, 1.0, cycle));
          float c = cos(iInfo.x), s = sin(iInfo.x);
          vec3 p = position * iInfo.yzw * mix(1.0, fade, uMove);
          vWorld = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c) + iPos + vec3(c, 0.0, -s) * (cycle - 0.5) * 34.0 * uMove;
          vN = vec3(normal.x * c + normal.z * s, normal.y, -normal.x * s + normal.z * c);
          vColor = iColor;
          gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
        }`, COMMON + `
        varying vec3 vN, vColor;
        void main() { gl_FragColor = vec4(haze(lit(vColor, normalize(vN)) * (1.0 + 0.3 * uNight)), 1.0); }`));
      detail.cars.frustumCulled = false;

      const people = points(d.people);
      const pPos = new Float32Array(people.length * 3), pSize = new Float32Array(people.length * 3), pColor = new Float32Array(people.length * 3), pAngle = new Float32Array(people.length);
      people.forEach((p, i) => {
        pPos.set([p.x, p.y + 0.9, p.z], i * 3);
        pSize.set([0.55, 1.7, 0.4], i * 3);
        pColor.set(COLORS[(i * 5) % COLORS.length], i * 3);
        pAngle[i] = p.extra / 255 * Math.PI * 2;
      });
      detail.people = instanced(BOX, people.length, { iPos: [pPos, 3], iSize: [pSize, 3], iColor: [pColor, 3], iAngle: [pAngle, 1] }, boxMat);
      detail.people.frustumCulled = false;
      scene.add(detail.trees, detail.cars, detail.people);
      applyTheme();
    }

    // ---------- theme ----------
    let theme = 'light';
    function applyTheme() {
      const p = PALETTE[theme];
      const set = (name, hex) => { const c = new THREE.Color(hex); U[name].value.set(c.r, c.g, c.b); };
      set('uFogColor', p.fog); set('uGround', p.ground); set('uUrban', p.urban); set('uForest', p.forest);
      set('uWater', p.water); set('uRoad', p.road); set('uAsphalt', p.asphalt); set('uWalk', p.walk);
      set('uConcrete', p.concrete); p.walls.forEach((c, i) => set('uWall' + i, c)); set('uTin', p.tin);
      set('uGlass', p.glass); set('uMetal', p.metal); set('uTemple', p.temple); set('uWindow', p.window);
      set('uTrunk', p.trunk); p.leaves.forEach((c, i) => set('uLeaf' + i, c)); set('uFloodColor', p.flood);
      U.uNight.value = p.night;
      const colorize = (mesh, hex) => { const c = new THREE.Color(hex); mesh.material.uniforms.uColor.value.set(c.r, c.g, c.b); };
      colorize(lines.rail, p.rail); colorize(lines.pipeBridge, p.pipe); colorize(lines.pipeUnder, p.pipe);
      colorize(lines.agv, p.agv); colorize(lines.van, p.van);
    }
    applyTheme();

    // ---------- camera ----------
    const view = { eye: new THREE.Vector3(3000, 2500, 5000), look: new THREE.Vector3(), hfov: 0.85 };
    let flight = null, lastGoal = null;
    const offset = { x: 0, y: 0, tx: 0, ty: 0 };

    function shotView(id, t = 0) {
      const shot = data.shots.find(s => s.id === id);
      const mix = (a, b) => a + (b - a) * t;
      const eye = toWorld(...[0, 1, 2].map(i => mix(shot.a.p[i], shot.b.p[i])));
      const f = [0, 1, 2].map(i => mix(shot.a.f[i], shot.b.f[i]));
      const dir = new THREE.Vector3(f[0], f[2], -f[1]).normalize();
      return { eye, look: eye.clone().addScaledVector(dir, 220), hfov: 2 * Math.atan(18 / mix(shot.a.lens, shot.b.lens)) };
    }
    function orbitView(o) {
      const c = Math.cos(o.el);
      const eye = new THREE.Vector3(c * Math.sin(o.az), Math.sin(o.el), c * Math.cos(o.az)).multiplyScalar(o.dist).add(o.target);
      const m = toModel(eye);
      eye.y = Math.max(eye.y, heightAt(m.x, m.y) + 4);
      return { eye, look: o.target.clone(), hfov: 0.9 };
    }
    // Turn any view (such as a film shot) into orbit controls around what it looks at.
    function orbitFrom(v, reach = 260) {
      const dir = v.look.clone().sub(v.eye).normalize();
      const down = dir.y < -0.05 ? Math.min(reach * 4, (v.eye.y - 8) / -dir.y) : reach;
      const target = v.eye.clone().addScaledVector(dir, Math.max(60, down));
      const back = v.eye.clone().sub(target);
      const dist = back.length();
      return { target, dist, el: Math.max(0.05, Math.asin(back.y / dist)), az: Math.atan2(back.x, back.z) };
    }

    const ease = t => t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
    function moveCamera(goal, dt, instant) {
      const jump = lastGoal ? lastGoal.eye.distanceTo(goal.eye) : Infinity;
      if (instant || !lastGoal) {
        view.eye.copy(goal.eye); view.look.copy(goal.look); view.hfov = goal.hfov;
        flight = null;
      } else if (jump > 350) {
        flight = { t: 0, eye: view.eye.clone(), look: view.look.clone(), hfov: view.hfov,
          time: Math.min(2.6, 1 + view.eye.distanceTo(goal.eye) / 5000) };
      }
      lastGoal = { eye: goal.eye.clone(), look: goal.look.clone() };
      if (flight) {
        flight.t = Math.min(1, flight.t + dt / flight.time);
        const t = ease(flight.t);
        view.eye.lerpVectors(flight.eye, goal.eye, t);
        view.look.lerpVectors(flight.look, goal.look, t);
        view.eye.y += Math.sin(Math.PI * t) * Math.min(1400, flight.eye.distanceTo(goal.eye) * 0.22);
        view.hfov = flight.hfov + (goal.hfov - flight.hfov) * t;
        if (flight.t >= 1) flight = null;
      } else {
        const k = 1 - Math.exp(-7 * dt);
        view.eye.lerp(goal.eye, k);
        view.look.lerp(goal.look, k);
        view.hfov += (goal.hfov - view.hfov) * k;
      }
    }

    // ---------- layers ----------
    const layers = { routes: true, xray: false, traffic: true, trees: true };

    // ---------- quality ----------
    const small = matchMedia('(max-width: 900px), (pointer: coarse)').matches;
    const LEVELS = [{ share: 0.35, ratio: 1 }, { share: 0.65, ratio: 1.25 }, { share: 1, ratio: 1.5 }];
    let level = small ? 0 : 2, slow = 0, frames = 0, spent = 0;
    function setQuality(next) {
      level = next;
      for (const c of buildingChunks) c.mesh.geometry.instanceCount = Math.ceil(c.count * LEVELS[level].share);
      resize();
    }
    let width = 1, height = 1;
    function resize() {
      width = canvas.clientWidth || 1;
      height = canvas.clientHeight || 1;
      renderer.setPixelRatio(Math.min(devicePixelRatio || 1, LEVELS[level].ratio));
      renderer.setSize(width, height, false);
    }
    setQuality(level);

    function render(goal, dt, time, { instant = false, xray = false, still = false } = {}) {
      moveCamera(goal, dt, instant);
      offset.x += (offset.tx - offset.x) * (instant ? 1 : Math.min(1, dt * 4));
      offset.y += (offset.ty - offset.y) * (instant ? 1 : Math.min(1, dt * 4));

      const aspect = width / height;
      const vfov = Math.min(1.25, 2 * Math.atan(Math.tan(view.hfov / 2) / aspect));
      camera.fov = vfov * 180 / Math.PI;
      camera.aspect = aspect;
      camera.position.copy(view.eye);
      camera.lookAt(view.look);
      const range = view.eye.distanceTo(view.look);
      const above = Math.max(2, view.eye.y);
      camera.near = Math.min(120, Math.max(1.5, Math.min(range, above * 6) * 0.015));
      camera.far = 70000;
      camera.setViewOffset(width, height, -offset.x * width, -offset.y * height, width, height);
      U.uFogNear.value = Math.max(1400, range * 1.05);
      U.uFogFar.value = Math.max(7000, range * 3.1);
      if (!still) U.uTime.value = time;
      U.uMove.value = still ? 0 : 1;

      const far = range > 1800;
      const under = layers.xray || xray;
      if (detail.roads) {
        detail.roads.visible = range < 4500;
        detail.decks.visible = range < 9000;
        detail.trees.visible = layers.trees && range < 7000;
        detail.cars.visible = layers.traffic && range < 2600;
        detail.people.visible = range < 900;
      }
      routeGroup.visible = layers.routes;
      lines.rail.material.depthTest = !far;
      lines.pipeUnder.material.depthTest = !(under || far);
      lines.pipeUnder.material.uniforms.uOpacity.value = under ? 1 : 0.8;
      lines.agv.visible = lines.van.visible = !far;

      for (const mover of movers) {
        const gap = mover.path.length / mover.list.length;
        mover.list.forEach((g, i) => {
          const q = at(mover.path, i * gap + mover.offset + U.uTime.value * mover.speed);
          g.position.copy(q.p);
          g.rotation.y = q.angle;
          g.visible = !far;
          if (mover === pods) {
            // below the street, pods show only in the underground view, drawn through the ground
            const below = q.seg > 2, through = below && under;
            g.visible = !far && (!below || under);
            g.children.forEach((child, part) => {
              child.material = (through ? ghost : surface)[part];
              child.renderOrder = through ? 6 : 0;
            });
          }
        });
      }

      const start = performance.now();
      renderer.render(scene, camera);
      spent += Math.max(dt, (performance.now() - start) / 1000);
      if (++frames === 90) {
        slow = spent / frames > 0.034 ? slow + 1 : 0;
        if (slow >= 2 && level > 0) { setQuality(level - 1); slow = 0; }
        frames = 0;
        spent = 0;
      }
    }

    // pod materials: normal, and drawn through the ground
    const surface = [teal, dark];
    const ghost = [solid('#14a39a'), solid('#2b3238')];
    // transparent puts them in the same pass as the route lines, so they draw on top of them
    for (const m of ghost) { m.depthTest = false; m.transparent = true; }

    // Put a vehicle of each kind just ahead of wherever the camera is looking.
    // The small lead-in allows for the time the camera takes to fly there.
    function focus(v) {
      const forward = v.look.clone().sub(v.eye).normalize();
      for (const mover of movers) {
        const ahead = forward.clone().multiplyScalar(mover.lead).add(v.eye);
        mover.offset = nearestS(mover.path, ahead) - U.uTime.value * mover.speed - mover.speed * 1.5;
      }
    }

    // ---------- picking and projection ----------
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const hit = new THREE.Box3();
    const local = new THREE.Ray();
    const outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)),
      new THREE.LineBasicMaterial({ color: 0x315fea, depthTest: false }));
    outline.visible = false;
    outline.renderOrder = 10;
    scene.add(outline);

    function pick(clientX, clientY) {
      const r = canvas.getBoundingClientRect();
      ndc.set((clientX - r.left) / r.width * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      const ray = raycaster.ray;
      let best = Infinity, building = null;
      const point = new THREE.Vector3();
      for (const chunk of buildingChunks) {
        if (!ray.intersectsBox(chunk.box)) continue;
        const n = chunk.mesh.geometry.instanceCount, { pos, size, info } = chunk;
        for (let i = 0; i < n; i++) {
          const ox = ray.origin.x - pos[i * 3], oy = ray.origin.y - pos[i * 3 + 1], oz = ray.origin.z - pos[i * 3 + 2];
          const w = size[i * 3], h = size[i * 3 + 1], d = size[i * 3 + 2];
          // quick reject with a sphere before rotating the ray
          const my = oy - h / 2, along = -(ox * ray.direction.x + my * ray.direction.y + oz * ray.direction.z);
          const radius = (w * w + h * h + d * d) / 4;
          if (ox * ox + my * my + oz * oz - along * along > radius) continue;
          const c = Math.cos(info[i * 2]), s = Math.sin(info[i * 2]);
          local.origin.set(ox * c - oz * s, oy, ox * s + oz * c);
          local.direction.set(ray.direction.x * c - ray.direction.z * s, ray.direction.y, ray.direction.x * s + ray.direction.z * c);
          hit.min.set(-w / 2, 0, -d / 2);
          hit.max.set(w / 2, h, d / 2);
          if (!local.intersectBox(hit, point)) continue;
          const dist = point.distanceTo(local.origin);
          if (dist < best) {
            best = dist;
            building = { x: pos[i * 3], y: pos[i * 3 + 1], z: pos[i * 3 + 2], w, h, d, angle: info[i * 2], type: info[i * 2 + 1] };
          }
        }
      }
      // ground: walk the ray until it dips under the terrain
      let ground = null;
      const probe = new THREE.Vector3();
      let last = 0;
      for (let t = 5; t < Math.min(best, 60000); t += Math.max(6, t * 0.01)) {
        ray.at(t, probe);
        const m = toModel(probe);
        if (probe.y <= Math.max(0, heightAt(m.x, m.y))) {
          let lo = last, hi = t;
          for (let i = 0; i < 10; i++) {
            const mid = (lo + hi) / 2;
            ray.at(mid, probe);
            const q = toModel(probe);
            if (probe.y <= Math.max(0, heightAt(q.x, q.y))) hi = mid; else lo = mid;
          }
          ground = ray.at(hi, new THREE.Vector3());
          best = hi;
          building = null;
          break;
        }
        last = t;
      }
      if (ground) return { point: ground, building: null };
      return building ? { point: ray.at(best, new THREE.Vector3()), building } : null;
    }

    function highlight(b) {
      outline.visible = Boolean(b);
      if (!b) return;
      outline.position.set(b.x, b.y, b.z);
      outline.scale.set(b.w + 0.6, b.h + 0.6, b.d + 0.6);
      outline.rotation.y = b.angle;
    }

    const projected = new THREE.Vector3();
    function project(world) {
      projected.copy(world).project(camera);
      return { x: (projected.x + 1) / 2 * width, y: (1 - projected.y) / 2 * height,
        visible: projected.z < 1 && Math.abs(projected.x) < 1.05 && Math.abs(projected.y) < 1.05,
        range: camera.position.distanceTo(world) };
    }

    return {
      render, resize, shotView, orbitView, orbitFrom, pick, highlight, project, toWorld, toModel, heightAt,
      floodCount, addDetail, focus, view, layers, total,
      setFlood(v) { U.uFlood.value = v; water.position.y = 0.25 + v; },
      setTheme(next) { theme = next; applyTheme(); },
      setOffset(x, y) { offset.tx = x; offset.ty = y; },
      setLayer(name, on) { layers[name] = on; }
    };
  };
})();
