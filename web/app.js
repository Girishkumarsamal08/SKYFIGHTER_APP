/**
 * SKYFIGHTER — Cross-Platform UAV Ground Control Station Engine (v1.1)
 * Supports Web PWA, Mobile Browsers (iOS Safari / Android Chrome), and Desktop Wrappers.
 */

import {
  PROTOCOL_VERSION,
  parseIncomingPacket,
  sanitizeManualInput,
  RateLimiter,
  SequenceValidator,
  ControlLeaseManager,
  evaluateCompositeHazard
} from './protocol.js';
import { SKYFIGHTER_TEAM_MEMBERS } from './team-data.js';

// ========================================================
// APPLICATION STATE
// ========================================================
const state = {
  activeScreen: 'dashboard',
  isSimulation: false, // Default FALSE: wait until real drone connects via Wi-Fi
  isConnected: false,  // Default FALSE: wait for live telemetry packets
  isArmed: false,
  isAudioMuted: false,
  telemetryAgeMs: 0,
  lastTelemetryTimestamp: 0,
  commandSequence: 1,
  clientId: 'SKYFIGHTER-GCS-01',
  activeScenario: 'clear_forest',
  showAiBoxes: true,
  aiConfidenceThreshold: 0.65,
  thermalPalette: 'ironbow',
  thermalMaxTriggerC: 85,
  
  // Camera & Edge AI Vision State
  cameraActive: false,
  cameraSource: 'webcam', // 'webcam', 'python_gcs', 'simulation'
  cameraStream: null,
  waterPumpSprayActive: false,
  waterPumpCountdown: 0.0,
  waterPumpCooldown: 0.0,
  targetFireLocked: false,
  
  // Pilot Flight Sticks (Mode 2 Standard)
  sticks: {
    roll: 0.0,
    pitch: 0.0,
    yaw: 0.0,
    throttle: 0.0
  },
  trims: {
    roll: 0.0,
    pitch: 0.0,
    yaw: 0.0
  },
  throttleSpringCenter: false,
  flightMode: 'STABILIZE',
  heading_deg: 180,
  altitude_m: 0.0,
  verticalSpeed_ms: 0.0,
  groundSpeed_kmh: 0.0,
  battery: {
    voltage_v: null,
    percentage: null,
    current_a: null,
    cells: null
  },
  pressure_hpa: null,
  rssi_dbm: null,
  gamepadIndex: null,
  lastValidGpsFix: null,
  gpsTrail: [],
  trailClearedAtMs: 0,
  lastBridgeStatus: null,
  wasDevkitOnline: false,
  cameraOnline: false,
  devkitOnline: false,
  
  // Telemetry Snapshot (Standby: no fake observations)
  telemetry: {
    version: 1,
    type: 'telemetry',
    sequence: 0,
    timestamp_ms: 0,
    connection: 'waiting',
    flight: {
      mode: 'disarmed',
      armed: false,
      capabilities: {
        manual_control: false,
        autonomous_navigation: false,
        return_to_home: false,
        thermal_camera: true,
        rgb_camera: true,
        buzzer: true,
        simulation_mode: false
      }
    },
    sensors: {
      temperature_c: null,
      humidity_pct: null,
      mq2_adc: null,
      mq2_warming_up: false,
      smoke_threshold: null,
      smoke_detected: false,
      flame_detected: null,
      buzzer_active: false,
      mpu_connected: false,
      mpu_temperature_c: null,
      esp32_connected: false,
      wifi_mode: null,
      ip_address: null,
      last_update_ts: null
    },
    smokeWarnThreshold: 1200,
    smokeCritThreshold: 2400,
    browserAudioAlertsEnabled: true,
    activeAlerts: [],
    thermalViewMode: 'dual',
    thermalPalette: 'ironbow',
    thermalGain: 1.0,
    thermalHotspotThreshold: 0.70,
    cameraStreamUrl: 'http://192.168.4.1/stream',
    gps: {
      valid: false,
      latitude: null,
      longitude: null,
      satellites: 0,
      hdop: null,
      altitude_m: null,
      speed_kmh: null,
      age_ms: null,
      receiving: false
    },
    battery: {
      voltage_v: null, // Unwired in physical hardware
      percentage: null
    },
    alerts: [],
    ai_detections: []
  },
  
  // Incident queue: empty on startup (no fake fires)
  incidents: [],
  
  // Event history log
  eventLog: []
};

// Global managers
const rateLimiter = new RateLimiter(20);
const sequenceValidator = new SequenceValidator();
const leaseManager = new ControlLeaseManager(5000);
leaseManager.claimLease(state.clientId);

// Web Audio API context fallback
let audioCtx = null;
let webSocket = null;
let reconnectTimer = null;

// ========================================================
// INITIALIZATION
// ========================================================
function bootApp() {
  try {
    initServiceWorker();
  } catch (e) {
    console.warn('[PWA] Service worker init error:', e);
  }
  try {
    initNavigation();
  } catch (e) {
    console.error('[GCS] Navigation init error:', e);
  }
  try {
    initTelemetryLoop();
  } catch (e) {
    console.error('[GCS] Telemetry loop init error:', e);
  }
  try {
    initSimulatedCanvases();
  } catch (e) {
    console.error('[GCS] Canvases init error:', e);
  }
  try {
    initFlightControls();
    updateStickReadouts();
    updateRcChannelsHud();
    updateMotorMixing();
    updateProCockpitHUD();
  } catch (e) {
    console.error('[GCS] Flight controls init error:', e);
  }
  try {
    initAudio();
  } catch (e) {
    console.error('[GCS] Audio init error:', e);
  }
  try {
    initSettings();
  } catch (e) {
    console.error('[GCS] Settings init error:', e);
  }
  try {
    initSerialConnection();
  } catch (e) {
    console.error('[GCS] Serial init error:', e);
  }
  try {
    initBackendServiceLink();
  } catch (e) {
    console.error('[GCS] Backend link error:', e);
  }
  try {
    initAutoConnect();
  } catch (e) {
    console.error('[GCS] Auto-connect error:', e);
  }
  try {
    initAboutTeam();
  } catch (e) {
    console.error('[GCS] About Team init error:', e);
  }
  try {
    renderTelemetryUI();
  } catch (e) {
    console.error('[GCS] Render UI error:', e);
  }
  logEvent('SYSTEM', 'SKYFIGHTER GCS v1.1 initialized. Standby mode active — waiting for drone connection.');

  // Dismiss mobile splash screen smoothly
  setTimeout(() => {
    const splash = document.getElementById('skyfighter-splash');
    if (splash) {
      const st = document.getElementById('splash-status-text');
      if (st) st.textContent = 'SYSTEM READY';
      setTimeout(() => splash.classList.add('fade-out'), 300);
    }
  }, 900);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootApp);
} else {
  // If script executes after DOMContentLoaded has already fired
  bootApp();
}

// Register Progressive Web App Service Worker
function initServiceWorker() {
  if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      reg.update().catch(() => {});
      console.log('[PWA] Service Worker registered successfully:', reg.scope);
    }).catch((err) => {
      console.warn('[PWA] Service Worker registration skipped or failed:', err);
    });
  }
}

// ========================================================
// NAVIGATION MANAGEMENT (11 SCREENS)
// ========================================================
function initNavigation() {
  const sidebarItems = document.querySelectorAll('.nav-item');
  const tabBtns = document.querySelectorAll('.tab-btn');

  function switchScreen(screenId) {
    if (!screenId) return;
    state.activeScreen = screenId;

    // Update screen views
    document.querySelectorAll('.screen-view').forEach(view => {
      view.classList.toggle('active', view.id === `screen-${screenId}`);
    });

    // Update sidebar
    document.querySelectorAll('.nav-item').forEach(item => {
      item.classList.toggle('active', item.dataset.screen === screenId);
    });

    // Update mobile tabs
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.screen === screenId);
    });

    if (screenId === 'map' && typeof window.skyRefreshMapView === 'function') {
      setTimeout(() => window.skyRefreshMapView(), 80);
    }

    logEvent('SYSTEM', `Switched view to ${screenId.toUpperCase()}`);
  }

  // Direct element binding
  sidebarItems.forEach(item => {
    item.addEventListener('click', (e) => {
      e.stopPropagation();
      switchScreen(item.dataset.screen);
    });
  });

  tabBtns.forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      switchScreen(btn.dataset.screen);
    });
  });

  // Delegated binding on the nav menus in case elements are clicked on child spans or icons
  const navMenu = document.querySelector('.nav-menu');
  if (navMenu) {
    navMenu.addEventListener('click', (e) => {
      const item = e.target.closest('.nav-item');
      if (item && item.dataset.screen) {
        switchScreen(item.dataset.screen);
      }
    });
  }

  const mobileTabBar = document.querySelector('.mobile-tab-bar');
  if (mobileTabBar) {
    mobileTabBar.addEventListener('click', (e) => {
      const btn = e.target.closest('.tab-btn');
      if (btn && btn.dataset.screen) {
        switchScreen(btn.dataset.screen);
      }
    });
  }

  // Header and Dashboard quick actions
  const btnDashViewAll = document.getElementById('btn-dash-view-all');
  if (btnDashViewAll) {
    btnDashViewAll.addEventListener('click', () => switchScreen('alerts'));
  }

  // Quick triage button in hazard banner -> Connection screen
  const btnQuickTriage = document.getElementById('btn-quick-triage');
  if (btnQuickTriage) {
    btnQuickTriage.addEventListener('click', () => switchScreen('connection'));
  }

  // Header Demo / Simulation Toggle Button
  const btnSimToggle = document.getElementById('btn-sim-toggle');
  if (btnSimToggle) {
    btnSimToggle.addEventListener('click', () => {
      state.isSimulation = !state.isSimulation;
      const selMode = document.getElementById('conn-mode-select');
      if (selMode) {
        selMode.value = state.isSimulation ? 'simulation' : 'websocket';
      }
      if (state.isSimulation) {
        logEvent('SYSTEM', 'Demo Simulation Mode manually ENABLED by pilot.');
      } else {
        logEvent('SYSTEM', 'Demo Simulation Mode DISABLED. Awaiting live drone Wi-Fi telemetry.');
        if (!state.isConnected) {
          state.telemetry.sensors = {
            temperature_c: null,
            humidity_pct: null,
            mq2_adc: null,
            flame_detected: null,
            mpu_connected: false,
            mpu_temperature_c: null
          };
          state.telemetry.gps = {
            valid: false,
            latitude: null,
            longitude: null,
            satellites: 0,
            altitude_m: null
          };
        }
      }
      renderTelemetryUI();
    });
  }
}

// ========================================================
// TELEMETRY & SIMULATION ENGINE
// ========================================================
function initTelemetryLoop() {
  // Update at 2 Hz (500 ms) matching hardware telemetry rate
  setInterval(() => {
    if (state.isSimulation) {
      updateSimulatedTelemetry();
    }
    renderTelemetryUI();
  }, 500);
}

function updateSimulatedTelemetry() {
  const now = Date.now();
  state.lastTelemetryTimestamp = now;

  // Add subtle sensor jitter
  const tJitter = (Math.random() - 0.5) * 0.4;
  const hJitter = (Math.random() - 0.5) * 0.6;
  const mJitter = Math.floor((Math.random() - 0.5) * 12);

  let temp = 28.4 + tJitter;
  let humidity = 46.5 + hJitter;
  let mq2 = 412 + mJitter;
  let flame = false;

  // Apply scenario overrides
  if (state.activeScenario === 'fire_smoke') {
    temp = 62.4 + (Math.random() * 8.0);
    humidity = 24.0 + (Math.random() * 4.0);
    mq2 = 1450 + Math.floor(Math.random() * 300);
    flame = true; // Optical trigger
  } else if (state.activeScenario === 'smoke_plume') {
    temp = 34.2 + (Math.random() * 3.0);
    mq2 = 1120 + Math.floor(Math.random() * 200);
    flame = false;
  } else if (state.activeScenario === 'high_heat') {
    temp = 54.0 + (Math.random() * 4.0);
    mq2 = 480 + mJitter;
    flame = false;
  }

  // Heading, Altitude, Speed & Battery Dynamics
  state.heading_deg = Math.round((state.heading_deg + (state.sticks.yaw + state.trims.yaw) * 4 + 360) % 360);

  if (state.isArmed) {
    const vspd = (state.sticks.throttle - 0.4) * 3.0;
    state.verticalSpeed_ms = parseFloat(vspd.toFixed(1));
    state.altitude_m = Math.max(0, parseFloat((state.altitude_m + vspd * 0.5).toFixed(1)));
    const stickMag = Math.sqrt(state.sticks.pitch ** 2 + state.sticks.roll ** 2);
    state.groundSpeed_kmh = parseFloat((stickMag * 42.0).toFixed(1));
    state.battery.percentage = Math.max(8, parseFloat((state.battery.percentage - (0.01 + state.sticks.throttle * 0.03)).toFixed(1)));
    state.battery.current_a = parseFloat((1.5 + state.sticks.throttle * 22.0).toFixed(1));
  } else {
    state.verticalSpeed_ms = 0.0;
    state.altitude_m = 0.0;
    state.groundSpeed_kmh = 0.0;
    state.battery.current_a = 0.6;
  }

  state.battery.voltage_v = parseFloat((13.6 + (state.battery.percentage / 100) * 3.2).toFixed(2));
  const cV = parseFloat((state.battery.voltage_v / 4).toFixed(2));
  state.battery.cells = [cV.toFixed(2), (cV - 0.01).toFixed(2), (cV + 0.01).toFixed(2), cV.toFixed(2)];
  state.pressure_hpa = parseFloat((1013.25 - (state.altitude_m * 0.12)).toFixed(2));
  state.rssi_dbm = -52 + Math.floor((Math.random() - 0.5) * 4);

  // GPS Slow Drift Simulation
  let lat = state.telemetry.gps.latitude || 37.774929;
  let lon = state.telemetry.gps.longitude || -122.419416;
  if (state.isArmed) {
    lat += (state.sticks.pitch * 0.00002) + (Math.random() - 0.5) * 0.00001;
    lon += (state.sticks.roll * 0.00002) + (Math.random() - 0.5) * 0.00001;
  }

  state.telemetry = {
    version: 1,
    type: 'telemetry',
    sequence: ++state.commandSequence,
    timestamp_ms: now,
    connection: state.isSimulation ? 'simulated' : (state.isConnected ? 'connected' : 'disconnected'),
    flight: {
      mode: state.flightMode,
      armed: state.isArmed,
      capabilities: {
        manual_control: true,
        autonomous_navigation: true,
        return_to_home: true,
        thermal_camera: true,
        rgb_camera: true,
        buzzer: true,
        simulation_mode: state.isSimulation
      }
    },
    sensors: {
      temperature_c: parseFloat(temp.toFixed(1)),
      humidity_pct: parseFloat(humidity.toFixed(1)),
      mq2_adc: mq2,
      flame_detected: flame,
      mpu_connected: true,
      mpu_temperature_c: 31.4 + tJitter
    },
    gps: {
      valid: true,
      latitude: parseFloat(lat.toFixed(6)),
      longitude: parseFloat(lon.toFixed(6)),
      satellites: 14,
      altitude_m: state.altitude_m
    },
    battery: {
      voltage_v: state.battery.voltage_v,
      percentage: state.battery.percentage,
      current_a: state.battery.current_a,
      cells: state.battery.cells
    },
    alerts: [],
    ai_detections: []
  };

  // Evaluate hazard
  const hazard = evaluateCompositeHazard(state.telemetry.sensors, state.isConnected, false);
  if (hazard.state !== 'NORMAL' && flame) {
    maybeRecordIncident(hazard, lat, lon, temp);
  }
}

function maybeRecordIncident(hazard, lat, lon, temp) {
  // Only record incidents if connected to live drone or simulation is manually enabled
  if (!state.isConnected && !state.isSimulation) return;
  const lastInc = state.incidents[0];
  const now = Date.now();
  if (!lastInc || (now - lastInc.timestamp_ms) > 15000) {
    const newInc = {
      id: `INC-${Math.floor(100 + Math.random() * 900)}`,
      timestamp_ms: now,
      timeStr: new Date(now).toLocaleTimeString(),
      severity: hazard.severity,
      source: 'Multi-Sensor (Flame + MQ-2)',
      type: 'Confirmed Forest Fire Hotspot',
      coords: `${lat.toFixed(6)}, ${lon.toFixed(6)}`,
      status: 'repeated',
      maxTempC: parseFloat(temp.toFixed(1))
    };
    state.incidents.unshift(newInc);
    if (state.incidents.length > 50) state.incidents.pop();
    
    logEvent('ALERT', `NEW INCIDENT ${newInc.id}: ${newInc.type} at ${newInc.coords}`);
    playBuzzer();
    updateAlertCounter();
  }
}


// ========================================================
// CENTRALIZED ALERT CENTER & INCIDENT MANAGEMENT
// ========================================================
function syncAlertCenter() {
  const container = document.getElementById('active-alerts-container');
  const countPill = document.getElementById('active-incident-count-pill');
  const statusHeadline = document.getElementById('incident-card-headline');
  const statusDetail = document.getElementById('incident-card-detail');
  const statusIcon = document.getElementById('incident-card-icon');
  const statusCard = document.getElementById('alerts-status-card');

  if (!container) return;
  const count = state.activeAlerts ? state.activeAlerts.length : 0;
  if (countPill) countPill.textContent = `${count} ACTIVE`;

  const dashRecent = document.getElementById('dashboard-recent-alerts');
  if (dashRecent) {
    if (count === 0) {
      dashRecent.innerHTML = '<div class="empty-state">No active fire or smoke alerts recorded.</div>';
    } else {
      dashRecent.innerHTML = state.activeAlerts.slice(0, 4).map((alt) => `
        <div class="alert-item-card ${alt.severity === 'CRITICAL' ? 'crit-hazard' : 'warn-hazard'}" style="padding:10px 12px;">
          <div style="flex:1;">
            <strong style="color:#fff;font-size:12px;">${alt.title}</strong>
            <div style="font-size:11px;color:#cbd5e1;margin-top:2px;">${alt.description}</div>
            <div style="font-size:10px;color:#8a96aa;font-family:monospace;margin-top:4px;">${alt.timeStr} &bull; ${alt.coords || 'GPS SIGNAL NOT AVAILABLE'}</div>
          </div>
        </div>
      `).join('');
    }
  }

  if (count === 0) {
    container.innerHTML = `
      <div id="empty-alerts-state" style="text-align: center; color: #8a96aa; padding: 24px; font-size: 13px;">
        No unresolved emergencies or hazard alerts in queue.
      </div>
    `;
    if (statusHeadline) statusHeadline.textContent = 'No Active Hazards • Forest Conditions Nominal';
    if (statusDetail) statusDetail.textContent = 'Environmental hardware sensors and AI camera vision have not detected fire, smoke, or dangerous predators in recent patrol scans.';
    if (statusIcon) {
      statusIcon.textContent = '✓';
      statusIcon.style.background = 'rgba(34, 197, 94, 0.2)';
      statusIcon.style.color = '#22c55e';
    }
    if (statusCard) {
      statusCard.className = 'incident-status-card status-nominal';
    }
    return;
  }

  // Active hazard state
  if (statusHeadline) statusHeadline.textContent = `⚠️ ACTIVE HAZARDS IN PATROL SECTOR (${count})`;
  if (statusDetail) statusDetail.textContent = 'Immediate attention required. Verify environmental sensor readings and live video feed.';
  if (statusIcon) {
    statusIcon.textContent = '!';
    statusIcon.style.background = 'rgba(239, 68, 68, 0.2)';
    statusIcon.style.color = '#ef4444';
  }
  if (statusCard) {
    statusCard.className = 'incident-status-card status-critical';
  }

  let html = '';
  state.activeAlerts.forEach((alt) => {
    const cardClass = alt.severity === 'CRITICAL' ? 'crit-hazard' : (alt.severity === 'HIGH' ? 'warn-hazard' : 'info-hazard');
    const sourceClass = alt.source_type === 'HARDWARE' ? 'source-hw' : 'source-ai';
    const sourceLabel = alt.source_type === 'HARDWARE' ? 'HARDWARE SENSOR' : 'AI CAMERA VISION';
    
    html += `
      <div class="alert-item-card ${cardClass}" id="alert-card-${alt.id}">
        <div style="flex: 1;">
          <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 4px;">
            <span class="alert-source-pill ${sourceClass}">[${sourceLabel}]</span>
            <span class="badge-severity badge-${alt.severity.toLowerCase()}" style="font-size: 10px; padding: 2px 6px;">${alt.severity}</span>
            <strong style="color: #fff; font-size: 13px;">${alt.title}</strong>
          </div>
          <p style="margin: 0; color: #cbd5e1; font-size: 12px; line-height: 1.4;">${alt.description}</p>
          <div style="display: flex; gap: 12px; margin-top: 6px; font-size: 10px; color: #8a96aa; font-family: monospace;">
            <span>TIME: ${alt.timeStr}</span>
            <span>LOCATION: ${alt.coords || 'SECTOR ALPHA'}</span>
            <span>SENSOR: ${alt.sensor_detail || 'GPIO 34/27'}</span>
          </div>
        </div>
        <button class="btn-action-sm" onclick="window.acknowledgeAlert('${alt.id}')" style="background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.2); color: #fff; padding: 6px 12px; border-radius: 4px; font-size: 11px; font-weight: bold; cursor: pointer;">
          ✓ Acknowledge
        </button>
      </div>
    `;
  });
  container.innerHTML = html;
}

window.acknowledgeAlert = function(id) {
  if (!state.activeAlerts) return;
  const idx = state.activeAlerts.findIndex(a => a.id === id);
  if (idx !== -1) {
    const [ack] = state.activeAlerts.splice(idx, 1);
    const inc = state.incidents.find(i => i.id === id);
    if (inc) inc.status = 'acknowledged';
    const gwUrl = ((window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') && window.location.port === '4000')
      ? window.location.origin
      : (localStorage.getItem('fireguardian_backend_url') || 'http://localhost:4000').replace(/\/+$/, '');
    fetch(`${gwUrl}/api/events/${encodeURIComponent(id)}/acknowledge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operator: 'OPERATOR' })
    }).catch(() => {});
    logEvent('ALERT', `Alert ${ack.id} acknowledged: ${ack.title}`);
    syncAlertCenter();
    renderIncidentsTable();
    updateAlertCounter();
  }
};

function addActiveAlert(alertObj) {
  if (!state.activeAlerts) state.activeAlerts = [];
  const now = Date.now();
  const ts = alertObj.timestamp_ms || now;
  const dedupType = alertObj.type || alertObj.id;
  const exists = state.activeAlerts.some(
    a => (a.id === alertObj.id || (a.type || a.id) === dedupType) && (now - (a.timestamp_ms || 0) < 15000)
  );
  if (!exists) {
    const normalized = {
      ...alertObj,
      type: dedupType,
      timestamp_ms: ts,
      timeStr: alertObj.timeStr || new Date(ts).toLocaleTimeString(),
      coords: alertObj.coords || 'GPS SIGNAL NOT AVAILABLE'
    };
    state.activeAlerts.unshift(normalized);
    if (state.activeAlerts.length > 25) state.activeAlerts.pop();

    // Sync to persistent table queue (skip duplicates within 15s)
    const dupIncident = state.incidents.some(
      i => (i.id === normalized.id || i.typeKey === dedupType) && (now - (i.timestamp_ms || 0) < 15000)
    );
    if (!dupIncident) {
      state.incidents.unshift({
        id: normalized.id,
        typeKey: dedupType,
        timestamp_ms: ts,
        timeStr: normalized.timeStr,
        severity: normalized.severity || 'HIGH',
        source: normalized.source_type === 'HARDWARE' ? 'ESP32 Hardware' : (normalized.source_type === 'AI_VISION' ? 'AI Vision' : 'System'),
        type: normalized.title,
        sensor_detail: normalized.sensor_detail || '--',
        coords: normalized.coords,
        lat: typeof normalized.lat === 'number' ? normalized.lat : null,
        lon: typeof normalized.lon === 'number' ? normalized.lon : null,
        status: 'active'
      });
      if (state.incidents.length > 50) state.incidents.pop();
    }

    if (state.browserAudioAlertsEnabled && (normalized.severity === 'CRITICAL' || normalized.severity === 'HIGH')) {
      playBuzzer(true);
    }
    syncAlertCenter();
    renderIncidentsTable();
    updateAlertCounter();
  }
}

// Pseudo-Thermal False Color Mapping (Luminance to RGB)
function getThermalColor(tNorm, paletteName = 'ironbow') {
  const t = Math.max(0, Math.min(1, tNorm));
  if (paletteName === 'whitehot') {
    const v = Math.floor(t * 255);
    return [v, v, v];
  } else if (paletteName === 'inferno') {
    if (t < 0.25) {
      const f = t / 0.25;
      return [Math.floor(64 * f), 0, Math.floor(128 * f)];
    } else if (t < 0.5) {
      const f = (t - 0.25) / 0.25;
      return [Math.floor(64 + 140 * f), 0, Math.floor(128 - 60 * f)];
    } else if (t < 0.75) {
      const f = (t - 0.5) / 0.25;
      return [Math.floor(204 + 51 * f), Math.floor(160 * f), 30];
    } else {
      const f = (t - 0.75) / 0.25;
      return [255, Math.floor(160 + 95 * f), Math.floor(30 + 225 * f)];
    }
  } else if (paletteName === 'rainbow') {
    if (t < 0.25) {
      const f = t / 0.25;
      return [0, Math.floor(255 * f), 255];
    } else if (t < 0.5) {
      const f = (t - 0.25) / 0.25;
      return [0, 255, Math.floor(255 * (1 - f))];
    } else if (t < 0.75) {
      const f = (t - 0.5) / 0.25;
      return [Math.floor(255 * f), 255, 0];
    } else {
      const f = (t - 0.75) / 0.25;
      return [255, Math.floor(255 * (1 - f)), 0];
    }
  } else {
    // Ironbow (Default)
    if (t < 0.2) {
      const f = t / 0.2;
      return [Math.floor(5 + 25 * f), Math.floor(5 + 20 * f), Math.floor(40 + 70 * f)];
    } else if (t < 0.4) {
      const f = (t - 0.2) / 0.2;
      return [Math.floor(30 + 80 * f), 25, Math.floor(110 + 60 * f)];
    } else if (t < 0.6) {
      const f = (t - 0.4) / 0.2;
      return [Math.floor(110 + 115 * f), Math.floor(25 + 30 * f), Math.floor(170 - 130 * f)];
    } else if (t < 0.8) {
      const f = (t - 0.6) / 0.2;
      return [225, Math.floor(55 + 145 * f), Math.floor(40 * (1 - f))];
    } else {
      const f = (t - 0.8) / 0.2;
      return [255, Math.floor(200 + 55 * f), Math.floor(255 * f)];
    }
  }
}

function updateWildlifeThreatTable(assessments, isModelConnected = true) {
  const tbody = document.getElementById('wildlife-threat-tbody');
  const modelPill = document.getElementById('ai-model-status-pill');
  if (modelPill) {
    if (isModelConnected) {
      modelPill.textContent = 'MODEL STATUS: READY';
      modelPill.style.background = 'rgba(34, 197, 94, 0.15)';
      modelPill.style.borderColor = '#22c55e';
      modelPill.style.color = '#22c55e';
    } else {
      modelPill.textContent = 'MODEL NOT CONNECTED';
      modelPill.style.background = 'rgba(239, 68, 68, 0.15)';
      modelPill.style.borderColor = '#ef4444';
      modelPill.style.color = '#ef4444';
    }
  }

  if (!tbody) return;

  if (!isModelConnected) {
    tbody.innerHTML = `<tr>
      <td colspan="7" style="text-align: center; color: #ef4444; padding: 24px; font-weight: bold;">
        ⚠️ MODEL NOT CONNECTED — Awaiting AI Vision Inference Service (:8000)
      </td>
    </tr>`;
    return;
  }

  if (!assessments || assessments.length === 0) {
    tbody.innerHTML = `<tr>
      <td colspan="7" style="text-align: center; color: #8a96aa; padding: 24px;">
        Scanning forest canopy for wildlife species. No hazardous fauna in immediate FOV.
      </td>
    </tr>`;
    return;
  }

  let html = '';
  assessments.forEach(item => {
    let catClass = 'badge-threat-low';
    if (item.threat_category === 'CRITICAL') catClass = 'badge-threat-critical';
    else if (item.threat_category === 'HIGH') catClass = 'badge-threat-high';
    else if (item.threat_category === 'MODERATE') catClass = 'badge-threat-mod';

    html += `<tr>
      <td><strong>${item.species}</strong></td>
      <td style="font-family: monospace; color: #22c55e; font-weight: bold;">${item.confidence}%</td>
      <td><span class="${catClass}">${item.threat_category}</span></td>
      <td style="font-size: 11px; color: #cbd5e1;">${item.threat_reason}</td>
      <td style="font-family: monospace; font-size: 11px;">${item.timestamp}</td>
      <td style="font-size: 11px; color: #38bdf8;">${item.action}</td>
      <td><span class="distance-unknown-pill">DISTANCE UNKNOWN</span></td>
    </tr>`;
  });
  tbody.innerHTML = html;
}

function renderTelemetryUI() {
  // Real ESP32 cloud data takes over unless demo mode or a direct drone link is active
  if (!state.isSimulation && !state.isConnected && window.fireGuardianCloud?.render()) return;

  const t = state.telemetry;
  const s = t.sensors;
  const g = t.gps;
  const f = t.flight;

  const isLive = state.isConnected;
  const isSim = state.isSimulation;

  const connPill = document.getElementById('conn-pill');
  const connLabel = document.getElementById('conn-label');
  const armedPill = document.getElementById('armed-pill');
  const armedLabel = document.getElementById('armed-label');
  const gpsPill = document.getElementById('gps-pill');
  const gpsLabel = document.getElementById('gps-label');
  const simBadge = document.getElementById('sim-badge');
  const simToggleBtn = document.getElementById('btn-sim-toggle');
  const simToggleLabel = document.getElementById('sim-toggle-label');
  const latencyEl = document.getElementById('latency-text');

  // Update sim toggle button text & style
  if (simToggleLabel) {
    simToggleLabel.textContent = isSim ? 'Demo: ON' : 'Demo: OFF';
  }
  if (simToggleBtn) {
    simToggleBtn.classList.toggle('active', isSim);
  }

  const warnThresh = state.smokeWarnThreshold || 1200;
  const critThresh = state.smokeCritThreshold || 2400;

  const pulseDot = document.querySelector('.sidebar-footer .pulse-indicator');

  if (!isLive && !isSim) {
    // ----------------------------------------------------
    // STANDBY DISCONNECTED STATE (Drone not connected)
    // ----------------------------------------------------
    if (connPill && connLabel) {
      if (state.cameraOnline) {
        connPill.className = 'status-pill status-waiting';
        connLabel.textContent = 'CAM ONLINE (ESP32 WAIT)';
      } else {
        connPill.className = 'status-pill status-disconnected';
        connLabel.textContent = 'DRONE OFFLINE';
      }
    }
    if (armedPill && armedLabel) {
      armedPill.className = 'status-pill status-disarmed';
      armedLabel.textContent = 'DISCONNECTED';
    }
    if (gpsPill && gpsLabel) {
      gpsPill.className = 'status-pill status-disarmed';
      gpsLabel.textContent = 'GPS: OFFLINE';
    }
    if (simBadge) {
      simBadge.textContent = state.cameraOnline ? 'CAM ONLINE' : 'DRONE NOT CONNECTED';
      simBadge.className = state.cameraOnline ? 'sim-pill active' : 'sim-pill disconnected';
    }
    if (latencyEl) {
      latencyEl.textContent = state.cameraOnline ? 'LINK: CAM ONLY' : 'LINK: OFFLINE';
    }
    if (pulseDot) {
      pulseDot.style.background = state.cameraOnline ? '#f59e0b' : '#ef4444';
      pulseDot.style.animation = 'none';
    }

    // Uninstalled optional hardware stays explicitly NOT INSTALLED / NOT AVAILABLE
    setElemText('val-temp', 'NOT INSTALLED');
    setElemStyle('bar-temp', 'width', '0%');
    setElemText('sub-temp', 'Hardware sensor not wired');
    setElemText('val-temp-f', 'Unavailable');
    setElemText('status-temp', 'NOT INSTALLED');

    setElemText('val-humidity', 'NOT INSTALLED');
    setElemStyle('bar-humidity', 'width', '0%');
    setElemText('sub-humidity', 'Hardware sensor not wired');
    setElemText('sub-humidity-risk', 'Unavailable');
    setElemText('status-humidity', 'NOT INSTALLED');

    setElemText('val-batt-pct', 'NOT AVAILABLE');
    setElemStyle('bar-batt', 'width', '0%');
    setElemText('sub-batt-voltage', 'INA219 telemetry not wired');
    ['cell-v-1', 'cell-v-2', 'cell-v-3', 'cell-v-4'].forEach(id => setElemText(id, '--'));
    setElemText('battery-label', 'BATTERY: NOT INSTALLED');

    setElemText('val-pressure', 'NOT INSTALLED');
    setElemStyle('bar-pressure', 'width', '0%');
    setElemText('sub-pressure', 'Barometer sensor not wired');
    setElemText('val-pressure-inhg', 'Unavailable');
    setElemText('status-baro', 'NOT INSTALLED');

    setElemText('val-smoke', '-- ADC');
    setElemStyle('bar-smoke', 'width', '0%');
    setElemText('sub-smoke', 'ESP32 DevKit offline');
    setElemText('val-smoke-ppm', 'Raw 12-bit ADC (No PPM)');
    setElemText('status-smoke', 'OFFLINE');
    setElemClass('status-smoke', 'badge-sensor-status badge-warn');

    const valFlame = document.getElementById('val-flame');
    if (valFlame) {
      valFlame.textContent = 'NOT CONNECTED';
      valFlame.className = 'metric-value text-dim';
    }
    setElemText('sub-flame', 'Active-LOW • Sensor offline');
    setElemText('status-flame', 'OFFLINE');
    setElemClass('status-flame', 'badge-sensor-status badge-warn');

    setElemText('val-coords', 'GPS SIGNAL NOT AVAILABLE');
    setElemText('sub-gps', 'Awaiting ESP32 DevKit telemetry');
    setElemText('gps-hdop-val', 'HDOP: --');
    setElemText('status-gps', 'NO FIX');
    setElemClass('status-gps', 'badge-sensor-status badge-warn');

    setElemText('val-rssi', '-- dBm');
    setElemStyle('bar-rssi', 'width', '0%');
    setElemText('sub-rssi', 'Drone Wi-Fi disconnected');
    setElemText('link-latency-detail', 'Ping: -- ms');
    setElemText('status-link', 'DISCONNECTED');

    // Standby Hazard Banner
    const banner = document.getElementById('dashboard-hazard-banner');
    const hTitle = document.getElementById('hazard-title');
    const hDesc = document.getElementById('hazard-desc');
    const hIcon = document.getElementById('hazard-icon');
    if (banner && hTitle && hDesc && hIcon) {
      banner.className = 'hazard-banner banner-disconnected';
      hTitle.textContent = 'DRONE NOT CONNECTED';
      hDesc.textContent = 'Connect MacBook Wi-Fi to FIRE-GUARDIAN-CAM (while keeping Ethernet internet connected) and run the local gateway (:4000).';
      hIcon.textContent = '📡';
    }

    // Real Hardware Sensor Monitoring Cards (SCREEN 4) Standby
    setElemText('val-mq2-raw-ao', '-- / 4095');
    setElemStyle('bar-mq2-fill', 'width', '0%');
    setElemText('status-smoke-badge', 'OFFLINE');
    setElemStyle('status-smoke-badge', 'background', 'rgba(255,255,255,0.1)');
    setElemStyle('status-smoke-badge', 'color', '#8a96aa');

    setElemText('status-flame-badge', 'OFFLINE');
    setElemStyle('status-flame-badge', 'background', 'rgba(255,255,255,0.1)');
    setElemStyle('status-flame-badge', 'color', '#8a96aa');
    setElemText('val-flame-pin-level', 'Awaiting packet...');
    setElemText('flame-sensor-state-text', 'STANDBY (Awaiting ESP32)');
    setElemStyle('flame-sensor-icon', 'filter', 'grayscale(1)');
    setElemStyle('flame-sensor-icon', 'opacity', '0.4');

    setElemText('status-buzzer-badge', 'OFF');
    setElemText('val-buzzer-state-text', 'BUZZER: OFF (SILENT)');

    setElemText('diag-gps-lat', '--');
    setElemText('diag-gps-lon', '--');
    setElemText('diag-gps-sat-count', '-- / --');
    setElemText('diag-gps-alt-spd', '-- / --');
    setElemText('diag-gps-fix-type', 'GPS OFFLINE');
    setElemText('status-gps-diag-badge', 'OFFLINE');
    setElemStyle('status-gps-diag-badge', 'background', 'rgba(239,68,68,0.2)');
    setElemStyle('status-gps-diag-badge', 'color', '#ef4444');
    const diagGpsLinkOff = document.getElementById('diag-gps-google-link');
    if (diagGpsLinkOff) diagGpsLinkOff.classList.add('hidden');

    setElemText('esp32-hw-conn-badge', 'ESP32: DISCONNECTED');
    setElemStyle('esp32-hw-conn-badge', 'background', 'rgba(239,68,68,0.2)');
    setElemStyle('esp32-hw-conn-badge', 'color', '#ef4444');
    setElemText('badge-system-link', 'OFFLINE');
    setElemText('diag-esp-link-state', 'DISCONNECTED');
    setElemText('diag-sensor-last-ts', '--');
    setElemText('diag-telemetry-status', 'Awaiting Packets');

    // Standby Mini-Instruments (no fake attitude/altitude)
    setElemText('dash-roll-deg', 'NOT INSTALLED');
    setElemText('dash-pitch-deg', 'FC OFFLINE');
    setElemText('dash-heading-text', 'NOT INSTALLED');
    setElemText('dash-alt-val', '-- m');
    setElemText('dash-alt-sub', 'GPS fix required');
    setElemText('dash-vspeed-tag', 'FC V.SPD: NOT INSTALLED');
    setElemText('dash-speed-val', '-- km/h');
    setElemText('dash-speed-sub', 'GPS fix required');
    setElemText('dash-throttle-tag', 'FC THROTTLE: NOT INSTALLED');

    // Standby Cockpit Ribbon
    setElemText('hud-flight-arm', 'DISARMED');
    setElemClass('hud-flight-arm', 'hud-val text-red');
    setElemText('hud-flight-mode', 'NOT CONNECTED');
    setElemText('hud-flight-alt', '-- m');
    setElemText('hud-flight-vspeed', 'N/A');
    setElemText('hud-flight-speed', '-- km/h');
    setElemText('hud-flight-batt', 'NOT INSTALLED');
    setElemText('hud-flight-heading', 'N/A');
    setElemText('hud-flight-link', 'OFFLINE');

    if (typeof window.skyUpdateGpsMap === 'function') {
      window.skyUpdateGpsMap();
    }
    syncAlertCenter();
    renderIncidentsTable();
    return;
  }

  // ----------------------------------------------------
  // ACTIVE STATE (Connected to Drone or Demo Simulation)
  // ----------------------------------------------------
  if (connPill && connLabel) {
    if (isLive) {
      connPill.className = 'status-pill status-connected';
      connLabel.textContent = state.cameraOnline ? 'CONNECTED (ESP32 + CAM)' : 'CONNECTED (ESP32)';
    } else {
      connPill.className = 'status-pill status-simulated';
      connLabel.textContent = 'SIMULATION ACTIVE';
    }
  }

  if (simBadge) {
    simBadge.textContent = isSim ? 'DEMO SIMULATION' : 'LIVE DRONE LINK';
    simBadge.className = isSim ? 'sim-pill active' : 'sim-pill';
  }

  if (latencyEl) {
    const liveAge = state.lastTelemetryTimestamp > 0 ? Math.max(0, Date.now() - state.lastTelemetryTimestamp) : 0;
    latencyEl.textContent = isSim ? 'LINK: SIMULATION' : `LINK: LIVE (${liveAge}ms)`;
  }
  if (pulseDot) {
    pulseDot.style.background = '#22c55e';
    pulseDot.style.animation = '';
  }

  if (armedPill && armedLabel) {
    armedPill.className = `status-pill ${f.armed ? 'status-armed' : 'status-disarmed'}`;
    armedLabel.textContent = f.armed ? (isSim ? 'ARMED (SIM)' : 'ARMED') : 'DISARMED';
  }

  const mq2Val = (s && typeof s.mq2_adc === 'number') ? s.mq2_adc : null;
  const mq2WarmingUp = Boolean(s && s.mq2_warming_up);
  const fwSmokeDetected = Boolean(s && s.smoke_detected);
  const flameDetected = Boolean(s && s.flame_detected === true);
  const activeHwThresh = (s && typeof s.smoke_threshold === 'number') ? s.smoke_threshold : warnThresh;
  const validCoordsStr = (g && g.valid && typeof g.latitude === 'number' && typeof g.longitude === 'number')
    ? `${g.latitude.toFixed(6)}, ${g.longitude.toFixed(6)}`
    : 'GPS SIGNAL NOT AVAILABLE';

  // Uninstalled optional sensors remain NOT INSTALLED unless real sensor provides values
  if (s && typeof s.temperature_c === 'number') {
    setElemText('val-temp', `${s.temperature_c.toFixed(1)} °C`);
    setElemText('sub-temp', 'Live temperature');
    setElemText('val-temp-f', `${(s.temperature_c * 9 / 5 + 32).toFixed(1)} °F`);
    setElemText('status-temp', s.temperature_c > 50 ? 'HIGH' : 'NOMINAL');
  } else {
    setElemText('val-temp', 'NOT INSTALLED');
    setElemStyle('bar-temp', 'width', '0%');
    setElemText('sub-temp', 'No DHT22/BME280 connected');
    setElemText('val-temp-f', 'Unavailable');
    setElemText('status-temp', 'NOT INSTALLED');
  }

  if (s && typeof s.humidity_pct === 'number') {
    setElemText('val-humidity', `${s.humidity_pct.toFixed(1)} %`);
    setElemText('sub-humidity', 'Live humidity');
    setElemText('status-humidity', 'NORMAL');
  } else {
    setElemText('val-humidity', 'NOT INSTALLED');
    setElemStyle('bar-humidity', 'width', '0%');
    setElemText('sub-humidity', 'No humidity sensor wired');
    setElemText('sub-humidity-risk', 'Unavailable');
    setElemText('status-humidity', 'NOT INSTALLED');
  }

  if (isSim && state.battery.voltage_v) {
    setElemText('val-batt-pct', `${Math.round(state.battery.percentage)}%`);
    setElemStyle('bar-batt', 'width', `${Math.min(100, state.battery.percentage)}%`);
    setElemText('sub-batt-voltage', `SIM: ${state.battery.voltage_v}V | ${state.battery.current_a}A`);
    setElemText('battery-label', `SIM BATT: ${state.battery.voltage_v}V`);
  } else {
    setElemText('val-batt-pct', 'NOT AVAILABLE');
    setElemStyle('bar-batt', 'width', '0%');
    setElemText('sub-batt-voltage', 'INA219 battery sensor not wired');
    ['cell-v-1', 'cell-v-2', 'cell-v-3', 'cell-v-4'].forEach(id => setElemText(id, '--'));
    setElemText('battery-label', 'BATTERY: NOT INSTALLED');
  }

  if (isSim && typeof state.pressure_hpa === 'number') {
    setElemText('val-pressure', `${state.pressure_hpa} hPa`);
    setElemText('status-baro', 'SIMULATED');
  } else {
    setElemText('val-pressure', 'NOT INSTALLED');
    setElemStyle('bar-pressure', 'width', '0%');
    setElemText('sub-pressure', 'No BMP280 barometer wired');
    setElemText('val-pressure-inhg', 'Unavailable');
    setElemText('status-baro', 'NOT INSTALLED');
  }

  // 1. MQ-2 Smoke Sensor (Real Hardware GPIO 34 AO — Raw ADC only)
  if (mq2Val !== null) {
    setElemText('val-smoke', `${mq2Val} ADC`);
    setElemText('val-mq2-raw-ao', `${mq2Val} / 4095`);
    setElemText('val-smoke-ppm', `ESP32 Thr: ${activeHwThresh} | Raw ADC (No PPM)`);
    const sPct = Math.min(100, Math.max(0, (mq2Val / 4095) * 100));
    setElemStyle('bar-smoke', 'width', `${sPct}%`);
    setElemStyle('bar-mq2-fill', 'width', `${sPct}%`);

    const badgeSmoke = document.getElementById('status-smoke-badge');
    const barMq2 = document.getElementById('bar-mq2-fill');

    if (mq2WarmingUp) {
      setElemText('sub-smoke', 'Heater warming up (~60s)');
      if (badgeSmoke) {
        badgeSmoke.textContent = 'WARMING UP';
        badgeSmoke.style.background = '#f59e0b';
        badgeSmoke.style.color = '#000000';
      }
      if (barMq2) barMq2.style.background = '#f59e0b';
      setElemText('status-smoke', 'WARMUP');
      setElemClass('status-smoke', 'badge-sensor-status badge-warn');
    } else if (fwSmokeDetected || mq2Val >= critThresh) {
      setElemText('sub-smoke', `HAZARD! ADC ${mq2Val} >= threshold`);
      if (badgeSmoke) {
        badgeSmoke.textContent = 'CRITICAL';
        badgeSmoke.style.background = '#ef4444';
        badgeSmoke.style.color = '#ffffff';
      }
      if (barMq2) barMq2.style.background = '#ef4444';
      setElemText('status-smoke', 'CRITICAL');
      setElemClass('status-smoke', 'badge-sensor-status badge-alert');
      if (isSim) {
        addActiveAlert({
          id: 'ALERT-MQ2-CRIT',
          type: 'SMOKE_DETECTED',
          severity: 'CRITICAL',
          source_type: 'HARDWARE',
          title: 'Critical Smoke Level (GPIO 34)',
          description: `MQ-2 sensor raw reading of ${mq2Val} ADC crossed alarm threshold.`,
          timeStr: new Date().toLocaleTimeString(),
          coords: validCoordsStr,
          lat: g?.latitude,
          lon: g?.longitude,
          sensor_detail: `GPIO 34 ADC: ${mq2Val}`
        });
      }
    } else if (mq2Val >= warnThresh) {
      setElemText('sub-smoke', `Elevated ADC (${mq2Val} >= ${warnThresh})`);
      if (badgeSmoke) {
        badgeSmoke.textContent = 'WARNING';
        badgeSmoke.style.background = '#f59e0b';
        badgeSmoke.style.color = '#000000';
      }
      if (barMq2) barMq2.style.background = '#f59e0b';
      setElemText('status-smoke', 'WARNING');
      setElemClass('status-smoke', 'badge-sensor-status badge-warn');
      if (isSim) {
        addActiveAlert({
          id: 'ALERT-MQ2-WARN',
          type: 'SMOKE_WARNING',
          severity: 'HIGH',
          source_type: 'HARDWARE',
          title: 'Elevated Smoke Anomaly (GPIO 34)',
          description: `MQ-2 sensor raw reading of ${mq2Val} ADC crossed warning threshold (${warnThresh}).`,
          timeStr: new Date().toLocaleTimeString(),
          coords: validCoordsStr,
          lat: g?.latitude,
          lon: g?.longitude,
          sensor_detail: `GPIO 34 ADC: ${mq2Val}`
        });
      }
    } else {
      setElemText('sub-smoke', 'Live GPIO 34 ADC active');
      if (badgeSmoke) {
        badgeSmoke.textContent = 'SAFE';
        badgeSmoke.style.background = '#22c55e';
        badgeSmoke.style.color = '#000000';
      }
      if (barMq2) barMq2.style.background = '#22c55e';
      setElemText('status-smoke', 'CLEAN');
      setElemClass('status-smoke', 'badge-sensor-status badge-ok');
    }
  }

  // 2. Optical Flame Sensor (GPIO 27 DO, Active-LOW)
  const valFlame = document.getElementById('val-flame');
  const badgeFlame = document.getElementById('status-flame-badge');
  const flameIcon = document.getElementById('flame-sensor-icon');
  const flameText = document.getElementById('flame-sensor-state-text');
  const flamePinLevel = document.getElementById('val-flame-pin-level');

  if (flameDetected) {
    if (valFlame) {
      valFlame.textContent = 'ACTIVE FLAME!';
      valFlame.className = 'metric-value flame-alert';
    }
    setElemStyle('bar-flame', 'width', '100%');
    setElemText('sub-flame', 'GPIO 27 Active-LOW (0V) triggered!');
    if (badgeFlame) {
      badgeFlame.textContent = '🔥 DETECTED';
      badgeFlame.style.background = '#ef4444';
      badgeFlame.style.color = '#ffffff';
    }
    if (flameIcon) {
      flameIcon.style.filter = 'none';
      flameIcon.style.opacity = '1.0';
    }
    if (flameText) {
      flameText.textContent = '🔥 FLAME DETECTED!';
      flameText.style.color = '#ef4444';
    }
    if (flamePinLevel) flamePinLevel.textContent = 'LOW (0.0V - Active Flame)';
    setElemText('status-flame', 'ALERT: FLAME');
    setElemClass('status-flame', 'badge-sensor-status badge-alert');

    if (isSim) {
      addActiveAlert({
        id: 'ALERT-FLAME-HW',
        type: 'FLAME_DETECTED',
        severity: 'CRITICAL',
        source_type: 'HARDWARE',
        title: 'Active Flame Detected (GPIO 27)',
        description: 'Optical flame sensor DO pin triggered Active-LOW (0V). Infrared combustion radiation detected.',
        timeStr: new Date().toLocaleTimeString(),
        coords: validCoordsStr,
        lat: g?.latitude,
        lon: g?.longitude,
        sensor_detail: 'GPIO 27: LOW (0V)'
      });
    }
  } else {
    if (valFlame) {
      valFlame.textContent = 'CLEAR';
      valFlame.className = 'metric-value flame-safe';
    }
    setElemStyle('bar-flame', 'width', '0%');
    setElemText('sub-flame', 'GPIO 27 HIGH (3.3V) — Clear');
    if (badgeFlame) {
      badgeFlame.textContent = 'NOT DETECTED';
      badgeFlame.style.background = '#22c55e';
      badgeFlame.style.color = '#000000';
    }
    if (flameIcon) {
      flameIcon.style.filter = 'grayscale(1)';
      flameIcon.style.opacity = '0.4';
    }
    if (flameText) {
      flameText.textContent = 'CLEAR (NO FLAME)';
      flameText.style.color = '#22c55e';
    }
    if (flamePinLevel) flamePinLevel.textContent = 'HIGH (3.3V - Standby)';
    setElemText('status-flame', 'SAFE');
    setElemClass('status-flame', 'badge-sensor-status badge-ok');
  }

  // 3. Hardware Buzzer (GPIO 25 — follows OR logic: flame || smoke)
  const buzzerActive = Boolean((s && s.buzzer_active) || flameDetected || fwSmokeDetected);
  const badgeBuzzer = document.getElementById('status-buzzer-badge');
  const buzzerIcon = document.getElementById('buzzer-sensor-icon');
  const buzzerText = document.getElementById('val-buzzer-state-text');
  if (buzzerActive) {
    if (badgeBuzzer) {
      badgeBuzzer.textContent = 'ON (ALARM)';
      badgeBuzzer.style.background = '#ef4444';
      badgeBuzzer.style.color = '#ffffff';
    }
    if (buzzerIcon) buzzerIcon.textContent = '🔊';
    if (buzzerText) {
      buzzerText.textContent = 'BUZZER: ACTIVE (ALARM)';
      buzzerText.style.color = '#ef4444';
    }
  } else {
    if (badgeBuzzer) {
      badgeBuzzer.textContent = 'OFF';
      badgeBuzzer.style.background = 'rgba(255,255,255,0.1)';
      badgeBuzzer.style.color = '#8a96aa';
    }
    if (buzzerIcon) buzzerIcon.textContent = '🔇';
    if (buzzerText) {
      buzzerText.textContent = 'BUZZER: OFF (SILENT)';
      buzzerText.style.color = '#8a96aa';
    }
  }

  // Radio Link & RSSI card
  if (typeof state.rssi_dbm === 'number') {
    setElemText('val-rssi', `${state.rssi_dbm} dBm`);
    const rssiPct = Math.min(100, Math.max(0, ((state.rssi_dbm + 100) / 60) * 100));
    setElemStyle('bar-rssi', 'width', `${rssiPct}%`);
    setElemText('sub-rssi', `${s?.wifi_mode || 'STA'} @ ${s?.ip_address || '192.168.4.2'}`);
    setElemText('status-link', 'CONNECTED');
  } else {
    setElemText('val-rssi', isLive ? 'LOCAL LINK' : '-- dBm');
    setElemStyle('bar-rssi', 'width', isLive ? '80%' : '0%');
    setElemText('sub-rssi', isLive ? `${s?.wifi_mode || 'HTTP'} @ ${s?.ip_address || '192.168.4.x'}` : 'Link disconnected');
    setElemText('status-link', isLive ? 'ONLINE' : 'DISCONNECTED');
  }
  setElemText('link-latency-detail', `Age: ${state.telemetryAgeMs || 0} ms`);

  // 4. GPS Receiver NEO-7M (GPIO 16, 17)
  const gValid = Boolean(
    g && g.valid && typeof g.latitude === 'number' && typeof g.longitude === 'number' && !(g.latitude === 0 && g.longitude === 0)
  );
  const satsNum = typeof g?.satellites === 'number' ? g.satellites : 0;
  const hdopTxt = (typeof g?.hdop === 'number' && g.hdop > 0) ? g.hdop.toFixed(2) : '--';
  const altTxt = (typeof g?.altitude_m === 'number') ? `${g.altitude_m.toFixed(1)} m` : 'Unavailable';
  const spdTxt = (typeof g?.speed_kmh === 'number') ? `${g.speed_kmh.toFixed(1)} km/h` : 'Unavailable';

  if (gValid) {
    setElemText('val-coords', `${g.latitude.toFixed(6)}, ${g.longitude.toFixed(6)}`);
    setElemStyle('bar-gps', 'width', `${Math.min(100, (satsNum / 12) * 100)}%`);
    setElemText('sub-gps', `Sats: ${satsNum}${typeof g.altitude_m === 'number' ? ` | Alt: ${g.altitude_m.toFixed(1)}m` : ''}`);
    setElemText('gps-hdop-val', `HDOP: ${hdopTxt}`);
    setElemText('status-gps', '3D FIX');
    setElemClass('status-gps', 'badge-sensor-status badge-ok');

    setElemText('diag-gps-lat', `${g.latitude.toFixed(6)}°`);
    setElemText('diag-gps-lon', `${g.longitude.toFixed(6)}°`);
    setElemText('diag-gps-sat-count', `${satsNum} / ${hdopTxt}`);
    setElemText('diag-gps-alt-spd', `${altTxt} / ${spdTxt}`);
    setElemText('diag-gps-fix-type', 'Valid NEO-7M Fix');
    const badgeGpsDiag = document.getElementById('status-gps-diag-badge');
    if (badgeGpsDiag) {
      badgeGpsDiag.textContent = '3D FIX LOCKED';
      badgeGpsDiag.style.background = '#22c55e';
      badgeGpsDiag.style.color = '#000000';
    }
    setElemText('map-lat', `${g.latitude.toFixed(6)}°`);
    setElemText('map-lon', `${g.longitude.toFixed(6)}°`);
    setElemText('map-alt', altTxt);
    setElemText('map-speed', spdTxt);
    setElemText('map-sats', `${satsNum} Locked`);
    setElemText('map-hdop', hdopTxt);
    setElemText('map-fix-status', 'LIVE 3D FIX');
    setElemText('map-last-update', s?.last_update_ts ? new Date(s.last_update_ts).toLocaleTimeString() : new Date().toLocaleTimeString());
    setElemText('map-drone-pos', `DRONE: ${g.latitude.toFixed(6)}, ${g.longitude.toFixed(6)}`);
    if (gpsPill && gpsLabel) {
      gpsPill.className = 'status-pill status-armed';
      gpsLabel.textContent = `GPS: FIX (${satsNum})`;
    }
    const diagGpsLink = document.getElementById('diag-gps-google-link');
    if (diagGpsLink) {
      diagGpsLink.href = `https://www.google.com/maps?q=${g.latitude},${g.longitude}`;
      diagGpsLink.style.display = 'block';
      diagGpsLink.classList.remove('hidden');
    }
    setElemText('cap-rth', `FIX LOCKED (${satsNum} SATS)`);
    setElemClass('cap-rth', 'cap-status cap-on');
  } else {
    const lastFix = state.lastValidGpsFix;
    const diagGpsLink = document.getElementById('diag-gps-google-link');
    if (diagGpsLink) {
      if (lastFix && typeof lastFix.latitude === 'number' && typeof lastFix.longitude === 'number') {
        diagGpsLink.href = `https://www.google.com/maps?q=${lastFix.latitude},${lastFix.longitude}`;
        diagGpsLink.textContent = '🗺 Open Last Known GPS in Google Maps';
        diagGpsLink.style.display = 'block';
        diagGpsLink.classList.remove('hidden');
      } else {
        diagGpsLink.style.display = '';
        diagGpsLink.classList.add('hidden');
      }
    }
    setElemText('val-coords', 'GPS SIGNAL NOT AVAILABLE');
    setElemStyle('bar-gps', 'width', '0%');
    setElemText('sub-gps', g?.receiving ? `Searching satellites (seen: ${satsNum})` : 'Waiting for NEO-7M outdoor fix');
    setElemText('gps-hdop-val', `HDOP: ${hdopTxt}`);
    setElemText('status-gps', 'NO FIX');
    setElemClass('status-gps', 'badge-sensor-status badge-warn');

    setElemText('diag-gps-lat', '--');
    setElemText('diag-gps-lon', '--');
    setElemText('diag-gps-sat-count', `${satsNum} / ${hdopTxt}`);
    setElemText('diag-gps-alt-spd', '-- / --');
    setElemText('diag-gps-fix-type', g?.receiving ? 'Searching (No Fix)' : 'GPS SIGNAL NOT AVAILABLE');
    const badgeGpsDiag = document.getElementById('status-gps-diag-badge');
    if (badgeGpsDiag) {
      badgeGpsDiag.textContent = 'NO FIX';
      badgeGpsDiag.style.background = 'rgba(239,68,68,0.2)';
      badgeGpsDiag.style.color = '#ef4444';
    }
    setElemText('map-lat', '--');
    setElemText('map-lon', '--');
    setElemText('map-alt', '--');
    setElemText('map-speed', '--');
    setElemText('map-sats', g?.receiving ? `Searching (${satsNum})` : 'No Fix');
    setElemText('map-hdop', hdopTxt);
    setElemText('map-fix-status', lastFix ? 'NO CURRENT FIX (LAST KNOWN HELD)' : 'GPS SIGNAL NOT AVAILABLE');
    setElemText('map-last-update', lastFix ? `Last fix: ${new Date(lastFix.timestamp).toLocaleTimeString()}` : '--');
    setElemText('map-drone-pos', 'DRONE: GPS SIGNAL NOT AVAILABLE');
    if (gpsPill && gpsLabel) {
      gpsPill.className = 'status-pill status-disconnected';
      gpsLabel.textContent = 'GPS: NO FIX';
    }
    setElemText('cap-rth', 'AWAITING GPS FIX');
    setElemClass('cap-rth', 'cap-status cap-off');
  }

  // 5. Autonomous Safety Interlock
  const safetyBadge = document.getElementById('status-safety-badge');
  if (safetyBadge) {
    const dangerNow = flameDetected || fwSmokeDetected || (mq2Val !== null && mq2Val >= warnThresh);
    safetyBadge.textContent = dangerNow ? 'TRIGGERED' : 'MONITORING';
    safetyBadge.style.background = dangerNow ? '#ef4444' : '#22c55e';
    safetyBadge.style.color = dangerNow ? '#fff' : '#000';
  }

  // 6. ESP32 DevKit Link Health
  const lastTs = s?.last_update_ts ? new Date(s.last_update_ts).toLocaleTimeString() : new Date().toLocaleTimeString();
  const espBadge = document.getElementById('esp32-hw-conn-badge');
  if (espBadge) {
    espBadge.textContent = isSim ? 'ESP32: SIMULATED' : 'ESP32: ONLINE';
    espBadge.style.background = 'rgba(34, 197, 94, 0.2)';
    espBadge.style.color = '#22c55e';
    espBadge.style.borderColor = '#22c55e';
  }
  const badgeSys = document.getElementById('badge-system-link');
  if (badgeSys) {
    badgeSys.textContent = 'ONLINE';
    badgeSys.style.background = '#22c55e';
    badgeSys.style.color = '#000000';
  }
  setElemText('diag-esp-link-state', isSim ? 'SIMULATED' : 'CONNECTED');
  setElemText('diag-sensor-last-ts', lastTs);
  setElemText('diag-telemetry-status', isSim ? 'Demo Simulation Stream' : `Live Gateway (${s?.ip_address || '192.168.4.2'})`);

  // Mini-Instruments & PFD — honest GPS speed/alt when live, Flight Controller only if wired/simulated
  const fcConnected = Boolean(isSim || (f && f.connected));
  if (fcConnected) {
    const rollDeg = (state.sticks.roll * 25);
    const pitchDeg = (state.sticks.pitch * 20);
    const heading = state.heading_deg || 0;
    const cardinal = getCardinal(heading);
    setElemText('dash-roll-deg', `R: ${rollDeg.toFixed(1)}°`);
    setElemText('dash-pitch-deg', `P: ${pitchDeg.toFixed(1)}°`);
    setElemText('dash-heading-text', `${heading}° ${cardinal}`);
    setElemText('dash-vspeed-tag', `V.SPD: ${(state.verticalSpeed_ms || 0) >= 0 ? '+' : ''}${(state.verticalSpeed_ms || 0).toFixed(1)} m/s`);
    setElemText('dash-throttle-tag', `THROTTLE: ${Math.round(state.sticks.throttle * 100)}%`);
    setElemText('hud-flight-mode', state.flightMode);
    setElemText('hud-flight-batt', state.battery.voltage_v ? `${state.battery.voltage_v}V (${Math.round(state.battery.percentage)}%)` : 'NOT INSTALLED');
    setElemText('hud-flight-heading', `${heading}° ${cardinal}`);
  } else {
    setElemText('dash-roll-deg', 'FC NOT CONNECTED');
    setElemText('dash-pitch-deg', 'NO IMU');
    setElemText('dash-heading-text', 'NOT INSTALLED');
    setElemText('dash-vspeed-tag', 'FC V.SPD: NOT INSTALLED');
    setElemText('dash-throttle-tag', 'FC THROTTLE: NOT INSTALLED');
    setElemText('hud-flight-mode', 'FC OFFLINE');
    setElemText('hud-flight-batt', 'NOT INSTALLED');
    setElemText('hud-flight-heading', 'N/A');
  }

  const liveAlt = gValid && typeof g.altitude_m === 'number' ? g.altitude_m : (fcConnected ? state.altitude_m : null);
  const liveSpd = gValid && typeof g.speed_kmh === 'number' ? g.speed_kmh : (fcConnected ? state.groundSpeed_kmh : null);
  setElemText('dash-alt-val', liveAlt !== null ? `${liveAlt.toFixed(1)} m` : '-- m');
  setElemText('dash-alt-sub', liveAlt !== null ? `NEO-7M GPS Altitude` : 'GPS altitude unavailable');
  setElemText('dash-speed-val', liveSpd !== null ? `${liveSpd.toFixed(1)} km/h` : '-- km/h');
  setElemText('dash-speed-sub', liveSpd !== null ? `${(liveSpd / 3.6).toFixed(1)} m/s groundspeed` : 'GPS speed unavailable');

  setElemText('hud-flight-arm', state.isArmed ? 'ARMED' : 'DISARMED');
  setElemClass('hud-flight-arm', `hud-val ${state.isArmed ? 'text-green' : 'text-red'}`);
  setElemText('hud-flight-alt', liveAlt !== null ? `${liveAlt.toFixed(1)} m` : '-- m');
  setElemText('hud-flight-vspeed', fcConnected ? `${(state.verticalSpeed_ms || 0).toFixed(1)} m/s` : 'N/A');
  setElemText('hud-flight-speed', liveSpd !== null ? `${liveSpd.toFixed(1)} km/h` : '-- km/h');
  setElemText('hud-flight-link', `${state.telemetryAgeMs || 0}ms / 1Hz`);

  // Hazard banner evaluation
  const banner = document.getElementById('dashboard-hazard-banner');
  const hTitle = document.getElementById('hazard-title');
  const hDesc = document.getElementById('hazard-desc');
  const hIcon = document.getElementById('hazard-icon');

  if (banner && hTitle && hDesc && hIcon) {
    if (flameDetected && fwSmokeDetected) {
      banner.className = 'hazard-banner banner-critical';
      hTitle.textContent = 'CRITICAL: FLAME & SMOKE DETECTED';
      hDesc.textContent = `Flame (GPIO 27) + MQ-2 (${mq2Val} ADC) triggered! ESP32 buzzer active.`;
      hIcon.textContent = '🔥';
    } else if (flameDetected) {
      banner.className = 'hazard-banner banner-critical';
      hTitle.textContent = 'CRITICAL: FLAME DETECTED (GPIO 27)';
      hDesc.textContent = `Optical IR flame sensor Active-LOW triggered. Coordinates: ${validCoordsStr}.`;
      hIcon.textContent = '🔥';
    } else if (fwSmokeDetected || (mq2Val !== null && mq2Val >= critThresh)) {
      banner.className = 'hazard-banner banner-warning';
      hTitle.textContent = 'WARNING: SMOKE THRESHOLD EXCEEDED (MQ-2)';
      hDesc.textContent = `MQ-2 GPIO 34 reading ${mq2Val} ADC exceeded threshold. Coordinates: ${validCoordsStr}.`;
      hIcon.textContent = '💨';
    } else {
      banner.className = 'hazard-banner banner-normal';
      hTitle.textContent = isSim ? 'DEMO SIMULATION: SYSTEM NOMINAL' : 'ESP32 CONNECTED: SYSTEM NOMINAL';
      hDesc.textContent = `Flame CLEAR | MQ-2: ${mq2Val ?? '--'} ADC | GPS: ${gValid ? `${satsNum} sats` : 'Searching'}`;
      hIcon.textContent = '🛡️';
    }
  }

  if (typeof window.skyUpdateGpsMap === 'function') {
    window.skyUpdateGpsMap();
  }
  syncAlertCenter();
  renderIncidentsTable();
}

function setElemText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function setElemStyle(id, prop, val) {
  const el = document.getElementById(id);
  if (el) el.style[prop] = val;
}

function setElemClass(id, className) {
  const el = document.getElementById(id);
  if (el) el.className = className;
}

function updateAlertCounter() {
  const badge = document.getElementById('alert-counter-badge');
  if (badge) {
    badge.textContent = state.incidents.length;
    badge.classList.toggle('hidden', state.incidents.length === 0);
  }
}

function renderIncidentsTable() {
  const tbody = document.getElementById('incidents-table-body');
  if (!tbody) return;

  if (!state.incidents || state.incidents.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:#8a96aa;padding:18px;">No hardware or fire incidents logged yet.</td></tr>';
    return;
  }

  tbody.innerHTML = state.incidents.map((inc) => {
    const sev = String(inc.severity || 'HIGH').toLowerCase();
    const coordsHtml = (typeof inc.lat === 'number' && typeof inc.lon === 'number')
      ? `<a href="https://www.google.com/maps?q=${inc.lat},${inc.lon}" target="_blank" rel="noopener noreferrer" style="color:#00d4ff;">${inc.coords}</a>`
      : `<code>${inc.coords || 'GPS SIGNAL NOT AVAILABLE'}</code>`;
    return `
      <tr>
        <td style="font-family:monospace;font-size:11px;">${inc.timeStr}</td>
        <td>${inc.source || 'ESP32 Hardware'}</td>
        <td><strong>${inc.type}</strong></td>
        <td><span class="badge-severity badge-${sev}">${String(inc.severity || 'HIGH').toUpperCase()}</span></td>
        <td style="font-family:monospace;font-size:11px;">${inc.sensor_detail || '--'}</td>
        <td>${coordsHtml}</td>
        <td>
          <button class="btn-action-sm" onclick="window.skyVerifyIncident('${inc.id}')">${inc.status === 'acknowledged' || inc.status === 'human_verified' ? '✓ Verified' : 'Verify'}</button>
        </td>
      </tr>
    `;
  }).join('');
}

window.skyVerifyIncident = function(id) {
  const inc = state.incidents.find(i => i.id === id);
  if (inc) {
    inc.status = 'human_verified';
    renderIncidentsTable();
    logEvent('ALERT', `Incident ${id} marked HUMAN VERIFIED by pilot.`);
  }
};

// ========================================================
// REALISTIC CAMERA & MAP SIMULATION CANVASES
// ========================================================
function initSimulatedCanvases() {
  const canvasRgb = document.getElementById('canvas-rgb');
  const canvasThermal = document.getElementById('canvas-thermal');
  const canvasMap = document.getElementById('canvas-tactical-map');

  let tick = 0;

  function renderFrame() {
    tick += 0.05;

    const isLive = state.isConnected;
    const isSim = state.isSimulation;

    // Helper: draw tactical standby HUD
    function drawStandbyHUD(ctx, w, h, title, subtitle, info) {
      ctx.fillStyle = '#070a12';
      ctx.fillRect(0, 0, w, h);

      // Subtle tactical grid
      ctx.strokeStyle = 'rgba(0, 212, 255, 0.05)';
      ctx.lineWidth = 1;
      const step = 32;
      for (let x = 0; x < w; x += step) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
      }
      for (let y = 0; y < h; y += step) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      }

      const cx = w / 2;
      const cy = h / 2 - 20;
      const sweepR = 40;
      const pulse = Math.sin(tick * 2) * 3;

      // Outer sweep ring
      ctx.strokeStyle = 'rgba(0, 212, 255, 0.25)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, sweepR + pulse, 0, Math.PI * 2);
      ctx.stroke();

      // Inner sweep ring
      ctx.strokeStyle = 'rgba(0, 212, 255, 0.12)';
      ctx.beginPath();
      ctx.arc(cx, cy, sweepR * 0.5, 0, Math.PI * 2);
      ctx.stroke();

      // Rotating radar sweep
      const angle = tick * 1.8;
      ctx.strokeStyle = 'rgba(0, 212, 255, 0.5)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(angle) * (sweepR + pulse), cy + Math.sin(angle) * (sweepR + pulse));
      ctx.stroke();

      // Crosshairs
      ctx.strokeStyle = 'rgba(0, 212, 255, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx - sweepR - 12, cy); ctx.lineTo(cx - sweepR - 2, cy);
      ctx.moveTo(cx + sweepR + 2, cy); ctx.lineTo(cx + sweepR + 12, cy);
      ctx.moveTo(cx, cy - sweepR - 12); ctx.lineTo(cx, cy - sweepR - 2);
      ctx.moveTo(cx, cy + sweepR + 2); ctx.lineTo(cx, cy + sweepR + 12);
      ctx.stroke();

      // Text labels
      ctx.textAlign = 'center';
      ctx.fillStyle = '#00d4ff';
      ctx.font = 'bold 13px monospace';
      ctx.fillText(title, cx, cy + sweepR + 30);

      ctx.fillStyle = '#8a96aa';
      ctx.font = '11px sans-serif';
      ctx.fillText(subtitle, cx, cy + sweepR + 48);

      ctx.fillStyle = 'rgba(255, 183, 3, 0.9)';
      ctx.font = '10px monospace';
      ctx.fillText(info, cx, cy + sweepR + 68);
      ctx.textAlign = 'left';
    }

    // Optical Fire & Smoke Analyzer Function
    let frameCheckTick = 0;
    let detectedFireBoxes = [];
    let firePersistenceCounter = 0;

    function analyzeFrameForFire(ctx, w, h) {
      frameCheckTick++;
      if (frameCheckTick % 4 === 0) {
        try {
          const step = 8;
          const imgData = ctx.getImageData(0, 0, w, h).data;
          let minX = w, maxX = 0, minY = h, maxY = 0;
          let firePixelCount = 0;

          for (let y = 0; y < h; y += step) {
            for (let x = 0; x < w; x += step) {
              const idx = (y * w + x) * 4;
              const r = imgData[idx];
              const g = imgData[idx + 1];
              const b = imgData[idx + 2];

              // Optical flame chromaticity signature
              if (r > 190 && g > 75 && b < 100 && r > (g + 35) && g > b) {
                firePixelCount++;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
              }
            }
          }

          if (firePixelCount >= 8 && (maxX - minX) > 20 && (maxY - minY) > 20) {
            firePersistenceCounter = Math.min(firePersistenceCounter + 1, 10);
            detectedFireBoxes = [{
              x: Math.max(0, minX - 15),
              y: Math.max(0, minY - 15),
              w: Math.min(w, maxX - minX + 30),
              h: Math.min(h, maxY - minY + 30),
              conf: Math.min(0.96, 0.70 + (firePixelCount * 0.005))
            }];
          } else {
            firePersistenceCounter = Math.max(firePersistenceCounter - 1, 0);
            if (firePersistenceCounter === 0) detectedFireBoxes = [];
          }
        } catch (e) {}
      }

      if (state.showAiBoxes) {
        for (const b of detectedFireBoxes) {
          ctx.strokeStyle = '#ef4444';
          ctx.lineWidth = 3;
          ctx.strokeRect(b.x, b.y, b.w, b.h);

          ctx.fillStyle = 'rgba(239, 68, 68, 0.9)';
          ctx.fillRect(b.x, Math.max(0, b.y - 24), 140, 22);
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 12px monospace';
          ctx.fillText(`FIRE: ${b.conf.toFixed(2)} (AI)`, b.x + 5, Math.max(16, b.y - 8));
        }
      }

      const detectionTag = document.getElementById('ai-detection-tag');
      const classTags = document.getElementById('ai-class-tags');
      const sprayBtn = document.getElementById('btn-water-spray');

      if (firePersistenceCounter >= 3) {
        state.targetFireLocked = true;
        if (detectionTag) {
          detectionTag.className = 'detection-pill alert';
          detectionTag.textContent = `! FIRE ALERT: LOCKED (${firePersistenceCounter}/3) !`;
          detectionTag.style.background = '#ef4444';
          detectionTag.style.color = '#fff';
        }
        if (classTags) classTags.textContent = 'FIRE: 1 | SMOKE: 0 | HUMAN: 0 | ANIMAL: 0';
        if (sprayBtn && !state.waterPumpSprayActive) {
          sprayBtn.disabled = !state.isArmed;
          sprayBtn.textContent = state.isArmed ? 'ACTIVATE WATER SPRAY (3s)' : 'SPRAY (REQUIRES PILOT ARM)';
          sprayBtn.style.color = state.isArmed ? '#ffffff' : '#ef4444';
          sprayBtn.style.background = state.isArmed ? '#ef4444' : 'transparent';
        }
      } else {
        state.targetFireLocked = false;
        if (detectionTag) {
          detectionTag.className = 'detection-pill';
          detectionTag.textContent = firePersistenceCounter > 0 ? `VERIFYING TARGET: [${firePersistenceCounter}/3]` : 'AI INFERENCE: PATROL (NORMAL)';
          detectionTag.style.background = firePersistenceCounter > 0 ? '#f59e0b' : 'rgba(0, 212, 255, 0.2)';
          detectionTag.style.color = firePersistenceCounter > 0 ? '#000' : '#00d4ff';
        }
        if (classTags) classTags.textContent = 'TARGETS: 0';
        if (sprayBtn && !state.waterPumpSprayActive) {
          sprayBtn.disabled = true;
          sprayBtn.textContent = 'Water Spray (DISARMED)';
          sprayBtn.style.background = 'transparent';
          sprayBtn.style.color = '#ef4444';
        }
      }
    }

    // 1. Render RGB Aerial Canopy View
    if (canvasRgb) {
      const ctx = canvasRgb.getContext('2d', { willReadFrequently: true });
      const w = canvasRgb.width;
      const h = canvasRgb.height;

      if (state.cameraActive && state.cameraSource === 'webcam') {
        const videoEl = document.getElementById('webcam-video');
        if (videoEl && videoEl.readyState >= 2) {
          ctx.drawImage(videoEl, 0, 0, w, h);
          analyzeFrameForFire(ctx, w, h);
        } else {
          drawStandbyHUD(ctx, w, h, 'CONNECTING TO DEVICE CAMERA...', 'Authorizing video media stream from browser', 'DEVICE: LAPTOP WEBCAM / USB CAPTURE');
        }
      } else if (state.cameraActive && state.cameraSource === 'python_gcs') {
        const imgEl = document.getElementById('py-stream-img');
        if (imgEl && imgEl.complete && imgEl.naturalWidth > 0) {
          ctx.drawImage(imgEl, 0, 0, w, h);
        } else {
          drawStandbyHUD(ctx, w, h, 'PYTHON YOLO GCS FEED — STANDBY', 'Waiting for http://localhost:5050/video_feed', 'RUN: python3 ai_pipeline/dashboard/app.py');
        }
      } else if (!isLive && !isSim && !state.cameraActive) {
        drawStandbyHUD(ctx, w, h, 'AERIAL RGB CAMERA — STANDBY', 'Click "Start Live Camera" or select Python GCS stream', 'SSID: SKYFIGHTER_GATEWAY | ws://192.168.4.1:8080');
      } else {
        // Dark lush forest gradient
        const bg = ctx.createLinearGradient(0, 0, w, h);
        bg.addColorStop(0, '#0c1a12');
        bg.addColorStop(1, '#08120d');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);

        // Draw stylized pine canopy textures
        ctx.fillStyle = '#162e20';
        for (let i = 0; i < 40; i++) {
          const x = (Math.sin(i * 13 + tick * 0.05) * 0.5 + 0.5) * w;
          const y = (Math.cos(i * 7 + tick * 0.05) * 0.5 + 0.5) * h;
          ctx.beginPath();
          ctx.arc(x, y, 16 + (i % 10), 0, Math.PI * 2);
          ctx.fill();
        }

        // Draw wildfire smoke & flame if scenario active
        if (state.activeScenario === 'fire_smoke' || state.activeScenario === 'smoke_plume') {
          const fireX = w * 0.62;
          const fireY = h * 0.45;

          // Animated smoke plume
          for (let j = 0; j < 12; j++) {
            const plumeAge = (tick * 1.5 + j * 0.4) % 8;
            const py = fireY - plumeAge * 28;
            const px = fireX + Math.sin(plumeAge * 1.5) * 22;
            const r = 20 + plumeAge * 14;

            ctx.fillStyle = `rgba(180, 180, 180, ${Math.max(0, 0.4 - plumeAge * 0.05)})`;
            ctx.beginPath();
            ctx.arc(px, py, r, 0, Math.PI * 2);
            ctx.fill();
          }

          // Active flame glow
          if (state.activeScenario === 'fire_smoke') {
            const flameGlow = ctx.createRadialGradient(fireX, fireY, 5, fireX, fireY, 65);
            flameGlow.addColorStop(0, '#ffffff');
            flameGlow.addColorStop(0.3, '#ffaa00');
            flameGlow.addColorStop(0.7, '#ff3b30');
            flameGlow.addColorStop(1, 'rgba(255, 59, 48, 0)');
            ctx.fillStyle = flameGlow;
            ctx.beginPath();
            ctx.arc(fireX, fireY, 65, 0, Math.PI * 2);
            ctx.fill();
          }

          // Render Edge AI Bounding Boxes matching diagram flow
          if (state.showAiBoxes) {
            // Fire Bounding Box
            if (state.activeScenario === 'fire_smoke') {
              ctx.strokeStyle = '#ff3b30';
              ctx.lineWidth = 2;
              ctx.strokeRect(fireX - 45, fireY - 45, 90, 90);

              ctx.fillStyle = 'rgba(255, 59, 48, 0.85)';
              ctx.fillRect(fireX - 45, fireY - 70, 120, 22);
              ctx.fillStyle = '#ffffff';
              ctx.font = 'bold 11px monospace';
              ctx.fillText('FIRE: 0.94 (HIGH)', fireX - 40, fireY - 55);
            }

            // Smoke Bounding Box
            ctx.strokeStyle = '#ffaa00';
            ctx.lineWidth = 2;
            ctx.strokeRect(fireX - 80, fireY - 140, 140, 100);

            ctx.fillStyle = 'rgba(255, 170, 0, 0.85)';
            ctx.fillRect(fireX - 80, fireY - 165, 130, 22);
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 11px monospace';
            ctx.fillText('SMOKE: 0.88 (PLUME)', fireX - 75, fireY - 150);
          }
        }
      }

      // Render Water Spray Effect overlay if triggered
      if (state.waterPumpSprayActive) {
        state.waterPumpCountdown -= 0.03;
        if (state.waterPumpCountdown <= 0) {
          state.waterPumpSprayActive = false;
          state.waterPumpCountdown = 0;
          state.waterPumpCooldown = 5.0;
          logEvent('SYSTEM', 'Water spray sequence completed (3s). Cooling down.');
        }

        // Draw animated blue water droplets
        ctx.fillStyle = 'rgba(6, 182, 212, 0.7)';
        for (let p = 0; p < 25; p++) {
          const sx = w * 0.5 + (Math.sin(tick * 5 + p) * 120);
          const sy = h * 0.3 + ((tick * 15 + p * 20) % (h * 0.6));
          ctx.beginPath();
          ctx.arc(sx, sy, 4 + (p % 4), 0, Math.PI * 2);
          ctx.fill();
        }

        // Tactical HUD Banner
        ctx.fillStyle = 'rgba(6, 182, 212, 0.9)';
        ctx.fillRect(w / 2 - 160, h - 55, 320, 32);
        ctx.fillStyle = '#000000';
        ctx.font = 'bold 13px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`>>> WATER PUMP ACTIVE (${state.waterPumpCountdown.toFixed(1)}s) <<<`, w / 2, h - 34);
        ctx.textAlign = 'left';
      }
      if (state.waterPumpCooldown > 0) {
        state.waterPumpCooldown = Math.max(0, state.waterPumpCooldown - 0.03);
      }
    }

    // 2. Render Real-Time Pseudo-Thermal Canvas (Derived from Live ESP32-CAM RGB Video Luminance)
    const canvasPseudo = document.getElementById('canvas-thermal-pseudo') || canvasThermal;
    if (canvasPseudo) {
      const pCtx = canvasPseudo.getContext('2d', { willReadFrequently: true });
      const pw = canvasPseudo.width;
      const ph = canvasPseudo.height;

      const rgbImgEl = document.getElementById('thermal-rgb-img') || document.getElementById('drone-live-stream-img-ai');
      const isVideoLoaded = rgbImgEl && rgbImgEl.complete && rgbImgEl.naturalWidth > 0 && rgbImgEl.style.display !== 'none';

      if (isVideoLoaded) {
        try {
          pCtx.drawImage(rgbImgEl, 0, 0, pw, ph);
          const imgData = pCtx.getImageData(0, 0, pw, ph);
          const data = imgData.data;
          const gain = state.thermalGain || 1.0;
          const palette = state.thermalPalette || 'ironbow';

          // Convert each RGB pixel to luminance and map false color
          for (let i = 0; i < data.length; i += 4) {
            const r = data[i];
            const g = data[i + 1];
            const b = data[i + 2];
            // Standard perceptual optical luminance
            const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0 * gain;
            const rgb = getThermalColor(lum, palette);
            data[i] = rgb[0];
            data[i + 1] = rgb[1];
            data[i + 2] = rgb[2];
          }
          pCtx.putImageData(imgData, 0, 0);

          // Render AI Detection bounding boxes & species labels over pseudo-thermal view
          if (state.lastVisionTelemetry && state.lastVisionTelemetry.detections) {
            state.lastVisionTelemetry.detections.forEach(det => {
              if (det.bbox && det.bbox.length === 4) {
                const [bx1, by1, bx2, by2] = det.bbox;
                const sx = pw / 640;
                const sy = ph / 480;
                pCtx.strokeStyle = det.category === 'Fire' ? '#ef4444' : (det.category === 'Person' ? '#22c55e' : '#00d4ff');
                pCtx.lineWidth = 2;
                pCtx.strokeRect(bx1 * sx, by1 * sy, (bx2 - bx1) * sx, (by2 - by1) * sy);

                pCtx.fillStyle = 'rgba(0,0,0,0.75)';
                pCtx.fillRect(bx1 * sx, Math.max(0, by1 * sy - 20), 130, 18);
                pCtx.fillStyle = '#ffffff';
                pCtx.font = 'bold 11px monospace';
                pCtx.fillText(`${det.class} ${Math.round(det.confidence * 100)}%`, bx1 * sx + 4, Math.max(14, by1 * sy - 6));
              }
            });
          }
        } catch (e) {
          // Fallback if cross-origin image blocks getImageData
          drawStandbyHUD(pCtx, pw, ph, 'PSEUDO-THERMAL HEATMAP ACTIVE', 'Luminance mapping from live ESP32-CAM (TY-OV3660)', 'LUMINANCE: 1.0x GAIN | TEMPERATURE: SENSOR UNAVAILABLE');
        }
      } else {
        drawStandbyHUD(pCtx, pw, ph, 'PSEUDO-THERMAL HEATMAP — STANDBY', 'Waiting for live ESP32-CAM stream (http://192.168.4.1/stream)', 'TEMPERATURE: SENSOR UNAVAILABLE (Luminance mapping active)');
      }
    }

    // 3. Offline Canvas Fallback ONLY when Leaflet is unavailable (no synthetic sine-wave movement)
    if (canvasMap && typeof window.L === 'undefined') {
      drawFallbackGpsCanvas(canvasMap, mCtx => drawStandbyHUD(mCtx, canvasMap.width, canvasMap.height, 'GPS OFFLINE / NO LEAFLET MAP', 'Connect Ethernet internet for OpenStreetMap tiles', 'NEO-7M coordinates will still plot here when fixed'));
    }

    requestAnimationFrame(renderFrame);
  }

  requestAnimationFrame(renderFrame);

  // ========================================================
  // INTERACTIVE GPS TRACKING MAP (LEAFLET + OFFLINE CANVAS FALLBACK)
  // ========================================================
  let leafletMap = null;
  let leafletDroneMarker = null;
  let leafletLastFixMarker = null;
  let leafletTrailLine = null;
  let leafletTileLayer = null;
  let mapAutoCenteredOnce = false;

  const btnCenterDrone = document.getElementById('btn-map-center-drone');
  const btnClearPins = document.getElementById('btn-map-clear-pins');

  function ensureLeafletMap() {
    const mapDiv = document.getElementById('leaflet-tactical-map');
    const fallbackCanvas = document.getElementById('canvas-tactical-map');
    if (!mapDiv || typeof window.L === 'undefined') {
      if (mapDiv) mapDiv.style.display = 'none';
      if (fallbackCanvas) fallbackCanvas.style.display = 'block';
      return null;
    }

    if (fallbackCanvas) fallbackCanvas.style.display = 'none';
    mapDiv.style.display = 'block';

    if (!leafletMap) {
      leafletMap = window.L.map(mapDiv, {
        center: [20.5937, 78.9629],
        zoom: 4,
        zoomControl: true,
        attributionControl: true
      });
      leafletTileLayer = window.L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
        maxZoom: 19,
        subdomains: 'abcd',
        attribution: '&copy; OpenStreetMap &copy; CARTO'
      });
      leafletTileLayer.addTo(leafletMap);
      leafletTrailLine = window.L.polyline([], {
        color: '#00d4ff',
        weight: 3,
        opacity: 0.85
      }).addTo(leafletMap);
    }
    return leafletMap;
  }

  function drawFallbackGpsCanvas(canvas, drawStandbyFn) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const g = state.telemetry.gps;
    const gValid = Boolean(g && g.valid && typeof g.latitude === 'number' && typeof g.longitude === 'number');
    const pts = (state.gpsTrail || []).filter(p => !state.trailClearedAtMs || p.timestamp >= state.trailClearedAtMs);

    if (!gValid && !state.lastValidGpsFix) {
      drawStandbyFn(ctx);
      return;
    }

    ctx.fillStyle = '#0a0f18';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    for (let x = 0; x < w; x += 50) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
    for (let y = 0; y < h; y += 50) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }

    const activePt = gValid ? { latitude: g.latitude, longitude: g.longitude } : state.lastValidGpsFix;
    const allPts = pts.length > 0 ? pts : [activePt];
    const lats = allPts.map(p => p.latitude);
    const lons = allPts.map(p => p.longitude);
    const minLat = Math.min(...lats) - 0.0005;
    const maxLat = Math.max(...lats) + 0.0005;
    const minLon = Math.min(...lons) - 0.0005;
    const maxLon = Math.max(...lons) + 0.0005;
    const project = (lat, lon) => ({
      x: 80 + ((lon - minLon) / Math.max(1e-6, maxLon - minLon)) * (w - 160),
      y: h - 80 - ((lat - minLat) / Math.max(1e-6, maxLat - minLat)) * (h - 160)
    });

    if (allPts.length > 1) {
      ctx.strokeStyle = '#00d4ff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      allPts.forEach((p, idx) => {
        const pt = project(p.latitude, p.longitude);
        if (idx === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      });
      ctx.stroke();
    }

    const curr = project(activePt.latitude, activePt.longitude);
    ctx.fillStyle = gValid ? '#00d4ff' : '#f59e0b';
    ctx.beginPath();
    ctx.arc(curr.x, curr.y, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 12px monospace';
    ctx.fillText(`${activePt.latitude.toFixed(6)}, ${activePt.longitude.toFixed(6)}`, curr.x + 14, curr.y + 4);
  }

  window.skyRefreshMapView = function () {
    const map = ensureLeafletMap();
    if (map) {
      map.invalidateSize();
    }
    window.skyUpdateGpsMap();
  };

  window.skyUpdateGpsMap = function () {
    const g = state.telemetry.gps;
    const gValid = Boolean(
      (state.isConnected || state.isSimulation) &&
      g && g.valid &&
      typeof g.latitude === 'number' && typeof g.longitude === 'number' &&
      !(g.latitude === 0 && g.longitude === 0)
    );
    const lastFix = state.lastValidGpsFix;
    const offlineBanner = document.getElementById('map-offline-banner');
    const offlineReason = document.getElementById('map-offline-reason');
    const btnGoogle = document.getElementById('btn-map-open-google');

    if (offlineBanner && offlineReason) {
      if (gValid) {
        offlineBanner.style.display = 'none';
      } else {
        offlineBanner.style.display = 'flex';
        offlineReason.textContent = lastFix
          ? `GPS SIGNAL NOT AVAILABLE — Showing last known location from ${new Date(lastFix.timestamp).toLocaleTimeString()}`
          : 'GPS SIGNAL NOT AVAILABLE — NEO-7M requires clear sky view outdoors';
      }
    }

    const googleTarget = gValid ? g : lastFix;
    if (btnGoogle) {
      if (googleTarget && typeof googleTarget.latitude === 'number' && typeof googleTarget.longitude === 'number') {
        btnGoogle.href = `https://www.google.com/maps?q=${googleTarget.latitude},${googleTarget.longitude}`;
        btnGoogle.classList.remove('hidden');
      } else {
        btnGoogle.classList.add('hidden');
      }
    }

    const map = ensureLeafletMap();
    if (!map) return;

    const trailPoints = (state.gpsTrail || [])
      .filter(p => !state.trailClearedAtMs || p.timestamp >= state.trailClearedAtMs)
      .filter(p => typeof p.latitude === 'number' && typeof p.longitude === 'number' && !(p.latitude === 0 && p.longitude === 0))
      .map(p => [p.latitude, p.longitude]);

    if (gValid) {
      const lastTrail = trailPoints[trailPoints.length - 1];
      if (!lastTrail || Math.abs(lastTrail[0] - g.latitude) > 0.00001 || Math.abs(lastTrail[1] - g.longitude) > 0.00001) {
        trailPoints.push([g.latitude, g.longitude]);
      }
    }
    if (leafletTrailLine) {
      leafletTrailLine.setLatLngs(trailPoints);
    }

    if (gValid) {
      if (leafletLastFixMarker) {
        map.removeLayer(leafletLastFixMarker);
        leafletLastFixMarker = null;
      }
      const droneIcon = window.L.divIcon({
        className: 'skyfighter-leaflet-drone-icon',
        html: '<div style="width:28px;height:28px;border-radius:50%;background:rgba(0,212,255,0.22);border:2px solid #00d4ff;display:flex;align-items:center;justify-content:center;color:#00d4ff;font-size:14px;box-shadow:0 0 12px rgba(0,212,255,0.75);">▲</div>',
        iconSize: [28, 28],
        iconAnchor: [14, 14]
      });
      if (!leafletDroneMarker) {
        leafletDroneMarker = window.L.marker([g.latitude, g.longitude], { icon: droneIcon }).addTo(map);
      } else {
        leafletDroneMarker.setLatLng([g.latitude, g.longitude]);
      }
      leafletDroneMarker.bindPopup(
        `<strong>SKYFIGHTER Drone</strong><br>${g.latitude.toFixed(6)}, ${g.longitude.toFixed(6)}<br>Sats: ${g.satellites || 0}`
      );
      if (!mapAutoCenteredOnce) {
        mapAutoCenteredOnce = true;
        map.setView([g.latitude, g.longitude], 17);
      } else {
        map.panTo([g.latitude, g.longitude], { animate: true, duration: 0.4 });
      }
    } else {
      if (leafletDroneMarker) {
        map.removeLayer(leafletDroneMarker);
        leafletDroneMarker = null;
      }
      if (lastFix && typeof lastFix.latitude === 'number' && typeof lastFix.longitude === 'number') {
        const lastIcon = window.L.divIcon({
          className: 'skyfighter-leaflet-drone-icon',
          html: '<div style="width:22px;height:22px;border-radius:50%;background:rgba(245,158,11,0.25);border:2px dashed #f59e0b;display:flex;align-items:center;justify-content:center;color:#f59e0b;font-size:12px;">◉</div>',
          iconSize: [22, 22],
          iconAnchor: [11, 11]
        });
        if (!leafletLastFixMarker) {
          leafletLastFixMarker = window.L.marker([lastFix.latitude, lastFix.longitude], { icon: lastIcon }).addTo(map);
        } else {
          leafletLastFixMarker.setLatLng([lastFix.latitude, lastFix.longitude]);
        }
        leafletLastFixMarker.bindPopup(
          `<strong>Last Known Location</strong><br>${lastFix.latitude.toFixed(6)}, ${lastFix.longitude.toFixed(6)}<br>${new Date(lastFix.timestamp).toLocaleTimeString()}`
        );
      }
    }
  };

  if (btnCenterDrone) {
    btnCenterDrone.addEventListener('click', () => {
      const g = state.telemetry.gps;
      const target = (g && g.valid && g.latitude !== null) ? g : state.lastValidGpsFix;
      const map = ensureLeafletMap();
      if (map && target && typeof target.latitude === 'number' && typeof target.longitude === 'number') {
        map.setView([target.latitude, target.longitude], Math.max(map.getZoom(), 17), { animate: true });
        logEvent('SYSTEM', `Map centered on ${target.latitude.toFixed(6)}, ${target.longitude.toFixed(6)}`);
      } else {
        logEvent('SYSTEM', 'Cannot center map: no valid NEO-7M GPS fix received yet.');
      }
    });
  }

  if (btnClearPins) {
    btnClearPins.addEventListener('click', () => {
      state.trailClearedAtMs = Date.now();
      state.gpsTrail = [];
      if (leafletTrailLine) leafletTrailLine.setLatLngs([]);
      logEvent('SYSTEM', 'Cleared map GPS breadcrumb trail.');
    });
  }

  // Wire scenario, camera and AI controls
  const selScenario = document.getElementById('select-cam-scenario');
  if (selScenario) {
    selScenario.addEventListener('change', (e) => {
      state.activeScenario = e.target.value;
      logEvent('SYSTEM', `Camera simulation scenario set to: ${state.activeScenario}`);
    });
  }

  const btnToggleAi = document.getElementById('btn-toggle-ai-boxes');
  if (btnToggleAi) {
    btnToggleAi.addEventListener('click', () => {
      state.showAiBoxes = !state.showAiBoxes;
      btnToggleAi.textContent = `AI Bounding Boxes: ${state.showAiBoxes ? 'ON' : 'OFF'}`;
      btnToggleAi.classList.toggle('active', state.showAiBoxes);
    });
  }

  // ========================================================
  // DRONE VISION & AI OBJECT DETECTION SUITE
  // ========================================================
  let visionBackendUrl = localStorage.getItem('skyfighter_backend_url') || 'http://localhost:8000';
  let isStreamRunning = false;
  let isOverlayAnnotated = true;
  let visionWs = null;
  let visionPollTimer = null;
  let lastHazardAudioTime = 0;

  const streamImg = document.getElementById('drone-live-stream-img');
  const streamImgAi = document.getElementById('drone-live-stream-img-ai');
  const offlineBox = document.getElementById('cam-offline-box');
  const offlineBoxAi = document.getElementById('cam-fallback-box-ai');
  const btnToggleCamera = document.getElementById('btn-toggle-camera');
  const btnToggleCameraAi = document.getElementById('btn-toggle-camera-ai');
  const btnToggleAnnotated = document.getElementById('btn-toggle-annotated');
  const btnToggleAnnotatedAi = document.getElementById('btn-toggle-annotated-ai');
  const btnFullscreen = document.getElementById('btn-camera-fullscreen');
  const btnFullscreenAi = document.getElementById('btn-camera-fullscreen-ai');
  const btnSnapshot = document.getElementById('btn-cam-snapshot');
  const btnSnapshotAi = document.getElementById('btn-cam-snapshot-ai');
  const selCamSource = document.getElementById('select-cam-source');
  const selCamSourceAi = document.getElementById('select-cam-source-ai');
  const esp32Group = document.getElementById('esp32-url-group');
  const esp32GroupAi = document.getElementById('esp32-url-group-ai');
  const inputEsp32Url = document.getElementById('input-esp32-url');
  const inputEsp32UrlAi = document.getElementById('input-esp32-url-ai');
  const btnApplyEsp32Url = document.getElementById('btn-apply-esp32-url');
  const btnApplyEsp32UrlAi = document.getElementById('btn-apply-esp32-url-ai');
  const inputBackendUrl = document.getElementById('input-backend-url');
  const inputBackendUrlAi = document.getElementById('input-backend-url-ai');
  const btnReconnectVision = document.getElementById('btn-reconnect-vision');
  const btnQuickSwitchSim = document.getElementById('btn-quick-switch-sim');
  const btnSaveThresholds = document.getElementById('btn-save-thresholds');
  const btnSaveThresholdsAi = document.getElementById('btn-save-thresholds-ai');
  const btnTestAlert = document.getElementById('btn-test-alert');
  const btnTestAlertAi = document.getElementById('btn-test-alert-ai');
  const btnClearAlerts = document.getElementById('btn-clear-alerts');
  const btnClearAlertsAi = document.getElementById('btn-clear-alerts-ai');
  const btnWaterSpray = document.getElementById('btn-water-spray');
  const btnWaterSprayAi = document.getElementById('btn-water-spray-ai');

  [inputBackendUrl, inputBackendUrlAi].forEach(inp => {
    if (inp) {
      inp.value = visionBackendUrl;
      inp.addEventListener('change', (e) => {
        visionBackendUrl = e.target.value.trim().replace(/\/+$/, '');
        localStorage.setItem('skyfighter_backend_url', visionBackendUrl);
        if (inputBackendUrl) inputBackendUrl.value = visionBackendUrl;
        if (inputBackendUrlAi) inputBackendUrlAi.value = visionBackendUrl;
        logEvent('SYSTEM', `Drone Vision backend URL updated: ${visionBackendUrl}`);
        if (isStreamRunning) startVisionStream();
      });
    }
  });

  function formatUptime(seconds) {
    const s = Math.floor(seconds % 60);
    const m = Math.floor((seconds / 60) % 60);
    const h = Math.floor(seconds / 3600);
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }

  function connectVisionWebSocket() {
    if (visionWs) {
      try { visionWs.close(); } catch (e) {}
      visionWs = null;
    }

    try {
      const wsUrl = visionBackendUrl.replace(/^http/, 'ws') + '/ws/detections';
      if (window.location.protocol === 'https:' && wsUrl.startsWith('ws://')) {
        return; // Insecure WebSocket cannot be initiated from HTTPS origin
      }
      visionWs = new WebSocket(wsUrl);

      visionWs.onopen = () => {
        const badge = document.getElementById('cam-connection-badge');
        if (badge) {
          badge.textContent = 'ONLINE';
          badge.style.background = '#22c55e';
        }
      };

      visionWs.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'telemetry') {
            updateVisionUI(data);
          }
        } catch (e) {}
      };

      visionWs.onerror = () => {
        const badge = document.getElementById('cam-connection-badge');
        if (badge) {
          badge.textContent = 'CONNECTING...';
          badge.style.background = '#f59e0b';
        }
      };

      visionWs.onclose = () => {
        // Will be reconnected by periodic polling loop if needed
      };
    } catch (err) {
      console.warn('Vision WebSocket unavailable:', err);
    }
  }

  function updateVisionUI(data) {
    state.lastVisionTelemetry = data;
    updateWildlifeThreatTable(data.wildlife_assessments, data.model_connected !== false);

    // Hazard notifications from AI detections
    if (data.wildlife_assessments && data.wildlife_assessments.length > 0) {
      data.wildlife_assessments.forEach(item => {
        if (item.threat_category === 'CRITICAL' || item.threat_category === 'HIGH') {
          addActiveAlert({
            id: 'ALERT-WILD-' + item.species.toUpperCase(),
            severity: item.threat_category,
            source_type: 'AI_VISION',
            title: `${item.threat_category} Threat: ${item.species} Sighted`,
            description: `${item.threat_reason}. Recommended: ${item.action}`,
            timeStr: new Date().toLocaleTimeString(),
            coords: 'SECTOR ALPHA (CANOPY)',
            sensor_detail: `YOLOv8 AI: ${item.confidence}%`
          });
        }
      });
    }

    if (data.fire_alert_active) {
      addActiveAlert({
        id: 'ALERT-AI-FIRE',
        severity: 'CRITICAL',
        source_type: 'AI_VISION',
        title: 'YOLO Vision: Active Fire Locked',
        description: 'Persistent optical combustion signature confirmed by YOLOv8 fine-tuned model.',
        timeStr: new Date().toLocaleTimeString(),
        coords: 'SECTOR ALPHA (CANOPY)',
        sensor_detail: 'YOLOv8 Fine-Tuned Fire Model'
      });
    }

    const cam = data.camera || {};
    const counts = data.counts || {};
    const cumulative = data.cumulative || {};

    // 1. Connection & HUD Badges (Update both Live Cam and AI Cam Stream)
    ['cam-connection-badge', 'cam-connection-badge-ai'].forEach(id => {
      const b = document.getElementById(id);
      if (b) {
        b.textContent = cam.connected ? 'ONLINE' : 'CONNECTING...';
        b.style.background = cam.connected ? '#22c55e' : '#f59e0b';
        b.style.color = cam.connected ? '#000000' : '#ffffff';
      }
    });

    ['cam-fps-badge', 'cam-fps-badge-ai'].forEach(id => {
      const b = document.getElementById(id);
      if (b) b.textContent = `${(cam.fps || 0).toFixed(1)} FPS`;
    });

    ['cam-res-badge', 'cam-res-badge-ai'].forEach(id => {
      const b = document.getElementById(id);
      if (b && cam.resolution) b.textContent = `${cam.resolution[0]}x${cam.resolution[1]}`;
    });

    ['cam-frame-age', 'cam-frame-age-ai'].forEach(id => {
      const b = document.getElementById(id);
      if (b) b.textContent = `AGE: ${cam.last_frame_age_ms || 0}ms`;
    });

    ['hud-source-label', 'hud-source-label-ai'].forEach(id => {
      const b = document.getElementById(id);
      if (b) b.textContent = `SRC: ${(cam.source || 'STREAM').toUpperCase()}`;
    });

    ['stat-camera-uptime', 'stat-camera-uptime-ai'].forEach(id => {
      const b = document.getElementById(id);
      if (b && cam.uptime_seconds) b.textContent = formatUptime(cam.uptime_seconds);
    });

    ['cam-status-text', 'cam-status-text-ai'].forEach(id => {
      const b = document.getElementById(id);
      if (b) b.textContent = cam.connected ? 'Live video link verified' : 'Connecting to source';
    });

    // 2. Monitoring Statistics Cards
    setElemText('stat-total-detections', cumulative.total || counts.Total || 0);
    setElemText('stat-total-detections-ai', cumulative.total || counts.Total || 0);
    setElemText('stat-people-detected', cumulative.people || counts.Person || 0);
    setElemText('stat-people-detected-ai', cumulative.people || counts.Person || 0);
    setElemText('stat-animals-detected', cumulative.animals || counts.Animal || 0);
    setElemText('stat-animals-detected-ai', cumulative.animals || counts.Animal || 0);
    setElemText('stat-fire-detected', cumulative.fire || counts.Fire || 0);
    setElemText('stat-fire-detected-ai', cumulative.fire || counts.Fire || 0);
    setElemText('stat-smoke-detected', cumulative.smoke || counts.Smoke || 0);
    setElemText('stat-smoke-detected-ai', cumulative.smoke || counts.Smoke || 0);

    // 3. Status Cards
    const pCount = counts.Person || 0;
    ['val-status-person', 'val-status-person-ai'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = pCount > 0 ? `DETECTED (${pCount})` : 'CLEAR';
    });
    ['sub-status-person', 'sub-status-person-ai'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = pCount > 0 ? 'Person in frame' : 'No personnel in FOV';
    });

    const aCount = counts.Animal || 0;
    const detections = data.detections || [];
    const animalDets = detections.filter(d => d.category === 'Animal');
    const speciesList = animalDets.map(d => d.class).join(', ');
    ['val-status-animal', 'val-status-animal-ai'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = aCount > 0 ? `ACTIVE (${aCount})` : 'CLEAR';
    });
    ['sub-status-animal', 'sub-status-animal-ai'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = speciesList ? `Species: ${speciesList}` : 'Wildlife safe';
    });

    ['val-status-fire', 'val-status-fire-ai'].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        if (data.fire_alert_active) {
          el.textContent = '! ALERT: LOCKED !';
          el.style.color = '#ef4444';
        } else if ((counts.Fire || 0) > 0) {
          el.textContent = `VERIFYING [${data.persistence}/${data.persistence_threshold}]`;
          el.style.color = '#f59e0b';
        } else {
          el.textContent = 'CLEAR';
          el.style.color = '#22c55e';
        }
      }
    });
    ['sub-status-fire', 'sub-status-fire-ai'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = `Persistence: ${data.persistence || 0}/${data.persistence_threshold || 6}`;
    });

    ['card-fire-stat', 'card-fire-stat-ai'].forEach(id => {
      const c = document.getElementById(id);
      if (c) {
        if (data.fire_alert_active) c.classList.add('pulse-alert');
        else c.classList.remove('pulse-alert');
      }
    });

    const sCount = counts.Smoke || 0;
    ['val-status-smoke', 'val-status-smoke-ai'].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.textContent = sCount > 0 ? 'PLUME DETECTED' : 'CLEAR';
        el.style.color = sCount > 0 ? '#f59e0b' : '#22c55e';
      }
    });
    ['sub-status-smoke', 'sub-status-smoke-ai'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = sCount > 0 ? 'Smoke aerosol active' : 'Atmosphere clear';
    });

    // 4. Overlaid HUD banner & Persistence
    ['ai-targets-summary', 'ai-targets-summary-ai'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = `TARGETS: ${counts.Total || 0}`;
    });
    ['ai-persistence-tag', 'ai-persistence-tag-ai'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = `VERIFYING: [${data.persistence || 0}/${data.persistence_threshold || 6}]`;
    });

    ['ai-detection-tag', 'ai-detection-tag-ai'].forEach(id => {
      const aiTag = document.getElementById(id);
      if (aiTag) {
        if (data.fire_alert_active) {
          aiTag.className = 'detection-pill alert';
          aiTag.textContent = '! CRITICAL FIRE ALERT: LOCKED !';
          aiTag.style.background = '#ef4444';
          aiTag.style.color = '#ffffff';
        } else if (data.persistence > 0) {
          aiTag.className = 'detection-pill';
          aiTag.textContent = `AI INFERENCE: VERIFYING [${data.persistence}/${data.persistence_threshold}]`;
          aiTag.style.background = '#f59e0b';
          aiTag.style.color = '#000000';
        } else {
          aiTag.className = 'detection-pill';
          aiTag.textContent = 'AI INFERENCE: PATROL (NORMAL)';
          aiTag.style.background = 'rgba(255, 107, 0, 0.7)';
          aiTag.style.color = '#ffffff';
        }
      }
    });

    // Audio buzzer alert with cooldown
    if (data.fire_alert_active) {
      const now = Date.now();
      if (now - lastHazardAudioTime > 10000) {
        lastHazardAudioTime = now;
        playBuzzer(true);
        logEvent('ALERT', 'CRITICAL FIRE DETECTED by YOLO Vision! Pilot arm and water spray enabled.');
      }
    }

    // Water spray button activation
    [btnWaterSpray, btnWaterSprayAi].forEach(btn => {
      if (!btn || state.waterPumpSprayActive) return;
      if (data.fire_alert_active && state.isArmed) {
        btn.disabled = false;
        btn.textContent = 'ACTIVATE WATER SPRAY (3s)';
        btn.style.background = '#ef4444';
        btn.style.color = '#ffffff';
      } else if (data.fire_alert_active) {
        btn.disabled = true;
        btn.textContent = 'SPRAY (REQUIRES PILOT ARM)';
        btn.style.color = '#ef4444';
      } else {
        btn.disabled = true;
        btn.textContent = 'Water Spray (DISARMED)';
        btn.style.background = 'transparent';
        btn.style.color = '#ef4444';
      }
    });

    // 5. Update Detection History Table
    fetchDetectionHistory();
  }

  function fetchDetectionHistory() {
    fetch(`${visionBackendUrl}/api/detections?limit=15`)
      .then(res => res.json())
      .then(data => {
        ['detection-history-tbody', 'detection-history-tbody-ai'].forEach(tbodyId => {
          const tbody = document.getElementById(tbodyId);
          if (!tbody || !data.events || data.events.length === 0) return;

          let html = '';
          data.events.forEach(ev => {
            const sevClass = ev.alert_severity === 'CRITICAL' ? 'badge-critical' : 'badge-severity';
            const sevStyle = ev.alert_severity === 'CRITICAL' ? 'background:#ef4444;color:#fff;' : 'background:#22c55e;color:#000;';
            const coordsText = (ev.gps_valid && Number.isFinite(ev.latitude) && Number.isFinite(ev.longitude))
              ? `<a href="https://www.google.com/maps?q=${ev.latitude},${ev.longitude}" target="_blank" rel="noopener noreferrer" style="color:#00d4ff;text-decoration:none;font-weight:bold;">📍 ${ev.latitude.toFixed(6)}, ${ev.longitude.toFixed(6)}</a>`
              : `<span style="color:#8a96aa;font-size:10px;">GPS SIGNAL NOT AVAILABLE</span>`;
            const speciesText = ev.species || ev.class_name;
            html += `<tr>
              <td style="font-family:monospace;color:#00d4ff;">#${ev.id}</td>
              <td style="font-family:monospace;font-size:11px;">${ev.timestamp}</td>
              <td><b>${speciesText}</b></td>
              <td><span style="color:#8a96aa;">${ev.category}</span></td>
              <td style="font-family:monospace;color:#22c55e;">${ev.confidence}%</td>
              <td>${coordsText}</td>
              <td><span class="${sevClass}" style="${sevStyle}padding:2px 6px;border-radius:4px;font-size:10px;font-weight:bold;">${ev.alert_severity}</span></td>
              <td><span style="color:#22c55e;font-size:11px;">VERIFIED</span></td>
            </tr>`;
          });
          tbody.innerHTML = html;
        });
      })
      .catch(() => {});
  }

  function getLocalGatewayUrl() {
    if ((window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') && window.location.port === '4000') {
      return window.location.origin;
    }
    return (localStorage.getItem('fireguardian_backend_url') || 'http://localhost:4000').replace(/\/+$/, '');
  }

  function setCamBadges(label, bg, color = '#000', statusText = '') {
    ['cam-connection-badge', 'cam-connection-badge-ai'].forEach(id => {
      const b = document.getElementById(id);
      if (b) {
        b.textContent = label;
        b.style.background = bg;
        b.style.color = color;
      }
    });
    if (statusText) {
      ['cam-status-text', 'cam-status-text-ai'].forEach(id => {
        const b = document.getElementById(id);
        if (b) b.textContent = statusText;
      });
    }
    const hdrCam = document.getElementById('cam-header-label');
    if (hdrCam) hdrCam.textContent = label === 'ONLINE' ? 'CAM: LIVE' : `CAM: ${label}`;
  }

  function normalizeDirectCamUrl(urlStr) {
    try {
      const u = new URL(urlStr);
      if (u.pathname === '/' || u.pathname === '') u.pathname = '/stream';
      return u.toString();
    } catch {
      return urlStr;
    }
  }

  function startVisionStream(overrideUrl = null, overrideSource = null) {
    isStreamRunning = true;
    const gwUrl = getLocalGatewayUrl();
    const activeSrc = overrideSource || (selCamSourceAi && selCamSourceAi.value) || (selCamSource && selCamSource.value) || 'esp32_relay';
    const rawCamUrl = (overrideUrl || (inputEsp32UrlAi && inputEsp32UrlAi.value) || (inputEsp32Url && inputEsp32Url.value) || state.cameraStreamUrl || 'http://192.168.4.1').trim();
    state.cameraStreamUrl = rawCamUrl;

    // Warn on HTTPS public deployment when trying plain HTTP local camera directly
    if (window.location.protocol === 'https:' && activeSrc === 'esp32_cam' && rawCamUrl.startsWith('http://')) {
      const errEl = document.getElementById('cam-fallback-err-ai');
      if (errEl) {
        errEl.innerHTML = '⚠️ Browser blocks direct <code>http://192.168.4.1/stream</code> on HTTPS pages (mixed content). Open <strong>http://localhost:4000/</strong> or switch Stream Source to <strong>Local Gateway Relay</strong>.';
      }
    }

    let streamUrl;
    if (activeSrc === 'fastapi_proxy') {
      streamUrl = `${visionBackendUrl}/api/camera/stream?annotated=${isOverlayAnnotated}&t=${Date.now()}`;
    } else if (activeSrc === 'esp32_cam') {
      const directUrl = normalizeDirectCamUrl(rawCamUrl);
      const sep = directUrl.includes('?') ? '&' : '?';
      streamUrl = `${directUrl}${sep}t=${Date.now()}`;
    } else {
      streamUrl = `${gwUrl}/api/video/live?url=${encodeURIComponent(rawCamUrl)}&t=${Date.now()}`;
    }

    setCamBadges('CONNECTING...', '#f59e0b', '#000', `Connecting to ${activeSrc === 'esp32_cam' ? rawCamUrl : gwUrl}...`);

    const thermalRgbImg = document.getElementById('thermal-rgb-img');
    [streamImg, streamImgAi, thermalRgbImg].forEach(img => {
      if (img) {
        img.onload = () => {
          img.style.display = 'block';
          if (offlineBox) offlineBox.style.display = 'none';
          if (offlineBoxAi) offlineBoxAi.style.display = 'none';
          setCamBadges('ONLINE', '#22c55e', '#000', 'Live MJPEG camera stream verified');
        };
        img.onerror = () => {
          img.style.display = 'none';
          if (offlineBox) offlineBox.style.display = 'flex';
          if (offlineBoxAi) offlineBoxAi.style.display = 'flex';
          const errEl = document.getElementById('cam-fallback-err-ai');
          if (errEl) {
            errEl.innerHTML = `Camera stream unreachable at <code>${rawCamUrl}</code>. Verify Wi-Fi is connected to <strong>FIRE-GUARDIAN-CAM</strong>.`;
          }
          setCamBadges('OFFLINE', '#ef4444', '#fff', 'Camera unreachable — check FIRE-GUARDIAN-CAM Wi-Fi');
        };
        img.src = streamUrl;
        img.style.display = 'block';
      }
    });

    if (canvasRgb) canvasRgb.style.display = 'none';
    if (offlineBox) offlineBox.style.display = 'none';
    if (offlineBoxAi) offlineBoxAi.style.display = 'none';

    [btnToggleCamera, btnToggleCameraAi].forEach(btn => {
      if (btn) {
        btn.textContent = '⏹ Stop Live Camera';
        btn.style.background = '#ef4444';
      }
    });

    if (visionPollTimer) clearInterval(visionPollTimer);

    if (activeSrc === 'fastapi_proxy') {
      connectVisionWebSocket();
      visionPollTimer = setInterval(() => {
        fetch(`${visionBackendUrl}/api/camera/status`)
          .then(r => r.json())
          .then(camStatus => {
            fetch(`${visionBackendUrl}/api/detections/latest`)
              .then(r => r.json())
              .then(detLatest => {
                updateVisionUI({
                  camera: camStatus,
                  detections: detLatest.active_detections,
                  counts: detLatest.counts,
                  persistence: detLatest.persistence,
                  persistence_threshold: detLatest.persistence_threshold,
                  fire_alert_active: detLatest.fire_alert_active,
                  cumulative: detLatest.cumulative_statistics
                });
              }).catch(() => {});
          }).catch(() => {
            setCamBadges('OFFLINE', '#ef4444', '#fff', 'AI Vision service (:8000) offline');
          });
      }, 1500);
    } else {
      visionPollTimer = setInterval(() => {
        fetch(`${gwUrl}/api/camera/status`)
          .then(r => r.json())
          .then(res => {
            const cam = res?.camera;
            if (cam && cam.online) {
              setCamBadges('ONLINE', '#22c55e', '#000', `Streaming ${cam.fps ? cam.fps + ' FPS ' : ''}(${cam.resolution || '640x480'})`);
            }
          })
          .catch(() => {});
      }, 2500);
    }

    logEvent('SYSTEM', `Camera stream started (${activeSrc}: ${rawCamUrl})`);
  }

  function stopVisionStream() {
    isStreamRunning = false;
    const thermalRgbImg = document.getElementById('thermal-rgb-img');
    [streamImg, streamImgAi, thermalRgbImg].forEach(img => {
      if (img) {
        img.onload = null;
        img.onerror = null;
        img.src = '';
        img.style.display = 'none';
      }
    });

    if (canvasRgb) canvasRgb.style.display = 'block';
    if (offlineBox) offlineBox.style.display = 'flex';
    if (offlineBoxAi) offlineBoxAi.style.display = 'flex';
    setCamBadges('STANDBY', '#64748b', '#fff', 'Stream stopped by operator');

    [btnToggleCamera, btnToggleCameraAi].forEach(btn => {
      if (btn) {
        btn.textContent = '▶ START STREAM';
        btn.style.background = '#2563eb';
      }
    });

    if (visionWs) {
      try { visionWs.close(); } catch (e) {}
      visionWs = null;
    }
    if (visionPollTimer) {
      clearInterval(visionPollTimer);
      visionPollTimer = null;
    }

    logEvent('SYSTEM', 'Live camera stream stopped.');
  }

  [btnToggleCamera, btnToggleCameraAi].forEach(btn => {
    if (btn) {
      btn.addEventListener('click', () => {
        if (isStreamRunning) {
          stopVisionStream();
        } else {
          startVisionStream();
        }
      });
    }
  });

  [btnToggleAnnotated, btnToggleAnnotatedAi].forEach(btn => {
    if (btn) {
      btn.addEventListener('click', () => {
        isOverlayAnnotated = !isOverlayAnnotated;
        const txt = `Overlay: ${isOverlayAnnotated ? 'ANNOTATED HUD' : 'RAW FEED'}`;
        if (btnToggleAnnotated) {
          btnToggleAnnotated.textContent = txt;
          btnToggleAnnotated.classList.toggle('active', isOverlayAnnotated);
        }
        if (btnToggleAnnotatedAi) {
          btnToggleAnnotatedAi.textContent = txt;
          btnToggleAnnotatedAi.classList.toggle('active', isOverlayAnnotated);
        }
        if (isStreamRunning) {
          const streamUrl = `${visionBackendUrl}/api/camera/stream?annotated=${isOverlayAnnotated}&t=${Date.now()}`;
          if (streamImg) streamImg.src = streamUrl;
          if (streamImgAi) streamImgAi.src = streamUrl;
        }
      });
    }
  });

  [btnFullscreen, btnFullscreenAi].forEach(btn => {
    if (btn) {
      btn.addEventListener('click', () => {
        const container = document.getElementById('camera-viewport-container-ai') || document.getElementById('camera-viewport-container');
        if (!container) return;
        if (!document.fullscreenElement) {
          container.requestFullscreen().catch(err => alert(`Fullscreen error: ${err.message}`));
        } else {
          document.exitFullscreen();
        }
      });
    }
  });

  [btnSnapshot, btnSnapshotAi].forEach(btn => {
    if (btn) {
      btn.addEventListener('click', () => {
        const a = document.createElement('a');
        a.href = `${visionBackendUrl}/api/camera/stream?annotated=${isOverlayAnnotated}&snapshot=${Date.now()}`;
        a.target = '_blank';
        a.click();
        logEvent('SYSTEM', 'Camera snapshot frame captured.');
      });
    }
  });

  [selCamSource, selCamSourceAi].forEach(sel => {
    if (sel) {
      sel.addEventListener('change', (e) => {
        const src = e.target.value;
        if (selCamSource) selCamSource.value = src;
        if (selCamSourceAi) selCamSourceAi.value = src;
        const showUrl = (src === 'esp32_cam' || src === 'esp32_relay');
        if (esp32Group) esp32Group.style.display = showUrl ? 'flex' : 'none';
        if (esp32GroupAi) esp32GroupAi.style.display = showUrl ? 'flex' : 'none';
        logEvent('SYSTEM', `Camera source switched to: ${src.toUpperCase()}`);
        if (isStreamRunning) startVisionStream(null, src);
      });
    }
  });

  [btnApplyEsp32Url, btnApplyEsp32UrlAi].forEach(btn => {
    if (btn) {
      btn.addEventListener('click', () => {
        const url = ((inputEsp32Url && inputEsp32Url.value) || (inputEsp32UrlAi && inputEsp32UrlAi.value) || 'http://192.168.4.1/stream').trim();
        state.cameraStreamUrl = url;
        const gwUrl = getLocalGatewayUrl();
        fetch(`${gwUrl}/api/camera/source`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url })
        }).catch(() => {});
        logEvent('SYSTEM', `ESP32-CAM stream URL updated: ${url}`);
        startVisionStream(url);
      });
    }
  });

  if (btnReconnectVision) {
    btnReconnectVision.addEventListener('click', () => startVisionStream());
  }

  const btnRetry8000 = document.getElementById('btn-retry-stream-8000');
  if (btnRetry8000) {
    btnRetry8000.addEventListener('click', () => {
      if (selCamSourceAi) selCamSourceAi.value = 'fastapi_proxy';
      startVisionStream(null, 'fastapi_proxy');
    });
  }

  const btnRetryRelay = document.getElementById('btn-retry-stream-relay');
  if (btnRetryRelay) {
    btnRetryRelay.addEventListener('click', () => {
      if (selCamSourceAi) selCamSourceAi.value = 'esp32_relay';
      startVisionStream(null, 'esp32_relay');
    });
  }

  if (btnQuickSwitchSim) {
    btnQuickSwitchSim.addEventListener('click', () => {
      if (selCamSource) {
        selCamSource.value = 'simulation';
        selCamSource.dispatchEvent(new Event('change'));
      }
      if (selCamSourceAi) {
        selCamSourceAi.value = 'simulation';
        selCamSourceAi.dispatchEvent(new Event('change'));
      }
    });
  }

  // Threshold controls (sync both screens)
  function bindRangePair(sliderId1, sliderId2, labelId1, labelId2) {
    const s1 = document.getElementById(sliderId1);
    const s2 = document.getElementById(sliderId2);
    const l1 = document.getElementById(labelId1);
    const l2 = document.getElementById(labelId2);

    [s1, s2].forEach(slider => {
      if (!slider) return;
      slider.addEventListener('input', (e) => {
        const val = e.target.value;
        if (s1) s1.value = val;
        if (s2) s2.value = val;
        if (l1) l1.textContent = `${val}%`;
        if (l2) l2.textContent = `${val}%`;
      });
    });
  }
  bindRangePair('thresh-fire', 'thresh-fire-ai', 'val-thresh-fire', 'val-thresh-fire-ai');
  bindRangePair('thresh-smoke', 'thresh-smoke-ai', 'val-thresh-smoke', 'val-thresh-smoke-ai');
  bindRangePair('thresh-person', 'thresh-person-ai', 'val-thresh-person', 'val-thresh-person-ai');
  bindRangePair('thresh-animal', 'thresh-animal-ai', 'val-thresh-animal', 'val-thresh-animal-ai');

  [btnSaveThresholds, btnSaveThresholdsAi].forEach(btn => {
    if (btn) {
      btn.addEventListener('click', () => {
        const rangeFire = document.getElementById('thresh-fire-ai') || document.getElementById('thresh-fire');
        const rangeSmoke = document.getElementById('thresh-smoke-ai') || document.getElementById('thresh-smoke');
        const rangePerson = document.getElementById('thresh-person-ai') || document.getElementById('thresh-person');
        const rangeAnimal = document.getElementById('thresh-animal-ai') || document.getElementById('thresh-animal');

        const payload = {
          conf_fire: rangeFire ? parseFloat(rangeFire.value) / 100 : 0.30,
          conf_smoke: rangeSmoke ? parseFloat(rangeSmoke.value) / 100 : 0.30,
          conf_person: rangePerson ? parseFloat(rangePerson.value) / 100 : 0.45,
          conf_animal: rangeAnimal ? parseFloat(rangeAnimal.value) / 100 : 0.40
        };
        fetch(`${visionBackendUrl}/api/detection/config`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }).then(r => r.json())
          .then(() => logEvent('SYSTEM', 'YOLO detection thresholds updated on backend.'))
          .catch(e => console.warn('Threshold save error:', e));
      });
    }
  });

  [btnTestAlert, btnTestAlertAi].forEach(btn => {
    if (btn) {
      btn.addEventListener('click', () => {
        playBuzzer(true);
        ['ai-detection-tag', 'ai-detection-tag-ai'].forEach(id => {
          const aiTag = document.getElementById(id);
          if (aiTag) {
            aiTag.className = 'detection-pill alert';
            aiTag.textContent = '! BENCH TEST FIRE ALERT: LOCKED !';
            aiTag.style.background = '#ef4444';
            setTimeout(() => {
              aiTag.className = 'detection-pill';
              aiTag.textContent = 'AI INFERENCE: PATROL (NORMAL)';
              aiTag.style.background = 'rgba(255, 107, 0, 0.7)';
            }, 3000);
          }
        });
        logEvent('ALERT', 'Manual Alert Buzzer Test triggered by pilot.');
      });
    }
  });

  [btnClearAlerts, btnClearAlertsAi].forEach(btn => {
    if (btn) {
      btn.addEventListener('click', () => {
        fetch(`${visionBackendUrl}/api/alerts/clear`, { method: 'POST' })
          .then(() => logEvent('SYSTEM', 'Active fire alerts cleared by pilot.'))
          .catch(() => {});
      });
    }
  });

  [btnWaterSpray, btnWaterSprayAi].forEach(btn => {
    if (btn) {
      btn.addEventListener('click', () => {
        if (!state.isArmed) {
          alert('SAFETY INTERLOCK: Pilot must ARM the drone before activating water spray!');
          return;
        }
        if (state.waterPumpCooldown > 0) {
          alert(`PUMP COOLDOWN: Please wait ${state.waterPumpCooldown.toFixed(1)}s before next spray.`);
          return;
        }
        state.waterPumpSprayActive = true;
        state.waterPumpCountdown = 3.0;
        logEvent('ALERT', 'WATER SPRAY ACTIVATED for 3 seconds on confirmed fire.');

        fetch(`${visionBackendUrl}/api/trigger_pump`, { method: 'POST' }).catch(() => {});
      });
    }
  });


  // ========================================================
  // FIRE GUARDIAN: THERMAL VIEW MODES, PALETTES & SENSOR CONTROLS
  // ========================================================
  const btnDual = document.getElementById('btn-thermal-view-dual');
  const btnPseudo = document.getElementById('btn-thermal-view-pseudo');
  const btnRgb = document.getElementById('btn-thermal-view-rgb');
  const thermalContainer = document.getElementById('thermal-display-container');
  const thermalRgbVp = document.getElementById('thermal-rgb-viewport');
  const thermalPseudoVp = document.getElementById('thermal-pseudo-viewport');

  if (btnDual && btnPseudo && btnRgb && thermalContainer) {
    btnDual.addEventListener('click', () => {
      btnDual.classList.add('active');
      btnPseudo.classList.remove('active');
      btnRgb.classList.remove('active');
      thermalContainer.style.gridTemplateColumns = '1fr 1fr';
      if (thermalRgbVp) thermalRgbVp.style.display = 'flex';
      if (thermalPseudoVp) thermalPseudoVp.style.display = 'flex';
    });
    btnPseudo.addEventListener('click', () => {
      btnPseudo.classList.add('active');
      btnDual.classList.remove('active');
      btnRgb.classList.remove('active');
      thermalContainer.style.gridTemplateColumns = '1fr';
      if (thermalRgbVp) thermalRgbVp.style.display = 'none';
      if (thermalPseudoVp) thermalPseudoVp.style.display = 'flex';
    });
    btnRgb.addEventListener('click', () => {
      btnRgb.classList.add('active');
      btnDual.classList.remove('active');
      btnPseudo.classList.remove('active');
      thermalContainer.style.gridTemplateColumns = '1fr';
      if (thermalRgbVp) thermalRgbVp.style.display = 'flex';
      if (thermalPseudoVp) thermalPseudoVp.style.display = 'none';
    });
  }

  const selThermalPalette = document.getElementById('select-thermal-palette');
  const paletteTag = document.getElementById('thermal-palette-name-tag');
  const legendGrad = document.getElementById('thermal-legend-gradient');

  if (selThermalPalette) {
    selThermalPalette.addEventListener('change', (e) => {
      state.thermalPalette = e.target.value;
      if (paletteTag) paletteTag.textContent = e.target.value.toUpperCase();
      if (legendGrad) {
        if (state.thermalPalette === 'inferno') {
          legendGrad.style.background = 'linear-gradient(90deg, #000000 0%, #3b0764 25%, #991b1b 50%, #f97316 75%, #fef08a 100%)';
        } else if (state.thermalPalette === 'rainbow') {
          legendGrad.style.background = 'linear-gradient(90deg, #0000ff 0%, #06b6d4 25%, #22c55e 50%, #eab308 75%, #ef4444 100%)';
        } else if (state.thermalPalette === 'whitehot') {
          legendGrad.style.background = 'linear-gradient(90deg, #000000 0%, #555555 35%, #aaaaaa 70%, #ffffff 100%)';
        } else {
          legendGrad.style.background = 'linear-gradient(90deg, #05051a 0%, #1e1b4b 20%, #4338ca 40%, #e11d48 65%, #f59e0b 85%, #ffffff 100%)';
        }
      }
    });
  }

  const sliderThresh = document.getElementById('slider-temp-thresh');
  const valThresh = document.getElementById('val-temp-threshold');
  if (sliderThresh && valThresh) {
    sliderThresh.addEventListener('input', (e) => {
      state.thermalHotspotThreshold = parseInt(e.target.value) / 100;
      valThresh.textContent = `${e.target.value}% Peak`;
    });
  }

  const sliderGain = document.getElementById('slider-thermal-gain');
  const valGain = document.getElementById('val-thermal-gain');
  if (sliderGain && valGain) {
    sliderGain.addEventListener('input', (e) => {
      state.thermalGain = parseInt(e.target.value) / 100;
      valGain.textContent = `${state.thermalGain.toFixed(1)}x Gain`;
    });
  }

  const sliderWarn = document.getElementById('slider-smoke-warn');
  const sliderCrit = document.getElementById('slider-smoke-crit');
  const valWarn = document.getElementById('val-smoke-warn-thresh');
  const valCrit = document.getElementById('val-smoke-crit-thresh');

  if (sliderWarn && valWarn) {
    sliderWarn.addEventListener('input', (e) => {
      state.smokeWarnThreshold = parseInt(e.target.value);
      valWarn.textContent = state.smokeWarnThreshold;
      renderTelemetryUI();
    });
  }
  if (sliderCrit && valCrit) {
    sliderCrit.addEventListener('input', (e) => {
      state.smokeCritThreshold = parseInt(e.target.value);
      valCrit.textContent = state.smokeCritThreshold;
      renderTelemetryUI();
    });
  }

  const btnToggleBrowserAudio = document.getElementById('btn-toggle-browser-audio');
  const audioAlertIcon = document.getElementById('audio-alert-icon');
  const audioAlertText = document.getElementById('audio-alert-text');

  if (btnToggleBrowserAudio) {
    btnToggleBrowserAudio.addEventListener('click', () => {
      state.browserAudioAlertsEnabled = !state.browserAudioAlertsEnabled;
      if (audioAlertText) audioAlertText.textContent = `Browser Audio: ${state.browserAudioAlertsEnabled ? 'ON' : 'OFF'}`;
      if (audioAlertIcon) audioAlertIcon.textContent = state.browserAudioAlertsEnabled ? '🔔' : '🔕';
      logEvent('SYSTEM', `Browser Web Audio alerts: ${state.browserAudioAlertsEnabled ? 'ENABLED' : 'MUTED'}`);
    });
  }

  const btnAckAll = document.getElementById('btn-ack-all-alerts');
  if (btnAckAll) {
    btnAckAll.addEventListener('click', () => {
      const ids = (state.activeAlerts || []).map(a => a.id);
      const gwUrl = getLocalGatewayUrl();
      ids.forEach(id => {
        const inc = state.incidents.find(i => i.id === id);
        if (inc) inc.status = 'acknowledged';
        fetch(`${gwUrl}/api/events/${encodeURIComponent(id)}/acknowledge`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ operator: 'OPERATOR' })
        }).catch(() => {});
      });
      state.activeAlerts = [];
      syncAlertCenter();
      renderIncidentsTable();
      updateAlertCounter();
      logEvent('ALERT', 'All active alerts acknowledged.');
    });
  }

  const btnClearHistory = document.getElementById('btn-clear-incident-history');
  if (btnClearHistory) {
    btnClearHistory.addEventListener('click', () => {
      state.incidents = [];
      renderIncidentsTable();
      logEvent('SYSTEM', 'Incident audit log cleared.');
    });
  }

  const btnTriggerHwBuzzer = document.getElementById('btn-trigger-hardware-buzzer');
  if (btnTriggerHwBuzzer) {
    btnTriggerHwBuzzer.addEventListener('click', () => {
      state.telemetry.sensors.buzzer_active = true;
      renderTelemetryUI();
      playBuzzer(true);
      logEvent('ALERT', 'ESP32 Hardware Siren manually triggered by pilot.');
      setTimeout(() => {
        state.telemetry.sensors.buzzer_active = false;
        renderTelemetryUI();
      }, 3000);
    });
  }

  const btnSyncSensors = document.getElementById('btn-sync-sensors');
  if (btnSyncSensors) {
    btnSyncSensors.addEventListener('click', () => {
      renderTelemetryUI();
      logEvent('SYSTEM', 'Telemetry sync requested.');
    });
  }

  const btnReconnectStreamAi = document.getElementById('btn-reconnect-stream-ai');
  if (btnReconnectStreamAi) {
    btnReconnectStreamAi.addEventListener('click', () => {
      stopVisionStream();
      setTimeout(() => startVisionStream(), 200);
    });
  }

  const btnRetryDirect = document.getElementById('btn-retry-stream-direct');
  if (btnRetryDirect) {
    btnRetryDirect.addEventListener('click', () => {
      const inputUrl = document.getElementById('input-esp32-url-ai');
      const url = (inputUrl && inputUrl.value) ? inputUrl.value.trim() : 'http://192.168.4.1/stream';
      if (selCamSourceAi) selCamSourceAi.value = 'esp32_cam';
      startVisionStream(url, 'esp32_cam');
    });
  }

  // Probe Local Gateway (:4000) AND (when on HTTP/file:) direct ESP32-CAM (192.168.4.1) to auto-connect live video
  const checkCameraLive = () => {
    if (isStreamRunning) return;
    const gwUrl = getLocalGatewayUrl();
    fetch(`${gwUrl}/api/camera/status`)
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (data && data.camera && data.camera.online) {
          state.cameraOnline = true;
          if (!isStreamRunning) {
            console.log('[AutoStream] Local gateway detected ESP32-CAM online. Starting relay stream...');
            startVisionStream(null, 'esp32_relay');
          }
          renderTelemetryUI();
        }
      })
      .catch(() => {
        if (window.location.protocol !== 'https:') {
          fetch('http://192.168.4.1/status', { signal: AbortSignal.timeout ? AbortSignal.timeout(1200) : undefined })
            .then(r => {
              if (!r.ok) throw new Error('CAM status failed');
              state.cameraOnline = true;
              if (selCamSourceAi) selCamSourceAi.value = 'esp32_cam';
              if (!isStreamRunning) {
                console.log('[AutoStream] Direct FIRE-GUARDIAN-CAM detected on 192.168.4.1. Starting stream...');
                startVisionStream('http://192.168.4.1/stream', 'esp32_cam');
              }
              renderTelemetryUI();
            })
            .catch(() => {});
        }
      });
  };

  setInterval(checkCameraLive, 3000);
  setTimeout(checkCameraLive, 1200);
}

// ========================================================
// FLIGHT CONTROLS & SAFETY INTERLOCKS
// ========================================================
function getCardinal(deg) {
  const cardinals = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const index = Math.round(((deg % 360) + 360) % 360 / 45) % 8;
  return cardinals[index];
}

// ========================================================
// PRO FLIGHT CONTROLLER & MULTI-TOUCH COCKPIT
// ========================================================
function initFlightControls() {
  const leftArena = document.getElementById('joystick-left-arena');
  const leftThumb = document.getElementById('joystick-left-thumb');
  const rightArena = document.getElementById('joystick-right-arena');
  const rightThumb = document.getElementById('joystick-right-thumb');

  const maxRadius = 78;

  // ------------------------------------------------------
  // LEFT STICK: THROTTLE & YAW (MODE 2 STANDARD)
  // ------------------------------------------------------
  if (leftArena && leftThumb) {
    let isDraggingLeft = false;

    function handleLeftMove(clientX, clientY) {
      const rect = leftArena.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;

      let dx = clientX - centerX;
      let dy = clientY - centerY;
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist > maxRadius) {
        dx = (dx / dist) * maxRadius;
        dy = (dy / dist) * maxRadius;
      }

      leftThumb.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;

      // Yaw: horizontal [-1.0, 1.0]
      const normYaw = Math.max(-1.0, Math.min(1.0, dx / maxRadius));
      // Throttle: vertical [0.0, 1.0] (bottom is 0%, top is 100%)
      const normThrottle = Math.max(0.0, Math.min(1.0, 0.5 - (dy / maxRadius) * 0.5));

      state.sticks.yaw = parseFloat(normYaw.toFixed(2));
      state.sticks.throttle = parseFloat(normThrottle.toFixed(2));

      updateStickReadouts();
      updateMotorMixing();
      updateRcChannelsHud();
      updateProCockpitHUD();
    }

    function resetLeftStick() {
      isDraggingLeft = false;
      if (state.throttleSpringCenter) {
        leftThumb.style.transform = 'translate(-50%, -50%)';
        state.sticks.throttle = 0.5;
        state.sticks.yaw = 0.0;
      } else {
        // Ratchet collective: Yaw self-centers, Throttle stays at current level
        const currentDy = (0.5 - state.sticks.throttle) * (maxRadius * 2);
        leftThumb.style.transform = `translate(-50%, calc(-50% + ${currentDy}px))`;
        state.sticks.yaw = 0.0;
      }
      updateStickReadouts();
      updateMotorMixing();
      updateRcChannelsHud();
      updateProCockpitHUD();
    }

    leftArena.addEventListener('pointerdown', (e) => {
      isDraggingLeft = true;
      leftArena.setPointerCapture(e.pointerId);
      handleLeftMove(e.clientX, e.clientY);
    });

    leftArena.addEventListener('pointermove', (e) => {
      if (isDraggingLeft) handleLeftMove(e.clientX, e.clientY);
    });

    leftArena.addEventListener('pointerup', resetLeftStick);
    leftArena.addEventListener('pointercancel', resetLeftStick);
  }

  // ------------------------------------------------------
  // RIGHT STICK: PITCH & ROLL (MODE 2 STANDARD)
  // ------------------------------------------------------
  if (rightArena && rightThumb) {
    let isDraggingRight = false;

    function handleRightMove(clientX, clientY) {
      const rect = rightArena.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;

      let dx = clientX - centerX;
      let dy = clientY - centerY;
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist > maxRadius) {
        dx = (dx / dist) * maxRadius;
        dy = (dy / dist) * maxRadius;
      }

      rightThumb.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;

      // Roll: horizontal [-1.0, 1.0] (Right positive)
      const normRoll = Math.max(-1.0, Math.min(1.0, dx / maxRadius));
      // Pitch: vertical [-1.0, 1.0] (Up/Forward positive)
      const normPitch = Math.max(-1.0, Math.min(1.0, -dy / maxRadius));

      state.sticks.roll = parseFloat(normRoll.toFixed(2));
      state.sticks.pitch = parseFloat(normPitch.toFixed(2));

      updateStickReadouts();
      updateMotorMixing();
      updateRcChannelsHud();
      updateProCockpitHUD();
    }

    function resetRightStick() {
      isDraggingRight = false;
      rightThumb.style.transform = 'translate(-50%, -50%)';
      state.sticks.roll = 0.0;
      state.sticks.pitch = 0.0;
      updateStickReadouts();
      updateMotorMixing();
      updateRcChannelsHud();
      updateProCockpitHUD();
    }

    rightArena.addEventListener('pointerdown', (e) => {
      isDraggingRight = true;
      rightArena.setPointerCapture(e.pointerId);
      handleRightMove(e.clientX, e.clientY);
    });

    rightArena.addEventListener('pointermove', (e) => {
      if (isDraggingRight) handleRightMove(e.clientX, e.clientY);
    });

    rightArena.addEventListener('pointerup', resetRightStick);
    rightArena.addEventListener('pointercancel', resetRightStick);
  }

  // ------------------------------------------------------
  // TRIMS & THROTTLE SPRING TOGGLE
  // ------------------------------------------------------
  const btnThrottleSpring = document.getElementById('btn-throttle-center-toggle');
  if (btnThrottleSpring) {
    btnThrottleSpring.addEventListener('click', () => {
      state.throttleSpringCenter = !state.throttleSpringCenter;
      btnThrottleSpring.textContent = state.throttleSpringCenter ? 'SPRING: ON' : 'SPRING: OFF';
      btnThrottleSpring.style.color = state.throttleSpringCenter ? '#22c55e' : '#cbd5e1';
      logEvent('COMMAND', `Throttle spring-centering ${state.throttleSpringCenter ? 'ENABLED' : 'DISABLED'}`);
    });
  }

  // Yaw Trims
  const btnTrimYawL = document.getElementById('btn-trim-yaw-left');
  const btnTrimYawR = document.getElementById('btn-trim-yaw-right');
  const btnTrimResetL = document.getElementById('btn-trim-center-left');
  if (btnTrimYawL) btnTrimYawL.addEventListener('click', () => { state.trims.yaw = Math.max(-0.2, state.trims.yaw - 0.02); updateRcChannelsHud(); });
  if (btnTrimYawR) btnTrimYawR.addEventListener('click', () => { state.trims.yaw = Math.min(0.2, state.trims.yaw + 0.02); updateRcChannelsHud(); });
  if (btnTrimResetL) btnTrimResetL.addEventListener('click', () => { state.trims.yaw = 0.0; updateRcChannelsHud(); });

  // Pitch & Roll Trims
  const btnTrimRollL = document.getElementById('btn-trim-roll-left');
  const btnTrimRollR = document.getElementById('btn-trim-roll-right');
  const btnTrimPitchU = document.getElementById('btn-trim-pitch-up');
  const btnTrimPitchD = document.getElementById('btn-trim-pitch-down');
  const btnTrimResetR = document.getElementById('btn-trim-center-right');
  if (btnTrimRollL) btnTrimRollL.addEventListener('click', () => { state.trims.roll = Math.max(-0.2, state.trims.roll - 0.02); updateRcChannelsHud(); });
  if (btnTrimRollR) btnTrimRollR.addEventListener('click', () => { state.trims.roll = Math.min(0.2, state.trims.roll + 0.02); updateRcChannelsHud(); });
  if (btnTrimPitchU) btnTrimPitchU.addEventListener('click', () => { state.trims.pitch = Math.min(0.2, state.trims.pitch + 0.02); updateRcChannelsHud(); });
  if (btnTrimPitchD) btnTrimPitchD.addEventListener('click', () => { state.trims.pitch = Math.max(-0.2, state.trims.pitch - 0.02); updateRcChannelsHud(); });
  if (btnTrimResetR) btnTrimResetR.addEventListener('click', () => { state.trims.roll = 0.0; state.trims.pitch = 0.0; updateRcChannelsHud(); });

  // ------------------------------------------------------
  // FLIGHT MODE BUTTONS
  // ------------------------------------------------------
  const modeButtons = document.querySelectorAll('.btn-mode-select');
  modeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      modeButtons.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const mode = btn.dataset.mode;
      state.flightMode = mode;
      state.telemetry.flight.mode = mode;
      setElemText('hud-flight-mode', mode);
      logEvent('COMMAND', `Flight mode changed to ${mode}`);
      updateRcChannelsHud();
    });
  });

  // ------------------------------------------------------
  // QUICK FLIGHT ACTION COMMANDS
  // ------------------------------------------------------
  // Auto Takeoff
  const btnTakeoff = document.getElementById('btn-cmd-takeoff');
  if (btnTakeoff) {
    btnTakeoff.addEventListener('click', () => {
      if (!state.isArmed) {
        armDrone();
      }
      logEvent('COMMAND', 'AUTO TAKEOFF initiated. Ascending to 2.5m AGL...');
      state.sticks.throttle = 0.65;
      updateStickPositionUI();
      // Smooth climb simulation
      let climbStep = 0;
      const climbInterval = setInterval(() => {
        state.altitude_m = parseFloat((state.altitude_m + 0.5).toFixed(1));
        state.verticalSpeed_ms = 1.2;
        climbStep++;
        updateProCockpitHUD();
        renderTelemetryUI();
        if (state.altitude_m >= 2.5 || climbStep >= 6) {
          clearInterval(climbInterval);
          state.altitude_m = 2.5;
          state.verticalSpeed_ms = 0.0;
          state.sticks.throttle = 0.50; // Hover throttle
          updateStickPositionUI();
          updateMotorMixing();
          updateRcChannelsHud();
          logEvent('COMMAND', 'AUTO TAKEOFF completed. Hovering at 2.5m altitude.');
        }
      }, 300);
    });
  }

  // Auto Land
  const btnLand = document.getElementById('btn-cmd-land');
  if (btnLand) {
    btnLand.addEventListener('click', () => {
      logEvent('COMMAND', 'AUTO LAND sequence initiated. Controlled descent in progress...');
      state.sticks.throttle = 0.35;
      updateStickPositionUI();
      const landInterval = setInterval(() => {
        state.altitude_m = Math.max(0, parseFloat((state.altitude_m - 0.4).toFixed(1)));
        state.verticalSpeed_ms = -0.8;
        updateProCockpitHUD();
        renderTelemetryUI();
        if (state.altitude_m <= 0.1) {
          clearInterval(landInterval);
          state.altitude_m = 0.0;
          state.verticalSpeed_ms = 0.0;
          disarmDrone();
          logEvent('COMMAND', 'AUTO LAND completed. Touchdown verified, motors disarmed.');
        }
      }, 300);
    });
  }

  // Return to Home (RTH)
  const btnRth = document.getElementById('btn-cmd-rth');
  if (btnRth) {
    btnRth.addEventListener('click', () => {
      state.flightMode = 'RTL';
      setElemText('hud-flight-mode', 'RTL (RETURN)');
      modeButtons.forEach(b => b.classList.toggle('active', b.dataset.mode === 'RTL'));
      logEvent('COMMAND', 'RETURN TO HOME (RTL) commanded! Drone navigating to launch coordinates.');
      updateRcChannelsHud();
    });
  }

  // Position Hold
  const btnHold = document.getElementById('btn-cmd-hold');
  if (btnHold) {
    btnHold.addEventListener('click', () => {
      state.flightMode = 'POS_HOLD';
      setElemText('hud-flight-mode', 'POS_HOLD');
      modeButtons.forEach(b => b.classList.toggle('active', b.dataset.mode === 'POS_HOLD'));
      logEvent('COMMAND', 'POSITION HOLD activated. Loitering at current GPS coordinates.');
      updateRcChannelsHud();
    });
  }

  // Altitude Hold
  const btnAltHold = document.getElementById('btn-cmd-altswitch');
  if (btnAltHold) {
    btnAltHold.addEventListener('click', () => {
      state.flightMode = 'ALT_HOLD';
      setElemText('hud-flight-mode', 'ALT_HOLD');
      modeButtons.forEach(b => b.classList.toggle('active', b.dataset.mode === 'ALT_HOLD'));
      logEvent('COMMAND', `ALTITUDE HOLD locked at ${(state.altitude_m || 2.5).toFixed(1)}m AGL.`);
      updateRcChannelsHud();
    });
  }

  // Cockpit Arm Toggle Button
  const btnArmToggle = document.getElementById('btn-flight-arm-toggle');
  if (btnArmToggle) {
    btnArmToggle.addEventListener('click', () => {
      if (state.isArmed) {
        disarmDrone();
      } else {
        const modalArm = document.getElementById('modal-arming');
        if (modalArm) modalArm.classList.remove('hidden');
        else armDrone();
      }
    });
  }

  // Slide-to-Arm Modal Listeners
  const modalArm = document.getElementById('modal-arming');
  const btnCloseArm = document.getElementById('btn-close-arming-modal');
  const slideThumb = document.getElementById('slide-thumb');
  const slideTrack = document.getElementById('slide-track');

  if (btnCloseArm && modalArm) {
    btnCloseArm.addEventListener('click', () => modalArm.classList.add('hidden'));
  }

  if (slideThumb && slideTrack && modalArm) {
    let slideDragging = false;
    slideThumb.addEventListener('pointerdown', (e) => {
      slideDragging = true;
      slideThumb.setPointerCapture(e.pointerId);
    });

    slideThumb.addEventListener('pointermove', (e) => {
      if (!slideDragging) return;
      const trackRect = slideTrack.getBoundingClientRect();
      const maxSlide = trackRect.width - 52;
      let offset = e.clientX - trackRect.left - 23;
      offset = Math.max(3, Math.min(maxSlide, offset));
      slideThumb.style.left = `${offset}px`;

      if (offset >= maxSlide - 6) {
        slideDragging = false;
        armDrone();
        modalArm.classList.add('hidden');
        slideThumb.style.left = '3px';
      }
    });

    slideThumb.addEventListener('pointerup', () => {
      slideDragging = false;
      slideThumb.style.left = '3px';
    });
  }

  // Emergency Stop Buttons (Header + Cockpit)
  const btnEstopHeader = document.getElementById('btn-emergency-header');
  const btnFlightEstop = document.getElementById('btn-flight-estop');
  [btnEstopHeader, btnFlightEstop].forEach((btn) => {
    if (btn) btn.addEventListener('click', triggerEmergencyStop);
  });

  // ------------------------------------------------------
  // KEYBOARD CONTROLLER HOTKEYS
  // ------------------------------------------------------
  window.addEventListener('keydown', (e) => {
    // Ignore keystrokes when typing into input fields
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

    let handled = true;
    switch (e.code) {
      case 'KeyW': // Throttle Up
        state.sticks.throttle = Math.min(1.0, parseFloat((state.sticks.throttle + 0.05).toFixed(2)));
        break;
      case 'KeyS': // Throttle Down
        state.sticks.throttle = Math.max(0.0, parseFloat((state.sticks.throttle - 0.05).toFixed(2)));
        break;
      case 'KeyA': // Yaw Left
        state.sticks.yaw = Math.max(-1.0, parseFloat((state.sticks.yaw - 0.1).toFixed(2)));
        break;
      case 'KeyD': // Yaw Right
        state.sticks.yaw = Math.min(1.0, parseFloat((state.sticks.yaw + 0.1).toFixed(2)));
        break;
      case 'ArrowUp': // Pitch Forward
        state.sticks.pitch = Math.min(1.0, parseFloat((state.sticks.pitch + 0.1).toFixed(2)));
        break;
      case 'ArrowDown': // Pitch Backward
        state.sticks.pitch = Math.max(-1.0, parseFloat((state.sticks.pitch - 0.1).toFixed(2)));
        break;
      case 'ArrowLeft': // Roll Left
        state.sticks.roll = Math.max(-1.0, parseFloat((state.sticks.roll - 0.1).toFixed(2)));
        break;
      case 'ArrowRight': // Roll Right
        state.sticks.roll = Math.min(1.0, parseFloat((state.sticks.roll + 0.1).toFixed(2)));
        break;
      case 'KeyT': // Takeoff
        if (btnTakeoff) btnTakeoff.click();
        break;
      case 'KeyL': // Land
        if (btnLand) btnLand.click();
        break;
      case 'KeyH': // Return to Home
        if (btnRth) btnRth.click();
        break;
      case 'Space': // Emergency Stop
        triggerEmergencyStop();
        break;
      default:
        handled = false;
    }

    if (handled) {
      e.preventDefault();
      updateStickPositionUI();
      updateStickReadouts();
      updateMotorMixing();
      updateRcChannelsHud();
      updateProCockpitHUD();
    }
  });

  // Spring cyclic sticks back on keyboard key release
  window.addEventListener('keyup', (e) => {
    if (['KeyA', 'KeyD'].includes(e.code)) state.sticks.yaw = 0.0;
    if (['ArrowUp', 'ArrowDown'].includes(e.code)) state.sticks.pitch = 0.0;
    if (['ArrowLeft', 'ArrowRight'].includes(e.code)) state.sticks.roll = 0.0;
    updateStickPositionUI();
    updateStickReadouts();
    updateMotorMixing();
    updateRcChannelsHud();
    updateProCockpitHUD();
  });

  // ------------------------------------------------------
  // GAMEPAD API REAL-TIME BRIDGE
  // ------------------------------------------------------
  initGamepadBridge();
}

function updateStickPositionUI() {
  const leftThumb = document.getElementById('joystick-left-thumb');
  const rightThumb = document.getElementById('joystick-right-thumb');
  const maxRadius = 78;

  if (leftThumb) {
    const dx = state.sticks.yaw * maxRadius;
    const dy = (0.5 - state.sticks.throttle) * (maxRadius * 2);
    leftThumb.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  }
  if (rightThumb) {
    const dx = state.sticks.roll * maxRadius;
    const dy = -state.sticks.pitch * maxRadius;
    rightThumb.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  }
}

function updateStickReadouts() {
  const throttlePct = Math.round(state.sticks.throttle * 100);
  const throttlePwm = 1000 + Math.round(state.sticks.throttle * 1000);
  const yawPwm = 1500 + Math.round((state.sticks.yaw + state.trims.yaw) * 500);
  const pitchPwm = 1500 + Math.round((state.sticks.pitch + state.trims.pitch) * 500);
  const rollPwm = 1500 + Math.round((state.sticks.roll + state.trims.roll) * 500);

  setElemText('val-stick-throttle', `${throttlePct}%`);
  setElemText('pwm-stick-throttle', `${throttlePwm} µs`);
  setElemText('val-stick-yaw', state.sticks.yaw.toFixed(2));
  setElemText('pwm-stick-yaw', `${yawPwm} µs`);

  setElemText('val-stick-pitch', state.sticks.pitch.toFixed(2));
  setElemText('pwm-stick-pitch', `${pitchPwm} µs`);
  setElemText('val-stick-roll', state.sticks.roll.toFixed(2));
  setElemText('pwm-stick-roll', `${rollPwm} µs`);
}

function updateRcChannelsHud() {
  const ch1 = Math.round(1500 + (state.sticks.roll + state.trims.roll) * 500);
  const ch2 = Math.round(1500 + (state.sticks.pitch + state.trims.pitch) * 500);
  const ch3 = Math.round(1000 + state.sticks.throttle * 1000);
  const ch4 = Math.round(1500 + (state.sticks.yaw + state.trims.yaw) * 500);
  const ch5 = state.isArmed ? 2000 : 1000;
  
  const modePulseMap = {
    'STABILIZE': 1100,
    'ALT_HOLD': 1300,
    'POS_HOLD': 1500,
    'AUTO': 1700,
    'RTL': 1900,
    'ACRO': 2000
  };
  const ch6 = modePulseMap[state.flightMode] || 1100;

  setElemText('rc-val-ch1', `${ch1} µs`);
  setElemStyle('rc-bar-ch1', 'width', `${Math.min(100, Math.max(0, (ch1 - 1000) / 10))}%`);

  setElemText('rc-val-ch2', `${ch2} µs`);
  setElemStyle('rc-bar-ch2', 'width', `${Math.min(100, Math.max(0, (ch2 - 1000) / 10))}%`);

  setElemText('rc-val-ch3', `${ch3} µs`);
  setElemStyle('rc-bar-ch3', 'width', `${Math.min(100, Math.max(0, (ch3 - 1000) / 10))}%`);

  setElemText('rc-val-ch4', `${ch4} µs`);
  setElemStyle('rc-bar-ch4', 'width', `${Math.min(100, Math.max(0, (ch4 - 1000) / 10))}%`);

  setElemText('rc-val-ch5', `${ch5} µs`);
  setElemStyle('rc-bar-ch5', 'width', `${state.isArmed ? 100 : 0}%`);

  setElemText('rc-val-ch6', `${ch6} µs`);
  setElemStyle('rc-bar-ch6', 'width', `${Math.min(100, Math.max(0, (ch6 - 1000) / 10))}%`);
}

function updateMotorMixing() {
  if (!state.isArmed) {
    for (let i = 1; i <= 4; i++) {
      setElemStyle(`motor-bar-${i}`, 'height', '0%');
      setElemText(`motor-val-${i}`, '0%');
      setElemText(`motor-rpm-${i}`, '0 RPM');
    }
    return;
  }

  const t = state.sticks.throttle;
  const p = state.sticks.pitch;
  const r = state.sticks.roll;
  const y = state.sticks.yaw;

  // Quad-X Motor Mixing Matrix
  const m1 = Math.min(1.0, Math.max(0.05, t - 0.25 * p + 0.25 * r - 0.2 * y)); // Front-Right CW
  const m2 = Math.min(1.0, Math.max(0.05, t + 0.25 * p + 0.25 * r + 0.2 * y)); // Rear-Right CCW
  const m3 = Math.min(1.0, Math.max(0.05, t + 0.25 * p - 0.25 * r - 0.2 * y)); // Rear-Left CW
  const m4 = Math.min(1.0, Math.max(0.05, t - 0.25 * p - 0.25 * r + 0.2 * y)); // Front-Left CCW

  const motors = [m1, m2, m3, m4];
  motors.forEach((m, idx) => {
    const id = idx + 1;
    const pct = Math.round(m * 100);
    const rpm = Math.round(1200 + m * 22800);
    setElemStyle(`motor-bar-${id}`, 'height', `${pct}%`);
    setElemText(`motor-val-${id}`, `${pct}%`);
    setElemText(`motor-rpm-${id}`, `${rpm.toLocaleString()} RPM`);
  });
}

function updateProCockpitHUD() {
  const rollDeg = (state.sticks.roll + state.trims.roll) * 25;
  const pitchDeg = (state.sticks.pitch + state.trims.pitch) * 20;
  const heading = state.heading_deg || 180;
  const cardinal = getCardinal(heading);

  const horizonSky = document.getElementById('horizon-sky-ground');
  if (horizonSky) {
    horizonSky.style.transform = `translateY(${pitchDeg * 1.8}px) rotate(${-rollDeg}deg)`;
  }

  const rollPointer = document.getElementById('roll-angle-pointer');
  if (rollPointer) {
    rollPointer.style.transform = `rotate(${rollDeg}deg)`;
  }

  setElemText('pfd-pitch-val', `PITCH: ${pitchDeg.toFixed(1)}°`);
  setElemText('pfd-roll-val', `ROLL: ${rollDeg.toFixed(1)}°`);

  const compassNeedle = document.getElementById('compass-needle');
  if (compassNeedle) {
    compassNeedle.style.transform = `rotate(${heading}deg)`;
  }
  setElemText('compass-heading-text', `${heading}° ${cardinal}`);
}

function armDrone() {
  state.isArmed = true;
  state.telemetry.flight.armed = true;
  state.telemetry.flight.mode = state.flightMode;

  const btnArmToggle = document.getElementById('btn-flight-arm-toggle');
  const armToggleText = document.getElementById('arm-toggle-text');
  if (btnArmToggle) btnArmToggle.classList.add('armed');
  if (armToggleText) armToggleText.textContent = 'DISARM DRONE';

  logEvent('COMMAND', 'Drone ARMED with confirmation token PILOT-CONFIRM-SAFE');
  updateMotorMixing();
  updateRcChannelsHud();
  renderTelemetryUI();
}

function disarmDrone() {
  state.isArmed = false;
  state.sticks.throttle = 0.0;
  state.telemetry.flight.armed = false;
  state.telemetry.flight.mode = 'disarmed';

  const btnArmToggle = document.getElementById('btn-flight-arm-toggle');
  const armToggleText = document.getElementById('arm-toggle-text');
  if (btnArmToggle) btnArmToggle.classList.remove('armed');
  if (armToggleText) armToggleText.textContent = 'ARM DRONE';

  updateStickPositionUI();
  updateStickReadouts();
  updateMotorMixing();
  updateRcChannelsHud();
  logEvent('COMMAND', 'Drone DISARMED. Throttle reset to 0%');
  renderTelemetryUI();
}

function triggerEmergencyStop() {
  disarmDrone();
  state.sticks.roll = 0.0;
  state.sticks.pitch = 0.0;
  state.sticks.yaw = 0.0;
  state.sticks.throttle = 0.0;
  updateStickPositionUI();
  updateStickReadouts();
  updateMotorMixing();
  updateRcChannelsHud();
  logEvent('COMMAND', 'EMERGENCY MOTOR CUT TRIGGERED! All outputs commanded to 0.');
  alert('EMERGENCY STOP EXECUTED: All 4 motors killed immediately. Throttle set to 0. Drone DISARMED.');
}

function initGamepadBridge() {
  window.addEventListener('gamepadconnected', (e) => {
    state.gamepadIndex = e.gamepad.index;
    const badge = document.getElementById('gamepad-status-badge');
    if (badge) {
      badge.textContent = `🎮 ${e.gamepad.id.substring(0, 18).toUpperCase()} CONNECTED`;
      badge.classList.add('connected');
    }
    logEvent('SYSTEM', `Gamepad connected: ${e.gamepad.id}`);
  });

  window.addEventListener('gamepaddisconnected', () => {
    state.gamepadIndex = null;
    const badge = document.getElementById('gamepad-status-badge');
    if (badge) {
      badge.textContent = '🎮 GAMEPAD: DISCONNECTED';
      badge.classList.remove('connected');
    }
  });

  function pollGamepad() {
    if (state.gamepadIndex !== null) {
      const gamepads = navigator.getGamepads ? navigator.getGamepads() : [];
      const gp = gamepads[state.gamepadIndex];
      if (gp) {
        // Mode 2 Standard Gamepad Mapping:
        // Left Stick: Axes 0 (Yaw), 1 (Throttle inverted)
        // Right Stick: Axes 2 (Roll), 3 (Pitch inverted)
        const deadzone = 0.08;
        const rawYaw = gp.axes[0] || 0;
        const rawThrottle = gp.axes[1] || 0;
        const rawRoll = gp.axes[2] || 0;
        const rawPitch = gp.axes[3] || 0;

        if (Math.abs(rawYaw) > deadzone) state.sticks.yaw = parseFloat(rawYaw.toFixed(2));
        else state.sticks.yaw = 0.0;

        // Invert Y axis for throttle (pushing up is negative axis value)
        const mappedThrottle = Math.max(0, Math.min(1, 0.5 - rawThrottle * 0.5));
        state.sticks.throttle = parseFloat(mappedThrottle.toFixed(2));

        if (Math.abs(rawRoll) > deadzone) state.sticks.roll = parseFloat(rawRoll.toFixed(2));
        else state.sticks.roll = 0.0;

        if (Math.abs(rawPitch) > deadzone) state.sticks.pitch = parseFloat((-rawPitch).toFixed(2));
        else state.sticks.pitch = 0.0;

        // Button 0 (A / Cross): Arm / Disarm toggle
        // Button 1 (B / Circle): Emergency Stop
        // Button 2 (X / Square): Auto Takeoff
        // Button 3 (Y / Triangle): Auto Land
        if (gp.buttons[1] && gp.buttons[1].pressed) triggerEmergencyStop();

        updateStickPositionUI();
        updateStickReadouts();
        updateMotorMixing();
        updateRcChannelsHud();
        updateProCockpitHUD();
      }
    }
    requestAnimationFrame(pollGamepad);
  }

  requestAnimationFrame(pollGamepad);
}

// ========================================================
// AUDIO ALERTS & SOUND SYNTHESIZER
// ========================================================
function initAudio() {
  const btnMute = document.getElementById('btn-audio-mute');
  const iconMute = document.getElementById('mute-icon');
  const btnTest = document.getElementById('btn-test-siren');

  if (btnMute && iconMute) {
    btnMute.addEventListener('click', () => {
      state.isAudioMuted = !state.isAudioMuted;
      iconMute.textContent = state.isAudioMuted ? '🔕' : '🔔';
      logEvent('SYSTEM', `Tactical buzzer alarm ${state.isAudioMuted ? 'MUTED' : 'UNMUTED'}`);
    });
  }

  if (btnTest) {
    btnTest.addEventListener('click', () => {
      logEvent('SYSTEM', 'Testing onboard piezo alert buzzer...');
      playBuzzer(true);
    });
  }
}

function playBuzzer(force = false) {
  if (state.isAudioMuted && !force) return;
  synthesizeBuzzerBeep();
}

function synthesizeBuzzerBeep() {
  try {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume();
    }
    // High-frequency dual-chirp electronic buzzer pulse (2400 Hz -> 2800 Hz)
    const now = audioCtx.currentTime;

    // Chirp 1
    const osc1 = audioCtx.createOscillator();
    const gain1 = audioCtx.createGain();
    osc1.type = 'square';
    osc1.frequency.setValueAtTime(2400, now);
    gain1.gain.setValueAtTime(0.2, now);
    gain1.gain.exponentialRampToValueAtTime(0.01, now + 0.12);
    osc1.connect(gain1);
    gain1.connect(audioCtx.destination);
    osc1.start(now);
    osc1.stop(now + 0.12);

    // Chirp 2
    const osc2 = audioCtx.createOscillator();
    const gain2 = audioCtx.createGain();
    osc2.type = 'square';
    osc2.frequency.setValueAtTime(2800, now + 0.16);
    gain2.gain.setValueAtTime(0.2, now + 0.16);
    gain2.gain.exponentialRampToValueAtTime(0.01, now + 0.28);
    osc2.connect(gain2);
    gain2.connect(audioCtx.destination);
    osc2.start(now + 0.16);
    osc2.stop(now + 0.28);
  } catch (e) {
    // Audio context not allowed or blocked by policy
  }
}

function connectWebSocket(url) {
  const wsStatus = document.getElementById('ws-status-msg');
  const connPill = document.getElementById('conn-pill');
  const connLabel = document.getElementById('conn-label');

  try {
    if (webSocket) {
      webSocket.onopen = null;
      webSocket.onmessage = null;
      webSocket.onerror = null;
      webSocket.onclose = null;
      try { webSocket.close(); } catch (_) {}
      webSocket = null;
    }

    if (wsStatus && (!webSocket || webSocket.readyState !== WebSocket.OPEN)) {
      wsStatus.textContent = `Connecting to ${url}...`;
    }

    webSocket = new WebSocket(url);

    webSocket.onopen = () => {
      state.isConnected = true;
      state.isSimulation = false;
      if (wsStatus) wsStatus.textContent = `CONNECTED to ESP32 Gateway (${url})`;
      if (connPill) connPill.className = 'status-pill status-connected';
      if (connLabel) connLabel.textContent = 'CONNECTED (ESP32)';
      logEvent('SYSTEM', `WebSocket link established with drone: ${url}`);
      renderTelemetryUI();
    };

    webSocket.onmessage = (event) => {
      try {
        const parsed = parseIncomingPacket(event.data);
        if (parsed && parsed.type === 'telemetry') {
          state.telemetry = parsed;
          state.lastTelemetryTimestamp = Date.now();
          renderTelemetryUI();
        }
      } catch (err) {
        console.warn('Failed to parse incoming telemetry packet:', err);
      }
    };

    webSocket.onerror = () => {
      // Handled silently during periodic auto-reconnect
      if (wsStatus && !state.isConnected) {
        wsStatus.textContent = `Awaiting drone Wi-Fi link at ${url}...`;
      }
    };

    webSocket.onclose = () => {
      if (state.isConnected) {
        state.isConnected = false;
        if (wsStatus) wsStatus.textContent = 'WebSocket disconnected. Awaiting drone Wi-Fi link...';
        if (connPill) connPill.className = 'status-pill status-waiting';
        if (connLabel) connLabel.textContent = 'WAITING FOR DRONE...';
        logEvent('SYSTEM', 'WebSocket connection closed. Standby mode resumed.');
        renderTelemetryUI();
      }
    };
  } catch (err) {
    if (wsStatus) wsStatus.textContent = `Connection error: ${err.message}`;
  }
}

function initAutoConnect() {
  const inputUrl = document.getElementById('input-ws-url');

  function tryAutoConnect() {
    // Only attempt if not already connected and not in demo simulation mode
    if (state.isConnected || state.isSimulation) return;
    const url = inputUrl ? inputUrl.value.trim() : 'ws://192.168.4.1:8080/telemetry';

    // On HTTPS, do not auto-poll insecure ws:// because browsers strictly block mixed-content WebSockets
    if (window.location.protocol === 'https:' && url.startsWith('ws://')) {
      const wsStatus = document.getElementById('ws-status-msg');
      if (wsStatus && !state.isConnected) {
        wsStatus.innerHTML = '🔒 <strong>Cloud HTTPS Mode</strong>: Standby. For direct ESP32 hardware telemetry, run locally (<code>localhost</code>) or install the Desktop App.';
      }
      return;
    }

    connectWebSocket(url);
  }

  // Poll for drone gateway every 3.5 seconds
  if (reconnectTimer) clearInterval(reconnectTimer);
  reconnectTimer = setInterval(tryAutoConnect, 3500);

  // Initial attempt after brief startup
  setTimeout(tryAutoConnect, 800);
}

// ========================================================
// FIRE GUARDIAN CENTRAL BACKEND TELEMETRY & MULTI-DEVICE CLIENT
// ========================================================
function updateDeviceTopologyUI(devices) {
  if (!devices) return;
  const devStatusBackend = document.getElementById('dev-status-backend');
  const devStatusDevkit = document.getElementById('dev-status-devkit');
  const devStatusS3 = document.getElementById('dev-status-s3');
  const devStatusCam = document.getElementById('dev-status-cam');
  const devStatusGateway = document.getElementById('dev-status-gateway');
  const centralBadge = document.getElementById('central-conn-badge');
  const centralText = document.getElementById('central-conn-text');

  const updateCard = (el, cardId, isOnline) => {
    if (!el) return;
    el.textContent = isOnline ? 'ONLINE' : 'OFFLINE';
    el.style.color = isOnline ? '#22c55e' : '#ef4444';
    const card = document.getElementById(cardId);
    if (card) {
      card.style.borderColor = isOnline ? '#22c55e' : 'var(--border-subtle)';
    }
  };

  const backendOnline = devices.backend?.state === 'ONLINE';
  const devkitOnline = devices.esp32_devkit?.state === 'ONLINE';
  const s3Online = devices.esp32_s3?.state === 'ONLINE';
  const camOnline = devices.esp32_cam?.state === 'ONLINE';
  const gwOnline = devices.video_gateway?.state === 'ONLINE';

  state.devkitOnline = devkitOnline;
  state.cameraOnline = camOnline;

  updateCard(devStatusBackend, 'dev-card-backend', backendOnline);
  updateCard(devStatusDevkit, 'dev-card-devkit', devkitOnline);
  updateCard(devStatusS3, 'dev-card-s3', s3Online);
  updateCard(devStatusCam, 'dev-card-cam', camOnline);
  updateCard(devStatusGateway, 'dev-card-gateway', gwOnline);

  // Real drone hardware link count (DevKit + CAM) — exclude localhost backend from drone status
  const hwOnlineCount = (devkitOnline ? 1 : 0) + (camOnline ? 1 : 0);
  if (centralBadge && centralText) {
    if (hwOnlineCount === 2) {
      centralBadge.className = 'status-pill status-connected';
      centralText.textContent = 'DRONE ONLINE (ESP32 + CAM)';
    } else if (hwOnlineCount === 1) {
      centralBadge.className = 'status-pill status-waiting';
      centralText.textContent = devkitOnline ? 'ESP32 ONLINE (CAM OFFLINE)' : 'CAM ONLINE (ESP32 OFFLINE)';
    } else {
      centralBadge.className = 'status-pill status-disconnected';
      centralText.textContent = backendOnline ? 'HARDWARE OFFLINE (GATEWAY READY)' : 'DISCONNECTED';
    }
  }
}

function applyBackendTelemetry(telemPayload) {
  const env = telemPayload?.environment || null;
  const flight = telemPayload?.flight || null;
  const online = telemPayload?.online || null;
  const now = Date.now();

  if (telemPayload?.lastValidFix) {
    state.lastValidGpsFix = telemPayload.lastValidFix;
  }
  if (Array.isArray(telemPayload?.gpsTrail)) {
    state.gpsTrail = telemPayload.gpsTrail;
  }

  const envFresh = Boolean(env && typeof env.timestamp === 'number' && (now - env.timestamp) <= 5000);
  const devkitOnline = Boolean(online ? (online.devkit && envFresh) : envFresh);

  if (env && devkitOnline) {
    if (!state.wasDevkitOnline) {
      logEvent('SYSTEM', `ESP32 DevKit telemetry connected (${env.ipAddress || '192.168.4.2'}).`);
    }
    state.wasDevkitOnline = true;
    state.isConnected = true;
    state.lastTelemetryTimestamp = env.timestamp;
    state.telemetryAgeMs = Math.max(0, now - env.timestamp);

    state.telemetry.sensors.mq2_adc = env.smokeAdc;
    state.telemetry.sensors.smoke_detected = Boolean(env.smokeDetected);
    state.telemetry.sensors.flame_detected = Boolean(env.flameDetected);
    state.telemetry.sensors.buzzer_active = Boolean(env.buzzerActive);
    state.telemetry.sensors.mq2_warming_up = Boolean(env.mq2WarmingUp);
    state.telemetry.sensors.smoke_threshold = env.smokeThreshold ?? null;
    state.telemetry.sensors.wifi_mode = env.wifiMode ?? null;
    state.telemetry.sensors.ip_address = env.ipAddress ?? null;
    state.telemetry.sensors.esp32_connected = true;
    state.telemetry.sensors.last_update_ts = env.timestamp;
    state.rssi_dbm = typeof env.rssi === 'number' ? env.rssi : null;

    if (
      env.gpsFixed &&
      typeof env.latitude === 'number' &&
      typeof env.longitude === 'number' &&
      !(env.latitude === 0 && env.longitude === 0)
    ) {
      state.telemetry.gps.valid = true;
      state.telemetry.gps.latitude = env.latitude;
      state.telemetry.gps.longitude = env.longitude;
      state.telemetry.gps.satellites = env.satellites ?? 0;
      state.telemetry.gps.hdop = env.hdop ?? null;
      state.telemetry.gps.altitude_m = env.altitudeM ?? null;
      state.telemetry.gps.speed_kmh = env.speedKmh ?? null;
      state.telemetry.gps.age_ms = env.gpsAgeMs ?? null;
      state.telemetry.gps.receiving = Boolean(env.gpsReceiving);
    } else {
      state.telemetry.gps.valid = false;
      state.telemetry.gps.latitude = null;
      state.telemetry.gps.longitude = null;
      state.telemetry.gps.satellites = env.satellites ?? 0;
      state.telemetry.gps.hdop = env.hdop ?? null;
      state.telemetry.gps.altitude_m = null;
      state.telemetry.gps.speed_kmh = null;
      state.telemetry.gps.receiving = Boolean(env.gpsReceiving);
    }
  } else if (!state.isSimulation) {
    if (state.wasDevkitOnline) {
      logEvent('ALERT', 'ESP32 DevKit went OFFLINE (telemetry timeout).');
    }
    state.wasDevkitOnline = false;
    state.isConnected = false;
    state.telemetry.sensors.esp32_connected = false;
    state.telemetry.gps.valid = false;
    state.telemetry.gps.latitude = null;
    state.telemetry.gps.longitude = null;
  }

  if (flight && (!online || online.flightController)) {
    state.telemetry.flight.connected = true;
    state.telemetry.flight.armed = flight.armed;
    state.telemetry.flight.mode = flight.flightMode;
    state.isArmed = flight.armed;
    state.flightMode = flight.flightMode;
    if (flight.rollDeg !== null) state.sticks.roll = flight.rollDeg;
    if (flight.pitchDeg !== null) state.sticks.pitch = flight.pitchDeg;
    if (flight.yawDeg !== null) state.heading_deg = flight.yawDeg;
    if (flight.altitudeM !== null) state.altitude_m = flight.altitudeM;
    if (flight.verticalSpeedMps !== null) state.verticalSpeed_ms = flight.verticalSpeedMps;
    if (flight.groundSpeedMps !== null) state.groundSpeed_kmh = flight.groundSpeedMps * 3.6;
    if (flight.batteryVoltageV !== null) state.battery.voltage_v = flight.batteryVoltageV;
  } else {
    state.telemetry.flight.connected = false;
  }

  renderTelemetryUI();
}

function initBackendServiceLink() {
  const sameOrigin4000 = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') && window.location.port === '4000';
  let backendUrl = sameOrigin4000
    ? window.location.origin
    : (localStorage.getItem('fireguardian_backend_url') || 'http://localhost:4000').replace(/\/+$/, '');
  const inputUrl = document.getElementById('input-backend-service-url');
  const btnSave = document.getElementById('btn-save-backend-url');
  if (inputUrl) inputUrl.value = backendUrl;

  if (btnSave && inputUrl) {
    btnSave.addEventListener('click', () => {
      backendUrl = inputUrl.value.trim().replace(/\/+$/, '');
      localStorage.setItem('fireguardian_backend_url', backendUrl);
      logEvent('SYSTEM', `FIRE GUARDIAN Backend Service URL updated: ${backendUrl}`);
      pollBackend();
    });
  }

  function extractFromLocalHtmlDashboard(html) {
    if (!html || !html.includes('<') || !(/smoke|flame|mq-?2|gps/i.test(html))) return null;
    const plain = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ');
    const smokeMatch = plain.match(/(?:mq-?2(?:\s*raw)?(?:\s*adc)?|smoke(?:\s*value|\s*adc)?)[^0-9]{0,24}(\d{1,4})/i);
    if (!smokeMatch) return null;
    const smokeAdc = parseInt(smokeMatch[1], 10);
    if (!Number.isFinite(smokeAdc) || smokeAdc < 0 || smokeAdc > 4095) return null;

    const flameDetected =
      /flame(?:\s*sensor)?[^.\n]{0,28}(?:detected|yes|low|active|fire)/i.test(plain) &&
      !/no flame|normal|clear|not detected/i.test((plain.match(/flame.{0,36}/i) || [''])[0]);
    const smokeDetected =
      /smoke(?:\s*\(mq-2\))?[^.\n]{0,28}(?:detected|yes|alert|critical)/i.test(plain) &&
      !/normal|safe|clear/i.test((plain.match(/smoke.{0,36}/i) || [''])[0]);
    const latMatch = plain.match(/lat(?:itude)?[^0-9-]{0,16}(-?\d+\.\d{3,})/i);
    const lonMatch = plain.match(/(?:lon(?:gitude)?|lng)[^0-9-]{0,16}(-?\d+\.\d{3,})/i);
    const latitude = latMatch ? parseFloat(latMatch[1]) : null;
    const longitude = lonMatch ? parseFloat(lonMatch[1]) : null;
    const gpsValid = latitude !== null && longitude !== null && !(latitude === 0 && longitude === 0);

    return {
      smoke: { rawAdc: smokeAdc, detected: smokeDetected },
      flame: { detected: flameDetected },
      buzzer: { active: flameDetected || smokeDetected },
      gps: { valid: gpsValid, latitude, longitude }
    };
  }

  async function tryDirectDevkitFallback(signal) {
    if (window.location.protocol === 'https:') return false;

    // Also check if FIRE-GUARDIAN-CAM (192.168.4.1) is reachable directly
    fetch('http://192.168.4.1/status', { signal })
      .then(r => {
        state.cameraOnline = Boolean(r && r.ok);
      })
      .catch(() => {
        state.cameraOnline = false;
      });

    const candidates = [
      'http://192.168.4.2/telemetry',
      'http://192.168.4.2/data',
      'http://192.168.4.2/sensors',
      'http://192.168.4.2/',
      'http://192.168.4.50/data',
      'http://192.168.4.3/data'
    ];
    for (const url of candidates) {
      try {
        const res = await fetch(url, { signal });
        if (!res.ok) continue;
        const bodyText = await res.text();
        let d = null;
        try {
          d = JSON.parse(bodyText);
        } catch (_) {
          d = extractFromLocalHtmlDashboard(bodyText);
        }
        if (!d) continue;
        const smokeAdc = d?.smoke?.rawAdc ?? d?.smokeValue ?? d?.smoke_adc ?? d?.sensors?.mq2_adc;
        if (typeof smokeAdc !== 'number') continue;
        const gValid = Boolean(d?.gps?.valid ?? d?.gpsValid ?? d?.gps_fixed);
        const lat = gValid ? (d?.gps?.latitude ?? d?.latitude ?? null) : null;
        const lon = gValid ? (d?.gps?.longitude ?? d?.longitude ?? null) : null;
        const hostIp = new URL(url).hostname;
        applyBackendTelemetry({
          online: { devkit: true },
          environment: {
            smokeAdc,
            smokeDetected: Boolean(d?.smoke?.detected ?? d?.smoke_detected ?? d?.smoke),
            flameDetected: Boolean(d?.flame?.detected ?? d?.flame_detected ?? d?.flame),
            buzzerActive: Boolean(d?.buzzer?.active ?? d?.buzzer),
            mq2WarmingUp: Boolean(d?.smoke?.warmingUp ?? d?.mq2WarmingUp),
            smokeThreshold: d?.smoke?.threshold ?? d?.smokeThreshold,
            gpsFixed: gValid && lat !== null && lon !== null && !(lat === 0 && lon === 0),
            latitude: lat,
            longitude: lon,
            satellites: d?.gps?.satellites ?? d?.satellites ?? 0,
            hdop: d?.gps?.hdop ?? d?.hdop ?? null,
            altitudeM: d?.gps?.altitudeMeters ?? d?.altitudeMeters ?? null,
            speedKmh: d?.gps?.speedKmh ?? d?.speedKmh ?? null,
            gpsReceiving: Boolean(d?.gps?.receiving ?? d?.gpsReceiving),
            wifiMode: d?.wifiMode ?? 'STA',
            ipAddress: d?.ip ?? hostIp,
            rssi: d?.rssi ?? null,
            timestamp: Date.now()
          }
        });
        return true;
      } catch (_) {}
    }
    return false;
  }

  let polling = false;
  async function pollBackend() {
    if (polling) return;
    // Skip unencrypted non-localhost HTTP calls on public HTTPS
    if (window.location.protocol === 'https:' && backendUrl.startsWith('http://') && !backendUrl.includes('localhost') && !backendUrl.includes('127.0.0.1')) {
      return;
    }

    polling = true;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1400);

    try {
      const [devRes, telemRes, evtRes] = await Promise.all([
        fetch(`${backendUrl}/api/devices/status`, { signal: ctrl.signal }).then(r => r.ok ? r.json() : null).catch(() => null),
        fetch(`${backendUrl}/api/telemetry/latest`, { signal: ctrl.signal }).then(r => r.ok ? r.json() : null).catch(() => null),
        fetch(`${backendUrl}/api/events?limit=25`, { signal: ctrl.signal }).then(r => r.ok ? r.json() : null).catch(() => null)
      ]);

      if (!devRes && !telemRes) {
        const directOk = await tryDirectDevkitFallback(ctrl.signal);
        if (!directOk && !state.isSimulation) {
          applyBackendTelemetry(null);
        }
        return;
      }

      if (devRes && devRes.devices) {
        updateDeviceTopologyUI(devRes.devices);
      }

      if (telemRes) {
        applyBackendTelemetry(telemRes);
      }

      if (evtRes && Array.isArray(evtRes.events)) {
        // Mirror active unacknowledged hardware/system alerts and audit history cleanly without duplicates
        const activeFromServer = [];
        evtRes.events.forEach(evt => {
          const hasCoords = typeof evt.latitude === 'number' && typeof evt.longitude === 'number' && !(evt.latitude === 0 && evt.longitude === 0);
          const coordsLabel = hasCoords ? `${evt.latitude.toFixed(6)}, ${evt.longitude.toFixed(6)}` : 'GPS SIGNAL NOT AVAILABLE';
          const sourceLabel = evt.source === 'esp32_devkit' ? 'ESP32 Hardware' : (evt.source === 'AI_MODEL' ? 'AI Vision' : 'System');
          const sensorDetail = evt.metadata?.smokeAdc !== undefined
            ? `GPIO 34 ADC: ${evt.metadata.smokeAdc}`
            : (evt.metadata?.flameDetected ? 'GPIO 27: LOW (0V)' : evt.type);

          if (!state.incidents.some(i => i.id === evt.id)) {
            state.incidents.unshift({
              id: evt.id,
              typeKey: evt.type,
              timestamp_ms: evt.timestamp,
              timeStr: new Date(evt.timestamp).toLocaleTimeString(),
              severity: evt.severity || 'HIGH',
              source: sourceLabel,
              type: evt.type.replace(/_/g, ' '),
              sensor_detail: sensorDetail,
              coords: coordsLabel,
              lat: hasCoords ? evt.latitude : null,
              lon: hasCoords ? evt.longitude : null,
              status: evt.acknowledged ? 'acknowledged' : 'active'
            });
            if (state.incidents.length > 50) state.incidents.pop();
          }

          if (!evt.acknowledged) {
            activeFromServer.push({
              id: evt.id,
              type: evt.type,
              timestamp_ms: evt.timestamp,
              severity: evt.severity || 'HIGH',
              source_type: evt.source === 'AI_MODEL' ? 'AI_VISION' : 'HARDWARE',
              title: evt.type.replace(/_/g, ' '),
              description: evt.message,
              timeStr: new Date(evt.timestamp).toLocaleTimeString(),
              coords: coordsLabel,
              sensor_detail: sensorDetail
            });
          }
        });

        if (!state.isSimulation) {
          state.activeAlerts = activeFromServer.slice(0, 25);
        }
        syncAlertCenter();
        renderIncidentsTable();
        updateAlertCounter();
      }
    } catch (e) {
      if (!state.isSimulation) {
        applyBackendTelemetry(null);
      }
    } finally {
      clearTimeout(timer);
      polling = false;
    }
  }

  // 1 Hz non-overlapping polling loop for live telemetry
  setInterval(pollBackend, 1000);
  setTimeout(pollBackend, 350);
}

// ========================================================
// SETTINGS & WEBSOCKET GATEWAY CONNECTION
// ========================================================
function initSettings() {
  const selMode = document.getElementById('conn-mode-select');
  const btnConnect = document.getElementById('btn-ws-connect');
  const btnDisconnect = document.getElementById('btn-ws-disconnect');
  const inputUrl = document.getElementById('input-ws-url');
  const wsStatus = document.getElementById('ws-status-msg');

  if (selMode) {
    selMode.addEventListener('change', (e) => {
      state.isSimulation = e.target.value === 'simulation';
      if (!state.isSimulation && !state.isConnected) {
        // Reset to standby
        state.telemetry.sensors = {
          temperature_c: null,
          humidity_pct: null,
          mq2_adc: null,
          flame_detected: null,
          mpu_connected: false,
          mpu_temperature_c: null
        };
        state.telemetry.gps = {
          valid: false,
          latitude: null,
          longitude: null,
          satellites: 0,
          altitude_m: null
        };
      }
      logEvent('SYSTEM', `Operation mode switched to: ${e.target.value}`);
      renderTelemetryUI();
    });
  }

  if (btnConnect && inputUrl) {
    btnConnect.addEventListener('click', () => {
      const url = inputUrl.value.trim();
      logEvent('SYSTEM', `Manual connection attempt to ${url}...`);
      connectWebSocket(url);
    });
  }

  if (btnDisconnect) {
    btnDisconnect.addEventListener('click', () => {
      if (webSocket) {
        webSocket.close();
        webSocket = null;
      }
      state.isConnected = false;
      state.isSimulation = false;
      state.telemetry.sensors = {
        temperature_c: null,
        humidity_pct: null,
        mq2_adc: null,
        flame_detected: null,
        mpu_connected: false,
        mpu_temperature_c: null
      };
      state.telemetry.gps = {
        valid: false,
        latitude: null,
        longitude: null,
        satellites: 0,
        altitude_m: null
      };
      if (wsStatus) wsStatus.textContent = 'Disconnected. Standby mode active (Awaiting drone Wi-Fi).';
      logEvent('SYSTEM', 'Manually disconnected from gateway.');
      renderTelemetryUI();
    });
  }
}

// ========================================================
// LOGGING & EXPORT UTILITIES
// ========================================================
function logEvent(tag, message) {
  const entry = {
    timestamp: new Date().toLocaleTimeString(),
    tag,
    message
  };
  state.eventLog.unshift(entry);
  if (state.eventLog.length > 200) state.eventLog.pop();

  const viewer = document.getElementById('log-viewer');
  if (viewer) {
    const line = document.createElement('div');
    line.className = 'log-line';
    const tagClass = tag === 'ALERT' ? 'tag-alert' : (tag === 'COMMAND' ? 'tag-command' : 'tag-system');
    line.innerHTML = `
      <span class="log-ts">[${entry.timestamp}]</span>
      <span class="log-tag ${tagClass}">${entry.tag}</span>
      <span class="log-msg">${escapeHtml(entry.message)}</span>
    `;
    viewer.prepend(line);
  }
}

function escapeHtml(str) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Export incident report JSON
const btnExportIncidents = document.getElementById('btn-export-incidents');
if (btnExportIncidents) {
  btnExportIncidents.addEventListener('click', () => {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(state.incidents, null, 2));
    const dlAnchor = document.createElement('a');
    dlAnchor.setAttribute('href', dataStr);
    dlAnchor.setAttribute('download', `skyfighter_incidents_${Date.now()}.json`);
    dlAnchor.click();
    logEvent('SYSTEM', 'Exported incidents report JSON');
  });
}

// Export event history CSV
const btnExportLog = document.getElementById('btn-export-log');
if (btnExportLog) {
  btnExportLog.addEventListener('click', () => {
    let csv = 'Timestamp,Category,Message\n';
    state.eventLog.forEach(row => {
      csv += `"${row.timestamp}","${row.tag}","${row.message.replace(/"/g, '""')}"\n`;
    });
    const dataStr = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv);
    const dlAnchor = document.createElement('a');
    dlAnchor.setAttribute('href', dataStr);
    dlAnchor.setAttribute('download', `skyfighter_log_${Date.now()}.csv`);
    dlAnchor.click();
    logEvent('SYSTEM', 'Exported event log CSV');
  });
}

// ========================================================
// DIRECT USB (WEB SERIAL) CONNECTION
// ========================================================
let serialPort = null;
let serialReader = null;
let serialKeepReading = false;

function initSerialConnection() {
  const btnConnect = document.getElementById('btn-serial-connect');
  const btnDisconnect = document.getElementById('btn-serial-disconnect');

  if (btnConnect) {
    btnConnect.addEventListener('click', connectSerial);
  }
  if (btnDisconnect) {
    btnDisconnect.addEventListener('click', disconnectSerial);
  }
}

async function connectSerial() {
  const wsStatus = document.getElementById('ws-status-msg');
  const btnConnect = document.getElementById('btn-serial-connect');
  const btnDisconnect = document.getElementById('btn-serial-disconnect');

  if (!('serial' in navigator)) {
    alert('Web Serial API is not supported in this browser.\nPlease use Google Chrome, Brave, Edge, or Opera on Mac/Windows/Linux, or use the Wi-Fi connection.');
    return;
  }

  try {
    serialPort = await navigator.serial.requestPort();
    await serialPort.open({ baudRate: 115200 });

    state.isConnected = true;
    state.isSimulation = false;
    serialKeepReading = true;

    if (btnConnect) btnConnect.style.display = 'none';
    if (btnDisconnect) btnDisconnect.style.display = 'inline-block';
    if (wsStatus) wsStatus.textContent = 'CONNECTED via Direct USB Cable (115200 Baud)';

    logEvent('SYSTEM', 'USB Serial link connected at 115200 baud.');
    renderTelemetryUI();

    readSerialStream();
  } catch (err) {
    console.error('USB Serial connection error:', err);
    if (wsStatus) wsStatus.textContent = `USB Serial error: ${err.message}`;
    logEvent('SYSTEM', `USB Serial link failed: ${err.message}`);
  }
}

async function disconnectSerial() {
  serialKeepReading = false;
  if (serialReader) {
    try {
      await serialReader.cancel();
      serialReader.releaseLock();
    } catch (_) {}
    serialReader = null;
  }
  if (serialPort) {
    try {
      await serialPort.close();
    } catch (_) {}
    serialPort = null;
  }

  const btnConnect = document.getElementById('btn-serial-connect');
  const btnDisconnect = document.getElementById('btn-serial-disconnect');
  const wsStatus = document.getElementById('ws-status-msg');

  if (btnConnect) btnConnect.style.display = 'inline-block';
  if (btnDisconnect) btnDisconnect.style.display = 'none';

  state.isConnected = false;
  state.isSimulation = false;
  state.telemetry.sensors = {
    temperature_c: null,
    humidity_pct: null,
    mq2_adc: null,
    flame_detected: null,
    mpu_connected: false,
    mpu_temperature_c: null
  };
  state.telemetry.gps = {
    valid: false,
    latitude: null,
    longitude: null,
    satellites: 0,
    altitude_m: null
  };
  if (wsStatus) wsStatus.textContent = 'USB Serial disconnected. Standby mode active.';
  logEvent('SYSTEM', 'USB Serial link disconnected.');
  renderTelemetryUI();
}

async function readSerialStream() {
  const textDecoder = new TextDecoderStream();
  serialPort.readable.pipeTo(textDecoder.writable).catch(() => {});
  const reader = textDecoder.readable.getReader();
  serialReader = reader;

  let buffer = '';

  try {
    while (serialKeepReading) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        buffer += value;
        const lines = buffer.split('\n');
        buffer = lines.pop();

        for (const line of lines) {
          handleIncomingSerialLine(line.trim());
        }
      }
    }
  } catch (err) {
    if (serialKeepReading) {
      console.warn('Serial read error:', err);
    }
  } finally {
    try { reader.releaseLock(); } catch (_) {}
  }
}

function handleIncomingSerialLine(line) {
  if (!line) return;

  // 1. Structured JSON telemetry
  if (line.startsWith('{') && line.endsWith('}')) {
    try {
      const parsed = parseIncomingPacket(line);
      if (parsed && parsed.type === 'telemetry') {
        state.telemetry = parsed;
        state.isConnected = true;
        state.isSimulation = false;
        state.lastTelemetryTimestamp = Date.now();
        renderTelemetryUI();
        return;
      }
    } catch (_) {}
  }

  // 2. Parse text reports from sketch.ino
  let updated = false;

  if (line.includes('MQ-2 raw reading:')) {
    const val = parseInt(line.split(':')[1]);
    if (!isNaN(val)) {
      state.telemetry.sensors.mq2_adc = val;
      updated = true;
    }
  } else if (line.includes('Flame sensor DO:')) {
    const val = line.split(':')[1].trim();
    state.telemetry.sensors.flame_detected = (val === 'LOW');
    updated = true;
  } else if (line.includes('Flame warning:')) {
    const val = line.split(':')[1].trim();
    state.telemetry.sensors.flame_detected = (val === 'YES');
    updated = true;
  } else if (line.includes('Ambient temperature:')) {
    if (line.includes('READ ERROR') || line.includes('NAN')) {
      state.telemetry.sensors.temperature_c = null;
    } else {
      const num = parseFloat(line.split(':')[1]);
      if (!isNaN(num)) state.telemetry.sensors.temperature_c = num;
    }
    updated = true;
  } else if (line.includes('Humidity:')) {
    if (line.includes('READ ERROR') || line.includes('NAN')) {
      state.telemetry.sensors.humidity_pct = null;
    } else {
      const num = parseFloat(line.split(':')[1]);
      if (!isNaN(num)) state.telemetry.sensors.humidity_pct = num;
    }
    updated = true;
  } else if (line.includes('Latitude:')) {
    const num = parseFloat(line.split(':')[1]);
    if (!isNaN(num) && num !== 0) {
      state.telemetry.gps.latitude = num;
      state.telemetry.gps.valid = true;
      updated = true;
    }
  } else if (line.includes('Longitude:')) {
    const num = parseFloat(line.split(':')[1]);
    if (!isNaN(num) && num !== 0) {
      state.telemetry.gps.longitude = num;
      updated = true;
    }
  } else if (line.includes('MPU6050: DETECTED')) {
    state.telemetry.sensors.mpu_connected = true;
    updated = true;
  } else if (line.includes('MPU6050 chip temperature:')) {
    const num = parseFloat(line.split(':')[1]);
    if (!isNaN(num)) state.telemetry.sensors.mpu_temperature_c = num;
    updated = true;
  }

  if (updated) {
    state.isConnected = true;
    state.isSimulation = false;
    state.lastTelemetryTimestamp = Date.now();
    renderTelemetryUI();
  }
}

// ========================================================
// ABOUT TEAM DIRECTORY & REUSABLE MEMBER DETAILS MODAL
// ========================================================
function createTeamFallbackBadge(slotText) {
  const fallback = document.createElement('div');
  fallback.className = 'team-photo-fallback';
  fallback.setAttribute('aria-hidden', 'true');

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '48');
  svg.setAttribute('height', '48');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');

  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2');
  const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  circle.setAttribute('cx', '12');
  circle.setAttribute('cy', '7');
  circle.setAttribute('r', '4');
  svg.appendChild(path);
  svg.appendChild(circle);

  const label = document.createElement('span');
  label.className = 'fallback-code';
  label.textContent = `MEMBER ${slotText}`;

  fallback.appendChild(svg);
  fallback.appendChild(label);
  return fallback;
}

function populateTeamModalList(listEl, items) {
  if (!listEl) return;
  listEl.innerHTML = '';
  const entries = Array.isArray(items) && items.length > 0
    ? items
    : ['Information pending update in team-data.js'];

  entries.forEach((text) => {
    const li = document.createElement('li');
    li.textContent = text;
    listEl.appendChild(li);
  });
}

function initAboutTeam() {
  const grid = document.getElementById('team-members-grid');
  const countEl = document.getElementById('team-member-count');
  const modal = document.getElementById('modal-team-member');
  if (!grid || !modal) return;

  const btnJumpReport = document.getElementById('btn-jump-team-report');
  const reportSection = document.getElementById('team-project-report-section');
  const btnToggleViewer = document.getElementById('btn-toggle-report-viewer');
  const viewerWrap = document.getElementById('team-report-viewer-wrap');
  const reportIframe = document.getElementById('team-report-iframe');

  if (btnJumpReport && reportSection) {
    btnJumpReport.addEventListener('click', () => {
      reportSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  if (btnToggleViewer && viewerWrap && reportIframe) {
    btnToggleViewer.addEventListener('click', () => {
      const isHidden = viewerWrap.classList.contains('hidden');
      if (isHidden) {
        if (!reportIframe.getAttribute('src') && reportIframe.dataset.src) {
          reportIframe.setAttribute('src', reportIframe.dataset.src);
        }
        viewerWrap.classList.remove('hidden');
        btnToggleViewer.textContent = 'HIDE REPORT PDF';
        btnToggleViewer.setAttribute('aria-expanded', 'true');
      } else {
        viewerWrap.classList.add('hidden');
        btnToggleViewer.textContent = 'PREVIEW REPORT PDF';
        btnToggleViewer.setAttribute('aria-expanded', 'false');
      }
    });
  }

  const members = Array.isArray(SKYFIGHTER_TEAM_MEMBERS) ? SKYFIGHTER_TEAM_MEMBERS : [];
  if (countEl) {
    countEl.textContent = `${members.length} MEMBERS`;
  }

  let lastTriggerButton = null;
  let closeTimer = null;

  const modalSlot = document.getElementById('team-modal-slot');
  const modalRegHeader = document.getElementById('team-modal-reg-header');
  const modalPhoto = document.getElementById('team-modal-photo');
  const modalPhotoFallback = document.getElementById('team-modal-photo-fallback');
  const modalFallbackLabel = document.getElementById('team-modal-fallback-label');
  const modalName = document.getElementById('team-modal-name');
  const modalReg = document.getElementById('team-modal-reg');
  const modalRole = document.getElementById('team-modal-role');
  const modalDesc = document.getElementById('team-modal-desc');
  const modalResp = document.getElementById('team-modal-responsibilities');
  const modalContrib = document.getElementById('team-modal-contributions');
  const btnCloseTop = document.getElementById('btn-close-team-modal');
  const btnCloseBottom = document.getElementById('btn-team-modal-done');

  function showModalFallback(slotLabel) {
    if (modalPhoto) modalPhoto.classList.add('hidden');
    if (modalFallbackLabel) modalFallbackLabel.textContent = `MEMBER ${slotLabel} PHOTO`;
    if (modalPhotoFallback) modalPhotoFallback.classList.remove('hidden');
  }

  function openTeamMemberModal(memberId, triggerEl) {
    const member = members.find((m) => m.id === memberId);
    if (!member) return;

    lastTriggerButton = triggerEl || document.activeElement;
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }

    const slotLabel = member.slot || member.id.replace('member-', '').padStart(2, '0');
    if (modalSlot) modalSlot.textContent = `MEMBER ${slotLabel}`;
    if (modalRegHeader) modalRegHeader.textContent = member.registrationNumber;
    if (modalName) modalName.textContent = member.fullName;
    if (modalReg) modalReg.textContent = `Registration No: ${member.registrationNumber}`;
    if (modalRole) modalRole.textContent = member.role;
    if (modalDesc) modalDesc.textContent = member.description;

    populateTeamModalList(modalResp, member.responsibilities);
    populateTeamModalList(modalContrib, member.contributions);

    if (modalPhoto && modalPhotoFallback) {
      modalPhotoFallback.classList.add('hidden');
      modalPhoto.classList.remove('hidden');
      modalPhoto.alt = `${member.fullName} portrait`;
      modalPhoto.onerror = () => showModalFallback(slotLabel);

      if (member.image) {
        modalPhoto.src = member.image;
      } else {
        showModalFallback(slotLabel);
      }
    }

    modal.classList.remove('hidden');
    requestAnimationFrame(() => {
      modal.classList.add('is-open');
    });
    if (btnCloseTop) btnCloseTop.focus();
  }

  function closeTeamMemberModal() {
    if (modal.classList.contains('hidden')) return;
    modal.classList.remove('is-open');
    closeTimer = setTimeout(() => {
      modal.classList.add('hidden');
      closeTimer = null;
      if (lastTriggerButton && typeof lastTriggerButton.focus === 'function') {
        lastTriggerButton.focus();
      }
    }, 180);
  }

  if (btnCloseTop) btnCloseTop.addEventListener('click', closeTeamMemberModal);
  if (btnCloseBottom) btnCloseBottom.addEventListener('click', closeTeamMemberModal);

  modal.addEventListener('click', (e) => {
    if (e.target === modal) {
      closeTeamMemberModal();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
      closeTeamMemberModal();
    }
  });

  grid.innerHTML = '';
  members.forEach((member) => {
    const slotLabel = member.slot || member.id.replace('member-', '').padStart(2, '0');

    const card = document.createElement('article');
    card.className = 'team-member-card';
    card.setAttribute('role', 'listitem');
    card.dataset.memberId = member.id;

    // 1. Member photograph (top)
    const photoWrap = document.createElement('div');
    photoWrap.className = 'team-photo-wrapper';

    const slotBadge = document.createElement('span');
    slotBadge.className = 'team-slot-badge';
    slotBadge.textContent = `#${slotLabel}`;
    photoWrap.appendChild(slotBadge);

    if (member.image) {
      const img = document.createElement('img');
      img.className = 'team-member-photo';
      img.src = member.image;
      img.alt = `${member.fullName} portrait`;
      img.loading = 'lazy';
      img.onerror = () => {
        img.remove();
        photoWrap.appendChild(createTeamFallbackBadge(slotLabel));
      };
      photoWrap.appendChild(img);
    } else {
      photoWrap.appendChild(createTeamFallbackBadge(slotLabel));
    }

    const cardBody = document.createElement('div');
    cardBody.className = 'team-card-body';

    // 2. Member full name
    const nameEl = document.createElement('h3');
    nameEl.className = 'team-member-name';
    nameEl.textContent = member.fullName;

    // 3. Registration number
    const regEl = document.createElement('div');
    regEl.className = 'team-member-reg';
    regEl.textContent = member.registrationNumber;

    // 4. VIEW DETAILS button
    const btnDetails = document.createElement('button');
    btnDetails.type = 'button';
    btnDetails.className = 'btn-view-team-details';
    btnDetails.textContent = 'VIEW DETAILS';
    btnDetails.setAttribute('aria-label', `View details for ${member.fullName}`);
    btnDetails.addEventListener('click', () => openTeamMemberModal(member.id, btnDetails));

    cardBody.appendChild(nameEl);
    cardBody.appendChild(regEl);
    cardBody.appendChild(btnDetails);

    card.appendChild(photoWrap);
    card.appendChild(cardBody);
    grid.appendChild(card);
  });
}
