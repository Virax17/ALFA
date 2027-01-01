/* Page behaviour: theme, particle field, tilt, the scroll-flown city, explorer, film and sign-up. */
(() => {
  const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';
  const EMAIL = 'response@thealfaproject.org';
  const root = document.documentElement;
  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const narrow = matchMedia('(max-width: 900px)');
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const store = {
    get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
    set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} }
  };

  let toastTimer;
  function toast(message) {
    const el = $('#toast');
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
  }
  async function copy(text, done) {
    try { await navigator.clipboard.writeText(text); toast(done); }
    catch { prompt('Copy this text:', text); }
  }
  const scrollTo = selector => $(selector).scrollIntoView({ behavior: reduced.matches ? 'auto' : 'smooth' });

  let city = null;

  // ---------- theme ----------
  const themeBtn = $('#themeBtn');
  function showTheme() {
    const dark = root.dataset.theme === 'dark';
    themeBtn.setAttribute('aria-pressed', String(dark));
    themeBtn.textContent = dark ? 'Light mode' : 'Dark mode';
    $('meta[name="theme-color"]').content = dark ? '#171d1b' : '#ffffff';
    city?.setTheme(dark ? 'dark' : 'light');
  }
  themeBtn.addEventListener('click', () => {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    root.dataset.theme = next;
    try { localStorage.setItem('alfa-theme', next); } catch {}
    showTheme();
  });
  showTheme();
  setTimeout(() => root.classList.remove('opening'), 2600);

  // ---------- mobile menu ----------
  const menuBtn = $('#menuBtn');
  const nav = $('.nav');
  function setMenu(open) {
    nav.classList.toggle('open', open);
    menuBtn.setAttribute('aria-expanded', String(open));
  }
  menuBtn.addEventListener('click', () => setMenu(!nav.classList.contains('open')));
  $$('#navLinks a').forEach(a => a.addEventListener('click', () => setMenu(false)));
  addEventListener('keydown', e => { if (e.key === 'Escape') { setMenu(false); endPin(); } });

  // ---------- particle field (adapted from the reference page) ----------
  (function mountParticleField(canvas, field) {
    const context = canvas.getContext('2d');
    if (!context) return;
    const pointer = { x: 0, y: 0, trailX: 0, trailY: 0, speed: 0, time: 0 };
    let particles = [], width, height, frame, lastTime, fieldVisible = false;
    const random = (min, max) => min + Math.random() * (max - min);
    const ink = () => { context.fillStyle = context.strokeStyle = getComputedStyle(canvas).getPropertyValue('--particle-ink').trim(); };
    new MutationObserver(() => { ink(); if (reduced.matches) paint(0, 0); })
      .observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    function resize() {
      const bounds = canvas.getBoundingClientRect();
      width = bounds.width;
      height = bounds.height;
      const ratio = Math.min(devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      ink();
      const count = Math.min(450, Math.max(90, Math.round(width * height / 3600)));
      particles = Array.from({ length: count }, () => {
        const x = random(0, width), y = random(0, height), size = random(.65, 1.65);
        return { x, y, anchorX: x, anchorY: y, vx: 0, vy: 0, size,
          length: Math.random() < .42 ? size : size * random(1.8, 4),
          angle: random(0, Math.PI * 2), spin: random(-.025, .025), phase: random(0, 100), drift: random(.6, 1.5),
          opacity: random(.25, .84), radius: random(90, 165), friction: random(.91, .96) };
      });
      paint(0, 0);
    }
    function paint(time, dt) {
      context.clearRect(0, 0, width, height);
      const age = time - pointer.time;
      const energy = pointer.time && age < 720 ? Math.exp(-age / 190) : 0;
      if (dt && energy) {
        const follow = 1 - Math.pow(.85, dt);
        pointer.trailX += (pointer.x - pointer.trailX) * follow;
        pointer.trailY += (pointer.y - pointer.trailY) * follow;
      }
      if (energy || fieldVisible) {
        field.style.setProperty('--glow', energy * .8);
        field.style.setProperty('--x', `${pointer.trailX}px`);
        field.style.setProperty('--y', `${pointer.trailY}px`);
        field.style.setProperty('--field-x', `${(width / 2 - pointer.trailX) * .025}px`);
        field.style.setProperty('--field-y', `${(height / 2 - pointer.trailY) * .025}px`);
        fieldVisible = Boolean(energy);
      }
      const scatter = Math.min(1, Math.max(0, (pointer.speed - .8) / 1.5)) * energy;
      const reach = Math.max(1, Math.hypot(width, height));
      for (const p of particles) {
        if (dt) {
          const driftTime = time * .00045 * p.drift + p.phase;
          let ax = (p.anchorX + Math.sin(driftTime) * 10 - p.x) * .008;
          let ay = (p.anchorY + Math.cos(driftTime * .81) * 8 - p.y) * .008;
          if (energy) {
            const dx = pointer.x - p.x, dy = pointer.y - p.y, distance = Math.hypot(dx, dy);
            const pull = energy * (.11 - .075 * Math.min(1, distance / reach));
            const direction = (1 - 2 * scatter) * pull / Math.max(24, distance);
            ax += dx * direction;
            ay += dy * direction;
            const orbitRadius = 45 + p.drift * 18;
            const influence = Math.max(0, 1 - distance / (p.radius + 85));
            if (influence && distance > 1) {
              const radial = influence * energy * Math.max(-2.3, Math.min(2.3, (distance - orbitRadius) * .07))
                - influence ** 2 * 2.5 * scatter;
              const swirl = influence * energy * .82;
              ax += (dx * radial - dy * swirl) / distance;
              ay += (dy * radial + dx * swirl) / distance;
            }
            const tx = pointer.trailX - p.x, ty = pointer.trailY - p.y;
            const wake = Math.max(0, 1 - Math.hypot(tx, ty) / 75) * energy * p.drift * .0028;
            ax += tx * wake;
            ay += ty * wake;
          }
          const damping = p.friction ** dt;
          p.vx = (p.vx + ax * dt) * damping;
          p.vy = (p.vy + ay * dt) * damping;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.angle += p.spin * dt;
        }
        context.globalAlpha = p.opacity;
        if (p.length === p.size) {
          context.beginPath();
          context.arc(p.x, p.y, p.size * .58, 0, Math.PI * 2);
          context.fill();
        } else {
          context.save();
          context.translate(p.x, p.y);
          context.rotate(p.angle);
          context.fillRect(-p.length / 2, -p.size / 2, p.length, p.size);
          context.restore();
        }
      }
    }
    function animate(time) {
      paint(time, lastTime ? Math.min(2, (time - lastTime) / 16.67) : 1);
      lastTime = time;
      frame = requestAnimationFrame(animate);
    }
    function sync() {
      cancelAnimationFrame(frame);
      lastTime = 0;
      pointer.time = 0;
      field.style.setProperty('--glow', '0');
      fieldVisible = false;
      if (!reduced.matches && !document.hidden) frame = requestAnimationFrame(animate);
    }
    function track(event) {
      if (reduced.matches) return;
      const now = performance.now(), elapsed = now - pointer.time;
      const x = event.clientX, y = event.clientY;
      if (!pointer.time || elapsed > 250) {
        pointer.trailX = x;
        pointer.trailY = y;
        pointer.speed = 0;
      } else {
        const speed = Math.hypot(x - pointer.x, y - pointer.y) / Math.max(8, elapsed);
        pointer.speed += ((event.pointerType === 'touch' ? Math.min(.36, speed) : speed) - pointer.speed) * .45;
      }
      Object.assign(pointer, { x, y, time: now });
    }
    addEventListener('pointerdown', track, { passive: true });
    addEventListener('pointermove', track, { passive: true });
    reduced.addEventListener('change', sync);
    document.addEventListener('visibilitychange', sync);
    new ResizeObserver(resize).observe(canvas);
    resize();
    sync();
  })($('.particle-field'), $('.pointer-field'));

  // ---------- tilt and sheen on cards ----------
  $$('[data-tilt]').forEach(card => {
    const limit = card.classList.contains('film-frame') ? 2 : 5;
    card.addEventListener('pointermove', e => {
      if (e.pointerType === 'touch' || reduced.matches) return;
      const r = card.getBoundingClientRect();
      const x = clamp((e.clientX - r.left) / r.width, 0, 1), y = clamp((e.clientY - r.top) / r.height, 0, 1);
      card.style.setProperty('--rx', `${(0.5 - y) * limit}deg`);
      card.style.setProperty('--ry', `${(x - 0.5) * limit}deg`);
      card.style.setProperty('--x', `${x * 100}%`);
      card.style.setProperty('--y', `${y * 100}%`);
      card.style.setProperty('--angle', `${120 + (x - 0.5) * 64}deg`);
      card.style.setProperty('--sheen', '1');
      card.style.transition = 'transform .1s';
    });
    card.addEventListener('pointerleave', () => {
      card.style.transition = 'transform .6s';
      for (const p of ['--rx', '--ry']) card.style.setProperty(p, '0deg');
      card.style.setProperty('--sheen', '0');
    });
  });

  // ---------- roles ----------
  const ROLES = {
    developer: ['Build the digital twin', 'Mapping, verification and offline-first sync. It is the layer every other project stands on.', 'Contestants must be 16 or older.'],
    engineer: ['Design what the city lacks', 'Floating structures, transport chains, waste systems. Take a drawing from idea to scale model with a team.', 'Contestants must be 16 or older. Under 18 needs guardian consent.'],
    panelist: ['Judge and guide the teams', 'Score progress, decide which resource requests are justified and unblock technical doubts.', 'Panelists need 10 years of relevant experience.'],
    supporter: ['Keep the lights on', 'Funding, legal advice and introductions pay for servers, labs and prototypes.', 'No minimum. A single introduction helps.'],
    resident: ['Show us what is broken', 'You know the flooded corner and the blocked lane. Pin it on the map so a team can work on it.', 'No technical background needed.']
  };
  const tabs = $$('[data-role]');
  function chooseRole(key) {
    const [title, text, need] = ROLES[key];
    tabs.forEach(t => t.setAttribute('aria-selected', String(t.dataset.role === key)));
    $('#roleTitle').textContent = title;
    $('#roleText').textContent = text;
    $('#roleNeed').textContent = need;
    $('#joinForm').elements.role.value = key;
  }
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => chooseRole(tab.dataset.role));
    tab.addEventListener('keydown', e => {
      const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const next = tabs[(i + step + tabs.length) % tabs.length];
      next.focus();
      chooseRole(next.dataset.role);
    });
  });

  // ---------- sign-up and sharing ----------
  function message() {
    const f = $('#joinForm').elements;
    return `Hello ALFA Foundation,\n\nName: ${f.namedItem('name').value}\nEmail: ${f.email.value}\nI can help with: ${f.role.selectedOptions[0].text}\n\nThe problem I would take on first:\n${f.problem.value}\n\nI am 16 or older. If under 18, a guardian will consent before I compete.\n`;
  }
  $('#joinForm').addEventListener('submit', e => {
    e.preventDefault();
    location.href = `mailto:${EMAIL}?subject=${encodeURIComponent('Joining ALFA')}&body=${encodeURIComponent(message())}`;
    toast('Opening your email app');
  });
  $('#copyMsg').addEventListener('click', () => {
    if ($('#joinForm').reportValidity()) copy(message(), `Message copied. Send it to ${EMAIL}`);
  });
  $('#shareBtn').addEventListener('click', async () => {
    const page = { title: 'Project ALFA', text: 'Fly over Thane and help fix what you see.', url: location.href.split('#')[0] };
    if (navigator.share) { try { await navigator.share(page); } catch {} }
    else copy(page.url, 'Link copied');
  });

  // ---------- film ----------
  const film = $('#film-video');
  const dialog = $('#shotDialog');
  const dialogVideo = $('#dialogVideo');
  let shots = [], currentShot = 0, dialogEnd = 0;

  function seek(video, time) {
    const go = () => { video.currentTime = time + 0.05; video.play().catch(() => {}); };
    if (video.readyState >= 1) go();
    else { video.addEventListener('loadedmetadata', go, { once: true }); video.load(); }
  }
  function markShot(index) {
    currentShot = index;
    $('#shotTitle').textContent = shots[index].title;
    $$('#reel button').forEach((b, i) => b.setAttribute('aria-current', String(i === index)));
  }
  function buildReel() {
    $('#reel').replaceChildren(...shots.map((shot, i) => {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      const img = document.createElement('img');
      img.src = `assets/frames/${shot.id}.webp`;
      img.alt = '';
      img.loading = 'lazy';
      button.append(img, shot.title);
      button.addEventListener('click', () => { markShot(i); seek(film, shot.start); });
      li.append(button);
      return li;
    }));
    markShot(0);
  }
  film.addEventListener('timeupdate', () => {
    const i = shots.findLastIndex(s => film.currentTime >= s.start);
    if (i >= 0 && i !== currentShot) markShot(i);
  });
  $$('[data-watch]').forEach(button => button.addEventListener('click', () => {
    const from = shots.find(s => s.id === button.dataset.watch);
    const to = shots.find(s => s.id === (button.dataset.through || button.dataset.watch));
    if (!from) return;
    dialogEnd = to.start + to.dur;
    $('#dialogTitle').textContent = button.closest('.chapter-card').querySelector('h2, h3').textContent;
    if (!dialogVideo.src) dialogVideo.src = 'assets/film.mp4';
    dialog.showModal();
    seek(dialogVideo, from.start);
  }));
  dialogVideo.addEventListener('timeupdate', () => {
    if (dialogEnd && dialogVideo.currentTime >= dialogEnd - 0.05) { dialogVideo.pause(); dialogEnd = 0; }
  });
  dialog.addEventListener('close', () => dialogVideo.pause());
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });

  // ---------- 3D stage ----------
  const stage = $('#stage');
  const canvas = $('#city');
  const overlay = $('#overlay');
  const status = $('#status');
  const explore = $('#explore');
  const hero = $('#top');
  const chapters = $$('.chapter');
  const tooltip = $('#tooltip');

  let mode = 'hero', chapter = null, orbit = null, pinning = false, visible = true;
  const places = [
    ['Kasheli creek', 3150, 4760], ['Balkum hub', 2624, 4429], ['Ghodbunder Road', 60, 6396],
    ['Yeoor hills', -4300, 4300], ['LBS Marg', -300, 2370], ['Wagle yard', -3197, 1301]
  ];
  let labels = [], pins = store.get('alfa-pins', []), pinEls = [], draft = null;

  function cityOrbit() {
    return { target: city.toWorld(-700, 3300, 20), az: 0.62, el: 0.56, dist: narrow.matches ? 9000 : 6200 };
  }
  function goOrbit(next) {
    orbit = next;
  }
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error(`Could not load ${src}`));
      document.body.append(s);
    });
  }

  async function boot() {
    try {
      await loadScript('js/city-core.js');
      shots = window.ALFA_CITY.shots;
      buildReel();
      status.textContent = 'Building Thane';
      const THREE = await import(THREE_URL);
      city = await window.createCity(THREE, canvas, window.ALFA_CITY);
      showTheme();
      orbit = cityOrbit();
      labels = places.map(([name, x, y]) => {
        const el = document.createElement('span');
        el.className = 'place';
        el.textContent = name;
        overlay.append(el);
        return { el, at: city.toWorld(x, y, Math.max(0, city.heightAt(x, y)) + 60) };
      });
      drawPins();
      readHash();
      city.resize();
      new ResizeObserver(() => city.resize()).observe(stage);
      requestAnimationFrame(loop);
      stage.classList.add('ready');
      $('#statBuildings').textContent = city.total.toLocaleString('en-IN');
      status.textContent = 'Adding streets and trees';
      await new Promise(r => setTimeout(r, 300));
      await loadScript('js/city-detail.js');
      city.addDetail(window.ALFA_DETAIL);
      window.ALFA_DETAIL = null;
      status.hidden = true;
    } catch (error) {
      console.error(error);
      status.hidden = false;
      status.textContent = city ? 'Street detail did not load' : 'Live 3D needs WebGL and a connection. The film below still works.';
      if (!city) explore.hidden = true;
    }
  }

  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; }).observe($('#world'));

  function currentMode() {
    const line = innerHeight * 0.55;
    if (explore.getBoundingClientRect().top <= line) return { name: 'explore' };
    for (const el of chapters) {
      const r = el.getBoundingClientRect();
      if (r.top <= line && r.bottom > line) return { name: 'tour', el, progress: clamp((line - r.top) / r.height, 0, 1) };
    }
    return { name: 'hero' };
  }

  let previous = 0;
  function loop(now) {
    requestAnimationFrame(loop);
    const dt = Math.min(0.05, previous ? (now - previous) / 1000 : 0.016);
    previous = now;
    if (!visible || document.hidden || dialog.open) return;

    const m = currentMode();
    const changed = m.name !== mode || (m.el || null) !== chapter;
    if (changed) {
      mode = m.name;
      chapters.forEach(el => el.classList.toggle('active', el === m.el));
      chapter = m.el || null;
      stage.classList.toggle('interactive', mode === 'explore');
      canvas.tabIndex = mode === 'explore' ? 0 : -1;
      if (mode !== 'explore') { endPin(); city.highlight(null); tooltip.hidden = true; }
    }

    const wide = !narrow.matches;
    let goal, xray = false;
    if (mode === 'tour') {
      const id = m.el.dataset.shot;
      goal = city.shotView(id, reduced.matches ? 0 : m.progress);
      if (changed) city.focus(goal);
      xray = Boolean(m.el.dataset.xray);
      city.setOffset(wide ? 0.16 : 0, wide ? 0 : -0.17);
    } else if (mode === 'explore') {
      goal = city.orbitView(orbit);
      city.setOffset(wide ? 0.13 : 0, wide ? 0 : -0.2);
    } else {
      const sway = reduced.matches ? 0 : Math.sin(now / 14000) * 0.22;
      goal = city.orbitView({ target: city.toWorld(-500, 3600, 20), az: 0.66 + sway, el: 0.33, dist: wide ? 4600 : 7600 });
      city.setOffset(wide ? 0.1 : 0, wide ? -0.04 : -0.14);
    }
    city.render(goal, dt, now / 1000, { instant: reduced.matches, xray, still: reduced.matches });
    placeOverlay();
  }

  function placeOverlay() {
    const showPlaces = mode === 'explore';
    for (const label of labels) {
      const p = city.project(label.at);
      // far-off names would pile up on the horizon at low camera angles
      label.el.hidden = !showPlaces || !p.visible || p.range < 500 || p.range > Math.max(2600, orbit.dist * 1.8);
      label.el.style.transform = `translate(${p.x}px, ${p.y}px)`;
    }
    for (const pin of pinEls) {
      const p = city.project(pin.at);
      pin.el.hidden = mode !== 'explore' || !p.visible;
      pin.el.style.transform = `translate(${p.x}px, ${p.y - 5}px) rotate(-45deg)`;
    }
  }

  // ---------- explorer controls ----------
  const pointers = new Map();
  let moved = 0, pinch = 0;

  function pan(dx, dy) {
    const scale = orbit.dist / canvas.clientHeight;
    const c = Math.cos(orbit.az), s = Math.sin(orbit.az);
    orbit.target.x -= (dx * c + dy * s) * scale;
    orbit.target.z -= (-dx * s + dy * c) * scale;
    const m = city.toModel(orbit.target);
    orbit.target.y = Math.max(0, city.heightAt(m.x, m.y)) + 10;
  }
  const zoom = factor => { orbit.dist = clamp(orbit.dist * factor, 60, 20000); };
  const turn = (da, de) => { orbit.az += da; orbit.el = clamp(orbit.el + de, 0.04, 1.45); };

  canvas.addEventListener('pointerdown', e => {
    if (mode !== 'explore') return;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) moved = 0;
    pinch = 0;
  });
  canvas.addEventListener('pointermove', e => {
    if (mode !== 'explore') return;
    const last = pointers.get(e.pointerId);
    if (!last) { if (e.pointerType === 'mouse') hover(e); return; }
    const dx = e.clientX - last.x, dy = e.clientY - last.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved += Math.abs(dx) + Math.abs(dy);
    tooltip.hidden = true;
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const gap = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) zoom(pinch / gap);
      pinch = gap;
      pan(dx / 2, dy / 2);
    } else if (e.shiftKey || e.buttons === 2) {
      pan(dx, dy);
    } else {
      turn(-dx * 0.005, dy * 0.004);
    }
  });
  const release = e => {
    if (!pointers.delete(e.pointerId)) return;
    pinch = 0;
    if (e.type === 'pointerup' && moved < 6 && pinning) dropPin(e);
    else if (e.type === 'pointerup' && moved < 6 && e.pointerType !== 'mouse') hover(e);
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', () => { tooltip.hidden = true; city?.highlight(null); });
  canvas.addEventListener('contextmenu', e => { if (mode === 'explore') e.preventDefault(); });
  canvas.addEventListener('wheel', e => {
    if (mode !== 'explore' || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    zoom(Math.exp(e.deltaY * (e.deltaMode ? 0.05 : 0.0022)));
  }, { passive: false });
  canvas.addEventListener('dblclick', e => {
    if (mode !== 'explore' || pinning) return;
    const found = city.pick(e.clientX, e.clientY);
    if (found) { orbit.target.copy(found.point); zoom(0.45); }
  });
  canvas.addEventListener('keydown', e => {
    if (mode !== 'explore') return;
    const act = {
      ArrowLeft: () => turn(0.12, 0), ArrowRight: () => turn(-0.12, 0), ArrowUp: () => turn(0, 0.08), ArrowDown: () => turn(0, -0.08),
      '+': () => zoom(0.8), '=': () => zoom(0.8), '-': () => zoom(1.25)
    }[e.key];
    if (act) { e.preventDefault(); act(); }
  });

  let hoverAt = 0;
  function hover(e) {
    const now = performance.now();
    if (now - hoverAt < 80) return;
    hoverAt = now;
    const found = city.pick(e.clientX, e.clientY);
    const b = found?.building;
    city.highlight(b);
    tooltip.hidden = !b;
    if (!b) return;
    const kind = ['Building', 'Tin-roofed building', 'Glass-fronted building', 'Metal shed', 'Temple'][b.type] || 'Building';
    tooltip.textContent = `${kind}, about ${Math.round(b.h)} m tall, ground at ${Math.round(b.y)} m`;
    const r = stage.getBoundingClientRect();
    tooltip.style.transform = `translate(${Math.min(e.clientX - r.left, r.width - 320)}px, ${e.clientY - r.top}px)`;
  }

  // zoom buttons
  const zoomBox = document.createElement('div');
  zoomBox.className = 'zoom';
  for (const [label, text, factor] of [['Zoom in', '+', 0.7], ['Zoom out', '−', 1.4]]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.textContent = text;
    b.addEventListener('click', () => city && zoom(factor));
    zoomBox.append(b);
  }
  $('.explore-inner').append(zoomBox);

  // jump buttons
  $$('[data-go]').forEach(button => button.addEventListener('click', () => {
    if (!city) return;
    const id = button.dataset.go;
    if (id === 'city') return goOrbit(cityOrbit());
    const view = city.shotView(id, 0);
    goOrbit(city.orbitFrom(view));
    city.focus(view);
  }));

  // water level
  const flood = $('#flood');
  function showFlood() {
    const level = Number(flood.value);
    $('#floodLevel').textContent = `${level} m`;
    $('#floodCount').textContent = !city ? '' : level ? `${city.floodCount(level).toLocaleString('en-IN')} buildings stand below this level` : 'Slide to test';
    city?.setFlood(level);
  }
  flood.addEventListener('input', showFlood);
  $('#tryFlood').addEventListener('click', () => {
    scrollTo('#explore');
    flood.value = 4;
    if (city) { goOrbit({ ...cityOrbit(), el: 0.75, dist: 5200 }); showFlood(); }
  });

  // layers
  $$('[data-layer]').forEach(button => button.addEventListener('click', () => {
    const on = button.getAttribute('aria-pressed') !== 'true';
    button.setAttribute('aria-pressed', String(on));
    city?.setLayer(button.dataset.layer, on);
  }));

  // pins (kept in this browser only)
  const THEMES = ['Disaster preparedness', 'Pollution and waste', 'Logistics', 'Property and land records', 'Planning and tracking'];
  const pinBtn = $('#pinBtn');
  function endPin() {
    pinning = false;
    stage.classList.remove('pinning');
    pinBtn.setAttribute('aria-pressed', 'false');
    pinBtn.textContent = 'Pin a problem';
    draft?.remove();
    draft = null;
  }
  pinBtn.addEventListener('click', () => {
    if (!city) return;
    if (pinning || draft) return endPin();
    pinning = true;
    stage.classList.add('pinning');
    pinBtn.setAttribute('aria-pressed', 'true');
    pinBtn.textContent = 'Cancel pin';
    toast('Tap the map where the problem is');
  });
  function dropPin(e) {
    const found = city.pick(e.clientX, e.clientY);
    if (!found) return toast('Tap on the city, not the sky');
    pinning = false;
    stage.classList.remove('pinning');
    draft = document.createElement('form');
    draft.className = 'panel pin-form';
    draft.innerHTML = `<label class="field">Theme<select name="theme">${THEMES.map(t => `<option>${t}</option>`).join('')}</select></label>
      <label class="field">What is wrong here?<input name="note" maxlength="90" required></label>
      <button class="btn btn-primary btn-sm" type="submit">Save pin</button>`;
    draft.addEventListener('submit', ev => {
      ev.preventDefault();
      const m = city.toModel(found.point);
      pins.push({ x: Math.round(m.x), y: Math.round(m.y), z: Math.round(m.z), theme: draft.elements.theme.value, note: draft.elements.note.value.trim() });
      store.set('alfa-pins', pins);
      drawPins();
      endPin();
      toast('Pin saved on this device');
    });
    $('.explore-inner').append(draft);
    draft.elements.note.focus({ preventScroll: true });
  }
  function flyToPin(pin) {
    goOrbit({ target: city.toWorld(pin.x, pin.y, pin.z), az: orbit.az, el: 0.6, dist: 320 });
  }
  function drawPins() {
    pinEls.forEach(p => p.el.remove());
    pinEls = pins.map(pin => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'pin';
      el.title = `${pin.theme}: ${pin.note}`;
      el.setAttribute('aria-label', el.title);
      el.addEventListener('click', () => { flyToPin(pin); toast(el.title); });
      overlay.append(el);
      return { el, at: city.toWorld(pin.x, pin.y, pin.z + 2) };
    });
    $('#pinList').replaceChildren(...pins.map((pin, i) => {
      const li = document.createElement('li');
      const go = document.createElement('button');
      go.type = 'button';
      go.textContent = `${pin.theme}: ${pin.note}`;
      go.addEventListener('click', () => flyToPin(pin));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Remove';
      remove.addEventListener('click', () => { pins.splice(i, 1); store.set('alfa-pins', pins); drawPins(); });
      li.append(go, remove);
      return li;
    }));
  }

  // shareable view links
  $('#linkBtn').addEventListener('click', () => {
    if (!city) return;
    const m = city.toModel(orbit.target);
    const parts = [m.x, m.y, m.z, orbit.az, orbit.el, orbit.dist, Number(flood.value)].map(v => +v.toFixed(2));
    copy(`${location.href.split('#')[0]}#view=${parts.join(',')}`, 'Link to this view copied');
  });
  addEventListener('hashchange', () => city && readHash());
  function readHash() {
    const match = location.hash.match(/^#view=([-\d.,]+)$/);
    if (!match) return;
    const v = match[1].split(',').map(Number);
    if (v.length !== 7 || !v.every(Number.isFinite)) return;
    orbit = { target: city.toWorld(v[0], v[1], v[2]), az: v[3], el: clamp(v[4], 0.04, 1.45), dist: clamp(v[5], 60, 20000) };
    flood.value = v[6];
    showFlood();
    explore.scrollIntoView({ behavior: 'instant' });
  }

  $('#standBtn').addEventListener('click', () => {
    if (!city) return toast('The 3D city is still loading');
    const view = city.shotView(shots[currentShot].id, 0);
    goOrbit(city.orbitFrom(view));
    city.focus(view);
    film.pause();
    scrollTo('#explore');
  });

  showFlood();
  boot().then(showFlood);
})();
