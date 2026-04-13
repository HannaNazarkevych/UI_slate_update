import express from 'express';
import axios from 'axios';
import cors from 'cors';
import net from 'net';

net.setDefaultAutoSelectFamily(false);

const http = axios.create({ timeout: 30000 });

const app = express();
const port = process.env.PORT || 5175;
const DEFAULT_BASE_URL = 'https://director-service.skreens.tv/api';

app.use(express.json());
app.use(cors({ origin: 'http://localhost:5173', credentials: true }));

function getBaseUrl(req) {
  return (req.headers['x-director-base-url'] || DEFAULT_BASE_URL).replace(/\/$/, '');
}

function getOrgId(req) {
  const id = req.headers['x-director-org-id'];
  if (!id) throw new Error('Not authenticated');
  return id;
}

function getAuthHeader(req) {
  const token = req.headers['x-skr-di-auth-token'];
  if (!token) throw new Error('Not authenticated');
  return { 'x-skr-di-auth-token': token };
}

app.post('/api/auth/sign-in', async (req, res) => {
  try {
    const baseUrl = getBaseUrl(req);
    const resp = await http.post(`${baseUrl}/auth/sign-in`, req.body);
    res.json(resp.data);
  } catch (error) {
    console.error('sign-in error:', error.message, error?.response?.data);
    res.status(error.response?.status || 500).json(error.response?.data || { message: error.message });
  }
});

app.get('/api/auth/me', async (req, res) => {
  try {
    const baseUrl = getBaseUrl(req);
    const token = req.headers['x-skr-di-auth-token'];
    if (!token) return res.status(401).json({ message: 'Missing auth token' });
    const resp = await http.get(`${baseUrl}/auth/me`, {
      headers: { 'x-skr-di-auth-token': token },
    });
    res.json(resp.data);
  } catch (error) {
    console.error('auth/me error:', error.message, error?.response?.data);
    res.status(error.response?.status || 500).json(error.response?.data || { message: error.message });
  }
});

app.get('/api/studios', async (req, res) => {
  try {
    const baseUrl = getBaseUrl(req);
    const orgId = getOrgId(req);
    const resp = await http.get(
      `${baseUrl}/org/${orgId}/origin?scope=all_users_in_org`,
      { headers: getAuthHeader(req) }
    );
    const origins = resp.data.origins || [];
    const studios = origins
      .filter((o) => o.origin_type === 'studio')
      .map((o) => ({
        name: o.name,
        unique_id: o.unique_id,
        origin_unique_id: o.origin_unique_id,
        origin_type: o.origin_type,
        state: o.state,
        updated_at: o.updated_at,
      }));
    res.json({ ok: true, studios });
  } catch (error) {
    res.status(500).json({ ok: false, error: error?.response?.data || error.message });
  }
});

async function getStudioConfig(req, originUniqueId) {
  const baseUrl = getBaseUrl(req);
  const orgId = getOrgId(req);
  const resp = await http.get(
    `${baseUrl}/org/${orgId}/origin/${originUniqueId}`,
    { headers: getAuthHeader(req) }
  );
  return resp.data;
}

async function getTargets(req) {
  const baseUrl = getBaseUrl(req);
  const orgId = getOrgId(req);
  const resp = await http.get(
    `${baseUrl}/org/${orgId}/broadcast-target`,
    { headers: getAuthHeader(req) }
  );
  return resp.data;
}

async function putStudioConfig(req, originUniqueId, studioConfig) {
  const baseUrl = getBaseUrl(req);
  const orgId = getOrgId(req);
  const resp = await http.put(
    `${baseUrl}/org/${orgId}/origin/${originUniqueId}`,
    studioConfig,
    { headers: getAuthHeader(req) }
  );
  return resp.data;
}

function extractMvName(studioName) {
  const match = /mv[\s\-_:.]*0*(\d+)\b/i.exec(studioName);
  return match ? `MV${parseInt(match[1], 10)}` : null;
}

function mvNumber(name) {
  const match = /mv[\s\-_:.]*0*(\d+)\b/i.exec(name);
  return match ? parseInt(match[1], 10) : null;
}

function findTargetByStudioName(studioName, targets) {
  const mvName = extractMvName(studioName);
  if (!mvName) return null;
  const items = (targets.items || []).slice();
  const upperMv = mvName.toUpperCase();
  for (const item of items) {
    if ((item.name || '').toUpperCase() === upperMv) return item;
  }
  const targetNum = mvNumber(mvName);
  if (targetNum == null) return null;
  for (const item of items) {
    if (mvNumber(item.name) === targetNum) return item;
  }
  return null;
}

app.post('/api/studios/:originUniqueId/action', async (req, res) => {
  try {
    const { originUniqueId } = req.params;
    const action = (req.body.action || '').toLowerCase();
    const baseUrl = getBaseUrl(req);
    const orgId = getOrgId(req);
    const actionUrl = `${baseUrl}/org/${orgId}/origin/${originUniqueId}/action`;
    if (action === 'start' || action === 'stop') {
      const resp = await http.put(actionUrl, { action }, { headers: getAuthHeader(req) });
      return res.json({ ok: true, result: resp.data });
    }
    if (action === 'reboot') {
      await http.put(actionUrl, { action: 'stop' }, { headers: getAuthHeader(req) });
      await waitForState(req, originUniqueId, 'stopped');
      const startResp = await http.put(actionUrl, { action: 'start' }, { headers: getAuthHeader(req) });
      await waitForState(req, originUniqueId, 'running');
      return res.json({ ok: true, result: startResp.data });
    }
    throw new Error('Unsupported action: start, stop, reboot');
  } catch (error) {
    res.status(500).json({ ok: false, error: error?.response?.data || error.message });
  }
});

async function waitForState(req, originUniqueId, desiredState, timeoutSec = 40, intervalMs = 2000) {
  const endTime = Date.now() + timeoutSec * 1000;
  while (Date.now() < endTime) {
    const baseUrl = getBaseUrl(req);
    const orgId = getOrgId(req);
    const resp = await http.get(
      `${baseUrl}/org/${orgId}/origin?scope=all_users_in_org`,
      { headers: getAuthHeader(req) }
    );
    const origin = (resp.data.origins || []).find((o) => o.origin_unique_id === originUniqueId);
    if (origin?.state?.toLowerCase() === desiredState.toLowerCase()) return origin;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`Timeout waiting for state ${desiredState}`);
}

app.post('/api/studios/:originUniqueId/target', async (req, res) => {
  try {
    const { originUniqueId } = req.params;
    const operation = (req.body.operation || '').toLowerCase();
    const studioConfig = await getStudioConfig(req, originUniqueId);
    if (!studioConfig.config) throw new Error("Studio config missing 'config'");
    const studioTarget = findTargetByStudioName(studioConfig.name, await getTargets(req));
    if (!studioTarget) throw new Error('Could not find a matching broadcast target for this studio');

    const cfg = studioConfig.config;
    const outputs = cfg.outputs || [];
    if (!outputs.length) throw new Error('outputs list missing');
    const transcodes = outputs[0].transcodes || [];
    if (!transcodes.length) throw new Error('transcodes list missing');

    if (operation === 'add') {
      const targets = transcodes[0].targets || [];
      const existingNumbers = targets.filter((t) => typeof t.number === 'number').map((t) => t.number);
      const nextNumber = existingNumbers.length ? Math.max(...existingNumbers) + 1 : 0;
      const data = studioTarget.data || {};
      const newTarget = { name: studioTarget.name, number: nextNumber, format: studioTarget.target_type };
      for (const k of ['stream_key', 'server', 'channel']) {
        if (data[k] != null && data[k] !== '') newTarget[k] = data[k];
      }
      transcodes[0].targets = [...targets, newTarget];
      const result = await putStudioConfig(req, originUniqueId, studioConfig);
      return res.json({ ok: true, result });
    }

    if (operation === 'remove') {
      const targets = transcodes[0].targets || [];
      if (targets.length <= 1) return res.json({ ok: true, result: studioConfig });
      const zeroCandidates = targets.filter((t) => typeof t.number === 'number' && t.number === 0);
      let chosen = zeroCandidates[0];
      if (!chosen) {
        const numeric = targets.filter((t) => typeof t.number === 'number');
        chosen = numeric.length ? numeric.reduce((a, b) => (a.number < b.number ? a : b)) : targets[0];
        chosen.number = 0;
      }
      transcodes[0].targets = [chosen];
      const result = await putStudioConfig(req, originUniqueId, studioConfig);
      return res.json({ ok: true, result });
    }

    throw new Error('Unsupported target operation: add or remove');
  } catch (error) {
    res.status(500).json({ ok: false, error: error?.response?.data || error.message });
  }
});

app.listen(port, () => {
  console.log(`Director proxy server listening at http://localhost:${port}`);
});
