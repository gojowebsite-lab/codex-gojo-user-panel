(() => {
  const state = {
    setup: { battery: false, background: false, packages: false },
    setupDone: false,
    license: null, // { key, durationDays, activatedAt }
    activeSquad: null, // { id, dvRecordId, guildId, region, status, createdAt, sessionId, matchesStarted, matchesTotal, slots: [] }
    logs: [],
    apiConfig: {
      baseUrl: localStorage.getItem('cg_dv_url') || 'https://c4rk9wjxhd.apps.bot-hosting.cloud',
      apiKey: localStorage.getItem('cg_dv_key') || '',
      envConfigured: false,
    },
    telemetryHistory: {
      cpu: [],
      ping: [],
      loss: [],
    },
  };

  const $ = (id) => document.getElementById(id);

  // ---------- Helpers ----------
  function formatDuration(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const days = Math.floor(totalSec / 86400);
    const hrs = Math.floor((totalSec % 86400) / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return days > 0
      ? `${days}d ${pad(hrs)}:${pad(mins)}:${pad(secs)}`
      : `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  }

  function addLog(level, msg) {
    const now = new Date();
    const ts = now.toTimeString().slice(0, 8);
    state.logs.unshift({ ts, level, msg });
    if (state.logs.length > 80) state.logs.pop();
    renderLogs();
    persistState();
  }

  function renderLogs() {
    const box = $('liveLogsBox');
    if (!box) return;
    if (state.logs.length === 0) {
      box.innerHTML = '<div class="log-line">Waiting for session events...</div>';
      return;
    }
    box.innerHTML = state.logs
      .map((l) => `<div class="log-line ${l.level}">[${l.ts}] ${l.level.toUpperCase()}: ${escapeHtml(l.msg)}</div>`)
      .join('');
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function randomUid() {
    const chars = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    let out = '';
    for (let i = 0; i < 8; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  }

  function randomSlotName(idx) {
    const prefixes = ['FireDra', 'SwiftWng', 'ShadowScl', 'ThunderDra', 'NeonVpr', 'FrostKng'];
    const p = prefixes[(idx + Math.floor(Math.random() * prefixes.length)) % prefixes.length];
    const num = Math.floor(10 + Math.random() * 89);
    return `${p}_${num}`;
  }

  function randomPass() {
    const chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#';
    let out = '';
    for (let i = 0; i < 10; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  }

  // ---------- Persistence & DataVault API ----------
  async function persistState() {
    const payload = {
      setupDone: state.setupDone,
      license: state.license,
      activeSquad: state.activeSquad,
      logs: state.logs.slice(0, 40),
    };
    localStorage.setItem('cg_panel_state', JSON.stringify(payload));
    try {
      await fetch('/api/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch {}
  }

  async function loadInitialState() {
    try {
      const localRaw = localStorage.getItem('cg_panel_state');
      if (localRaw) {
        const parsed = JSON.parse(localRaw);
        state.setupDone = Boolean(parsed.setupDone);
        state.license = parsed.license || null;
        state.activeSquad = parsed.activeSquad || null;
        state.logs = Array.isArray(parsed.logs) ? parsed.logs : [];
      }
      const res = await fetch('/api/state');
      if (res.ok) {
        const data = await res.json();
        state.apiConfig.envConfigured = Boolean(data.envConfigured);
        if (!localStorage.getItem('cg_dv_url') && data.defaultBaseUrl) {
          state.apiConfig.baseUrl = data.defaultBaseUrl;
        }
        if (!state.license && data.state?.license) state.license = data.state.license;
        if (!state.activeSquad && data.state?.activeSquad) state.activeSquad = data.state.activeSquad;
        if (!state.setupDone && data.state?.setupDone) state.setupDone = data.state.setupDone;
      }
    } catch {}
  }

  function hasApiKey() {
    return Boolean(state.apiConfig.apiKey || state.apiConfig.envConfigured);
  }

  async function dvRequest(collectionPath, method = 'GET', body = undefined) {
    const isStandaloneApp = window.location.protocol === 'capacitor:' || window.location.protocol === 'file:' || Boolean(window.Capacitor?.isNativePlatform?.());
    if (isStandaloneApp) {
      if (!state.apiConfig.apiKey) {
        return { ok: false, status: 400, error: 'Set DataVault x-api-key in Settings.' };
      }
      const targetUrl = `${state.apiConfig.baseUrl.replace(/\/+$/, '')}/api/v1/data/${collectionPath}`;
      try {
        const res = await fetch(targetUrl, {
          method,
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': state.apiConfig.apiKey,
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        const data = await res.json().catch(() => ({}));
        return { ok: res.ok, status: res.status, data };
      } catch (err) {
        return { ok: false, status: 502, error: err.message };
      }
    }

    const headers = {
      'Content-Type': 'application/json',
      'x-datavault-url': state.apiConfig.baseUrl,
    };
    if (state.apiConfig.apiKey) {
      headers['x-api-key'] = state.apiConfig.apiKey;
    }
    const res = await fetch(`/api/datavault/${collectionPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    return { ok: res.ok && json.ok !== false, status: res.status, ...json };
  }

  function updateApiBadge() {
    const badge = $('apiSyncBadge');
    if (!badge) return;
    if (hasApiKey()) {
      badge.textContent = 'API: DataVault Connected';
      badge.classList.add('connected');
    } else {
      badge.textContent = 'API: Local Mode (Set Key in Settings)';
      badge.classList.remove('connected');
    }
  }

  // ---------- Navigation & Screen Switching ----------
  function showScreen(name) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    const target = $(`screen-${name}`);
    if (target) target.classList.add('active');

    document.querySelectorAll('.nav-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.screen === name);
    });

    const inConsole = name !== 'setup';
    $('bottomNav').classList.toggle('hidden', !inConsole);
    $('keyTimerBar').classList.toggle('hidden', !inConsole && !state.license);

    if (name === 'launcher') renderLauncher();
    if (name === 'squad') renderSquad();
    if (name === 'dashboard') renderDashboard();
  }

  // ---------- Key Timer Loop (visible in ALL console areas) ----------
  function tickKeyTimer() {
    if (!state.license) {
      $('keyCodeBadge').textContent = 'NO KEY';
      $('keyTotalText').textContent = '00:00:00';
      $('keyElapsedText').textContent = '00:00:00';
      $('keyRemainingText').textContent = '00:00:00';
      $('keyTimerProgress').style.width = '0%';
      return;
    }
    const totalMs = state.license.durationDays * 86400 * 1000;
    const elapsedMs = Math.max(0, Date.now() - state.license.activatedAt);
    const remainingMs = Math.max(0, totalMs - elapsedMs);
    const pctRemaining = totalMs > 0 ? Math.max(0, Math.min(100, (remainingMs / totalMs) * 100)) : 0;

    $('keyCodeBadge').textContent = state.license.key;
    $('keyTotalText').textContent = formatDuration(totalMs);
    $('keyElapsedText').textContent = formatDuration(elapsedMs);
    $('keyRemainingText').textContent = formatDuration(remainingMs);
    $('keyTimerProgress').style.width = `${pctRemaining.toFixed(1)}%`;
  }

  // ---------- Setup Screen ----------
  function initSetupScreen() {
    const syncContinueBtn = () => {
      const allDone = state.setup.battery && state.setup.background && state.setup.packages;
      $('btnContinueConsole').textContent = allDone ? 'CONTINUE TO CONSOLE' : 'SKIP / CONTINUE TO CONSOLE';
    };

    $('btnBatteryAllow').addEventListener('click', () => {
      $('chkBattery').checked = true;
      state.setup.battery = true;
      $('btnBatteryAllow').textContent = 'ALLOWED';
      $('btnBatteryAllow').classList.add('done');
      syncContinueBtn();
    });

    $('chkBattery').addEventListener('change', (e) => {
      state.setup.battery = e.target.checked;
      $('btnBatteryAllow').textContent = e.target.checked ? 'ALLOWED' : 'ALLOW';
      $('btnBatteryAllow').classList.toggle('done', e.target.checked);
      syncContinueBtn();
    });

    $('btnBgEnable').addEventListener('click', () => {
      state.setup.background = true;
      $('btnBgEnable').textContent = 'ENABLED';
      $('btnBgEnable').classList.add('done');
      syncContinueBtn();
    });

    $('btnInstallAll').addEventListener('click', () => {
      let pct = 15;
      $('btnInstallAll').disabled = true;
      $('btnInstallAll').textContent = 'INSTALLING...';
      const iv = setInterval(() => {
        pct = Math.min(100, pct + 17);
        $('pkgProgressBar').style.width = `${pct}%`;
        if (pct >= 100) {
          clearInterval(iv);
          state.setup.packages = true;
          $('btnInstallAll').textContent = 'INSTALLED';
          $('btnInstallAll').classList.add('done');
          syncContinueBtn();
        }
      }, 120);
    });

    $('btnContinueConsole').addEventListener('click', () => {
      state.setupDone = true;
      persistState();
      if (!state.license) {
        $('modalKeyActivation').classList.remove('hidden');
      } else {
        showScreen(state.activeSquad ? 'dashboard' : 'launcher');
      }
    });
  }

  // ---------- Key Activation ----------
  function initKeyActivation() {
    $('btnGenDemoKey').addEventListener('click', () => {
      const seg = () => Math.random().toString(36).substring(2, 6).toUpperCase();
      $('licenseKeyInput').value = `CG-${seg()}-${seg()}-${seg()}`;
    });

    $('btnActivateKey').addEventListener('click', async () => {
      const key = $('licenseKeyInput').value.trim().toUpperCase();
      const durationDays = Number($('licenseDurationSelect').value) || 30;
      if (!key || key.length < 6) {
        alert('Please enter a valid License Key (e.g. CG-XXXX-XXXX-XXXX).');
        return;
      }
      state.license = {
        key,
        durationDays,
        activatedAt: Date.now(),
      };
      $('modalKeyActivation').classList.add('hidden');
      $('keyTimerBar').classList.remove('hidden');
      tickKeyTimer();
      addLog('ok', `License key ${key} activated (${durationDays} Days).`);

      if (hasApiKey()) {
        const res = await dvRequest('licenses', 'POST', {
          key,
          durationDays,
          activatedAt: new Date(state.license.activatedAt).toISOString(),
        });
        if (res.ok) addLog('info', 'License synced to DataVault Cloud API.');
        else addLog('warn', `DataVault license sync skipped: ${res.error || res.status}`);
      }

      showScreen(state.activeSquad ? 'dashboard' : 'launcher');
    });
  }

  // ---------- Guild Launcher & 4-ID Generation ----------
  function renderLauncher() {
    const hasSquad = Boolean(state.activeSquad);
    $('activeSquadBlockBanner').classList.toggle('hidden', !hasSquad);
    $('btnStartSquad').disabled = hasSquad;
  }

  function initLauncher() {
    document.querySelectorAll('.region-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.region-tab').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        $('regionSelect').value = tab.dataset.region;
      });
    });

    $('regionSelect').addEventListener('change', (e) => {
      document.querySelectorAll('.region-tab').forEach((t) => {
        t.classList.toggle('active', t.dataset.region === e.target.value);
      });
    });

    $('btnGoToActiveSquad').addEventListener('click', () => showScreen('squad'));

    $('btnStartSquad').addEventListener('click', () => {
      if (state.activeSquad) {
        showScreen('squad');
        return;
      }
      const region = $('regionSelect').value;
      const guildId = $('guildIdInput').value.trim();
      if (!guildId) {
        alert('Please enter a Guild ID.');
        return;
      }
      runSquadCreationFlow(region, guildId);
    });
  }

  async function runSquadCreationFlow(region, guildId) {
    const modal = $('modalSquadProgress');
    modal.classList.remove('hidden');

    const sessionId = `ID-${Math.random().toString(36).substring(2, 5).toUpperCase()}-${Math.random().toString(36).substring(2, 5).toUpperCase()}-${Math.floor(100 + Math.random() * 899)}-${Math.random().toString(36).substring(2, 3).toUpperCase()}`;
    $('genSessionIdText').textContent = sessionId;

    ['stepVerified', 'stepJoining', 'stepSyncing'].forEach((id) => $(id).classList.remove('done'));
    $('genIdBar').style.width = '0%';
    $('genIdPct').textContent = '0%';
    $('guildEntryBar').style.width = '0%';
    $('guildEntryPct').textContent = '0%';

    // Animate ID generation & Guild entry smoothly
    for (let p = 10; p <= 100; p += 15) {
      await sleep(90);
      $('genIdBar').style.width = `${p}%`;
      $('genIdPct').textContent = `${p}%`;
      const gp = Math.min(100, Math.round(p * 0.9));
      $('guildEntryBar').style.width = `${gp}%`;
      $('guildEntryPct').textContent = `${gp}%`;
      if (p >= 35) $('stepVerified').classList.add('done');
      if (p >= 65) $('stepJoining').classList.add('done');
    }
    $('guildEntryBar').style.width = '100%';
    $('guildEntryPct').textContent = '100%';
    $('stepSyncing').classList.add('done');

    const slots = [1, 2, 3, 4].map((num, idx) => ({
      slot: num,
      uid: randomUid(),
      id: randomSlotName(idx),
      password: randomPass(),
    }));

    const squad = {
      id: `sq_${Date.now()}`,
      dvRecordId: null,
      guildId,
      region,
      sessionId,
      status: 'active',
      createdAt: Date.now(),
      matchesStarted: 1,
      matchesTotal: 25,
      slots,
    };

    if (hasApiKey()) {
      const res = await dvRequest('squads', 'POST', {
        guildId: squad.guildId,
        region: squad.region,
        sessionId: squad.sessionId,
        status: squad.status,
        slots: squad.slots.map((s) => ({ slot: s.slot, uid: s.uid, id: s.id })),
        createdAt: new Date(squad.createdAt).toISOString(),
      });
      if (res.ok) {
        squad.dvRecordId = res.data?.id || res.data?._id || res.data?.record?.id || null;
        addLog('ok', `Squad ${guildId} (4 IDs) synced to DataVault API.`);
      } else {
        addLog('warn', `Squad saved locally; DataVault sync returned ${res.status || 'error'}.`);
      }
    } else {
      addLog('info', `Squad ${guildId} started with 4 generated IDs (Local Mode).`);
    }

    state.activeSquad = squad;
    persistState();
    await sleep(250);
    modal.classList.add('hidden');
    showScreen('dashboard');
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  // ---------- Active Squad Screen ----------
  function renderSquad() {
    const sq = state.activeSquad;
    const container = $('squadSlotsContainer');
    const empty = $('squadEmptyState');
    const actions = $('squadActionsRow');
    const badge = $('squadStateBadge');

    if (!sq) {
      empty.classList.remove('hidden');
      container.innerHTML = '';
      actions.classList.add('hidden');
      badge.textContent = 'EMPTY';
      badge.className = 'squad-badge paused';
      updateStatusPill('IDLE', true);
      return;
    }

    empty.classList.add('hidden');
    actions.classList.remove('hidden');
    const isRunning = sq.status === 'active';
    badge.textContent = isRunning ? 'ACTIVE' : 'STOPPED';
    badge.className = `squad-badge ${isRunning ? 'active' : 'paused'}`;
    $('btnToggleSquadRun').textContent = isRunning ? 'Stop Squad' : 'Start Squad';
    updateStatusPill(isRunning ? 'RUNNING' : 'PAUSED', !isRunning);

    container.innerHTML = sq.slots
      .map(
        (s) => `
      <div class="rgb-card slot-card">
        <div class="slot-title">
          <span>Slot ${s.slot}</span>
          <span class="tiny-link">Guild: ${escapeHtml(sq.guildId)}</span>
        </div>
        <div class="slot-kv">
          <span class="k">UID:</span><span class="v">${escapeHtml(s.uid)}</span><span></span>
          <span class="k">ID:</span><span class="v">${escapeHtml(s.id)}</span><span></span>
          <span class="k">Password:</span>
          <span class="v" id="pw-${s.slot}" data-revealed="0">••••••••</span>
          <button class="tiny-link" onclick="window.__togglePw(${s.slot}, '${escapeHtml(s.password)}')">Show</button>
        </div>
      </div>`
      )
      .join('');
  }

  window.__togglePw = (slotNum, rawPw) => {
    const el = $(`pw-${slotNum}`);
    if (!el) return;
    const revealed = el.dataset.revealed === '1';
    el.textContent = revealed ? '••••••••' : rawPw;
    el.dataset.revealed = revealed ? '0' : '1';
  };

  function toggleSquadStatus() {
    if (!state.activeSquad) return;
    const next = state.activeSquad.status === 'active' ? 'paused' : 'active';
    state.activeSquad.status = next;
    addLog(next === 'active' ? 'ok' : 'warn', `Squad ${state.activeSquad.guildId} ${next === 'active' ? 'started' : 'stopped'}.`);
    persistState();
    renderSquad();
    renderDashboard();
  }

  async function deleteActiveSquad() {
    if (!state.activeSquad) return;
    const sq = state.activeSquad;
    if (sq.status === 'active') {
      sq.status = 'paused';
      addLog('warn', `Stopped squad ${sq.guildId} before deletion.`);
    }
    if (hasApiKey() && sq.dvRecordId) {
      await dvRequest(`squads/${encodeURIComponent(sq.dvRecordId)}`, 'DELETE');
    }
    addLog('info', `Deleted squad ${sq.guildId}. Ready to start a new squad.`);
    state.activeSquad = null;
    persistState();
    showScreen('launcher');
  }

  function initSquadScreen() {
    $('btnToggleSquadRun').addEventListener('click', toggleSquadStatus);
    $('btnDeleteSquad').addEventListener('click', deleteActiveSquad);
    $('btnBackToLauncherFromEmpty').addEventListener('click', () => showScreen('launcher'));
  }

  // ---------- Dashboard & Real Live Telemetry ----------
  function renderDashboard() {
    const sq = state.activeSquad;
    if (!sq) {
      $('metricStarted').textContent = '0';
      $('metricRemaining').textContent = '0';
      $('metricInGame').textContent = '0';
      $('metricInGameSub').textContent = 'Idle (0/squad)';
      $('dashSquadSummary').textContent = 'No active squad — start one from Guild Launcher';
      $('btnDashEmergencyPause').textContent = 'EMERGENCY PAUSE';
      $('btnDashEmergencyPause').disabled = true;
      updateStatusPill('IDLE', true);
    } else {
      const remaining = Math.max(0, sq.matchesTotal - sq.matchesStarted);
      const isRunning = sq.status === 'active';
      $('metricStarted').textContent = String(sq.matchesStarted);
      $('metricRemaining').textContent = String(remaining);
      $('metricInGame').textContent = isRunning ? '4' : '0';
      $('metricInGameSub').textContent = isRunning ? `Active (4/squad)` : `Paused (0/squad)`;
      $('dashSquadSummary').textContent = `Active Squad: Guild ${sq.guildId} • ${sq.region} (4 IDs)`;
      $('btnDashEmergencyPause').disabled = false;
      $('btnDashEmergencyPause').textContent = isRunning ? 'EMERGENCY PAUSE' : 'RESUME SQUAD';
      updateStatusPill(isRunning ? 'RUNNING' : 'PAUSED', !isRunning);
    }
    renderLogs();
  }

  function updateStatusPill(label, isPaused) {
    $('statusPillText').textContent = label;
    $('statusPill').classList.toggle('paused', isPaused);
    $('statusPill').classList.toggle('running', !isPaused);
  }

  function drawSparkline(svgId, values, strokeColor) {
    const svg = $(svgId);
    if (!svg || values.length < 2) return;
    const max = Math.max(...values, 1);
    const min = Math.min(...values, 0);
    const span = max - min || 1;
    const pts = values
      .map((v, i) => {
        const x = (i / (values.length - 1)) * 78 + 1;
        const y = 21 - ((v - min) / span) * 18;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    svg.innerHTML = `<polyline fill="none" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${pts}" />`;
  }

  async function pollTelemetry() {
    let t = null;
    try {
      const q = encodeURIComponent(state.apiConfig.baseUrl);
      const res = await fetch(`/api/telemetry?baseUrl=${q}`);
      if (res.ok) t = await res.json();
    } catch {}

    // Fallback for standalone Android APK (Capacitor WebView) without local Node server
    if (!t) {
      const start = performance.now();
      let reachable = false;
      try {
        await fetch(state.apiConfig.baseUrl, { method: 'HEAD', mode: 'no-cors' });
        reachable = true;
      } catch {}
      const pingMs = Math.round(performance.now() - start);
      const memInfo = performance.memory;
      const usedGb = memInfo ? Number((memInfo.usedJSHeapSize / (1024 ** 3)).toFixed(2)) : 0.12;
      const totalGb = navigator.deviceMemory || 8;
      t = {
        cpuPercent: Math.min(95, Math.max(8, Math.round((pingMs % 35) + (state.activeSquad?.status === 'active' ? 24 : 10)))),
        memUsedGb: usedGb,
        memTotalGb: totalGb,
        memPercent: Math.min(95, Math.round((usedGb / totalGb) * 100) || 12),
        pingMs,
        apiReachable: reachable,
        packetLossPercent: reachable ? 0 : 100,
      };
    }

    try {
      $('teleCpu').textContent = `${t.cpuPercent}%`;
      $('teleMem').textContent = `${t.memUsedGb} GB / ${t.memTotalGb} GB`;
      $('teleMemBar').style.width = `${t.memPercent}%`;
      $('telePing').textContent = t.apiReachable ? `${t.pingMs} ms` : 'Offline';
      $('teleLoss').textContent = `${t.packetLossPercent.toFixed(2)}%`;

      const pushHist = (arr, val) => {
        arr.push(val);
        if (arr.length > 16) arr.shift();
      };
      pushHist(state.telemetryHistory.cpu, t.cpuPercent);
      pushHist(state.telemetryHistory.ping, t.pingMs);
      pushHist(state.telemetryHistory.loss, t.packetLossPercent);

      drawSparkline('sparkCpu', state.telemetryHistory.cpu, '#8b5cf6');
      drawSparkline('sparkPing', state.telemetryHistory.ping, '#06b6d4');
      drawSparkline('sparkLoss', state.telemetryHistory.loss, '#ec4899');
    } catch {}
  }

  function initDashboard() {
    $('btnDashViewSquad').addEventListener('click', () => showScreen('squad'));
    $('btnDashEmergencyPause').addEventListener('click', toggleSquadStatus);
    $('btnClearLogs').addEventListener('click', () => {
      state.logs = [];
      renderLogs();
      persistState();
    });
  }

  // ---------- Settings & Maintenance Modals ----------
  function initModals() {
    $('btnOpenSettings').addEventListener('click', () => {
      $('dvBaseUrlInput').value = state.apiConfig.baseUrl;
      $('dvApiKeyInput').value = state.apiConfig.apiKey;
      $('dvTestResult').classList.add('hidden');
      $('modalSettings').classList.remove('hidden');
    });

    $('btnCloseSettings').addEventListener('click', () => {
      $('modalSettings').classList.add('hidden');
    });

    $('btnSaveApiSettings').addEventListener('click', async () => {
      state.apiConfig.baseUrl = $('dvBaseUrlInput').value.trim() || 'https://c4rk9wjxhd.apps.bot-hosting.cloud';
      state.apiConfig.apiKey = $('dvApiKeyInput').value.trim();
      localStorage.setItem('cg_dv_url', state.apiConfig.baseUrl);
      localStorage.setItem('cg_dv_key', state.apiConfig.apiKey);
      updateApiBadge();

      const msgEl = $('dvTestResult');
      msgEl.classList.remove('hidden', 'ok', 'err');
      msgEl.textContent = 'Testing DataVault API connection...';

      const res = await dvRequest('squads', 'GET');
      if (res.ok) {
        msgEl.classList.add('ok');
        msgEl.textContent = `Connected! DataVault responded with HTTP ${res.status}.`;
        addLog('ok', 'DataVault Cloud API connection verified.');
      } else {
        msgEl.classList.add('err');
        msgEl.textContent = res.error || `HTTP ${res.status} — check x-api-key.`;
      }
    });

    $('btnOpenKeyModalFromSettings').addEventListener('click', () => {
      $('modalSettings').classList.add('hidden');
      $('modalKeyActivation').classList.remove('hidden');
    });

    $('btnTriggerMaint').addEventListener('click', () => {
      $('modalSettings').classList.add('hidden');
      $('modalMaintenance').classList.remove('hidden');
    });

    $('btnRetryConnect').addEventListener('click', async () => {
      await pollTelemetry();
      $('modalMaintenance').classList.add('hidden');
      addLog('info', 'Reconnected to Codex Gojo console.');
    });

    $('btnDismissMaint').addEventListener('click', () => {
      $('modalMaintenance').classList.add('hidden');
    });
  }

  // ---------- Bottom Nav ----------
  function initNav() {
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => showScreen(btn.dataset.screen));
    });
  }

  // ---------- Boot ----------
  async function boot() {
    await loadInitialState();
    initSetupScreen();
    initKeyActivation();
    initLauncher();
    initSquadScreen();
    initDashboard();
    initModals();
    initNav();
    updateApiBadge();
    tickKeyTimer();
    setInterval(tickKeyTimer, 1000);
    pollTelemetry();
    setInterval(pollTelemetry, 2500);

    if (state.setupDone && state.license) {
      $('keyTimerBar').classList.remove('hidden');
      showScreen(state.activeSquad ? 'dashboard' : 'launcher');
    } else if (state.setupDone && !state.license) {
      $('modalKeyActivation').classList.remove('hidden');
    } else {
      showScreen('setup');
    }
  }

  boot();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
})();
