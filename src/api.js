import axios from 'axios';

// Calls the Director API directly from the browser — same as the Director web app.
// The API returns Access-Control-Allow-Origin: * so no server-side proxy is needed.
// Mirrors Python's DirectorClient: token and orgId stored in module state.

let authToken = null;
let orgId = null;
let directorBaseUrl = 'https://director-service.skreens.tv/api';

const studioConnCache = {};
const slateCache = {};

function clearStudioCaches() {
  Object.keys(studioConnCache).forEach((k) => delete studioConnCache[k]);
  Object.keys(slateCache).forEach((k) => delete slateCache[k]);
}

const http = axios.create({ timeout: 30000 });

// Python: _hdr()
function hdr() {
  return { 'x-skr-di-auth-token': authToken };
}

function apiUrl(path) {
  return `${directorBaseUrl}${path}`;
}

function extractError(error) {
  const data = error.response?.data;
  if (data?.message) return data.message;
  if (data?.error?.message) return data.error.message;
  if (typeof data?.error === 'string') return data.error;
  return error.message || 'Unknown error';
}

// Python: sign_in()
async function signIn(username, password) {
  const resp = await http.post(apiUrl('/auth/sign-in'), { username, password, dest: 'main' });
  const data = resp.data;
  const token =
    data.session_id || data.token || data.authToken ||
    data.data?.token || data.data?.authToken;
  if (!token) throw new Error('sign-in: missing auth token (expected session_id, token, or authToken)');
  authToken = token;
}

// Python: get_org_id()
async function fetchOrgId() {
  const resp = await http.get(apiUrl('/auth/me'), { headers: hdr() });
  const org = resp.data.org_uid;
  if (!org) throw new Error('/auth/me: missing org_uid');
  orgId = org;
}

async function getStudioConnection(originUniqueId) {
  if (studioConnCache[originUniqueId]) return studioConnCache[originUniqueId];
  const connUrl = apiUrl(`/org/${orgId}/origin/${originUniqueId}/connection`);
  const resp = await http.get(connUrl, { headers: hdr() });
  console.log(`[getStudioConnection] ${originUniqueId} → HTTP ${resp.status}`, JSON.stringify(resp.data));
  const conn = resp.data.connection || {};
  const token = conn.control_token;
  const rawApiUrl = conn.data?.api_url;
  if (!token || !rawApiUrl) {
    throw new Error(`Missing control_token or api_url for ${originUniqueId} (got: ${JSON.stringify(resp.data)})`);
  }
  const studioApiUrl = rawApiUrl.replace(/\/$/, '');
  const result = { token, studioApiUrl };
  studioConnCache[originUniqueId] = result;
  return result;
}

async function getStudioSlates(originUniqueId) {
  if (slateCache[originUniqueId]) return slateCache[originUniqueId];
  const { token, studioApiUrl } = await getStudioConnection(originUniqueId);
  const slateUrl = `${studioApiUrl}/skr-session/vapi/slate`;
  console.log('[getStudioSlates] GET', slateUrl);
  const resp = await http.get(slateUrl, {
    headers: { 'x-skr-studio-token': token, Accept: 'application/json' },
  });
  const payload = resp.data || {};
  slateCache[originUniqueId] = payload;
  return payload;
}

// Mirrors _state_from_slate_entry
function stateFromSlateEntry(entry) {
  const beforeCfg = entry.before_time || {};
  const afterCfg = entry.after_time || {};
  const beforeDt = beforeCfg.enabled && beforeCfg.time ? new Date(beforeCfg.time) : null;
  const afterDt = afterCfg.enabled && afterCfg.time ? new Date(afterCfg.time) : null;
  const now = new Date();

  if (beforeDt && beforeDt > now) return 'start';
  if (afterDt && afterDt <= now) return 'end';
  if (beforeDt && afterDt && beforeDt <= now && now < afterDt) return 'running';
  if (beforeDt && beforeDt <= now) return 'running';
  if (afterDt && afterDt > now) return 'running';
  return null;
}

export async function seedFixtureStates(originUniqueId) {
  try {
    const slatesPayload = await getStudioSlates(originUniqueId);
    const slates = slatesPayload.slates || [];
    const states = Array.from({ length: 4 }, (_, idx) => {
      const entry = slates[idx];
      if (!entry) return null;
      return {
        state: stateFromSlateEntry(entry),
        beforeUrl: entry.before_url || '',
        afterUrl: entry.after_url || '',
      };
    });
    return { ok: true, states };
  } catch (error) {
    return { ok: false, error: extractError(error) };
  }
}

export async function updateFixtureSlate(originUniqueId, fixtureIndex, action, beforeUrl = null, afterUrl = null) {
  try {
    const { token, studioApiUrl } = await getStudioConnection(originUniqueId);
    const slatesPayload = await getStudioSlates(originUniqueId);
    const slates = slatesPayload.slates || [];
    const slate = slates[fixtureIndex];
    if (!slate) throw new Error(`Fixture index ${fixtureIndex} out of range for studio ${originUniqueId}`);

    slate.enabled = true;
    const now = new Date();
    const future24h = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
    const past1h = new Date(now.getTime() - 60 * 60 * 1000).toISOString();

    if (action === 'start') {
      slate.before_time = { enabled: true, time: future24h };
      slate.after_time = { enabled: false };
    } else if (action === 'end') {
      slate.after_time = { enabled: true, time: past1h };
      slate.before_time = { enabled: false };
    } else { // running / live
      slate.before_time = { enabled: true, time: past1h };
      slate.after_time = { enabled: false };
    }

    if (beforeUrl !== null) slate.before_url = beforeUrl;
    if (afterUrl !== null) slate.after_url = afterUrl;

    slatesPayload.slates = slates;
    const resp = await http.put(
      `${studioApiUrl}/skr-session/vapi/slate`,
      { slates },
      { headers: { 'x-skr-studio-token': token, Accept: 'application/json', 'Content-Type': 'application/json' } }
    );
    return { ok: true, result: resp.data };
  } catch (error) {
    return { ok: false, error: extractError(error) };
  }
}

export async function login(username, password, baseUrl) {
  directorBaseUrl = baseUrl.replace(/\/$/, '');
  authToken = null;
  orgId = null;
  clearStudioCaches();
  try {
    await signIn(username, password);
    await fetchOrgId();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: extractError(error) };
  }
}

export function logout() {
  authToken = null;
  orgId = null;
  clearStudioCaches();
  return Promise.resolve({ ok: true });
}

// Python: get_studio_status()
export async function fetchStudios() {
  try {
    const resp = await http.get(
      apiUrl(`/org/${orgId}/origin?scope=all_users_in_org`),
      { headers: hdr() }
    );
    const studios = (resp.data.origins || [])
      .filter((o) => o.origin_type === 'studio')
      .map((o) => ({
        name: o.name,
        unique_id: o.unique_id,
        origin_type: o.origin_type,
        state: o.state,
        updated_at: o.updated_at,
      }));
    return { ok: true, studios };
  } catch (error) {
    return { ok: false, error: extractError(error) };
  }
}

export async function sendStudioAction(originUniqueId, action) {
  try {
    const actionUrl = apiUrl(`/org/${orgId}/origin/${originUniqueId}/action`);
    if (action === 'start' || action === 'stop') {
      const resp = await http.put(actionUrl, { action }, { headers: hdr() });
      return { ok: true, result: resp.data };
    }
    if (action === 'reboot') {
      await http.put(actionUrl, { action: 'stop' }, { headers: hdr() });
      await waitForState(originUniqueId, 'stopped');
      await http.put(actionUrl, { action: 'start' }, { headers: hdr() });
      await waitForState(originUniqueId, 'running');
      return { ok: true };
    }
    throw new Error('Unsupported action: start, stop, reboot');
  } catch (error) {
    return { ok: false, error: extractError(error) };
  }
}

async function waitForState(originUniqueId, desiredState, timeoutSec = 40, intervalMs = 2000) {
  const end = Date.now() + timeoutSec * 1000;
  while (Date.now() < end) {
    const resp = await http.get(
      apiUrl(`/org/${orgId}/origin?scope=all_users_in_org`),
      { headers: hdr() }
    );
    const origin = (resp.data.origins || []).find((o) => o.unique_id === originUniqueId);
    if (origin?.state?.toLowerCase() === desiredState.toLowerCase()) return origin;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timeout waiting for state: ${desiredState}`);
}
