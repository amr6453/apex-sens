/* ==========================================================================
   Apex Sens — 3D Firing Range Aim & Sensitivity Analyzer for Apex Legends
   Source Engine Yaw Constant: 0.022 deg/count
   ========================================================================== */

(() => {
  'use strict';

  // ---- Constants ----
  const APEX_YAW = 0.022; // degrees per mouse count in Apex Legends
  const CARD_WIDTH_IN = 85.6 / 25.4; // ISO bank card width in inches (3.37008")
  const STORAGE_KEY = 'apex_sens_history_v1';
  const SETTINGS_KEY = 'apex_sens_settings_v1';

  const COLORS = {
    ink: '#0B0A0B',
    inkSoft: '#1B1718',
    bone: '#EDE6DA',
    boneDim: '#CFC8BC',
    red: '#C81D25',
    redBright: '#E8323B',
    shield: '#38BDF8',
  };

  // ---- DOM Elements ----
  const $ = (id) => document.getElementById(id);
  const body = document.body;
  const canvas = $('c');
  const ctx = canvas.getContext('2d');

  const inpSens = $('inp-sens');
  const inpDpi = $('inp-dpi');
  const inpFov = $('inp-fov');
  const liveEdpi = $('live-edpi');
  const errEl = $('err');
  const btnQuick = $('btn-quick');
  const btnFull = $('btn-full');
  const btnMeasure = $('measure');
  const btnMute = $('mute');
  const muteLabel = $('mute-label');

  // Mobile fallback
  const btnCopyLink = $('copy-link');
  const copyStatus = $('copy-status');
  const btnForceDesktop = $('force-desktop');

  // DPI screen
  const dpiStepEl = $('dpi-step');
  const dpiDescEl = $('dpi-desc');
  const dpiCountsEl = $('dpi-counts');
  const dpiMsgEl = $('dpi-msg');
  const btnDpiStart = $('dpi-start');
  const btnDpiApply = $('dpi-apply');
  const btnDpiCancel = $('dpi-cancel');

  // HUD & Pause
  const barEl = $('bar');
  const sayEl = $('say');
  const subEl = $('sub');
  const modeBadgeEl = $('hud-mode-badge');
  const cntEl = $('cnt');
  const xhairEl = $('xhair');
  const hitmarkEl = $('hitmark');
  const btnResume = $('btn-resume');
  const btnRestartHome = $('btn-restart-home');

  // Results
  const tabsEl = $('tabs');
  const visCanvas = $('vis-canvas');
  const visCtx = visCanvas.getContext('2d');
  const visCaption = $('vis-caption');
  const shareCanvas = $('share-canvas');
  const chartCanvas = $('chart');
  const btnDownload = $('btn-download');
  const btnPlayFull = $('btn-play-full');
  const btnRetry = $('btn-retry');
  const btnChange = $('btn-change');
  const btnClearHist = $('btn-clear-hist');

  // ---- App State ----
  const state = {
    screen: 'home', // home | dpi | play | pause | result
    muted: false,
    rawSupported: true,
    estHz: 60,
    hzSamples: [],
    sens: 1.5,
    dpi: 800,
    fov: 110,
    mode: 'quick', // quick | full
    lastRun: null,
    activeTab: 'verdict',
  };

  // ---- Web Audio Synthesizer ----
  const audio = {
    ctx: null,
    ensure() {
      if (state.muted) return null;
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) this.ctx = new AC();
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    },
    tone(freq, dur, type = 'triangle', gain = 0.14, freqEnd = null) {
      const ac = this.ensure();
      if (!ac) return;
      const now = ac.currentTime;
      const osc = ac.createOscillator();
      const g = ac.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (freqEnd) osc.frequency.exponentialRampToValueAtTime(freqEnd, now + dur);
      g.gain.setValueAtTime(gain, now);
      g.gain.exponentialRampToValueAtTime(0.0008, now + dur);
      osc.connect(g);
      g.connect(ac.destination);
      osc.start(now);
      osc.stop(now + dur);
    },
    hit() {
      this.tone(540, 0.055, 'triangle', 0.14, 280);
    },
    headshot() {
      // Crisp metallic Apex headshot dink
      this.tone(1320, 0.09, 'sine', 0.18, 920);
      this.tone(2100, 0.07, 'triangle', 0.11, 1550);
    },
    shieldCrack() {
      // Shield shatter + kill confirmation
      this.tone(920, 0.14, 'sawtooth', 0.1, 240);
      this.tone(1480, 0.12, 'sine', 0.14, 1880);
    },
    miss() {
      this.tone(160, 0.08, 'sine', 0.09, 105);
    },
    beep(high = false) {
      this.tone(high ? 880 : 520, high ? 0.14 : 0.08, 'sine', 0.14);
    },
  };

  // ---- Utilities ----
  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function mean(arr) {
    if (!arr.length) return 0;
    return arr.reduce((a, b) => a + b, 0) / arr.length;
  }

  function median(arr) {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  function cmPer360(sens, dpi) {
    return (360 / (dpi * sens * APEX_YAW)) * 2.54;
  }

  function fmt(num, digits = 2) {
    return Number(num).toFixed(digits);
  }

  function setScreen(s) {
    state.screen = s;
    body.setAttribute('data-s', s);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', s === 'home' ? COLORS.red : COLORS.ink);
  }

  function flashHitmark(isHead = false) {
    hitmarkEl.classList.remove('show', 'head');
    void hitmarkEl.offsetWidth;
    hitmarkEl.classList.add('show');
    if (isHead) hitmarkEl.classList.add('head');
    clearTimeout(flashHitmark._t);
    flashHitmark._t = setTimeout(() => hitmarkEl.classList.remove('show', 'head'), 110);
  }

  // ---- Settings & Inputs ----
  function parseInputs() {
    const rawSens = inpSens.value.trim().replace(',', '.');
    const rawDpi = inpDpi.value.trim();
    const rawFov = inpFov.value.trim();

    const sens = rawSens === '' ? 1.5 : Number(rawSens);
    const dpi = rawDpi === '' ? 800 : Number(rawDpi);
    const fov = rawFov === '' ? 110 : Number(rawFov);

    if (!Number.isFinite(sens) || sens < 0.1 || sens > 20) {
      return { error: 'اكتب الـsens زي ما هو في Apex، مثلًا 1.5' };
    }
    if (!Number.isFinite(dpi) || dpi < 100 || dpi > 25600) {
      return { error: 'اكتب الـDPI من برنامج الماوس، أو اقيسه من الزرار اللي تحت' };
    }
    if (!Number.isFinite(fov) || fov < 70 || fov > 110) {
      return { error: 'الـFOV في Apex لازم يكون بين 70 و 110' };
    }
    return { sens, dpi: Math.round(dpi), fov: Math.round(fov) };
  }

  function updateLiveEdpi() {
    errEl.textContent = '';
    const p = parseInputs();
    if (p.error) {
      liveEdpi.textContent = '—';
      return;
    }
    const edpi = Math.round(p.sens * p.dpi);
    const cm = cmPer360(p.sens, p.dpi);
    liveEdpi.textContent = `${edpi} eDPI · ${cm.toFixed(1)} cm/360`;
  }

  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({
        sens: state.sens,
        dpi: state.dpi,
        fov: state.fov,
      }));
    } catch (_) {}
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return;
      const s = JSON.parse(raw);
      if (s.sens) inpSens.value = String(s.sens);
      if (s.dpi) inpDpi.value = String(s.dpi);
      if (s.fov) inpFov.value = String(s.fov);
    } catch (_) {}
    updateLiveEdpi();
  }

  // ---- Refresh Rate Estimation ----
  function measureRefreshRate() {
    let last = performance.now();
    let count = 0;
    const diffs = [];
    function tick(now) {
      const dt = now - last;
      last = now;
      if (dt > 2 && dt < 40) diffs.push(dt);
      count++;
      if (count < 45) {
        requestAnimationFrame(tick);
      } else if (diffs.length > 10) {
        const medDt = median(diffs);
        state.estHz = Math.round(1000 / medDt);
      }
    }
    requestAnimationFrame(tick);
  }

  // ---- Pointer Lock Helper ----
  async function requestRawPointerLock(el) {
    try {
      const p = el.requestPointerLock({ unadjustedMovement: true });
      if (p && typeof p.then === 'function') {
        await p;
      }
      state.rawSupported = true;
      return true;
    } catch (err) {
      // Fallback to standard pointer lock
      state.rawSupported = false;
      try {
        const p2 = el.requestPointerLock();
        if (p2 && typeof p2.then === 'function') await p2;
        return true;
      } catch (_) {
        return false;
      }
    }
  }

  function exitPointerLockSafe() {
    if (document.pointerLockElement && document.exitPointerLock) {
      document.exitPointerLock();
    }
  }

  // ==========================================================================
  // BANK-CARD DPI CALIBRATOR
  // ==========================================================================
  const dpiCal = {
    active: false,
    pass: 0,
    samples: [],
    curX: 0,
    estimatedDpi: 0,

    open() {
      this.active = false;
      this.pass = 0;
      this.samples = [];
      this.curX = 0;
      this.estimatedDpi = 0;
      dpiStepEl.textContent = 'القياس 1 من 3';
      dpiCountsEl.textContent = '0 counts';
      dpiMsgEl.textContent = '';
      dpiMsgEl.className = 'dpi-msg';
      btnDpiStart.hidden = false;
      btnDpiStart.textContent = 'ابدأ القياس';
      btnDpiApply.hidden = true;
      setScreen('dpi');
    },

    async startPass() {
      dpiMsgEl.textContent = '';
      dpiMsgEl.className = 'dpi-msg';
      this.curX = 0;
      dpiCountsEl.textContent = '0 counts';
      const locked = await requestRawPointerLock(canvas);
      if (!locked) {
        dpiMsgEl.textContent = 'معرفتش أقفل الماوس. افتحه من Chrome أو Edge، أو هات الـDPI من برنامج الماوس. دوس Esc للرجوع.';
        return;
      }
      if (!state.rawSupported) {
        dpiMsgEl.textContent = 'متصفحك مبيقراش الماوس raw، فالقياس هيكون تقريبي. اسحب الماوس بعرض الكارت واضغط كليك شمال.';
      } else {
        dpiMsgEl.classList.add('ok');
        dpiMsgEl.textContent = 'اسحب الماوس بعرض الكارت (8.56 سم) واضغط كليك شمال لما توصل لآخره.';
      }
      this.active = true;
    },

    onMove(dx) {
      if (!this.active) return;
      this.curX += dx;
      dpiCountsEl.textContent = `${Math.round(Math.abs(this.curX))} counts`;
    },

    onClick() {
      if (!this.active) return;
      const counts = Math.abs(this.curX);
      if (counts < 120) {
        dpiMsgEl.className = 'dpi-msg';
        dpiMsgEl.textContent = 'المسافة قصيرة جدًا. اسحب الماوس بعرض الكارت كله وبعدين اضغط كليك شمال.';
        this.curX = 0;
        return;
      }
      this.samples.push(counts);
      this.pass++;
      this.curX = 0;
      audio.hit();

      if (this.pass < 3) {
        dpiStepEl.textContent = `القياس ${this.pass + 1} من 3`;
        dpiCountsEl.textContent = '0 counts';
        dpiMsgEl.className = 'dpi-msg ok';
        dpiMsgEl.textContent = `تمام! اتسجل القياس ${this.pass}. رجّع الماوس أول الكارت واسحبه تاني واضغط كليك شمال.`;
      } else {
        this.active = false;
        exitPointerLockSafe();
        const medCounts = median(this.samples);
        const rawDpi = medCounts / CARD_WIDTH_IN;
        this.estimatedDpi = clamp(Math.round(rawDpi / 50) * 50, 200, 12800);
        dpiStepEl.textContent = 'القياس خلص';
        dpiCountsEl.textContent = `${this.estimatedDpi} DPI`;
        dpiMsgEl.className = 'dpi-msg ok';
        dpiMsgEl.textContent = `الـDPI بتاعك تقريبًا ${this.estimatedDpi} (القراءة الخام: ${Math.round(rawDpi)}).`;
        btnDpiStart.textContent = 'قيس تاني';
        btnDpiApply.hidden = false;
        btnDpiApply.textContent = `استخدم ${this.estimatedDpi} DPI`;
        audio.shieldCrack();
      }
    },

    close() {
      this.active = false;
      exitPointerLockSafe();
      setScreen('home');
    },
  };

  // ==========================================================================
  // 3D FIRING RANGE AIM TRAINER ENGINE
  // ==========================================================================
  const trainer = {
    running: false,
    paused: false,
    rafId: 0,
    lastTs: 0,

    // Camera angles (degrees)
    yaw: 0,
    pitch: 0,
    activeSens: 1.5,

    // Phases & targets
    phases: [],
    phaseIdx: 0,
    targetIdx: 0,
    countdown: 0,
    countdownTimer: 0,
    inCountdown: false,

    // Current target
    target: null,
    mouseDown: false,
    trackTickAccum: 0,
    particles: [],

    // Telemetry for current target
    tLog: null,
    results: [],

    buildPhases(mode, baseSens) {
      const phases = [];
      phases.push({
        name: 'تسخين',
        sub: 'اضرب الراس في الـflick، واثبت بالكليك على الدامي المتحرّك.',
        sens: baseSens,
        sensKey: 'warmup',
        isWarmup: true,
        targets: [
          { type: 'flick', dist: 14, side: -1, elev: 0 },
          { type: 'flick', dist: 14, side: 1, elev: 0 },
          { type: 'flick', dist: 22, side: -1, elev: 0.7 },
          { type: 'flick', dist: 10, side: 1, elev: 0 },
          { type: 'track', dist: 14, side: 0, elev: 0 },
        ],
      });

      if (mode === 'quick') {
        const flickList = [];
        const dists = [8, 18, 35];
        for (let i = 0; i < 18; i++) {
          const dist = dists[i % 3];
          const side = i % 2 === 0 ? -1 : 1;
          const elev = i % 5 === 0 ? 0.85 : 0;
          flickList.push({ type: 'flick', dist, side, elev });
        }
        phases.push({
          name: 'اختبار الـflick',
          sub: 'اضرب الراس بأسرع ما تقدر. الـheadshot بيموّت من طلقة واحدة.',
          sens: baseSens,
          sensKey: 'cur',
          isWarmup: false,
          targets: flickList,
        });

        const trackList = [];
        for (let i = 0; i < 6; i++) {
          trackList.push({
            type: 'track',
            dist: i % 2 === 0 ? 8 : 18,
            side: i % 2 === 0 ? -1 : 1,
            elev: 0,
          });
        }
        phases.push({
          name: 'اختبار الـtracking',
          sub: 'خليك دايس كليك شمال واثبت الإيم على الدامي وهو بيتحرّك.',
          sens: baseSens,
          sensKey: 'cur',
          isWarmup: false,
          targets: trackList,
        });
      } else {
        // Full Mode: 6 blind rounds cycling [low, cur, high] twice
        const lowSens = Number((baseSens / 1.35).toFixed(3));
        const highSens = Number((baseSens * 1.35).toFixed(3));
        const schedule = [
          { key: 'cur', sens: baseSens },
          { key: 'low', sens: lowSens },
          { key: 'high', sens: highSens },
          { key: 'high', sens: highSens },
          { key: 'cur', sens: baseSens },
          { key: 'low', sens: lowSens },
        ];
        // Light Fisher-Yates shuffle keeping first round varied
        for (let i = schedule.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [schedule[i], schedule[j]] = [schedule[j], schedule[i]];
        }

        const dists = [8, 18, 35];
        schedule.forEach((slot, rIdx) => {
          const tList = [];
          for (let i = 0; i < 7; i++) {
            tList.push({
              type: 'flick',
              dist: dists[(i + rIdx) % 3],
              side: (i + rIdx) % 2 === 0 ? -1 : 1,
              elev: i % 4 === 0 ? 0.8 : 0,
            });
          }
          for (let i = 0; i < 3; i++) {
            tList.push({
              type: 'track',
              dist: i === 0 ? 8 : 18,
              side: i % 2 === 0 ? -1 : 1,
              elev: 0,
            });
          }
          phases.push({
            name: `جولة ${rIdx + 1} من 6`,
            sub: rIdx === 0
              ? 'الـsens هيتغيّر من غير ما أقولك. العب عادي.'
              : 'ريّح إيدك ثانية وكمّل عادي.',
            sens: slot.sens,
            sensKey: slot.key,
            isWarmup: false,
            targets: tList,
          });
        });

        // Phase 8: Cover Peek & Strafe
        const peekList = [];
        for (let i = 0; i < 12; i++) {
          peekList.push({
            type: i % 4 === 3 ? 'track' : 'peek',
            dist: i % 2 === 0 ? 14 : 22,
            side: i % 2 === 0 ? -1 : 1,
            elev: 0,
          });
        }
        phases.push({
          name: 'جولة الـpeek',
          sub: 'الدامي هيطلعلك من ورا الـcover يمين أو شمال.',
          sens: baseSens,
          sensKey: 'cur',
          isWarmup: false,
          targets: peekList,
        });
      }

      return phases;
    },

    async start(mode) {
      state.mode = mode;
      this.phases = this.buildPhases(mode, state.sens);
      this.phaseIdx = 0;
      this.targetIdx = 0;
      this.results = [];
      this.particles = [];
      this.yaw = 0;
      this.pitch = 0;
      this.mouseDown = false;
      this.paused = false;
      this.running = true;

      setScreen('play');
      this.resize();
      await requestRawPointerLock(canvas);
      this.beginPhase(0);
      this.lastTs = performance.now();
      cancelAnimationFrame(this.rafId);
      this.rafId = requestAnimationFrame((ts) => this.loop(ts));
    },

    beginPhase(idx) {
      this.phaseIdx = idx;
      this.targetIdx = 0;
      const ph = this.phases[idx];
      this.activeSens = ph.sens;
      this.yaw = 0;
      this.pitch = 0;
      this.target = null;

      sayEl.textContent = ph.name;
      subEl.textContent = ph.sub;
      this.renderBar(ph.targets.length);

      this.inCountdown = true;
      this.countdown = 3;
      this.countdownTimer = 0;
      cntEl.textContent = '3';
      audio.beep(false);
    },

    renderBar(total) {
      barEl.innerHTML = '';
      for (let i = 0; i < total; i++) {
        const tick = document.createElement('i');
        if (i === 0) tick.className = 'cur';
        barEl.appendChild(tick);
      }
    },

    markBar(idx, status) {
      const ticks = barEl.children;
      if (ticks[idx]) ticks[idx].className = status;
      if (ticks[idx + 1]) ticks[idx + 1].className = 'cur';
    },

    spawnTarget() {
      const ph = this.phases[this.phaseIdx];
      const spec = ph.targets[this.targetIdx];
      if (!spec) {
        if (this.phaseIdx + 1 < this.phases.length) {
          this.beginPhase(this.phaseIdx + 1);
        } else {
          this.finish();
        }
        return;
      }

      // Compute spawn angle relative to current camera yaw so player always flicks cleanly
      const baseAngle = spec.dist <= 10 ? 22 : spec.dist <= 20 ? 17 : 12;
      const jitter = (Math.random() - 0.5) * 8;
      const deltaYaw = spec.side === 0
        ? (Math.random() < 0.5 ? -1 : 1) * 14
        : spec.side * (baseAngle + jitter);

      // Keep within front arena arc [-55°, +55°]
      let targetYaw = this.yaw + deltaYaw;
      if (Math.abs(targetYaw) > 52) {
        targetYaw = this.yaw - deltaYaw;
      }
      const actualSide = targetYaw >= this.yaw ? 1 : -1;

      const rad = (targetYaw * Math.PI) / 180;
      const dist = spec.dist;
      const wx = Math.sin(rad) * dist;
      const wz = Math.cos(rad) * dist;
      const wy = spec.elev || 0;

      const isTrack = spec.type === 'track';
      const isPeek = spec.type === 'peek';

      modeBadgeEl.textContent = isTrack ? 'TRACKING' : isPeek ? 'PEEK' : 'FLICK';
      modeBadgeEl.classList.toggle('track', isTrack);

      const maxHp = isTrack ? 150 : 100;
      const strafeSpeed = dist <= 10 ? 3.2 : 4.2; // m/s

      this.target = {
        type: spec.type,
        dist,
        side: actualSide,
        x: wx,
        y: wy,
        z: wz,
        baseYaw: targetYaw,
        hp: maxHp,
        maxHp,
        spawnTime: performance.now(),
        timeoutMs: isTrack ? 3800 : 3000,
        strafeDir: Math.random() < 0.5 ? -1 : 1,
        strafeSpeed,
        strafeTimer: 0.35 + Math.random() * 0.55,
        strafeOffset: 0,
        peekCoverYaw: isPeek ? targetYaw - actualSide * 4.5 : null,
      };

      const initAngles = this.getTargetAngles(this.target, true);
      const initDistDeg = Math.hypot(initAngles.dyaw, initAngles.dpitch);

      this.tLog = {
        sensKey: ph.sensKey,
        sens: ph.sens,
        isWarmup: ph.isWarmup,
        type: spec.type,
        dist,
        side: actualSide > 0 ? 'right' : 'left',
        spawnTime: performance.now(),
        initDistDeg,
        initDx: initAngles.dyaw,
        initDy: initAngles.dpitch,
        reacted: false,
        reactionMs: null,
        totalPathDeg: 0,
        postStopPathDeg: 0,
        peakSpeed: 0,
        moving: false,
        firstStopped: false,
        firstStopTime: null,
        firstStopErrX: 0,
        firstStopErrY: 0,
        overshoot: 0,
        corrections: 0,
        inCorrectionStroke: false,
        shots: 0,
        firstShotHit: false,
        firstMoveHit: false,
        headshot: false,
        trackFrames: 0,
        trackOnFrames: 0,
      };
    },

    getTargetAngles(t, head = true) {
      // Eye height = 1.65m; Dummy head center = y + 1.62m; torso center = y + 1.12m
      const targetH = t.y + (head ? 1.62 : 1.15);
      const dy = targetH - 1.65;
      const horiz = Math.hypot(t.x, t.z);
      const tYaw = (Math.atan2(t.x, t.z) * 180) / Math.PI;
      const tPitch = (Math.atan2(dy, horiz) * 180) / Math.PI;
      return {
        yaw: tYaw,
        pitch: tPitch,
        dyaw: tYaw - this.yaw,
        dpitch: tPitch - this.pitch,
      };
    },

    checkHit(t) {
      if (!t) return null;
      const horiz = Math.hypot(t.x, t.z);
      const headAng = this.getTargetAngles(t, true);
      const bodyAng = this.getTargetAngles(t, false);

      // Angular radii (in degrees) based on real humanoid dummy dimensions
      const headRadiusDeg = (Math.atan2(0.19, horiz) * 180) / Math.PI;
      const bodyHalfW = (Math.atan2(0.32, horiz) * 180) / Math.PI;
      const bodyHalfH = (Math.atan2(0.42, horiz) * 180) / Math.PI;

      if (Math.hypot(headAng.dyaw, headAng.dpitch) <= headRadiusDeg * 1.18) {
        return 'head';
      }
      if (Math.abs(bodyAng.dyaw) <= bodyHalfW * 1.12 && Math.abs(bodyAng.dpitch) <= bodyHalfH * 1.08) {
        return 'body';
      }
      return null;
    },

    onMouseMove(dx, dy) {
      if (!this.running || this.paused) return;
      const degPerCount = this.activeSens * APEX_YAW;
      const dYaw = dx * degPerCount;
      const dPitch = -dy * degPerCount;

      this.yaw = clamp(this.yaw + dYaw, -75, 75);
      this.pitch = clamp(this.pitch + dPitch, -38, 38);

      if (!this.target || !this.tLog || this.inCountdown) return;

      const now = performance.now();
      const stepDeg = Math.hypot(dYaw, dPitch);
      const dtSec = Math.max(0.002, (now - (this._lastMoveTs || now - 8)) / 1000);
      this._lastMoveTs = now;
      const speed = stepDeg / dtSec;

      this.tLog.totalPathDeg += stepDeg;
      if (speed > this.tLog.peakSpeed && speed < 2200) {
        this.tLog.peakSpeed = speed;
      }

      if (!this.tLog.reacted && speed > 24) {
        this.tLog.reacted = true;
        this.tLog.reactionMs = now - this.tLog.spawnTime;
        this.tLog.moving = true;
      }

      if (this.tLog.reacted && !this.tLog.firstStopped) {
        // Detect end of initial flick stroke when angular speed drops after moving at least 35% of distance
        if (this.tLog.totalPathDeg > this.tLog.initDistDeg * 0.35 && speed < 28) {
          this.tLog.firstStopped = true;
          this.tLog.firstStopTime = now;
          const ang = this.getTargetAngles(this.target, true);
          this.tLog.firstStopErrX = -ang.dyaw; // positive = crosshair is right of target
          this.tLog.firstStopErrY = -ang.dpitch;
          // Overshoot projection along initial direction
          const initMag = Math.max(0.01, this.tLog.initDistDeg);
          const dirX = this.tLog.initDx / initMag;
          const dirY = this.tLog.initDy / initMag;
          // If crosshair moved past target along initial vector, (-ang.dyaw * dirX) > 0
          this.tLog.overshoot = (-ang.dyaw * dirX) + (-ang.dpitch * dirY);
        }
      } else if (this.tLog.firstStopped) {
        this.tLog.postStopPathDeg += stepDeg;
        if (speed > 26 && !this.tLog.inCorrectionStroke) {
          this.tLog.inCorrectionStroke = true;
          this.tLog.corrections++;
        } else if (speed < 14) {
          this.tLog.inCorrectionStroke = false;
        }
      }
    },

    onMouseDown() {
      if (!this.running || this.paused || this.inCountdown) return;
      this.mouseDown = true;
      if (!this.target || !this.tLog) return;

      if (this.target.type !== 'track') {
        this.tLog.shots++;
        const hit = this.checkHit(this.target);
        if (hit) {
          if (this.tLog.shots === 1) {
            this.tLog.firstShotHit = true;
            if (!this.tLog.firstStopped || this.tLog.corrections === 0) {
              this.tLog.firstMoveHit = true;
            }
          }
          // Record first stop error right at hit if player didn't decelerate before clicking
          if (!this.tLog.firstStopped) {
            this.tLog.firstStopped = true;
            this.tLog.firstStopTime = performance.now();
            const ang = this.getTargetAngles(this.target, true);
            this.tLog.firstStopErrX = -ang.dyaw;
            this.tLog.firstStopErrY = -ang.dpitch;
            this.tLog.overshoot = 0;
          }

          const dmg = hit === 'head' ? 100 : 55;
          this.target.hp -= dmg;
          flashHitmark(hit === 'head');
          if (hit === 'head') {
            this.tLog.headshot = true;
            audio.headshot();
          } else {
            audio.hit();
          }
          this.spawnHitParticles(this.target, hit === 'head');

          if (this.target.hp <= 0) {
            this.completeTarget(true);
          }
        } else {
          audio.miss();
        }
      }
    },

    onMouseUp() {
      this.mouseDown = false;
    },

    spawnHitParticles(t, isHead) {
      const p = this.project(t.x, t.y + (isHead ? 1.62 : 1.18), t.z);
      if (!p) return;
      for (let i = 0; i < (isHead ? 14 : 7); i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 80 + Math.random() * 220;
        this.particles.push({
          x: p.sx,
          y: p.sy,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp - 40,
          life: 0.35 + Math.random() * 0.2,
          maxLife: 0.55,
          color: isHead ? COLORS.redBright : COLORS.bone,
          size: 3 + Math.random() * 4,
        });
      }
    },

    completeTarget(killed) {
      const now = performance.now();
      const log = this.tLog;
      const ttkMs = killed ? Math.min(this.target.timeoutMs, now - log.spawnTime) : this.target.timeoutMs;
      const adjRatio = log.totalPathDeg > 0.1
        ? clamp((log.postStopPathDeg / log.totalPathDeg) * 100, 0, 100)
        : 0;
      const trackAcc = log.trackFrames > 0
        ? (log.trackOnFrames / log.trackFrames) * 100
        : null;

      if (!log.isWarmup) {
        this.results.push({
          sensKey: log.sensKey,
          sens: log.sens,
          type: log.type,
          dist: log.dist,
          side: log.side,
          killed,
          ttkMs,
          reactionMs: log.reactionMs || Math.min(480, ttkMs * 0.4),
          peakSpeed: log.peakSpeed || 0,
          adjRatio,
          corrections: log.corrections,
          firstShotHit: log.firstShotHit,
          firstMoveHit: log.firstMoveHit,
          headshot: log.headshot,
          firstStopErrX: log.firstStopErrX,
          firstStopErrY: log.firstStopErrY,
          overshoot: log.overshoot,
          trackAcc,
        });
      }

      this.markBar(this.targetIdx, killed ? 'hit' : 'miss');
      if (killed && this.target.type === 'track') {
        audio.shieldCrack();
      }
      this.target = null;
      this.tLog = null;
      this.targetIdx++;
      setTimeout(() => {
        if (this.running && !this.paused) this.spawnTarget();
      }, 170);
    },

    pause() {
      if (!this.running || this.paused) return;
      this.paused = true;
      this.mouseDown = false;
      exitPointerLockSafe();
      setScreen('pause');
    },

    async resume() {
      if (!this.running) return;
      this.paused = false;
      setScreen('play');
      await requestRawPointerLock(canvas);
      this.lastTs = performance.now();
    },

    abortToHome() {
      this.running = false;
      this.paused = false;
      this.target = null;
      cancelAnimationFrame(this.rafId);
      exitPointerLockSafe();
      setScreen('home');
    },

    finish() {
      this.running = false;
      this.target = null;
      cancelAnimationFrame(this.rafId);
      exitPointerLockSafe();
      const summary = analyzeRun(this.results, state.sens, state.dpi, state.fov, state.mode);
      state.lastRun = summary;
      saveRunToHistory(summary);
      renderResults(summary);
      setScreen('result');
    },

    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    },

    // 3D world point -> 2D screen coordinates using user's Apex FOV
    project(wx, wy, wz) {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const eyeY = 1.65;

      // Translate relative to eye
      const rx = wx;
      const ry = wy - eyeY;
      const rz = wz;

      // Rotate by -yaw around Y
      const yr = (-this.yaw * Math.PI) / 180;
      const cy = Math.cos(yr);
      const sy = Math.sin(yr);
      const x1 = rx * cy + rz * sy;
      const z1 = -rx * sy + rz * cy;

      // Rotate by pitch around X (positive pitch = looking up, so world shifts down)
      const pr = (this.pitch * Math.PI) / 180;
      const cp = Math.cos(pr);
      const sp = Math.sin(pr);
      const y2 = ry * cp - z1 * sp;
      const z2 = ry * sp + z1 * cp;

      if (z2 <= 0.25) return null;

      // Apex Legends 4:3-based HFOV -> vertical FOV
      const hfov43Rad = (state.fov * Math.PI) / 180;
      const vfovRad = 2 * Math.atan(Math.tan(hfov43Rad / 2) * 0.75);
      const focal = (h / 2) / Math.tan(vfovRad / 2);

      return {
        sx: w / 2 + (x1 / z2) * focal,
        sy: h / 2 - (y2 / z2) * focal,
        scale: focal / z2,
        z: z2,
      };
    },

    update(dt, now) {
      if (this.inCountdown) {
        this.countdownTimer += dt;
        if (this.countdownTimer >= 0.75) {
          this.countdownTimer = 0;
          this.countdown--;
          if (this.countdown > 0) {
            cntEl.textContent = String(this.countdown);
            audio.beep(false);
          } else {
            cntEl.textContent = '';
            this.inCountdown = false;
            audio.beep(true);
            this.spawnTarget();
          }
        }
        return;
      }

      // Update particles
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const pt = this.particles[i];
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.vy += 420 * dt;
        pt.life -= dt;
        if (pt.life <= 0) this.particles.splice(i, 1);
      }

      const t = this.target;
      if (!t) return;

      // Timeout check
      if (now - t.spawnTime >= t.timeoutMs) {
        this.completeTarget(false);
        return;
      }

      // Strafe movement for tracking dummies
      if (t.type === 'track') {
        t.strafeTimer -= dt;
        if (t.strafeTimer <= 0) {
          t.strafeDir *= -1;
          t.strafeTimer = 0.35 + Math.random() * 0.65;
        }
        const maxOffset = t.dist <= 10 ? 2.6 : 4.0;
        t.strafeOffset += t.strafeDir * t.strafeSpeed * dt;
        if (Math.abs(t.strafeOffset) > maxOffset) {
          t.strafeOffset = clamp(t.strafeOffset, -maxOffset, maxOffset);
          t.strafeDir *= -1;
        }
        const rad = (t.baseYaw * Math.PI) / 180;
        const perpX = Math.cos(rad);
        const perpZ = -Math.sin(rad);
        t.x = Math.sin(rad) * t.dist + perpX * t.strafeOffset;
        t.z = Math.cos(rad) * t.dist + perpZ * t.strafeOffset;

        const hit = this.checkHit(t);
        xhairEl.classList.toggle('on-target', Boolean(hit));

        if (this.tLog) {
          this.tLog.trackFrames++;
          if (hit) this.tLog.trackOnFrames++;
        }

        if (this.mouseDown && hit) {
          const dps = hit === 'head' ? 165 : 120;
          t.hp -= dps * dt;
          this.trackTickAccum += dt;
          if (this.trackTickAccum >= 0.085) {
            this.trackTickAccum = 0;
            flashHitmark(hit === 'head');
            if (hit === 'head') audio.headshot();
            else audio.hit();
            this.spawnHitParticles(t, hit === 'head');
          }
          if (t.hp <= 0) {
            this.completeTarget(true);
          }
        }
      } else {
        const hit = this.checkHit(t);
        xhairEl.classList.toggle('on-target', Boolean(hit));
      }
    },

    render() {
      const w = window.innerWidth;
      const h = window.innerHeight;
      ctx.clearRect(0, 0, w, h);

      // Background dark obsidian gradient
      const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
      bgGrad.addColorStop(0, '#090809');
      bgGrad.addColorStop(0.55, '#121011');
      bgGrad.addColorStop(1, '#0B0A0B');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);

      // Draw cylindrical Firing Range arena floor grid & horizon rim
      this.drawArena(w, h);

      // Draw target & optional cover
      if (this.target) {
        if (this.target.type === 'peek' && this.target.peekCoverYaw !== null) {
          this.drawPeekCover(this.target);
        }
        this.drawDummy(this.target);
      }

      // Draw hit particles
      for (const pt of this.particles) {
        ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1);
        ctx.fillStyle = pt.color;
        ctx.fillRect(pt.x - pt.size / 2, pt.y - pt.size / 2, pt.size, pt.size);
      }
      ctx.globalAlpha = 1;
    },

    drawArena() {
      // Concentric floor arcs at 8m, 18m, 35m, 48m
      const rings = [8, 18, 35, 48];
      rings.forEach((r, idx) => {
        ctx.beginPath();
        let started = false;
        for (let a = -70; a <= 70; a += 4) {
          const rad = (a * Math.PI) / 180;
          const p = this.project(Math.sin(rad) * r, 0, Math.cos(rad) * r);
          if (p) {
            if (!started) { ctx.moveTo(p.sx, p.sy); started = true; }
            else ctx.lineTo(p.sx, p.sy);
          }
        }
        ctx.strokeStyle = idx === 3 ? 'rgba(237, 230, 218, 0.55)' : 'rgba(237, 230, 218, 0.14)';
        ctx.lineWidth = idx === 3 ? 2.2 : 1;
        ctx.stroke();
      });

      // Radial floor lines
      ctx.strokeStyle = 'rgba(237, 230, 218, 0.08)';
      ctx.lineWidth = 1;
      for (let a = -60; a <= 60; a += 15) {
        const rad = (a * Math.PI) / 180;
        const p1 = this.project(Math.sin(rad) * 4, 0, Math.cos(rad) * 4);
        const p2 = this.project(Math.sin(rad) * 48, 0, Math.cos(rad) * 48);
        if (p1 && p2) {
          ctx.beginPath();
          ctx.moveTo(p1.sx, p1.sy);
          ctx.lineTo(p2.sx, p2.sy);
          ctx.stroke();
        }
      }

      // Arena perimeter wall top rim (height 5.5m at 48m radius)
      ctx.beginPath();
      let started = false;
      for (let a = -72; a <= 72; a += 4) {
        const rad = (a * Math.PI) / 180;
        const p = this.project(Math.sin(rad) * 48, 5.5, Math.cos(rad) * 48);
        if (p) {
          if (!started) { ctx.moveTo(p.sx, p.sy); started = true; }
          else ctx.lineTo(p.sx, p.sy);
        }
      }
      ctx.strokeStyle = 'rgba(200, 29, 37, 0.35)';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Subtle wall Apex chevron emblems along the arena perimeter
      for (let a = -45; a <= 45; a += 30) {
        const rad = (a * Math.PI) / 180;
        const p = this.project(Math.sin(rad) * 47.5, 2.9, Math.cos(rad) * 47.5);
        if (p) {
          const s = p.scale * 1.1;
          ctx.save();
          ctx.translate(p.sx, p.sy);
          ctx.fillStyle = 'rgba(237, 230, 218, 0.06)';
          ctx.beginPath();
          ctx.moveTo(0, -s);
          ctx.lineTo(s * 0.85, s * 0.7);
          ctx.lineTo(s * 0.45, s * 0.7);
          ctx.lineTo(0, -s * 0.2);
          ctx.lineTo(-s * 0.45, s * 0.7);
          ctx.lineTo(-s * 0.85, s * 0.7);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      }

      // Distance floor markers at center
      [8, 18, 35].forEach((d) => {
        const p = this.project(0, 0.02, d);
        if (p) {
          ctx.fillStyle = 'rgba(237, 230, 218, 0.26)';
          ctx.font = `700 ${Math.max(10, Math.min(14, p.scale * 0.22))}px Alexandria, sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText(`${d}m`, p.sx, p.sy - 4);
        }
      });
    },

    drawPeekCover(t) {
      const rad = (t.peekCoverYaw * Math.PI) / 180;
      const dist = t.dist - 0.8;
      const cx = Math.sin(rad) * dist;
      const cz = Math.cos(rad) * dist;
      const pBot = this.project(cx, 0, cz);
      const pTop = this.project(cx, 2.5, cz);
      if (!pBot || !pTop) return;
      const boxH = pBot.sy - pTop.sy;
      const boxW = boxH * 0.62;
      ctx.fillStyle = '#181516';
      ctx.fillRect(pBot.sx - boxW / 2, pTop.sy, boxW, boxH);
      // Crisp bone-white corner edge
      ctx.fillStyle = COLORS.bone;
      const edgeX = t.side > 0 ? pBot.sx + boxW / 2 - 3 : pBot.sx - boxW / 2;
      ctx.fillRect(edgeX, pTop.sy, 3, boxH);
    },

    drawDummy(t) {
      // Optional elevated box under dummy
      if (t.y > 0.05) {
        const pGround = this.project(t.x, 0, t.z);
        const pTop = this.project(t.x, t.y, t.z);
        if (pGround && pTop) {
          const bh = pGround.sy - pTop.sy;
          const bw = pTop.scale * 1.1;
          ctx.fillStyle = COLORS.bone;
          ctx.fillRect(pTop.sx - bw / 2, pTop.sy, bw, bh);
          ctx.fillStyle = 'rgba(11, 10, 11, 0.2)';
          ctx.fillRect(pTop.sx - bw / 2, pTop.sy + bh * 0.85, bw, bh * 0.15);
        }
      }

      const pFoot = this.project(t.x, t.y, t.z);
      const pHead = this.project(t.x, t.y + 1.62, t.z);
      if (!pFoot || !pHead) return;

      const s = pHead.scale;
      const fullH = pFoot.sy - pHead.sy + s * 0.22;
      const headR = Math.max(5, s * 0.185);
      const torsoW = Math.max(10, s * 0.56);
      const torsoH = Math.max(16, s * 0.72);
      const legH = Math.max(14, pFoot.sy - (pHead.sy + headR + torsoH));

      // Ground shadow
      ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
      ctx.beginPath();
      ctx.ellipse(pFoot.sx, pFoot.sy, torsoW * 0.65, Math.max(3, s * 0.08), 0, 0, Math.PI * 2);
      ctx.fill();

      // Legs
      ctx.fillStyle = '#8F151B';
      const legW = torsoW * 0.28;
      const hipY = pHead.sy + headR * 1.15 + torsoH;
      ctx.fillRect(pHead.sx - torsoW * 0.34, hipY, legW, Math.max(2, legH));
      ctx.fillRect(pHead.sx + torsoW * 0.06, hipY, legW, Math.max(2, legH));

      // Torso (Apex Combat Dummy Crimson Armor)
      const torsoY = pHead.sy + headR * 1.15;
      ctx.fillStyle = COLORS.red;
      ctx.beginPath();
      ctx.roundRect(pHead.sx - torsoW / 2, torsoY, torsoW, torsoH, Math.max(3, s * 0.08));
      ctx.fill();

      // Chest Bone Chevron
      ctx.fillStyle = COLORS.bone;
      ctx.beginPath();
      ctx.moveTo(pHead.sx, torsoY + torsoH * 0.22);
      ctx.lineTo(pHead.sx + torsoW * 0.22, torsoY + torsoH * 0.58);
      ctx.lineTo(pHead.sx + torsoW * 0.1, torsoY + torsoH * 0.58);
      ctx.lineTo(pHead.sx, torsoY + torsoH * 0.4);
      ctx.lineTo(pHead.sx - torsoW * 0.1, torsoY + torsoH * 0.58);
      ctx.lineTo(pHead.sx - torsoW * 0.22, torsoY + torsoH * 0.58);
      ctx.closePath();
      ctx.fill();

      // Head (High-contrast Combat Dummy Helmet)
      ctx.fillStyle = COLORS.redBright;
      ctx.beginPath();
      ctx.arc(pHead.sx, pHead.sy, headR, 0, Math.PI * 2);
      ctx.fill();

      // Bone Visor Band on Head
      ctx.fillStyle = COLORS.bone;
      ctx.fillRect(pHead.sx - headR * 0.72, pHead.sy - headR * 0.24, headR * 1.44, Math.max(2, headR * 0.38));

      // Shield / HP Bar above tracking dummy (or damaged flick dummy)
      if (t.type === 'track' || t.hp < t.maxHp) {
        const barW = Math.max(36, torsoW * 1.4);
        const barH = Math.max(5, Math.min(8, s * 0.09));
        const barX = pHead.sx - barW / 2;
        const barY = pHead.sy - headR - barH - 8;
        const ratio = clamp(t.hp / t.maxHp, 0, 1);

        ctx.fillStyle = 'rgba(11, 10, 11, 0.75)';
        ctx.fillRect(barX - 1, barY - 1, barW + 2, barH + 2);
        ctx.fillStyle = ratio > 0.35 ? COLORS.shield : COLORS.redBright;
        ctx.fillRect(barX, barY, barW * ratio, barH);
      }

      // Subtle progress ring for remaining timeout
      const elapsed = performance.now() - t.spawnTime;
      const remain = clamp(1 - elapsed / t.timeoutMs, 0, 1);
      if (remain < 0.35) {
        ctx.strokeStyle = 'rgba(237, 230, 218, 0.5)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(pHead.sx, pHead.sy, headR + 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * remain);
        ctx.stroke();
      }
      void fullH;
    },

    loop(ts) {
      if (!this.running) return;
      const dt = Math.min(0.05, (ts - this.lastTs) / 1000);
      this.lastTs = ts;
      if (!this.paused) {
        this.update(dt, ts);
        this.render();
      }
      this.rafId = requestAnimationFrame((t) => this.loop(t));
    },
  };

  // ==========================================================================
  // ANALYTICS, VERDICT & RECOMMENDATIONS
  // ==========================================================================
  function analyzeRun(rows, baseSens, dpi, fov, mode) {
    const flicks = rows.filter((r) => r.type !== 'track');
    const tracks = rows.filter((r) => r.type === 'track');
    const curRows = rows.filter((r) => r.sensKey === 'cur');
    const evalRows = curRows.length ? curRows : rows;

    const avgTtk = mean(evalRows.map((r) => r.ttkMs)) / 1000;
    const avgReact = Math.round(mean(evalRows.map((r) => r.reactionMs)));
    const avgSpeed = Math.round(mean(flicks.map((r) => r.peakSpeed).filter((v) => v > 0)));
    const avgAdj = Math.round(mean(flicks.map((r) => r.adjRatio)));
    const avgCorr = mean(flicks.map((r) => r.corrections));
    const firstShotPct = Math.round(mean(flicks.map((r) => (r.firstShotHit ? 100 : 0))));
    const firstMovePct = Math.round(mean(flicks.map((r) => (r.firstMoveHit ? 100 : 0))));
    const trackPct = tracks.length ? Math.round(mean(tracks.map((r) => r.trackAcc || 0))) : 0;
    const avgOvershoot = mean(flicks.map((r) => r.overshoot));
    const cm = cmPer360(baseSens, dpi);
    const edpi = Math.round(baseSens * dpi);

    // Full mode A/B/C comparison
    let abc = null;
    let recSens = baseSens;
    let action = 'keep'; // keep | lower | raise
    let ciLow = Number((baseSens * 0.88).toFixed(2));
    let ciHigh = Number((baseSens * 1.12).toFixed(2));

    if (mode === 'full') {
      const groups = ['low', 'cur', 'high'].map((key) => {
        const g = rows.filter((r) => r.sensKey === key);
        const gf = g.filter((r) => r.type !== 'track');
        const gt = g.filter((r) => r.type === 'track');
        const sensVal = g[0] ? g[0].sens : baseSens;
        const ttk = mean(g.map((r) => r.ttkMs)) / 1000;
        const trk = gt.length ? Math.round(mean(gt.map((r) => r.trackAcc || 0))) : 0;
        const fs = gf.length ? Math.round(mean(gf.map((r) => (r.firstShotHit ? 100 : 0)))) : 0;
        // Composite score: lower TTK is better, higher tracking & first-shot accuracy are better
        const score = (3.2 - ttk) * 40 + trk * 0.55 + fs * 0.35;
        return { key, sens: sensVal, ttk, trk, fs, score, count: g.length };
      }).filter((g) => g.count > 0);

      groups.sort((a, b) => b.score - a.score);
      const best = groups[0];
      const curG = groups.find((g) => g.key === 'cur') || best;
      abc = { groups: ['cur', 'low', 'high'].map((k) => groups.find((g) => g.key === k)).filter(Boolean), bestKey: best.key };

      if (best.key !== 'cur' && best.score - curG.score > 4.5) {
        // Blend 65% toward best tested sens so jump isn't extreme
        recSens = Number((baseSens + (best.sens - baseSens) * 0.65).toFixed(2));
        action = recSens < baseSens ? 'lower' : 'raise';
      } else {
        recSens = baseSens;
        action = 'keep';
      }

      // Weighted credible interval
      const minScore = Math.min(...groups.map((g) => g.score));
      const weights = groups.map((g) => Math.exp((g.score - minScore) / 8));
      const wSum = weights.reduce((a, b) => a + b, 0);
      const wMean = groups.reduce((acc, g, i) => acc + g.sens * weights[i], 0) / wSum;
      const wVar = groups.reduce((acc, g, i) => acc + weights[i] * Math.pow(g.sens - wMean, 2), 0) / wSum;
      const sd = Math.max(baseSens * 0.08, Math.sqrt(wVar));
      ciLow = Math.max(0.2, Number((wMean - sd).toFixed(2)));
      ciHigh = Number((wMean + sd).toFixed(2));
    } else {
      // Quick mode provisional diagnosis based on overshoot, cm/360 & tracking
      if (avgOvershoot > 1.2 || (cm < 20 && trackPct < 55)) {
        action = 'lower';
        recSens = Number((baseSens * 0.85).toFixed(2));
      } else if (avgOvershoot < -1.4 || (cm > 52 && trackPct < 55)) {
        action = 'raise';
        recSens = Number((baseSens * 1.15).toFixed(2));
      }
    }

    // Distance & Direction breakdown
    const makeRow = (label, subset) => {
      if (!subset.length) return { label, ttk: '—', fs: '—', fm: '—', adj: '—', rawTtk: 99 };
      const ttk = mean(subset.map((r) => r.ttkMs)) / 1000;
      const fs = Math.round(mean(subset.map((r) => (r.firstShotHit ? 100 : 0))));
      const fm = Math.round(mean(subset.map((r) => (r.firstMoveHit ? 100 : 0))));
      const adj = Math.round(mean(subset.map((r) => r.adjRatio)));
      return {
        label,
        ttk: `${ttk.toFixed(2)} ث`,
        fs: `${fs}%`,
        fm: `${fm}%`,
        adj: `${adj}%`,
        rawTtk: ttk,
      };
    };

    const distRows = [
      makeRow('قريب 8 متر', evalRows.filter((r) => r.dist <= 10)),
      makeRow('متوسط 18 متر', evalRows.filter((r) => r.dist > 10 && r.dist <= 24)),
      makeRow('بعيد 35 متر', evalRows.filter((r) => r.dist > 24)),
      makeRow('شمال', evalRows.filter((r) => r.side === 'left')),
      makeRow('يمين', evalRows.filter((r) => r.side === 'right')),
    ];
    if (tracks.length) {
      distRows.push({
        label: 'تتبع (Strafe)',
        ttk: `${(mean(tracks.map((r) => r.ttkMs)) / 1000).toFixed(2)} ث`,
        fs: `${trackPct}% دقة`,
        fm: '—',
        adj: '—',
        rawTtk: mean(tracks.map((r) => r.ttkMs)) / 1000,
      });
    }

    const scatter = flicks.map((r) => ({
      x: r.firstStopErrX,
      y: r.firstStopErrY,
      hit: r.firstShotHit,
    }));

    return {
      ts: Date.now(),
      mode,
      sens: baseSens,
      dpi,
      fov,
      edpi,
      cm,
      action,
      recSens,
      ciLow,
      ciHigh,
      avgTtk,
      avgReact,
      avgSpeed,
      avgAdj,
      avgCorr,
      firstShotPct,
      firstMovePct,
      trackPct,
      avgOvershoot,
      abc,
      distRows,
      scatter,
    };
  }

  // ---- History Persistence ----
  function getHistory() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    } catch (_) {
      return [];
    }
  }

  function saveRunToHistory(summary) {
    const hist = getHistory();
    hist.push({
      ts: summary.ts,
      sens: summary.sens,
      dpi: summary.dpi,
      fov: summary.fov,
      mode: summary.mode,
      avgTtk: Number(summary.avgTtk.toFixed(2)),
      trackPct: summary.trackPct,
      firstShotPct: summary.firstShotPct,
    });
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(hist.slice(-40)));
    } catch (_) {}
  }

  // ==========================================================================
  // RENDER RESULTS SCREEN
  // ==========================================================================
  function renderResults(s) {
    // Tab 1: Verdict
    const headlineEl = $('res-headline');
    const diagEl = $('res-diagnosis');
    const stepsEl = $('res-steps');

    if (s.action === 'lower') {
      headlineEl.innerHTML = `نزّل الـ<span dir="ltr">sens</span> شوية`;
      diagEl.textContent = s.mode === 'full'
        ? `في الجولات العمياء، أداؤك على الـsens الأقل كان أسرع وأثبت في الـtracking. النزول لـ ${s.recSens} هيقلل الـovershoot ويظبطلك المسافات المتوسطة والبعيدة.`
        : `إيدك بتعدّي الهدف في الـflick أو الـsens سريع زيادة على الـtracking. جرّب تنزل حوالين ${s.recSens}، والعب الاختبار الكامل عشان تتأكد 100%.`;
    } else if (s.action === 'raise') {
      headlineEl.innerHTML = `علّي الـ<span dir="ltr">sens</span> شوية`;
      diagEl.textContent = s.mode === 'full'
        ? `في الجولات العمياء، أداؤك على الـsens الأعلى كان أسرع في اللقطات القريبة والـstrafe tracking. الطلوع لـ ${s.recSens} هيريّح إيدك في الفايتات القريبة.`
        : `إيدك بتقف قبل الهدف (undershoot) أو لفة الماوس طويلة على فايتات Apex القريبة. جرّب تعلي حوالين ${s.recSens} والعب الاختبار الكامل.`;
    } else {
      headlineEl.innerHTML = `سيب الـ<span dir="ltr">sens</span> زي ما هو`;
      diagEl.textContent = s.mode === 'full'
        ? `رقمك الحالي (${s.sens}) هو أحسن توازن بين سرعة الـflick وثبات الـtracking في الجولات العمياء. المشكلة مش في الـsens — ركّز على تثبيت إيدك.`
        : `الـsens بتاعك (${s.sens}) في الرينج المناسب لـApex (${s.cm.toFixed(1)} سم للفة). لو عايز تتأكد بأرقام عمياء، العب الاختبار الكامل.`;
    }

    $('kpi-cur-sens').textContent = fmt(s.sens, 2);
    $('kpi-cur-cm').textContent = `لفة كاملة ${s.cm.toFixed(1)} سم`;

    if (s.action === 'keep') {
      $('kpi-rec-sens').textContent = 'من غير تغيير';
      $('kpi-rec-sub').textContent = `${s.edpi} eDPI · FOV ${s.fov}`;
    } else {
      $('kpi-rec-sens').textContent = fmt(s.recSens, 2);
      $('kpi-rec-sub').textContent = `لفة كاملة ${cmPer360(s.recSens, s.dpi).toFixed(1)} سم`;
    }

    if (s.mode === 'full') {
      $('kpi-third-label').textContent = 'أحسن رقم ليك غالبًا';
      $('kpi-third-val').textContent = `${s.ciLow} – ${s.ciHigh}`;
      $('kpi-third-sub').textContent = 'بيضيق مع كل لعبة';
    } else {
      $('kpi-third-label').innerHTML = 'زمن الـ<span dir="ltr">kill</span>';
      $('kpi-third-val').textContent = `${s.avgTtk.toFixed(2)} ث`;
      $('kpi-third-sub').textContent = `أول طلقة ${s.firstShotPct}% · tracking ${s.trackPct}%`;
    }

    // Full mode A/B/C table
    const abcWrap = $('abc-wrap');
    const abcBody = $('abc-body');
    if (s.abc && s.abc.groups.length) {
      abcWrap.hidden = false;
      abcBody.innerHTML = s.abc.groups.map((g) => {
        const tag = g.key === 'cur' ? ` (رقمك)` : '';
        const isBest = g.key === s.abc.bestKey;
        return `<tr class="${isBest ? 'on' : ''}">
          <td dir="ltr">${g.sens}${tag}</td>
          <td>${g.ttk.toFixed(2)} ث</td>
          <td>${g.trk}%</td>
          <td>${g.fs}%</td>
        </tr>`;
      }).join('');
    } else {
      abcWrap.hidden = true;
    }

    // Coaching steps
    const steps = [];
    if (s.action !== 'keep') {
      steps.push(`غيّر الـMouse Sensitivity في إعدادات Apex لـ ${s.recSens} وجرّبها 10 دقايق في الـFiring Range.`);
    } else {
      steps.push(`ثبّت على ${s.sens} وما تغيّروش كل يومين — الذاكرة العضلية في Apex أهم من تغيير الأرقام.`);
    }
    if (s.trackPct < 55) {
      steps.push(`دقة الـtracking عندك ${s.trackPct}% — اتمرّن على Smooth Tracking بـR-301 أو Volt على داميز بتعمل strafe من غير ما تضغط كليك جامد.`);
    } else {
      steps.push(`الـtracking بتاعك ممتاز (${s.trackPct}%) — حافظ على سلاسة حركة المعصم والذراع في الفايتات القريبة.`);
    }
    if (s.mode === 'quick') {
      steps.push(`العب الاختبار الكامل (4 دقايق) عشان نختبرلك 3 أرقام مختلفة من غير ما تعرف ونطلعلك الرقم الأدق.`);
    } else {
      steps.push(`لو بتلعب بـPer Optic ADS، خلّي 1x على 1.0 عشان إحساس الـhipfire والـ1x يفضل واحد.`);
    }
    stepsEl.innerHTML = steps.map((txt) => `<li>${txt}</li>`).join('');

    // Tab 2: Flick & Tracking
    $('m-react').textContent = `${s.avgReact} ms`;
    $('m-speed').textContent = `${s.avgSpeed} °/s`;
    $('m-adj').textContent = `${s.avgAdj}%`;
    $('m-track').textContent = `${s.trackPct}%`;
    $('m-corr').textContent = s.avgCorr.toFixed(1);
    $('m-firstmove').textContent = `${s.firstMovePct}%`;

    const hzNote = $('hz-note');
    if (state.estHz <= 75) {
      hzNote.hidden = false;
      hzNote.textContent = `شاشتك حوالي ${state.estHz}Hz، فأرقام السرعة ورد الفعل أقل دقة شوية.`;
    } else {
      hzNote.hidden = true;
    }

    let flickTip = '';
    if (s.firstShotPct < 55) {
      flickTip = 'بتدوس بدري قبل ما تثبّت الإيم: متضغطش غير والـcrosshair على الراس بالظبط — الثبات بيكسب السرعة.';
    } else if (s.avgAdj > 32) {
      flickTip = `نسبة التعديل عندك عالية (${s.avgAdj}%) — أول رمية بتوقف بعيد عن الهدف. ركّز إن الـflick الأول يكون أهدى وأدق.`;
    } else if (s.trackPct < 50) {
      flickTip = 'الـflick بتاعك كويس بس الـtracking محتاج شغل: في Apex الوقت اللي بتفضل فيه على الهدف أهم من أول طلقة.';
    } else {
      flickTip = 'التحكم في الـflick والـtracking متوازن جدًا! زوّد سرعة الـflick تدريجيًا من غير ما تخسر دقة أول طلقة.';
    }
    $('flick-coach').textContent = flickTip;

    // Tab 3: Distance & Direction
    $('dist-body').innerHTML = s.distRows.map((r) => `<tr>
      <td>${r.label}</td>
      <td>${r.ttk}</td>
      <td>${r.fs}</td>
      <td>${r.fm}</td>
      <td>${r.adj}</td>
    </tr>`).join('');

    const leftRow = s.distRows.find((r) => r.label === 'شمال');
    const rightRow = s.distRows.find((r) => r.label === 'يمين');
    let distTip = 'مفيش ناحية أضعف بشكل واضح — توزيع إيدك يمين وشمال متوازن.';
    if (leftRow && rightRow && Math.abs(leftRow.rawTtk - rightRow.rawTtk) > 0.18) {
      const weaker = leftRow.rawTtk > rightRow.rawTtk ? 'الشمال' : 'اليمين';
      distTip = `ناحية ${weaker} أبطأ شوية عندك. راجع وضع كوعك على المكتب ومساحة الماوس باد عشان الحركة تكون حرة في الناحيتين.`;
    }
    $('dist-coach').textContent = distTip;

    // Tab 4: History
    renderHistoryTab(s);

    // Action buttons
    btnPlayFull.hidden = s.mode === 'full';
    btnRetry.textContent = s.mode === 'full' ? 'كامل تاني' : 'سريع تاني';

    // Footer caveat note
    const notes = [];
    if (!state.rawSupported) {
      notes.push('متصفحك مبيقراش الماوس raw، فالأرقام تقريبية. افتحه من Chrome.');
    }
    notes.push(`الحساب على hipfire (FOV ${s.fov}) بثابت Apex (0.022). كل حاجة محفوظة على جهازك بس.`);
    $('note').textContent = notes.join(' ');

    switchTab('verdict');
  }

  function renderHistoryTab(s) {
    const all = getHistory();
    const same = all.filter((h) => h.sens === s.sens && h.dpi === s.dpi);
    const emptyEl = $('hist-empty');
    const contentEl = $('hist-content');

    if (same.length < 2) {
      emptyEl.hidden = false;
      contentEl.hidden = true;
      return;
    }

    emptyEl.hidden = true;
    contentEl.hidden = false;

    const first = same[0];
    const latest = same[same.length - 1];
    const diff = first.avgTtk - latest.avgTtk;
    $('hist-drill').textContent = diff > 0.05
      ? `أداؤك اتحسّن بـ ${diff.toFixed(2)} ثانية في زمن الـkill على نفس الإعدادات! كمّل على 5 دقايق تسخين قبل الرانك.`
      : `لعبت ${same.length} مرات على ${s.sens} sens و ${s.dpi} DPI. ركّز في الجاية تقلل نسبة التعديل وترفع دقة الـtracking فوق ${Math.min(90, s.trackPct + 8)}%.`;

    // Draw progression chart
    const c = chartCanvas;
    const g = c.getContext('2d');
    const w = c.width;
    const h = c.height;
    g.clearRect(0, 0, w, h);

    const pad = { l: 48, r: 24, t: 22, b: 32 };
    const pw = w - pad.l - pad.r;
    const ph = h - pad.t - pad.b;

    const ttks = same.map((x) => x.avgTtk);
    const minV = Math.max(0.2, Math.min(...ttks) - 0.25);
    const maxV = Math.max(...ttks) + 0.25;

    // Grid lines
    g.strokeStyle = 'rgba(237, 230, 218, 0.12)';
    g.lineWidth = 1;
    for (let i = 0; i <= 3; i++) {
      const y = pad.t + (ph * i) / 3;
      g.beginPath();
      g.moveTo(pad.l, y);
      g.lineTo(w - pad.r, y);
      g.stroke();
      const val = maxV - ((maxV - minV) * i) / 3;
      g.fillStyle = 'rgba(237, 230, 218, 0.55)';
      g.font = '600 12px Alexandria, sans-serif';
      g.textAlign = 'right';
      g.fillText(`${val.toFixed(2)}s`, pad.l - 8, y + 4);
    }

    // Line
    g.strokeStyle = COLORS.redBright;
    g.lineWidth = 3;
    g.beginPath();
    same.forEach((pt, idx) => {
      const x = pad.l + (pw * idx) / Math.max(1, same.length - 1);
      const y = pad.t + ph * (1 - (pt.avgTtk - minV) / Math.max(0.01, maxV - minV));
      if (idx === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    });
    g.stroke();

    // Points
    same.forEach((pt, idx) => {
      const x = pad.l + (pw * idx) / Math.max(1, same.length - 1);
      const y = pad.t + ph * (1 - (pt.avgTtk - minV) / Math.max(0.01, maxV - minV));
      g.fillStyle = COLORS.bone;
      g.beginPath();
      g.arc(x, y, 5, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = 'rgba(237, 230, 218, 0.6)';
      g.font = '600 11px Alexandria, sans-serif';
      g.textAlign = 'center';
      g.fillText(`#${idx + 1}`, x, h - 10);
    });
  }

  // ---- Contextual Left Visual Canvas on Results ----
  function switchTab(tabName) {
    state.activeTab = tabName;
    tabsEl.querySelectorAll('.tab').forEach((btn) => {
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle('on', active);
      btn.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.tab-panel').forEach((p) => {
      p.classList.toggle('on', p.id === `panel-${tabName}`);
    });
    drawResultVisual(tabName, state.lastRun);
  }

  function drawResultVisual(tab, s) {
    if (!s) return;
    const w = visCanvas.width;
    const h = visCanvas.height;
    visCtx.clearRect(0, 0, w, h);

    if (tab === 'flick') {
      // First-flick landing scatter plot over zoomed dummy head
      visCaption.textContent = 'كل نقطة: إيدك وقفت فين أول مرة بعد الـflick (أبيض = إصابة، أحمر = بره الراس)';
      const cx = w / 2;
      const cy = h / 2;

      // Subtle concentric target rings
      [210, 145, 80].forEach((r, i) => {
        visCtx.strokeStyle = i === 2 ? 'rgba(200, 29, 37, 0.65)' : 'rgba(237, 230, 218, 0.14)';
        visCtx.lineWidth = i === 2 ? 2.5 : 1.5;
        visCtx.beginPath();
        visCtx.arc(cx, cy, r, 0, Math.PI * 2);
        visCtx.stroke();
      });

      // Cross axes
      visCtx.strokeStyle = 'rgba(237, 230, 218, 0.1)';
      visCtx.beginPath();
      visCtx.moveTo(cx, 50); visCtx.lineTo(cx, h - 50);
      visCtx.moveTo(40, cy); visCtx.lineTo(w - 40, cy);
      visCtx.stroke();

      // Zoomed Combat Dummy Head silhouette
      visCtx.fillStyle = 'rgba(200, 29, 37, 0.25)';
      visCtx.beginPath();
      visCtx.arc(cx, cy, 78, 0, Math.PI * 2);
      visCtx.fill();
      visCtx.fillStyle = 'rgba(237, 230, 218, 0.22)';
      visCtx.fillRect(cx - 52, cy - 16, 104, 24);

      // Plot scatter points (scale: 1 deg = 24 px)
      s.scatter.forEach((pt) => {
        const px = clamp(cx + pt.x * 24, 36, w - 36);
        const py = clamp(cy - pt.y * 24, 36, h - 36);
        visCtx.fillStyle = pt.hit ? COLORS.bone : COLORS.redBright;
        visCtx.beginPath();
        visCtx.arc(px, py, 6.5, 0, Math.PI * 2);
        visCtx.fill();
        visCtx.strokeStyle = COLORS.ink;
        visCtx.lineWidth = 2;
        visCtx.stroke();
      });
    } else if (tab === 'dist') {
      // 3 scaled Apex dummies at 8m, 18m, 35m
      visCaption.textContent = `الداميز على الشمال بنسب مقاسهم زي ما بتشوفهم في Apex على FOV ${s.fov}.`;
      const baseY = h - 110;
      visCtx.strokeStyle = 'rgba(237, 230, 218, 0.25)';
      visCtx.lineWidth = 2;
      visCtx.beginPath();
      visCtx.moveTo(36, baseY);
      visCtx.lineTo(w - 36, baseY);
      visCtx.stroke();

      const specs = [
        { label: '8 متر', x: 130, scale: 1.0 },
        { label: '18 متر', x: 295, scale: 0.45 },
        { label: '35 متر', x: 420, scale: 0.23 },
      ];
      specs.forEach((sp) => {
        const dh = 320 * sp.scale;
        const headR = 30 * sp.scale;
        const torsoW = 92 * sp.scale;
        const torsoH = 126 * sp.scale;
        const headY = baseY - dh + headR;

        // Legs
        visCtx.fillStyle = '#8F151B';
        visCtx.fillRect(sp.x - torsoW * 0.34, headY + headR + torsoH, torsoW * 0.28, baseY - (headY + headR + torsoH));
        visCtx.fillRect(sp.x + torsoW * 0.06, headY + headR + torsoH, torsoW * 0.28, baseY - (headY + headR + torsoH));
        // Torso
        visCtx.fillStyle = COLORS.red;
        visCtx.beginPath();
        visCtx.roundRect(sp.x - torsoW / 2, headY + headR, torsoW, torsoH, Math.max(4, 12 * sp.scale));
        visCtx.fill();
        // Head
        visCtx.fillStyle = COLORS.redBright;
        visCtx.beginPath();
        visCtx.arc(sp.x, headY, headR, 0, Math.PI * 2);
        visCtx.fill();
        // Visor
        visCtx.fillStyle = COLORS.bone;
        visCtx.fillRect(sp.x - headR * 0.72, headY - headR * 0.22, headR * 1.44, Math.max(2, headR * 0.36));

        // Label
        visCtx.fillStyle = COLORS.bone;
        visCtx.font = '800 18px Alexandria, sans-serif';
        visCtx.textAlign = 'center';
        visCtx.fillText(sp.label, sp.x, baseY + 38);
      });
    } else {
      // Verdict / History: Crimson Combat Dummy Emblem + live stat badge
      visCaption.textContent = `Apex Legends · ${s.edpi} eDPI · ${s.cm.toFixed(1)} cm/360`;
      const cx = w / 2;
      const cy = 280;

      // Reticle rings
      visCtx.strokeStyle = 'rgba(237, 230, 218, 0.14)';
      visCtx.lineWidth = 2;
      visCtx.setLineDash([8, 8]);
      visCtx.beginPath();
      visCtx.arc(cx, cy, 190, 0, Math.PI * 2);
      visCtx.stroke();
      visCtx.setLineDash([]);

      // Crimson shoulders
      visCtx.fillStyle = COLORS.red;
      visCtx.beginPath();
      visCtx.moveTo(cx - 170, h - 30);
      visCtx.quadraticCurveTo(cx - 140, 380, cx, 360);
      visCtx.quadraticCurveTo(cx + 140, 380, cx + 170, h - 30);
      visCtx.closePath();
      visCtx.fill();

      // Chest Apex Chevron
      visCtx.fillStyle = COLORS.bone;
      visCtx.beginPath();
      visCtx.moveTo(cx, 445);
      visCtx.lineTo(cx + 48, 535);
      visCtx.lineTo(cx + 24, 535);
      visCtx.lineTo(cx, 490);
      visCtx.lineTo(cx - 24, 535);
      visCtx.lineTo(cx - 48, 535);
      visCtx.closePath();
      visCtx.fill();

      // Head
      visCtx.fillStyle = COLORS.red;
      visCtx.beginPath();
      visCtx.roundRect(cx - 78, 150, 156, 200, 74);
      visCtx.fill();

      // Ear modules
      visCtx.fillStyle = COLORS.bone;
      visCtx.beginPath();
      visCtx.roundRect(cx - 104, 210, 28, 76, 12);
      visCtx.roundRect(cx + 76, 210, 28, 76, 12);
      visCtx.fill();

      // Visor
      visCtx.fillStyle = COLORS.bone;
      visCtx.beginPath();
      visCtx.roundRect(cx - 66, 224, 132, 46, 14);
      visCtx.fill();
      visCtx.fillStyle = COLORS.ink;
      visCtx.beginPath();
      visCtx.roundRect(cx - 52, 234, 104, 26, 8);
      visCtx.fill();
      visCtx.fillStyle = COLORS.redBright;
      visCtx.fillRect(cx - 34, 243, 24, 8);
      visCtx.fillRect(cx + 10, 243, 24, 8);
    }
  }

  // ==========================================================================
  // 9:16 SHARE CARD GENERATOR (1080 x 1920 PNG)
  // ==========================================================================
  function downloadShareCard() {
    const s = state.lastRun;
    if (!s) return;
    const c = shareCanvas;
    const g = c.getContext('2d');
    const W = 1080;
    const H = 1920;

    // Background
    g.fillStyle = COLORS.ink;
    g.fillRect(0, 0, W, H);

    // Top crimson accent bar
    g.fillStyle = COLORS.red;
    g.fillRect(0, 0, W, 24);

    // Subtle background chevron watermark
    g.fillStyle = 'rgba(237, 230, 218, 0.04)';
    g.beginPath();
    g.moveTo(W / 2, 420);
    g.lineTo(W / 2 + 380, 1140);
    g.lineTo(W / 2 + 210, 1140);
    g.lineTo(W / 2, 740);
    g.lineTo(W / 2 - 210, 1140);
    g.lineTo(W / 2 - 380, 1140);
    g.closePath();
    g.fill();

    // Header Wordmark
    g.fillStyle = COLORS.bone;
    g.font = '900 58px Alexandria, sans-serif';
    g.textAlign = 'center';
    g.fillText('APEX SENS', W / 2, 165);

    g.fillStyle = COLORS.redBright;
    g.font = '700 32px Alexandria, sans-serif';
    g.fillText('اختبار حساسية Apex Legends', W / 2, 222);

    // Huge Main Stat
    g.fillStyle = COLORS.boneDim;
    g.font = '700 40px Alexandria, sans-serif';
    g.fillText('زمن الـkill بتاعي', W / 2, 390);

    g.fillStyle = COLORS.bone;
    g.font = '900 186px Alexandria, sans-serif';
    g.fillText(`${s.avgTtk.toFixed(2)}s`, W / 2, 575);

    // Verdict Pill
    const verdictText = s.action === 'keep'
      ? `الـsens مظبوط (${s.sens})`
      : s.action === 'lower'
        ? `نزّل الـsens لـ ${s.recSens}`
        : `علّي الـsens لـ ${s.recSens}`;

    g.fillStyle = COLORS.red;
    g.beginPath();
    g.roundRect(140, 650, W - 280, 116, 58);
    g.fill();

    g.fillStyle = COLORS.bone;
    g.font = '900 48px Alexandria, sans-serif';
    g.fillText(verdictText, W / 2, 725);

    // Sub-info
    g.fillStyle = COLORS.boneDim;
    g.font = '600 34px Alexandria, sans-serif';
    g.fillText(`${s.dpi} DPI  ·  ${s.edpi} eDPI  ·  ${s.cm.toFixed(1)} cm/360  ·  FOV ${s.fov}`, W / 2, 842);

    // 2x2 Metrics Grid
    const cards = [
      { label: 'دقة الـtracking', val: `${s.trackPct}%` },
      { label: 'سرعة الـflick', val: `${s.avgSpeed} °/s` },
      { label: 'أول طلقة', val: `${s.firstShotPct}%` },
      { label: 'نسبة التعديل', val: `${s.avgAdj}%` },
    ];

    const cw = 430;
    const ch = 260;
    const gap = 40;
    const startX = (W - (cw * 2 + gap)) / 2;
    const startY = 940;

    cards.forEach((card, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = startX + col * (cw + gap);
      const y = startY + row * (ch + gap);

      g.fillStyle = i === 0 ? COLORS.red : COLORS.bone;
      g.beginPath();
      g.roundRect(x, y, cw, ch, 36);
      g.fill();

      g.fillStyle = i === 0 ? COLORS.bone : COLORS.ink;
      g.font = '700 32px Alexandria, sans-serif';
      g.fillText(card.label, x + cw / 2, y + 84);

      g.font = '900 84px Alexandria, sans-serif';
      g.fillText(card.val, x + cw / 2, y + 195);
    });

    // Footer
    g.fillStyle = 'rgba(237, 230, 218, 0.5)';
    g.font = '600 30px Alexandria, sans-serif';
    g.fillText('Apex Legends Sensitivity & Aim Analyzer', W / 2, H - 110);

    const a = document.createElement('a');
    a.download = 'apex-sens.png';
    a.href = c.toDataURL('image/png');
    a.click();
  }

  // ==========================================================================
  // EVENT BINDINGS & INIT
  // ==========================================================================
  function startWithMode(mode) {
    const p = parseInputs();
    if (p.error) {
      errEl.textContent = p.error;
      audio.miss();
      return;
    }
    errEl.textContent = '';
    state.sens = p.sens;
    state.dpi = p.dpi;
    state.fov = p.fov;
    saveSettings();
    trainer.start(mode);
  }

  inpSens.addEventListener('input', updateLiveEdpi);
  inpDpi.addEventListener('input', updateLiveEdpi);
  inpFov.addEventListener('input', updateLiveEdpi);

  btnQuick.addEventListener('click', () => startWithMode('quick'));
  btnFull.addEventListener('click', () => startWithMode('full'));

  btnMeasure.addEventListener('click', () => dpiCal.open());
  btnDpiStart.addEventListener('click', () => dpiCal.startPass());
  btnDpiApply.addEventListener('click', () => {
    if (dpiCal.estimatedDpi) {
      inpDpi.value = String(dpiCal.estimatedDpi);
      updateLiveEdpi();
    }
    dpiCal.close();
  });
  btnDpiCancel.addEventListener('click', () => dpiCal.close());

  btnMute.addEventListener('click', () => {
    state.muted = !state.muted;
    btnMute.setAttribute('aria-pressed', String(state.muted));
    muteLabel.textContent = state.muted ? 'الصوت مقفول' : 'الصوت شغال';
  });

  btnResume.addEventListener('click', () => trainer.resume());
  btnRestartHome.addEventListener('click', () => trainer.abortToHome());

  tabsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('.tab');
    if (btn && btn.dataset.tab) switchTab(btn.dataset.tab);
  });

  btnDownload.addEventListener('click', downloadShareCard);
  btnPlayFull.addEventListener('click', () => trainer.start('full'));
  btnRetry.addEventListener('click', () => trainer.start(state.mode));
  btnChange.addEventListener('click', () => setScreen('home'));

  btnClearHist.addEventListener('click', () => {
    if (window.confirm('تمسح كل النتايج المحفوظة على الجهاز ده؟')) {
      localStorage.removeItem(STORAGE_KEY);
      if (state.lastRun) renderHistoryTab(state.lastRun);
    }
  });

  // Mobile fallback actions
  btnCopyLink.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      copyStatus.textContent = 'اتنسخ! ابعته لنفسك وافتحه على الـPC.';
    } catch (_) {
      copyStatus.textContent = 'انسخ اللينك من فوق وافتحه على الـPC.';
    }
  });
  btnForceDesktop.addEventListener('click', () => body.classList.remove('ph'));

  // Global Mouse, Pointer Lock & Keyboard Events
  document.addEventListener('mousemove', (e) => {
    if (state.screen === 'dpi' && dpiCal.active) {
      dpiCal.onMove(e.movementX || 0);
    } else if (state.screen === 'play' && !trainer.paused) {
      trainer.onMouseMove(e.movementX || 0, e.movementY || 0);
    }
  });

  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (state.screen === 'dpi' && dpiCal.active) {
      dpiCal.onClick();
    } else if (state.screen === 'play' && !trainer.paused) {
      trainer.onMouseDown();
    }
  });

  document.addEventListener('mouseup', (e) => {
    if (e.button === 0) trainer.onMouseUp();
  });

  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === canvas;
    if (!locked && state.screen === 'play' && trainer.running && !trainer.paused) {
      trainer.pause();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (state.screen === 'dpi') dpiCal.close();
      else if (state.screen === 'play') trainer.pause();
    }
  });

  window.addEventListener('resize', () => {
    if (trainer.running) trainer.resize();
  });

  // Touch / Mobile detection
  const isMobile = window.matchMedia('(pointer: coarse)').matches && window.innerWidth < 820;
  if (isMobile) body.classList.add('ph');

  // Boot
  loadSettings();
  measureRefreshRate();
})();
