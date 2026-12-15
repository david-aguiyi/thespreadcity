/* Foundation Class certificate generator. Certificates are drawn in the browser;
   saved signatures go to /api/signatures (Vercel Blob) when available. */
(function () {
  'use strict';

  // SHA-256 of the admin passcode (default: foundation2026). To change it, run this in a
  // browser console on the site and paste the result here:
  //   crypto.subtle.digest('SHA-256', new TextEncoder().encode('NEW-CODE'))
  //     .then(b => console.log([...new Uint8Array(b)].map(x => x.toString(16).padStart(2,'0')).join('')))
  const PASSCODE_HASH = '7698fa87c657f2ae3cdf20703915d3ee2c35c88da7a73a2c90567bb70c5295a9';

  const SIGNERS = [
    { name: 'Pastor Anthonia Amadi', title: 'Lead Pastor' },
    { name: 'Pastor Divine Oladejo', title: 'Discipleship Coordinator' }
  ];

  // A4 landscape at 300 dpi
  const W = 3508, H = 2480;
  const INK = '#0a0c12', BLUE = '#0038ff', ORANGE = '#ff5a00', PAPER = '#fbf8f1', MUTED = '#4a5060';

  const $ = (id) => document.getElementById(id);

  /* ---------------- Passcode gate ---------------- */
  async function sha256(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  /* ---------------- Online signature storage (/api/signatures) ---------------- */
  // online: true  -> signatures are saved on the server and shared by every device
  // online: false -> server storage isn't available; signatures are saved on this device
  const store = { online: false, passcode: '', remote: {}, error: '' };

  async function api(method, body, query) {
    const res = await fetch('/api/signatures' + (query || ''), {
      method,
      cache: 'no-store',
      headers: Object.assign({ 'x-cert-passcode': store.passcode }, body ? { 'Content-Type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined
    });
    let data = null;
    try { data = await res.json(); } catch (e) { /* not JSON: no API on this host */ }
    return { status: res.status, data };
  }

  // Returns 'ok' | 'wrong'. Falls back to a local check when the API isn't there.
  async function checkPasscode(code) {
    store.passcode = code;
    try {
      const { status, data } = await api('GET');
      if (status === 401) return 'wrong';
      if (status === 200 && data) {
        store.online = !!data.online;
        store.remote = data.signatures || {};
        store.error = data.storageError || '';
        return 'ok';
      }
    } catch (e) { /* offline or no API */ }
    store.online = false;
    return (await sha256(code)) === PASSCODE_HASH ? 'ok' : 'wrong';
  }

  function unlock() {
    $('certGate').hidden = true;
    $('certApp').hidden = false;
    initApp();
  }

  $('gateForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    const code = $('gateCode').value.trim();
    const result = await checkPasscode(code);
    btn.disabled = false;
    if (result === 'ok') {
      sessionStorage.setItem('certPass', code);
      unlock();
    } else {
      $('gateError').hidden = false;
      $('gateCode').select();
    }
  });

  /* ---------------- Helpers ---------------- */
  function trimCanvas(src) {
    const ctx = src.getContext('2d');
    const { width: w, height: h } = src;
    if (!w || !h) return null;
    const data = ctx.getImageData(0, 0, w, h).data;
    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] > 8) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return null;
    const pad = 4;
    minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
    maxX = Math.min(w - 1, maxX + pad); maxY = Math.min(h - 1, maxY + pad);
    const out = document.createElement('canvas');
    out.width = maxX - minX + 1;
    out.height = maxY - minY + 1;
    out.getContext('2d').drawImage(src, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
    return out;
  }

  function ordinal(n) {
    const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  function formatDate(value) {
    const d = value ? new Date(value + 'T00:00:00') : new Date();
    const month = d.toLocaleString('en-GB', { month: 'long' });
    return `${ordinal(d.getDate())} day of ${month}, ${d.getFullYear()}`;
  }

  function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function fileBase() {
    const n = $('gradName').value.trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
    return 'Foundation-Certificate' + (n ? '-' + n : '');
  }

  function setSpacing(ctx, px) {
    if ('letterSpacing' in ctx) ctx.letterSpacing = px + 'px';
  }

  /* ---------------- Logo (white parts recoloured for light paper) ---------------- */
  let logoImg = null;
  async function loadLogo() {
    try {
      const svg = await (await fetch('assets/logo.svg')).text();
      const dark = svg.replace(/#FFFFFF/gi, INK);
      const url = URL.createObjectURL(new Blob([dark], { type: 'image/svg+xml' }));
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
      logoImg = img;
    } catch (err) {
      console.warn('Logo could not be loaded', err);
    }
  }

  /* ---------------- Signature inputs ---------------- */
  const signers = [];

  function setupSigner(el) {
    const s = {
      el,
      mode: 'draw',
      pad: el.querySelector('.cert-pad'),
      hint: el.querySelector('.cert-pad-hint'),
      padWrap: el.querySelector('.cert-pad-wrap'),
      upload: el.querySelector('.cert-upload'),
      file: el.querySelector('input[type=file]'),
      preview: el.querySelector('.cert-upload-preview'),
      drawn: false,
      uploaded: null
    };

    const ctx = s.pad.getContext('2d');

    function sizePad() {
      const rect = s.pad.getBoundingClientRect();
      if (!rect.width) return;
      const dpr = Math.max(2, window.devicePixelRatio || 1);
      const w = Math.round(rect.width * dpr), h = Math.round(rect.height * dpr);
      if (s.pad.width === w && s.pad.height === h) return;
      const keep = s.drawn ? trimCanvas(s.pad) : null;
      s.pad.width = w; s.pad.height = h;
      if (keep) {
        const scale = Math.min(w / keep.width, h / keep.height, 1);
        ctx.drawImage(keep, (w - keep.width * scale) / 2, (h - keep.height * scale) / 2, keep.width * scale, keep.height * scale);
      }
    }
    s.sizePad = sizePad;
    if ('ResizeObserver' in window) new ResizeObserver(sizePad).observe(s.pad);

    let drawing = false, last = null, mid = null;
    function pos(e) {
      const r = s.pad.getBoundingClientRect();
      return { x: (e.clientX - r.left) * (s.pad.width / r.width), y: (e.clientY - r.top) * (s.pad.height / r.height) };
    }
    s.pad.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try { s.pad.setPointerCapture(e.pointerId); } catch (err) { /* capture is optional */ }
      drawing = true;
      last = pos(e); mid = last;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = INK;
      ctx.lineWidth = Math.max(3, s.pad.width / 220);
      ctx.beginPath(); ctx.arc(last.x, last.y, ctx.lineWidth / 2, 0, Math.PI * 2); ctx.fillStyle = INK; ctx.fill();
      s.drawn = true; s.hint.hidden = true;
    });
    s.pad.addEventListener('pointermove', (e) => {
      if (!drawing) return;
      const p = pos(e);
      const m = { x: (last.x + p.x) / 2, y: (last.y + p.y) / 2 };
      ctx.beginPath(); ctx.moveTo(mid.x, mid.y); ctx.quadraticCurveTo(last.x, last.y, m.x, m.y); ctx.stroke();
      last = p; mid = m;
    });
    const end = () => { if (drawing) { drawing = false; schedule(); } };
    s.pad.addEventListener('pointerup', end);
    s.pad.addEventListener('pointercancel', end);

    el.querySelectorAll('.cert-toggle button').forEach((b) => {
      b.addEventListener('click', () => {
        s.mode = b.dataset.mode;
        el.querySelectorAll('.cert-toggle button').forEach((x) => x.classList.toggle('active', x === b));
        s.padWrap.hidden = s.mode !== 'draw';
        s.upload.hidden = s.mode !== 'upload';
        if (s.mode === 'draw') requestAnimationFrame(sizePad);
        schedule();
      });
    });

    s.file.addEventListener('change', () => {
      const f = s.file.files[0];
      if (!f) return;
      const img = new Image();
      img.onload = () => {
        const maxSide = 1600;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
        const cx = c.getContext('2d');
        cx.drawImage(img, 0, 0, c.width, c.height);
        // Knock out the light paper background so only the ink remains
        const id = cx.getImageData(0, 0, c.width, c.height), d = id.data;
        for (let i = 0; i < d.length; i += 4) {
          const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          if (lum > 215) d[i + 3] = 0;
          else if (lum > 150) d[i + 3] = Math.round(d[i + 3] * (215 - lum) / 65);
        }
        cx.putImageData(id, 0, 0);
        s.uploaded = trimCanvas(c);
        s.preview.src = (s.uploaded || c).toDataURL('image/png');
        s.preview.hidden = false;
        URL.revokeObjectURL(img.src);
        schedule();
      };
      img.src = URL.createObjectURL(f);
    });

    /* ---- Save signature: online (all devices) or, if unavailable, on this device ---- */
    const signerId = el.dataset.signer;
    const key = 'spreadcity.certSignature.' + signerId;
    const saveBtn = el.querySelector('.cert-save');
    const forgetBtn = el.querySelector('.cert-forget');
    const status = el.querySelector('.cert-sign-status');
    let statusTimer = null;

    function flash(msg, isError) {
      status.textContent = msg;
      status.classList.toggle('is-error', !!isError);
      status.hidden = false;
      clearTimeout(statusTimer);
      statusTimer = setTimeout(() => { status.hidden = true; }, 4000);
    }
    function localSaved() {
      try { return localStorage.getItem(key); } catch (e) { return null; }
    }
    function refreshSaved() {
      forgetBtn.hidden = !(store.online ? store.remote[signerId] : localSaved());
    }
    saveBtn.textContent = store.online ? 'Save signature (all devices)' : 'Save signature on this device';

    // Put an image into the drawing pad, centred, and switch to Draw mode.
    function placeInPad(img) {
      el.querySelector('[data-mode=draw]').click();
      sizePad();
      ctx.clearRect(0, 0, s.pad.width, s.pad.height);
      const scale = Math.min((s.pad.width * 0.9) / img.width, (s.pad.height * 0.85) / img.height);
      const dw = img.width * scale, dh = img.height * scale;
      ctx.drawImage(img, (s.pad.width - dw) / 2, (s.pad.height - dh) / 2, dw, dh);
      s.drawn = true; s.hint.hidden = true;
      schedule();
    }

    saveBtn.addEventListener('click', async () => {
      const img = s.getImage();
      if (!img) { flash('Draw or upload a signature first.', true); return; }
      const dataUrl = img.toDataURL('image/png');
      if (store.online) {
        saveBtn.disabled = true;
        flash('Saving…');
        try {
          const { status, data } = await api('POST', { signer: signerId, image: dataUrl });
          if (status !== 200) throw new Error((data && data.error) || 'Save failed');
          store.remote[signerId] = dataUrl;
          refreshSaved();
          flash('Signature saved online. It will load on any device after the passcode.');
        } catch (e) {
          flash('Could not save online: ' + e.message + '. Check your connection and try again.', true);
        } finally {
          saveBtn.disabled = false;
        }
        return;
      }
      try {
        localStorage.setItem(key, dataUrl);
        refreshSaved();
        flash('Signature saved. It will load automatically on this device.');
      } catch (e) {
        flash('Could not save — this browser is blocking storage.', true);
      }
    });

    forgetBtn.addEventListener('click', async () => {
      if (store.online) {
        forgetBtn.disabled = true;
        try {
          const { status, data } = await api('DELETE', null, '?signer=' + signerId);
          if (status !== 200) throw new Error((data && data.error) || 'Remove failed');
          store.remote[signerId] = null;
          refreshSaved();
          flash('Saved signature removed for all devices.');
        } catch (e) {
          flash('Could not remove: ' + e.message, true);
        } finally {
          forgetBtn.disabled = false;
        }
        return;
      }
      try { localStorage.removeItem(key); } catch (e) {}
      refreshSaved();
      flash('Saved signature removed from this device.');
    });

    s.loadSaved = () => {
      refreshSaved();
      const data = store.online ? store.remote[signerId] : localSaved();
      if (!data) return;
      const img = new Image();
      img.onload = () => { placeInPad(img); flash('Saved signature loaded.'); };
      img.src = data;
    };

    el.querySelector('.cert-clear').addEventListener('click', () => {
      if (s.mode === 'draw') {
        ctx.clearRect(0, 0, s.pad.width, s.pad.height);
        s.drawn = false; s.hint.hidden = false;
      } else {
        s.uploaded = null; s.file.value = ''; s.preview.hidden = true; s.preview.removeAttribute('src');
      }
      schedule();
    });

    s.getImage = () => (s.mode === 'draw' ? (s.drawn ? trimCanvas(s.pad) : null) : s.uploaded);
    return s;
  }

  /* ---------------- Certificate drawing ---------------- */
  const full = document.createElement('canvas');
  full.width = W; full.height = H;

  function fitFont(ctx, text, family, weight, startPx, maxWidth) {
    let px = startPx;
    do {
      ctx.font = `${weight} ${px}px ${family}`;
      if (ctx.measureText(text).width <= maxWidth) break;
      px -= 6;
    } while (px > 60);
    return px;
  }

  function drawCertificate() {
    const ctx = full.getContext('2d');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    setSpacing(ctx, 0);

    // Paper
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, W, H);

    // Faint diagonal watermark lines
    ctx.save();
    ctx.globalAlpha = 0.035;
    ctx.strokeStyle = BLUE;
    ctx.lineWidth = 3;
    for (let x = -H; x < W; x += 60) {
      ctx.beginPath(); ctx.moveTo(x, H); ctx.lineTo(x + H, 0); ctx.stroke();
    }
    ctx.restore();

    // Borders
    ctx.strokeStyle = INK; ctx.lineWidth = 16;
    ctx.strokeRect(90, 90, W - 180, H - 180);
    ctx.strokeStyle = ORANGE; ctx.lineWidth = 5;
    ctx.strokeRect(135, 135, W - 270, H - 270);

    // Blue corner accents
    ctx.fillStyle = BLUE;
    const L = 260, T = 22, o = 160;
    [[o, o, 1, 1], [W - o, o, -1, 1], [o, H - o, 1, -1], [W - o, H - o, -1, -1]].forEach(([x, y, sx, sy]) => {
      ctx.fillRect(sx > 0 ? x : x - L, sy > 0 ? y : y - T, L, T);
      ctx.fillRect(sx > 0 ? x : x - T, sy > 0 ? y : y - L, T, L);
    });

    const cx = W / 2;

    // Logo
    if (logoImg) {
      const lw = 560, lh = lw * (880 / 1364);
      ctx.drawImage(logoImg, cx - lw / 2, 170, lw, lh);
    }

    // Title
    ctx.fillStyle = INK;
    ctx.font = '400 250px Anton';
    setSpacing(ctx, 14);
    ctx.fillText('CERTIFICATE', cx, 800);
    ctx.fillStyle = ORANGE;
    ctx.font = '700 66px Manrope';
    setSpacing(ctx, 26);
    ctx.fillText('OF COMPLETION', cx, 905);
    setSpacing(ctx, 0);

    // Intro
    ctx.fillStyle = MUTED;
    ctx.font = '500 62px Manrope';
    ctx.fillText('This is to certify that', cx, 1050);

    // Name
    const name = $('gradName').value.trim() || 'Graduate Name';
    ctx.fillStyle = $('gradName').value.trim() ? INK : '#b9bcc4';
    fitFont(ctx, name, '"Great Vibes", cursive', 400, 270, 2500);
    ctx.fillText(name, cx, 1290);
    ctx.fillStyle = BLUE;
    ctx.fillRect(cx - 1150, 1340, 2300, 5);

    // Body
    ctx.fillStyle = INK;
    ctx.font = '500 62px Manrope';
    ctx.fillText('has successfully completed the', cx, 1470);
    ctx.font = '400 120px Anton';
    setSpacing(ctx, 6);
    ctx.fillText('FOUNDATION CLASS', cx, 1615);
    setSpacing(ctx, 0);
    ctx.font = '500 62px Manrope';
    const batch = $('gradCohort').value.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
    ctx.fillText('of The SpreadCity' + (batch ? ' — Discipleship Class ' + batch : ''), cx, 1715);
    ctx.fillStyle = MUTED;
    ctx.font = 'italic 500 54px Manrope';
    ctx.fillText('Given this ' + formatDate($('gradDate').value), cx, 1810);

    // Signatures
    const lineY = 2110, lineW = 880;
    [W * 0.27, W * 0.73].forEach((sx, i) => {
      const img = signers[i] && signers[i].getImage();
      if (img) {
        const boxW = lineW, boxH = 270;
        const scale = Math.min(boxW / img.width, boxH / img.height);
        const dw = img.width * scale, dh = img.height * scale;
        ctx.drawImage(img, sx - dw / 2, lineY - 12 - dh, dw, dh);
      }
      ctx.fillStyle = INK;
      ctx.fillRect(sx - lineW / 2, lineY, lineW, 4);
      ctx.font = '700 56px Manrope';
      ctx.fillText(SIGNERS[i].name, sx, lineY + 85);
      ctx.fillStyle = ORANGE;
      ctx.font = '700 40px Manrope';
      setSpacing(ctx, 10);
      ctx.fillText(SIGNERS[i].title.toUpperCase(), sx, lineY + 150);
      setSpacing(ctx, 0);
    });

    drawStarSeal(ctx, cx, 2075);
  }

  // Shiny gold starburst with a glossy blue centre and the word GRADUATE.
  function starPath(ctx, x, y, points, outer, inner, rot) {
    ctx.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const rad = i % 2 === 0 ? outer : inner;
      const a = rot + (i * Math.PI) / points;
      const px = x + Math.cos(a) * rad, py = y + Math.sin(a) * rad;
      i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  function goldGradient(ctx, x, y, r) {
    const g = ctx.createLinearGradient(x - r, y - r, x + r, y + r);
    g.addColorStop(0, '#8a6417');
    g.addColorStop(0.22, '#f7dc7c');
    g.addColorStop(0.4, '#c8922c');
    g.addColorStop(0.55, '#fff4c8');
    g.addColorStop(0.72, '#d4a23a');
    g.addColorStop(1, '#7a5512');
    return g;
  }

  function sparkle(ctx, x, y, s) {
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,.95)';
    ctx.beginPath();
    ctx.moveTo(x, y - s); ctx.quadraticCurveTo(x, y, x + s, y);
    ctx.quadraticCurveTo(x, y, x, y + s); ctx.quadraticCurveTo(x, y, x - s, y);
    ctx.quadraticCurveTo(x, y, x, y - s);
    ctx.fill();
    ctx.restore();
  }

  function drawStarSeal(ctx, x, y) {
    const R = 215, inner = 172, disc = 150;
    const rot = -Math.PI / 2;

    // Gold starburst with a soft shadow
    ctx.save();
    ctx.shadowColor = 'rgba(10,12,18,.35)';
    ctx.shadowBlur = 30; ctx.shadowOffsetY = 12;
    starPath(ctx, x, y, 16, R, inner, rot);
    ctx.fillStyle = goldGradient(ctx, x, y, R);
    ctx.fill();
    ctx.restore();
    starPath(ctx, x, y, 16, R, inner, rot);
    ctx.strokeStyle = 'rgba(122,85,18,.55)'; ctx.lineWidth = 3; ctx.stroke();

    // Fine inner gold star rim
    starPath(ctx, x, y, 16, R - 22, inner - 16, rot);
    ctx.strokeStyle = 'rgba(255,244,200,.8)'; ctx.lineWidth = 3; ctx.stroke();

    // Glossy blue disc
    const bg = ctx.createRadialGradient(x - disc * 0.35, y - disc * 0.45, disc * 0.1, x, y, disc);
    bg.addColorStop(0, '#5f93ff');
    bg.addColorStop(0.45, BLUE);
    bg.addColorStop(1, '#001667');
    ctx.beginPath(); ctx.arc(x, y, disc, 0, Math.PI * 2);
    ctx.fillStyle = bg; ctx.fill();

    // Gold rings
    ctx.lineWidth = 12; ctx.strokeStyle = goldGradient(ctx, x, y, disc);
    ctx.beginPath(); ctx.arc(x, y, disc, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(247,220,124,.85)';
    ctx.beginPath(); ctx.arc(x, y, disc - 22, 0, Math.PI * 2); ctx.stroke();

    // Gloss highlight on the upper half of the disc
    ctx.save();
    ctx.beginPath(); ctx.arc(x, y, disc - 8, 0, Math.PI * 2); ctx.clip();
    const hl = ctx.createLinearGradient(x, y - disc, x, y + 10);
    hl.addColorStop(0, 'rgba(255,255,255,.38)');
    hl.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = hl;
    ctx.beginPath(); ctx.ellipse(x, y - disc * 0.42, disc * 0.86, disc * 0.58, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    // GRADUATE in gold
    ctx.save();
    // Size the word so it sits comfortably inside the inner gold ring
    const maxTextW = (disc - 22) * 2 * 0.72;
    let fs = 56;
    setSpacing(ctx, 4);
    do { ctx.font = `400 ${fs}px Anton`; fs -= 2; } while (ctx.measureText('GRADUATE').width > maxTextW && fs > 20);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,10,60,.6)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3;
    const tg = ctx.createLinearGradient(x, y - 40, x, y + 40);
    tg.addColorStop(0, '#fff4c8');
    tg.addColorStop(0.5, '#f2c75a');
    tg.addColorStop(1, '#c08a24');
    ctx.fillStyle = tg;
    ctx.fillText('GRADUATE', x + 2, y + 3);
    ctx.restore();
    setSpacing(ctx, 0);

    // Sparkles for shine
    sparkle(ctx, x - disc * 0.55, y - disc * 0.62, 26);
    sparkle(ctx, x + R * 0.78, y - R * 0.62, 20);
    sparkle(ctx, x - R * 0.82, y + R * 0.5, 14);
  }

  let pending = false;
  function schedule() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      drawCertificate();
      renderPreview();
    });
  }

  function renderPreview() {
    const pv = $('certPreview');
    const rect = pv.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(300, Math.round(rect.width * dpr));
    pv.width = w;
    pv.height = Math.round(w * H / W);
    const ctx = pv.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(full, 0, 0, pv.width, pv.height);
  }

  /* ---------------- Downloads ---------------- */
  function validate() {
    const err = $('formError');
    if (!$('gradName').value.trim()) {
      err.textContent = "Please enter the graduate's name.";
      err.hidden = false;
      $('gradName').focus();
      return false;
    }
    err.hidden = true;
    return true;
  }

  function triggerDownload(href, filename) {
    const a = document.createElement('a');
    a.href = href; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
  }

  function downloadPng() {
    if (!validate()) return;
    drawCertificate();
    full.toBlob((blob) => {
      const url = URL.createObjectURL(blob);
      triggerDownload(url, fileBase() + '.png');
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }, 'image/png');
  }

  function downloadPdf() {
    if (!validate()) return;
    if (!window.jspdf) {
      $('formError').textContent = 'PDF tool failed to load. Check your internet connection and refresh.';
      $('formError').hidden = false;
      return;
    }
    drawCertificate();
    const pdf = new window.jspdf.jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
    pdf.setProperties({ title: 'Foundation Class Certificate — ' + $('gradName').value.trim(), creator: 'The SpreadCity' });
    pdf.addImage(full.toDataURL('image/jpeg', 0.95), 'JPEG', 0, 0, 297, 210, undefined, 'FAST');
    pdf.save(fileBase() + '.pdf');
  }

  /* ---------------- Init ---------------- */
  let started = false;
  async function initApp() {
    if (started) return;
    started = true;

    $('gradDate').value = todayISO();
    // Only speak up when online storage isn't working; when it works, stay quiet.
    if (!store.online) {
      const note = $('storageNote');
      note.textContent = 'Online signature storage is not available, so saved signatures stay on this device only.' +
        (store.error ? ' (Details: ' + store.error + ')' : '');
      note.classList.add('is-local');
      note.hidden = false;
    }
    document.querySelectorAll('.cert-sign').forEach((el) => signers.push(setupSigner(el)));
    requestAnimationFrame(() => signers.forEach((s) => { s.sizePad(); s.loadSaved(); }));

    // Batch box accepts digits only (typed or pasted).
    $('gradCohort').addEventListener('input', (e) => {
      const digits = e.target.value.replace(/\D/g, '');
      if (digits !== e.target.value) e.target.value = digits;
    });
    ['gradName', 'gradDate', 'gradCohort'].forEach((id) => $(id).addEventListener('input', schedule));
    $('dlPng').addEventListener('click', downloadPng);
    $('dlPdf').addEventListener('click', downloadPdf);
    $('nextGrad').addEventListener('click', () => {
      $('gradName').value = '';
      $('formError').hidden = true;
      $('gradName').focus();
      schedule();
    });
    window.addEventListener('resize', () => { signers.forEach((s) => s.sizePad()); schedule(); });

    drawCertificate(); renderPreview();
    try {
      await Promise.all([
        document.fonts.load('400 100px Anton'),
        document.fonts.load('500 100px Manrope'),
        document.fonts.load('700 100px Manrope'),
        document.fonts.load('400 100px "Great Vibes"'),
        loadLogo()
      ]);
    } catch (e) { /* draw with fallbacks */ }
    schedule();
  }

  // Stay unlocked for this tab: re-check the remembered passcode (also reloads online signatures).
  const remembered = sessionStorage.getItem('certPass');
  if (remembered) {
    checkPasscode(remembered).then((r) => (r === 'ok' ? unlock() : sessionStorage.removeItem('certPass')));
  }
})();
