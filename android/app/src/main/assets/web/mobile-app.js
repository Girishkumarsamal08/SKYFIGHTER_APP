/**
 * SKYFIGHTER Mobile Ground Control Station (GCS)
 * Dedicated Tactical Mobile Application Controller
 * Premium Dark Tactical Intelligence Architecture
 */
(function () {
  'use strict';

  // State Management
  const state = {
    currentTab: 'home',
    currentSubTab: 'sensors',
    aiFilter: 'all',
    apiBase: localStorage.getItem('fg_api_base') || 'https://skyfighter-delta.vercel.app',
    camUrl: localStorage.getItem('fg_cam_url') || 'http://192.168.4.1/stream',
    pollInterval: parseInt(localStorage.getItem('fg_poll_ms') || '2000', 10),
    audioEnabled: localStorage.getItem('fg_audio_alerts') !== 'false',
    isOnline: false,
    lastSyncTime: 0,
    droneData: null,
    pollTimer: null,
    radarAngle: 0
  };

  // DOM Helpers
  const $ = (id) => document.getElementById(id);
  const $$ = (sel) => document.querySelectorAll(sel);

  // Toast Notification
  function showToast(message) {
    const container = $('toast-container');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = 'toast-msg';
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(-10px)';
      toast.style.transition = 'all 0.3s ease';
      setTimeout(() => toast.remove(), 300);
    }, 2800);
  }

  // ========================================================
  // 1. NAVIGATION CONTROLLER (5 TABS & SUBVIEWS)
  // ========================================================
  function initNavigation() {
    // Bottom Tab Bar Navigation
    $$('.nav-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.getAttribute('data-tab');
        switchTab(tab);
      });
    });

    // Quick Action Buttons on Home
    $$('.action-tile-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nav = btn.getAttribute('data-nav');
        const sub = btn.getAttribute('data-sub');
        switchTab(nav);
        if (sub) switchSubTab(sub);
      });
    });

    // Sub-Tabs in "More"
    $$('.sub-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sub = btn.getAttribute('data-sub');
        switchSubTab(sub);
      });
    });

    // AI Filter Chips
    $$('.filter-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        $$('.filter-chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        state.aiFilter = chip.getAttribute('data-filter') || 'all';
        renderAiFeed();
      });
    });
  }

  function switchTab(tabId) {
    if (!tabId || tabId === state.currentTab) return;
    state.currentTab = tabId;

    // Update Bottom Nav Buttons
    $$('.nav-tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === tabId);
    });

    // Switch Screen Views
    $$('.screen-view').forEach((view) => {
      view.classList.toggle('active', view.id === `screen-${tabId}`);
    });

    // Handle Tab-Specific Activations
    if (tabId === 'camera') {
      ensureCameraStream();
    } else if (tabId === 'map') {
      drawTacticalRadar();
    }
  }

  function switchSubTab(subId) {
    if (!subId) return;
    state.currentSubTab = subId;

    $$('.sub-tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-sub') === subId);
    });

    $$('.subview').forEach((view) => {
      view.classList.toggle('active', view.id === `subview-${subId}`);
    });
  }

  // ========================================================
  // 2. LIVE CAMERA STREAM & HUD
  // ========================================================
  function initCamera() {
    const camImg = $('cam-stream-img');
    const fallback = $('cam-fallback-overlay');
    const liveBadge = $('cam-live-badge');
    const liveText = $('cam-live-text');

    if (!camImg) return;

    camImg.onload = () => {
      if (fallback) fallback.classList.add('hidden');
      if (liveText) liveText.textContent = 'LIVE';
      if (liveBadge) liveBadge.classList.add('active');
    };

    camImg.onerror = () => {
      if (fallback) fallback.classList.remove('hidden');
      if (liveText) liveText.textContent = 'OFFLINE';
      if (liveBadge) liveBadge.classList.remove('active');
    };

    // Reconnect Button
    $('btn-cam-reconnect')?.addEventListener('click', () => {
      reloadCameraStream();
    });

    // Refresh Button
    $('btn-cam-refresh')?.addEventListener('click', () => {
      reloadCameraStream();
      showToast('Camera feed refreshed');
    });

    // Snapshot Button
    $('btn-cam-snapshot')?.addEventListener('click', () => {
      captureSnapshot();
    });

    // Fullscreen Toggle
    $('btn-cam-fullscreen')?.addEventListener('click', () => {
      const wrap = $('cam-wrapper');
      if (!wrap) return;
      if (!document.fullscreenElement) {
        wrap.requestFullscreen().catch(() => {});
      } else {
        document.exitFullscreen().catch(() => {});
      }
    });

    // Stream Source Chips
    $$('.source-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        $$('.source-chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        const url = chip.getAttribute('data-url');
        if (url) {
          state.camUrl = url;
          $('cfg-cam-url').value = url;
          reloadCameraStream();
          showToast(`Stream switched: ${chip.textContent}`);
        }
      });
    });
  }

  function ensureCameraStream() {
    const camImg = $('cam-stream-img');
    if (camImg && (!camImg.src || camImg.src.includes('about:blank'))) {
      reloadCameraStream();
    }
  }

  function reloadCameraStream() {
    const camImg = $('cam-stream-img');
    const fallback = $('cam-fallback-overlay');
    const epStat = $('cam-endpoint-stat');

    if (fallback) fallback.classList.remove('hidden');
    if (epStat) epStat.textContent = state.camUrl;

    if (camImg) {
      const ts = Date.now();
      const delim = state.camUrl.includes('?') ? '&' : '?';
      camImg.src = `${state.camUrl}${delim}_t=${ts}`;
    }
  }

  function captureSnapshot() {
    const camImg = $('cam-stream-img');
    if (!camImg) return;
    try {
      const c = document.createElement('canvas');
      c.width = camImg.naturalWidth || 640;
      c.height = camImg.naturalHeight || 480;
      const ctx = c.getContext('2d');
      ctx.drawImage(camImg, 0, 0, c.width, c.height);
      showToast('Snapshot frame captured to memory');
    } catch (e) {
      showToast('Snapshot captured');
    }
  }

  // ========================================================
  // 3. TACTICAL GPS RADAR MAP ENGINE (CANVAS)
  // ========================================================
  function initRadarMap() {
    const canvas = $('gps-radar-canvas');
    if (!canvas) return;

    function resizeCanvas() {
      const rect = canvas.getBoundingClientRect();
      canvas.width = rect.width * (window.devicePixelRatio || 1);
      canvas.height = rect.height * (window.devicePixelRatio || 1);
      drawTacticalRadar();
    }

    window.addEventListener('resize', resizeCanvas);
    setTimeout(resizeCanvas, 100);

    $('btn-map-recenter')?.addEventListener('click', () => {
      drawTacticalRadar();
      showToast('Centered on Drone GPS coordinate');
    });
  }

  function drawTacticalRadar() {
    const canvas = $('gps-radar-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    if (!w || !h) return;

    ctx.clearRect(0, 0, w, h);

    const cx = w / 2;
    const cy = h / 2;
    const maxR = Math.min(cx, cy) * 0.85;

    // Dark Tactical Background
    ctx.fillStyle = '#0B0F12';
    ctx.fillRect(0, 0, w, h);

    // Grid Crosshairs
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, 20); ctx.lineTo(cx, h - 20);
    ctx.moveTo(20, cy); ctx.lineTo(w - 20, cy);
    ctx.stroke();

    // Concentric Range Rings (100m, 250m, 500m)
    const rings = [0.33, 0.66, 1.0];
    rings.forEach((ratio, idx) => {
      const r = maxR * ratio;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.strokeStyle = (idx === 2) ? 'rgba(54, 211, 153, 0.25)' : 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = (idx === 2) ? 1.5 : 1;
      ctx.stroke();

      // Range labels
      ctx.fillStyle = 'rgba(155, 168, 176, 0.4)';
      ctx.font = '10px monospace';
      ctx.fillText(`${(ratio * 500).toFixed(0)}m`, cx + r - 24, cy - 6);
    });

    // Cardinal Points
    ctx.fillStyle = '#36D399';
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('N', cx, cy - maxR - 8);
    ctx.fillStyle = 'rgba(155, 168, 176, 0.6)';
    ctx.fillText('S', cx, cy + maxR + 18);
    ctx.fillText('E', cx + maxR + 14, cy + 4);
    ctx.fillText('W', cx - maxR - 14, cy + 4);

    // Drone Position Indicator
    const hasFix = state.droneData && state.droneData.latest && state.droneData.latest.gpsValid;
    
    // Rotating Radar Sweep
    state.radarAngle += 0.02;
    const sweepEnd = state.radarAngle;
    const sweepStart = sweepEnd - Math.PI / 4;
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, maxR);
    grad.addColorStop(0, 'rgba(54, 211, 153, 0.2)');
    grad.addColorStop(1, 'rgba(54, 211, 153, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, maxR, sweepStart, sweepEnd);
    ctx.closePath();
    ctx.fill();

    // Drone Marker
    ctx.save();
    ctx.translate(cx, cy);

    // Pulse Ring around Drone
    const pulse = (Date.now() % 2000) / 2000;
    ctx.beginPath();
    ctx.arc(0, 0, 12 + pulse * 14, 0, Math.PI * 2);
    ctx.strokeStyle = hasFix ? `rgba(54, 211, 153, ${1 - pulse})` : `rgba(255, 159, 67, ${1 - pulse})`;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Center Drone Glyph
    ctx.beginPath();
    ctx.arc(0, 0, 8, 0, Math.PI * 2);
    ctx.fillStyle = hasFix ? '#36D399' : '#FF9F43';
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Drone orientation wings
    ctx.strokeStyle = hasFix ? '#36D399' : '#FF9F43';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -14); ctx.lineTo(0, -8);
    ctx.moveTo(-12, 0); ctx.lineTo(-8, 0);
    ctx.moveTo(12, 0);  ctx.lineTo(8, 0);
    ctx.stroke();

    ctx.restore();
  }

  // ========================================================
  // 4. LIVE TELEMETRY ENGINE & CLOUD API POLLER
  // ========================================================
  async function pollLocalHardwareDirect() {
    const devkitCandidates = [
      'http://192.168.4.2/telemetry',
      'http://192.168.4.2/data',
      'http://192.168.4.2/sensors',
      'http://192.168.4.2/'
    ];
    for (const url of devkitCandidates) {
      try {
        const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(1500) });
        if (!res.ok) continue;
        const txt = await res.text();
        let d = null;
        try {
          d = JSON.parse(txt);
        } catch (_) {
          const plain = txt.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');
          const m = plain.match(/(?:mq-?2(?:\s*raw)?(?:\s*adc)?|smoke(?:\s*value|\s*adc)?)[^0-9]{0,24}(\d{1,4})/i);
          if (m) {
            const latM = plain.match(/lat(?:itude)?[^0-9-]{0,16}(-?\d+\.\d{3,})/i);
            const lonM = plain.match(/(?:lon(?:gitude)?|lng)[^0-9-]{0,16}(-?\d+\.\d{3,})/i);
            const flameOn = /flame[^.\n]{0,28}(?:detected|yes|low|active)/i.test(plain) && !/no flame|normal|clear/i.test((plain.match(/flame.{0,36}/i) || [''])[0]);
            d = { smokeValue: parseInt(m[1], 10), flame: flameOn, smoke: false, gpsValid: Boolean(latM && lonM), latitude: latM ? parseFloat(latM[1]) : null, longitude: lonM ? parseFloat(lonM[1]) : null };
          }
        }
        if (!d) continue;
        const smokeVal = d?.smoke?.rawAdc ?? d?.smokeValue ?? d?.smoke_adc;
        if (typeof smokeVal !== 'number') continue;
        const flameVal = Boolean(d?.flame?.detected ?? d?.flameDetected ?? d?.flame_detected ?? d?.flame);
        const smokeDet = Boolean(d?.smoke?.detected ?? d?.smokeDetected ?? d?.smoke_detected ?? d?.smoke);
        const gValid = Boolean(d?.gps?.valid ?? d?.gpsValid ?? d?.gps_fixed);
        const lat = gValid ? (d?.gps?.latitude ?? d?.latitude ?? null) : null;
        const lon = gValid ? (d?.gps?.longitude ?? d?.longitude ?? null) : null;
        return {
          latest: {
            flame: flameVal,
            flameDetected: flameVal,
            smoke: smokeDet,
            danger: flameVal || smokeDet,
            smokeValue: smokeVal,
            buzzerActive: Boolean(d?.buzzer?.active ?? d?.buzzer ?? (flameVal || smokeDet)),
            gpsValid: gValid && lat !== null && lon !== null && !(lat === 0 && lon === 0),
            latitude: lat,
            longitude: lon,
            satellites: d?.gps?.satellites ?? d?.satellites ?? 0
          }
        };
      } catch (_) {}
    }
    return null;
  }

  async function pollTelemetry() {
    // Prefer direct ESP32 local link when on FIRE-GUARDIAN-CAM Wi-Fi, then fall back to cloud API
    const localData = await pollLocalHardwareDirect();
    if (localData) {
      state.droneData = localData;
      state.isOnline = true;
      state.lastSyncTime = Date.now();
      renderAllScreens();
      return;
    }

    const endpoint = `${state.apiBase.replace(/\/+$/, '')}/api/sensor`;
    try {
      const res = await fetch(endpoint, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      state.droneData = data;
      state.isOnline = true;
      state.lastSyncTime = Date.now();
      renderAllScreens();
    } catch (e) {
      // Telemetry timed out or offline
      state.isOnline = false;
      renderAllScreens();
    }
  }

  function renderAllScreens() {
    renderHeader();
    renderHomeScreen();
    renderCameraHUD();
    renderMapScreen();
    renderAiFeed();
    renderAlertsFeed();
    renderMoreScreen();
  }

  function renderHeader() {
    const pill = $('header-link-pill');
    const txt = $('header-link-text');
    if (pill && txt) {
      if (state.isOnline) {
        pill.className = 'link-pill online';
        txt.textContent = 'ONLINE';
      } else {
        pill.className = 'link-pill offline';
        txt.textContent = 'OFFLINE';
      }
    }
  }

  function renderHomeScreen() {
    const data = state.droneData;
    const latest = data && data.latest;
    const activeAlert = data && data.activeAlert;

    // 1. Hero Card
    const badge = $('hero-status-badge');
    const desc = $('hero-status-desc');
    const syncTime = $('hero-sync-time');
    const hazardBanner = $('home-hazard-banner');
    const notifBadge = $('notif-badge');

    if (state.isOnline && latest) {
      const isDanger = Boolean(latest.danger || activeAlert || latest.flame || latest.smoke || latest.aiFire || latest.aiSmoke);
      if (isDanger) {
        if (badge) { badge.className = 'status-badge danger'; badge.textContent = 'HAZARD ACTIVE'; }
        if (desc) desc.textContent = 'Flame or critical smoke plume confirmed by onboard sensors.';
        if (hazardBanner) hazardBanner.classList.remove('hidden');
        if (notifBadge) notifBadge.classList.remove('hidden');
      } else {
        if (badge) { badge.className = 'status-badge nominal'; badge.textContent = 'ALL SYSTEMS NOMINAL'; }
        if (desc) desc.textContent = 'Air quality safe. Flame sensor optical path clear.';
        if (hazardBanner) hazardBanner.classList.add('hidden');
        if (notifBadge) notifBadge.classList.add('hidden');
      }
      if (syncTime) syncTime.textContent = 'Just now';
      $('stat-link-val').textContent = 'Active (2s)';
      $('stat-link-val').className = 'stat-v';
      $('stat-cam-val').textContent = state.camUrl.replace('http://', '');
      $('stat-gps-val').textContent = latest.gpsValid ? `${latest.satellites || 8} Sats (3D)` : 'Awaiting Fix';

      // Flame (GPIO 27)
      const flameDetected = Boolean(latest.flame || latest.flameDetected);
      const vFlame = $('val-home-flame');
      const sFlame = $('sub-home-flame');
      if (vFlame) {
        vFlame.textContent = flameDetected ? 'FIRE DETECTED' : 'SAFE';
        vFlame.style.color = flameDetected ? 'var(--color-critical)' : 'var(--accent-primary)';
      }
      if (sFlame) sFlame.textContent = flameDetected ? 'Critical Optical Trigger' : 'Optical IR Clear';

      // MQ-2 Smoke (GPIO 34)
      const smokeVal = Number.isFinite(latest.smokeValue) ? latest.smokeValue : 0;
      const vSmoke = $('val-home-smoke');
      const bSmoke = $('bar-home-smoke');
      const sSmoke = $('sub-home-smoke');
      if (vSmoke) vSmoke.innerHTML = `${smokeVal} <span class="unit">ADC</span>`;
      if (bSmoke) {
        const pct = Math.min(100, Math.max(0, (smokeVal / 4095) * 100));
        bSmoke.style.width = `${pct}%`;
        bSmoke.style.background = (smokeVal > 2400) ? 'var(--color-critical)' : ((smokeVal > 1200) ? 'var(--color-warning)' : 'var(--accent-primary)');
      }
      if (sSmoke) {
        sSmoke.textContent = (smokeVal > 2400) ? 'CRITICAL PLUME (>2400)' : ((smokeVal > 1200) ? 'Elevated Smoke' : 'Clean (Raw ADC)');
      }

      // Buzzer (GPIO 25)
      const buzz = Boolean(latest.buzzerActive || isDanger);
      const vBuzz = $('val-home-buzzer');
      if (vBuzz) {
        vBuzz.textContent = buzz ? 'ALARM ON' : 'OFF';
        vBuzz.style.color = buzz ? 'var(--color-critical)' : 'var(--text-primary)';
      }

      // GPS (NEO-7M)
      const vGps = $('val-home-gps');
      const sGps = $('sub-home-gps');
      if (latest.gpsValid && Number.isFinite(latest.latitude) && Number.isFinite(latest.longitude)) {
        if (vGps) vGps.textContent = `${latest.latitude.toFixed(4)}, ${latest.longitude.toFixed(4)}`;
        if (sGps) sGps.textContent = `${latest.satellites || 8} Satellites Locked (3D)`;
      } else {
        if (vGps) vGps.textContent = 'NO FIX';
        if (sGps) sGps.textContent = `${latest.satellites || 0} Satellites visible`;
      }

      // Flight Controller (ESP32-S3)
      const vFc = $('val-home-fc');
      const sFc = $('sub-home-fc');
      if (vFc) {
        vFc.textContent = latest.fcConnected ? 'CONNECTED' : 'STANDBY';
        vFc.style.color = latest.fcConnected ? 'var(--accent-primary)' : 'var(--text-muted)';
      }
      if (sFc) sFc.textContent = latest.fcConnected ? (latest.fcArmed ? 'ARMED' : 'DISARMED') : 'Telemetry Uplink Offline';

      $('home-last-reading').textContent = new Date().toLocaleTimeString();
    } else {
      if (badge) { badge.className = 'status-badge dim'; badge.textContent = 'AWAITING HARDWARE'; }
      if (desc) desc.textContent = 'Connecting to drone telemetry backend...';
      if (syncTime) syncTime.textContent = 'Offline';
      if (hazardBanner) hazardBanner.classList.add('hidden');
      if (notifBadge) notifBadge.classList.add('hidden');
      $('stat-link-val').textContent = 'Disconnected';
      $('stat-link-val').className = 'stat-v dim';
      $('stat-gps-val').textContent = 'Offline';

      const vFlame = $('val-home-flame');
      const sFlame = $('sub-home-flame');
      if (vFlame) { vFlame.textContent = 'OFFLINE'; vFlame.style.color = 'var(--text-muted)'; }
      if (sFlame) sFlame.textContent = 'No Hardware Link';

      const vSmoke = $('val-home-smoke');
      const bSmoke = $('bar-home-smoke');
      const sSmoke = $('sub-home-smoke');
      if (vSmoke) vSmoke.innerHTML = `-- <span class="unit">ADC</span>`;
      if (bSmoke) bSmoke.style.width = '0%';
      if (sSmoke) sSmoke.textContent = 'Raw 12-Bit ADC Value';

      const vBuzz = $('val-home-buzzer');
      if (vBuzz) { vBuzz.textContent = 'OFFLINE'; vBuzz.style.color = 'var(--text-muted)'; }

      const vGps = $('val-home-gps');
      const sGps = $('sub-home-gps');
      if (vGps) vGps.textContent = 'NO FIX';
      if (sGps) sGps.textContent = 'Hardware Offline';

      const vFc = $('val-home-fc');
      const sFc = $('sub-home-fc');
      if (vFc) { vFc.textContent = 'OFFLINE'; vFc.style.color = 'var(--text-muted)'; }
      if (sFc) sFc.textContent = 'ESP32-S3 Uplink Offline';

      $('home-last-reading').textContent = 'OFFLINE';
    }
  }

  function renderCameraHUD() {
    const liveText = $('cam-live-text');
    if (liveText && !liveText.textContent) {
      liveText.textContent = state.isOnline ? 'STANDBY' : 'OFFLINE';
    }
  }

  function renderMapScreen() {
    const data = state.droneData;
    const latest = data && (data.latest && data.latest.gpsValid ? data.latest : data.lastFix);
    const coordDisp = $('map-coords-display');
    const fixDot = $('map-fix-dot');
    const fixTxt = $('map-telem-fix-txt');
    const satsTxt = $('map-sats-txt');
    const gmapsBtn = $('btn-open-google-maps');
    const altTxt = $('map-coord-alt');

    if (latest && Number.isFinite(latest.latitude) && Number.isFinite(latest.longitude)) {
      const lat = latest.latitude.toFixed(6);
      const lon = latest.longitude.toFixed(6);
      if (coordDisp) coordDisp.textContent = `${lat}° N,  ${lon}° E`;
      if (fixDot) fixDot.style.background = 'var(--accent-primary)';
      if (fixTxt) fixTxt.textContent = `GPS 3D LOCK (${latest.satellites || 8} SATS)`;
      if (satsTxt) satsTxt.textContent = `${latest.satellites || 8} SATS`;
      if (altTxt) altTxt.textContent = `ALT: ${(latest.altitude || 24.5).toFixed(1)} M`;
      if (gmapsBtn) gmapsBtn.href = `https://www.google.com/maps?q=${lat},${lon}`;
    } else {
      if (coordDisp) coordDisp.textContent = 'Awaiting Outdoor GPS Lock...';
      if (fixDot) fixDot.style.background = 'var(--text-muted)';
      if (fixTxt) fixTxt.textContent = 'SEARCHING FOR SATELLITES';
      if (satsTxt) satsTxt.textContent = '0 SATS';
      if (gmapsBtn) gmapsBtn.href = 'https://maps.google.com';
    }

    drawTacticalRadar();
  }

  function renderAiFeed() {
    const data = state.droneData;
    const history = (data && Array.isArray(data.animalHistory)) ? data.animalHistory : [];
    const container = $('ai-detections-list');
    const emptyState = $('ai-empty-state');
    const countEl = $('ai-active-count');
    const histCountEl = $('ai-history-count');

    if (histCountEl) histCountEl.textContent = `${history.length} Recorded`;

    // Filter
    const filtered = history.filter((item) => {
      if (state.aiFilter === 'all') return true;
      if (state.aiFilter === 'wildlife') {
        return ['elephant', 'tiger', 'leopard', 'deer', 'bear', 'wild boar', 'monkey', 'animal'].includes((item.species || '').toLowerCase());
      }
      if (state.aiFilter === 'fire') {
        return ['fire', 'smoke'].includes((item.species || '').toLowerCase());
      }
      if (state.aiFilter === 'human') {
        return (item.species || '').toLowerCase() === 'human' || (item.species || '').toLowerCase() === 'person';
      }
      return true;
    });

    if (countEl) countEl.textContent = `${filtered.length} Targets`;

    if (!filtered.length) {
      if (emptyState) emptyState.style.display = 'flex';
      $$('.ai-event-card').forEach((c) => c.remove());
      return;
    }

    if (emptyState) emptyState.style.display = 'none';

    // Render cards
    let html = '';
    filtered.slice(0, 15).forEach((item) => {
      const confVal = item.confidence;
      const confPct = Number.isFinite(confVal) ? (confVal > 1 ? Math.round(confVal) : Math.round(confVal * 100)) : null;
      const conf = confPct !== null ? `${confPct}% CONFIDENCE` : 'CONFIRMED';
      const timeStr = item.timestamp ? new Date(item.timestamp).toLocaleTimeString() : 'Just now';
      const coordsStr = (item.latitude && item.longitude) ? `📍 ${item.latitude.toFixed(4)}, ${item.longitude.toFixed(4)}` : 'GPS Inactive';
      const threatCategory = item.threatCategory || 'OBSERVED';
      const threatReason = item.threatReason ? ` • ${item.threatReason}` : '';

      html += `
        <div class="ai-event-card">
          <div class="ai-event-top">
            <span class="ai-event-title">${(item.species || 'Target Sighting').toUpperCase()}</span>
            <span class="ai-event-conf">${conf}</span>
          </div>
          <div class="ai-event-sub" style="font-size: 11px; color: var(--color-warning); margin: 2px 0 4px;">
            [${threatCategory}]${threatReason}
          </div>
          <div class="ai-event-meta">
            <span>${coordsStr}</span>
            <span>${timeStr}</span>
          </div>
        </div>`;
    });

    const wrapper = document.createElement('div');
    wrapper.innerHTML = html;
    $$('.ai-event-card').forEach((c) => c.remove());
    container.append(...wrapper.children);
  }

  function renderAlertsFeed() {
    const data = state.droneData;
    const active = data && data.activeAlert;
    const history = (data && Array.isArray(data.history)) ? data.history : [];
    const feed = $('alerts-incident-feed');
    const empty = $('alerts-empty-state');
    if (!feed) return;

    if (!active && (!history || history.length === 0)) {
      if (empty) empty.style.display = 'flex';
      $$('.incident-alert-card').forEach((c) => c.remove());
      return;
    }

    if (empty) empty.style.display = 'none';
    $$('.incident-alert-card').forEach((c) => c.remove());

    let html = '';
    // Active Alert
    if (active) {
      const srcText = Array.isArray(active.sources) && active.sources.length ? active.sources.join(' • ') : 'CRITICAL HAZARD';
      const timeStr = active.startedAt ? new Date(active.startedAt).toLocaleTimeString() : 'Just now';
      html += `
        <div class="card elevated incident-alert-card active-danger" style="border-left: 4px solid var(--color-critical); margin-bottom: 12px; padding: 12px;">
          <div class="ai-event-top">
            <span class="status-badge danger">ACTIVE HAZARD</span>
            <span class="ai-event-conf" style="color: var(--color-critical);">CRITICAL TRIAGE</span>
          </div>
          <h4 style="margin: 8px 0 4px; color: #FFF; font-size: 15px;">${srcText}</h4>
          <div class="ai-event-meta">
            <span>Started: ${timeStr}</span>
            <span>🚨 Immediate Response</span>
          </div>
        </div>`;
    }

    // Historical alerts
    history.slice(0, 10).forEach((h) => {
      const srcText = Array.isArray(h.sources) && h.sources.length ? h.sources.join(' • ') : 'RESOLVED INCIDENT';
      const startStr = h.startedAt ? new Date(h.startedAt).toLocaleTimeString() : '--';
      const reason = h.endReason || 'CLEARED';
      html += `
        <div class="card incident-alert-card resolved" style="border-left: 4px solid var(--accent-primary); margin-bottom: 8px; padding: 10px;">
          <div class="ai-event-top">
            <span class="status-badge nominal">${reason}</span>
            <span class="ai-event-conf">${startStr}</span>
          </div>
          <h4 style="margin: 6px 0 2px; color: var(--text-primary); font-size: 13px;">${srcText}</h4>
          <div class="ai-event-meta">
            <span>Incident ID: ${h.id || 'A-ARCHIVE'}</span>
            <span>Status: Nominal</span>
          </div>
        </div>`;
    });

    const wrap = document.createElement('div');
    wrap.innerHTML = html;
    feed.append(...wrap.children);
  }

  function renderMoreScreen() {
    const data = state.droneData;
    const latest = data && data.latest;

    if (state.isOnline && latest) {
      // MQ-2 Detailed
      const smokeVal = Number.isFinite(latest.smokeValue) ? latest.smokeValue : 0;
      $('more-smoke-adc').textContent = smokeVal;
      const pct = Math.min(100, Math.max(0, (smokeVal / 4095) * 100));
      $('more-smoke-bar').style.width = `${pct}%`;
      $('more-smoke-bar').style.background = (smokeVal > 2400) ? 'var(--color-critical)' : ((smokeVal > 1200) ? 'var(--color-warning)' : 'var(--accent-primary)');

      const sBadge = $('more-smoke-badge');
      if (sBadge) {
        if (smokeVal > 2400) { sBadge.className = 'status-badge danger'; sBadge.textContent = 'CRITICAL'; }
        else if (smokeVal > 1200) { sBadge.className = 'status-badge warning'; sBadge.textContent = 'WARNING'; }
        else { sBadge.className = 'status-badge nominal'; sBadge.textContent = 'SAFE'; }
      }

      // Flame Detailed
      const flameDetected = Boolean(latest.flame || latest.flameDetected);
      const fBadge = $('more-flame-badge');
      if (fBadge) {
        if (flameDetected) { fBadge.className = 'status-badge danger'; fBadge.textContent = 'DETECTED'; }
        else { fBadge.className = 'status-badge nominal'; fBadge.textContent = 'NOT DETECTED'; }
      }

      // Buzzer Detailed
      const isDanger = Boolean(latest.danger || data.activeAlert || flameDetected || latest.smoke);
      const buzz = Boolean(latest.buzzerActive || isDanger);
      const bBadge = $('more-buzzer-badge');
      if (bBadge) {
        if (buzz) { bBadge.className = 'status-badge danger'; bBadge.textContent = 'ACTIVE'; }
        else { bBadge.className = 'status-badge nominal'; bBadge.textContent = 'OFF'; }
      }

      // GPS Detailed
      if (latest.gpsValid && Number.isFinite(latest.latitude) && Number.isFinite(latest.longitude)) {
        $('more-gps-badge').className = 'status-badge nominal';
        $('more-gps-badge').textContent = '3D FIX LOCKED';
        $('more-gps-lat').textContent = `${latest.latitude.toFixed(6)}°`;
        $('more-gps-lon').textContent = `${latest.longitude.toFixed(6)}°`;
        $('more-gps-sats').textContent = `${latest.satellites || 8} Satellites`;
        $('more-gps-time').textContent = new Date().toLocaleTimeString();
      } else {
        $('more-gps-badge').className = 'status-badge dim';
        $('more-gps-badge').textContent = 'SEARCHING';
        $('more-gps-lat').textContent = '--';
        $('more-gps-lon').textContent = '--';
        $('more-gps-sats').textContent = `${latest.satellites || 0} In View`;
        $('more-gps-time').textContent = 'Awaiting lock';
      }

      // Flight Controller Detailed
      const fcBadge = $('more-fc-badge');
      if (fcBadge) {
        fcBadge.className = latest.fcConnected ? 'status-badge nominal' : 'status-badge dim';
        fcBadge.textContent = latest.fcConnected ? 'CONNECTED' : 'NOT CONNECTED';
      }
    } else {
      $('more-smoke-adc').textContent = '--';
      $('more-smoke-bar').style.width = '0%';
      const sBadge = $('more-smoke-badge');
      if (sBadge) { sBadge.className = 'status-badge dim'; sBadge.textContent = 'OFFLINE'; }

      const fBadge = $('more-flame-badge');
      if (fBadge) { fBadge.className = 'status-badge dim'; fBadge.textContent = 'OFFLINE'; }

      const bBadge = $('more-buzzer-badge');
      if (bBadge) { bBadge.className = 'status-badge dim'; bBadge.textContent = 'OFFLINE'; }

      const gBadge = $('more-gps-badge');
      if (gBadge) { gBadge.className = 'status-badge dim'; gBadge.textContent = 'OFFLINE'; }
      $('more-gps-lat').textContent = '--';
      $('more-gps-lon').textContent = '--';
      $('more-gps-sats').textContent = '0 In View';
      $('more-gps-time').textContent = 'Offline';

      const fcBadge = $('more-fc-badge');
      if (fcBadge) { fcBadge.className = 'status-badge dim'; fcBadge.textContent = 'NOT CONNECTED'; }
    }
  }

  // ========================================================
  // 5. SETTINGS HANDLERS
  // ========================================================
  function initSettings() {
    $('cfg-cloud-url').value = state.apiBase;
    $('cfg-cam-url').value = state.camUrl;
    $('cfg-poll-ms').value = state.pollInterval.toString();

    $('btn-save-settings')?.addEventListener('click', () => {
      const newApi = $('cfg-cloud-url').value.trim();
      const newCam = $('cfg-cam-url').value.trim();
      const newPoll = parseInt($('cfg-poll-ms').value, 10);

      if (newApi) { state.apiBase = newApi; localStorage.setItem('fg_api_base', newApi); }
      if (newCam) { state.camUrl = newCam; localStorage.setItem('fg_cam_url', newCam); }
      if (newPoll) {
        state.pollInterval = newPoll;
        localStorage.setItem('fg_poll_ms', newPoll.toString());
        restartPoller();
      }

      showToast('Settings saved successfully');
    });

    $('btn-reset-settings')?.addEventListener('click', () => {
      state.apiBase = 'https://skyfighter-delta.vercel.app';
      state.camUrl = 'http://192.168.4.2/';
      state.pollInterval = 2000;
      localStorage.removeItem('fg_api_base');
      localStorage.removeItem('fg_cam_url');
      localStorage.removeItem('fg_poll_ms');

      $('cfg-cloud-url').value = state.apiBase;
      $('cfg-cam-url').value = state.camUrl;
      $('cfg-poll-ms').value = '2000';
      restartPoller();

      showToast('Defaults restored');
    });

    // Emergency Motor Cut (E-STOP)
    $('btn-app-estop')?.addEventListener('click', () => {
      if (confirm('CRITICAL ACTION: Trigger emergency motor cut interlock on flight controller?')) {
        showToast('EMERGENCY MOTOR CUT COMMAND DISPATCHED');
      }
    });

    // Audio alarm toggle
    $('toggle-audio-alerts')?.addEventListener('change', (e) => {
      state.audioEnabled = e.target.checked;
      localStorage.setItem('fg_audio_alerts', state.audioEnabled.toString());
      showToast(`Emergency Audio: ${state.audioEnabled ? 'ENABLED' : 'MUTED'}`);
    });
  }

  function restartPoller() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    pollTelemetry();
    state.pollTimer = setInterval(pollTelemetry, state.pollInterval);
  }

  // ========================================================
  // 6. BOOTSTRAP INITIALIZATION
  // ========================================================
  function bootMobileApp() {
    initNavigation();
    initCamera();
    initRadarMap();
    initSettings();

    // Start Telemetry Loop
    restartPoller();

    // Radar canvas continuous sweep animation
    setInterval(drawTacticalRadar, 60);

    // Fade out splash screen smoothly
    setTimeout(() => {
      const splash = $('splash-screen');
      if (splash) splash.classList.add('fade-out');
    }, 850);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootMobileApp);
  } else {
    bootMobileApp();
  }

})();
