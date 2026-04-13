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
              <select
                v-for="i in 4"
                :key="i"
                v-model="fixtureSelections[studio.unique_id][i - 1]"
                :disabled="studio.state === 'stopped'"
                @change="sendFixtureAction(studio.unique_id, i - 1, fixtureSelections[studio.unique_id][i - 1])"
              >
                <option value="start">start</option>
                <option value="end">end</option>
                <option value="running">running</option>
              </select>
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

async function initFixtureSelections(studioList) {
  await Promise.all(
    studioList.map(async (studio) => {
      if (studio.state !== 'running') {
        fixtureSelections[studio.unique_id] = ['start', 'start', 'start', 'start'];
        return;
      }
      const response = await seedFixtureStates(studio.unique_id);
      const seeded = response.ok ? response.states : [];
      fixtureSelections[studio.unique_id] = Array.from({ length: 4 }, (_, i) => seeded[i] || 'start');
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

async function sendFixtureAction(originUniqueId, fixtureIndex, action) {
  try {
    setStatus(`Fixture ${fixtureIndex + 1}: setting to ${action}...`, false);
    const response = await updateFixtureSlate(originUniqueId, fixtureIndex, action);
    if (!response.ok) {
      const msg = response.error?.message || response.error || 'Failed to update fixture slate';
      throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
    }
    setStatus(`Fixture ${fixtureIndex + 1}: ${action} applied.`);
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
