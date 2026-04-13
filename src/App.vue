<template>
  <div class="app-shell">
    <header>
      <h1>Slate Control</h1>
    </header>

    <section class="card" v-if="!isLoggedIn">
      <h2>Director Login</h2>
      <div class="status-message" :class="{ error: statusError, success: !statusError }" v-if="statusMessage">
        {{ statusMessage }}
      </div>
      <div class="field">
        <label for="username">Username</label>
        <input id="username" v-model="credentials.username" type="text" autocomplete="username" />
      </div>
      <div class="field">
        <label for="password">Password</label>
        <input id="password" v-model="credentials.password" type="password" autocomplete="current-password" />
      </div>
      <div class="field">
        <label for="baseUrl">Director API URL</label>
        <input id="baseUrl" v-model="credentials.baseUrl" type="text" />
      </div>
      <button @click="handleLogin">Login</button>
    </section>

    <section class="card" v-if="isLoggedIn">
      <div class="top-row">
        <h2>Studio Slate Controls</h2>
        <div class="button-row">
          <button @click="fetchStudioList">Refresh</button>
          <button @click="handleLogout">Logout</button>
        </div>
      </div>

      <div class="status-message" :class="{ error: statusError, success: !statusError }" v-if="statusMessage">
        {{ statusMessage }}
      </div>

      <div v-if="studios.length === 0" class="empty-state">
        No studios found. Use Refresh if you are logged in.
      </div>

      <table v-if="studios.length > 0">
        <thead>
          <tr>
            <th>Name</th>
            <th>State</th>
            <th>Actions</th>
            <th>Slates</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="studio in studios" :key="studio.unique_id">
            <td>{{ studio.name }}</td>
            <td>{{ studio.state }}</td>
            <td class="actions-cell">
              <button @click="performAction(studio.unique_id, 'start')">Start</button>
              <button @click="performAction(studio.unique_id, 'stop')">Stop</button>
              <button @click="performAction(studio.unique_id, 'reboot')">Reboot</button>
            </td>
            <td class="slates-cell">
              <div class="fixtures-grid">
                <div
                  v-for="i in 4"
                  :key="i"
                  class="fixture-card"
                  :class="['fixture-state-' + fixtureSelections[studio.unique_id]?.[i-1]?.state, { 'fixture-disabled': studio.state === 'stopped' }]"
                >
                  <div class="fixture-card-header">
                    <span class="fixture-label">F{{ i }}</span>
                    <select
                      v-model="fixtureSelections[studio.unique_id][i - 1].state"
                      :disabled="studio.state === 'stopped'"
                      @change="sendFixtureAction(studio.unique_id, i - 1)"
                      class="fixture-state-select"
                    >
                      <option value="start">start</option>
                      <option value="end">end</option>
                      <option value="running">running</option>
                    </select>
                  </div>
                  <div class="fixture-url-row">
                    <span class="url-label">Before</span>
                    <input
                      v-model="fixtureSelections[studio.unique_id][i - 1].beforeUrl"
                      :disabled="studio.state === 'stopped'"
                      type="text"
                      placeholder="https://…"
                    />
                  </div>
                  <div class="fixture-url-row">
                    <span class="url-label">After</span>
                    <input
                      v-model="fixtureSelections[studio.unique_id][i - 1].afterUrl"
                      :disabled="studio.state === 'stopped'"
                      type="text"
                      placeholder="https://…"
                    />
                  </div>
                </div>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </section>
  </div>
</template>

<script setup>
import { reactive, ref } from 'vue';
import { login, logout, fetchStudios, sendStudioAction, updateFixtureSlate, seedFixtureStates } from './api';

const credentials = reactive({ username: '', password: '', baseUrl: 'https://director-service.skreens.tv/api' });
const isLoggedIn = ref(false);
const studios = ref([]);
const statusMessage = ref('');
const statusError = ref(false);
const fixtureSelections = reactive({});

function defaultFixture() {
  return { state: 'start', beforeUrl: '', afterUrl: '' };
}

async function initFixtureSelections(studioList) {
  await Promise.all(
    studioList.map(async (studio) => {
      if (studio.state !== 'running') {
        fixtureSelections[studio.unique_id] = Array.from({ length: 4 }, defaultFixture);
        return;
      }
      const response = await seedFixtureStates(studio.unique_id);
      const seeded = response.ok ? response.states : [];
      fixtureSelections[studio.unique_id] = Array.from({ length: 4 }, (_, i) => {
        const s = seeded[i];
        return s ? { state: s.state || 'start', beforeUrl: s.beforeUrl || '', afterUrl: s.afterUrl || '' } : defaultFixture();
      });
    })
  );
}

function setStatus(message, error = false) {
  statusMessage.value = message;
  statusError.value = error;
  if (!error) {
    setTimeout(() => {
      if (statusMessage.value === message) {
        statusMessage.value = '';
      }
    }, 6000);
  }
}

async function handleLogin() {
  try {
    setStatus('Logging in...', false);
    const response = await login(credentials.username, credentials.password, credentials.baseUrl);
    if (!response.ok) {
      const msg = response.error?.message || response.error || 'Login failed';
      throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
    }
    isLoggedIn.value = true;
    setStatus('Logged in successfully.');
    await fetchStudioList();
  } catch (error) {
    setStatus(error.message || 'Login failed', true);
  }
}

async function handleLogout() {
  try {
    await logout();
    isLoggedIn.value = false;
    studios.value = [];
    setStatus('Logged out successfully.');
  } catch (error) {
    setStatus(error.message || 'Logout failed', true);
  }
}

async function fetchStudioList() {
  try {
    setStatus('Loading studios...', false);
    const response = await fetchStudios();
    if (!response.ok) {
      const msg = response.error?.message || response.error || 'Failed to load studios';
      throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
    }
    studios.value = response.studios || [];
    await initFixtureSelections(studios.value);
    setStatus(`Found ${studios.value.length} studio(s).`);
  } catch (error) {
    setStatus(error.message || 'Unable to load studios', true);
  }
}

async function sendFixtureAction(originUniqueId, fixtureIndex) {
  const fixture = fixtureSelections[originUniqueId]?.[fixtureIndex];
  const { state, beforeUrl, afterUrl } = fixture || defaultFixture();
  try {
    setStatus(`Fixture ${fixtureIndex + 1}: setting to ${state}...`, false);
    const response = await updateFixtureSlate(originUniqueId, fixtureIndex, state, beforeUrl || null, afterUrl || null);
    if (!response.ok) {
      const msg = response.error?.message || response.error || 'Failed to update fixture slate';
      throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
    }
    setStatus(`Fixture ${fixtureIndex + 1}: ${state} applied.`);
  } catch (error) {
    setStatus(error.message || 'Fixture slate update failed', true);
  }
}

async function performAction(originUniqueId, action) {
  try {
    setStatus(`${action.charAt(0).toUpperCase() + action.slice(1)} in progress...`, false);
    const response = await sendStudioAction(originUniqueId, action);
    if (!response.ok) {
      const msg = response.error?.message || response.error || `Failed to ${action}`;
      throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
    }
    setStatus(`${action.charAt(0).toUpperCase() + action.slice(1)} succeeded.`);
    await fetchStudioList();
  } catch (error) {
    setStatus(error.message || `Action ${action} failed`, true);
  }
}

</script>

<style>
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

body {
  background: #0f172a;
  color: #e2e8f0;
  font-family: 'Inter', system-ui, -apple-system, sans-serif;
  font-size: 14px;
  min-height: 100vh;
}

/* ── Header ── */
header {
  background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%);
  border-bottom: 1px solid #334155;
  padding: 0 24px;
  height: 56px;
  display: flex;
  align-items: center;
}
.header-inner { display: flex; align-items: center; gap: 10px; }
.header-logo { font-size: 20px; }
header h1 {
  font-size: 18px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: #f1f5f9;
}

/* ── Shell ── */
.app-shell { min-height: 100vh; display: flex; flex-direction: column; }

/* ── Card ── */
.card {
  background: #1e293b;
  border: 1px solid #334155;
  border-radius: 12px;
  padding: 28px 32px;
  margin: 24px auto;
  width: 100%;
  max-width: 1400px;
}
.card h2 { font-size: 16px; font-weight: 600; color: #f1f5f9; margin-bottom: 20px; }

/* ── Top row ── */
.top-row { display: flex; align-items: center; justify-content: space-between; margin-bottom: 20px; }
.top-row h2 { margin-bottom: 0; }
.button-row { display: flex; gap: 8px; }

/* ── Buttons ── */
.btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 14px;
  border-radius: 6px;
  border: none;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: filter 0.15s, opacity 0.15s;
  white-space: nowrap;
}
.btn:hover { filter: brightness(1.15); }
.btn:active { filter: brightness(0.9); }
.btn:disabled { opacity: 0.4; cursor: not-allowed; filter: none; }

.btn-primary   { background: #3b82f6; color: #fff; }
.btn-secondary { background: #334155; color: #e2e8f0; }
.btn-ghost     { background: transparent; color: #94a3b8; border: 1px solid #334155; }
.btn-start     { background: #16a34a; color: #fff; }
.btn-stop      { background: #dc2626; color: #fff; }
.btn-reboot    { background: #d97706; color: #fff; }

/* ── Login form ── */
.field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 16px; }
.field label {
  font-size: 12px;
  font-weight: 500;
  color: #94a3b8;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}
.field input {
  background: #0f172a;
  border: 1px solid #334155;
  border-radius: 6px;
  color: #e2e8f0;
  font-size: 14px;
  padding: 8px 12px;
  outline: none;
  transition: border-color 0.15s;
}
.field input:focus { border-color: #3b82f6; }
.card > .btn-primary { margin-top: 4px; width: 100%; justify-content: center; padding: 10px; }

/* ── Status message ── */
.status-message {
  padding: 10px 14px;
  border-radius: 6px;
  font-size: 13px;
  margin-bottom: 16px;
}
.status-message.success { background: #14532d33; border: 1px solid #16a34a55; color: #86efac; }
.status-message.error   { background: #7f1d1d33; border: 1px solid #dc262655; color: #fca5a5; }

/* ── Empty state ── */
.empty-state { text-align: center; color: #475569; padding: 40px 0; font-size: 14px; }

/* ── Table ── */
.table-wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
thead tr { border-bottom: 1px solid #334155; }
th {
  text-align: left;
  padding: 10px 14px;
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: #64748b;
}
tbody tr { border-bottom: 1px solid #ffffff08; transition: background 0.1s; }
tbody tr:hover { background: #ffffff06; }
tbody tr.row-stopped { opacity: 0.6; }
td { padding: 12px 14px; vertical-align: top; }
.td-name { font-weight: 500; color: #f1f5f9; white-space: nowrap; }

/* ── State badge ── */
.state-badge {
  display: inline-block;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  text-transform: capitalize;
  letter-spacing: 0.03em;
}
.state-running  { background: #14532d55; color: #86efac; border: 1px solid #16a34a55; }
.state-stopped  { background: #7f1d1d44; color: #fca5a5; border: 1px solid #dc262644; }
.state-starting { background: #1c1917aa; color: #fde68a; border: 1px solid #d97706aa; }
.state-stopping { background: #1c1917aa; color: #fde68a; border: 1px solid #d97706aa; }

/* ── Actions cell ── */
.actions-cell {
  display: flex;
  gap: 6px;
  align-items: flex-start;
  flex-wrap: nowrap;
  padding-top: 14px;
}

/* ── Slates cell ── */
.slates-cell { padding: 10px 14px; }

.fixtures-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  min-width: 480px;
}

/* ── Fixture card ── */
.fixture-card {
  background: #0f172a;
  border: 1px solid #334155;
  border-left: 3px solid #334155;
  border-radius: 8px;
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.fixture-card:focus-within {
  border-color: #3b82f6;
  box-shadow: 0 0 0 2px #3b82f620;
}
.fixture-card.fixture-disabled { opacity: 0.38; pointer-events: none; }

.fixture-state-start   { border-left-color: #d97706; }
.fixture-state-running { border-left-color: #16a34a; }
.fixture-state-end     { border-left-color: #dc2626; }

.fixture-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.fixture-label {
  font-size: 10px;
  font-weight: 700;
  color: #64748b;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  flex-shrink: 0;
}

.fixture-state-select {
  flex: 1;
  background: #1e293b;
  border: 1px solid #334155;
  border-radius: 5px;
  color: #e2e8f0;
  font-size: 12px;
  font-weight: 500;
  padding: 4px 8px;
  outline: none;
  cursor: pointer;
  transition: border-color 0.15s;
}
.fixture-state-select:focus { border-color: #3b82f6; }
.fixture-state-select:disabled { cursor: not-allowed; }

/* ── URL rows ── */
.fixture-url-row { display: flex; align-items: center; gap: 6px; }

.url-label {
  font-size: 10px;
  font-weight: 600;
  color: #475569;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  width: 36px;
  flex-shrink: 0;
}

.fixture-url-row input[type="text"] {
  flex: 1;
  background: #1e293b;
  border: 1px solid #2d3f55;
  border-radius: 4px;
  color: #94a3b8;
  font-size: 11px;
  padding: 3px 8px;
  outline: none;
  transition: border-color 0.15s, color 0.15s;
  min-width: 0;
}
.fixture-url-row input[type="text"]::placeholder { color: #2d3f55; }
.fixture-url-row input[type="text"]:focus { border-color: #3b82f6; color: #e2e8f0; }
.fixture-url-row input[type="text"]:not(:placeholder-shown) { color: #cbd5e1; }
.fixture-url-row input[type="text"]:disabled { cursor: not-allowed; }
</style>
