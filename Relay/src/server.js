import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const app = Fastify({ logger: true });
const port = Number(process.env.PORT || 8788);
const dataDir = process.env.PANTHERA_ECHO_DATA_DIR || '/app/data';
const profilesPath = path.join(dataDir, 'profiles.json');
const envPath = process.env.PANTHERA_ECHO_ENV_FILE || '/app/.env';
const jobs = new Map();

await app.register(cors, {
  origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',') : false,
  methods: ['GET', 'POST', 'PUT', 'OPTIONS']
});
await app.register(multipart, { limits: { fileSize: 25 * 1024 * 1024, files: 1 } });

async function readEnv() {
  const values = { ...process.env };
  const text = await fs.readFile(envPath, 'utf8').catch(() => '');
  for (const line of text.split(/\r?\n/u)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/u);
    if (match) values[match[1]] = match[2].replace(/^['"]|['"]$/gu, '');
  }
  return values;
}

async function patchEnv(patch) {
  const text = await fs.readFile(envPath, 'utf8').catch(() => '');
  const lines = text.split(/\r?\n/u);
  for (const [key, value] of Object.entries(patch)) {
    const line = `${key}=${String(value ?? '').replace(/\\/gu, '\\\\').replace(/\n/gu, '\\n')}`;
    const i = lines.findIndex(x => x.startsWith(`${key}=`));
    if (i >= 0) lines[i] = line; else lines.push(line);
  }
  const tmp = `${envPath}.tmp-${process.pid}-${Date.now()}`;
  await fs.writeFile(tmp, `${lines.filter(Boolean).join('\n')}\n`, { mode: 0o600 });
  await fs.rename(tmp, envPath);
}

async function profiles() {
  await fs.mkdir(dataDir, { recursive: true });
  try { return JSON.parse(await fs.readFile(profilesPath, 'utf8')); }
  catch { return { version: 1, defaultProfile: '', profiles: [] }; }
}

async function saveProfiles(data) {
  await fs.mkdir(dataDir, { recursive: true });
  const tmp = `${profilesPath}.tmp-${process.pid}-${Date.now()}`;
  await fs.writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  await fs.rename(tmp, profilesPath);
}

function safeEqual(a, b) {
  const x = Buffer.from(a || ''), y = Buffer.from(b || '');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

async function requireAuth(request, reply, admin = false) {
  const e = await readEnv();
  const token = (request.headers.authorization || '').replace(/^Bearer\s+/iu, '');
  const accepted = admin
    ? [e.PANTHERA_ECHO_ADMIN_TOKEN || e.PANTHERA_ECHO_TOKEN]
    : [e.PANTHERA_ECHO_CLIENT_TOKEN, e.PANTHERA_ECHO_TOKEN, e.PANTHERA_ECHO_ADMIN_TOKEN];
  if (!token || !accepted.some(expected => expected && safeEqual(token, expected))) {
    return reply.code(401).send({ error: 'unauthorized' });
  }
}

function splitText(text) {
  const normalized = String(text || '').replace(/\s+/gu, ' ').trim();
  const out = []; let pending = '';
  for (const part of normalized.split(/(?<=[,，。！？!?；;：:])/u)) {
    pending += part;
    if (pending.length >= 12 || /[,，。！？!?；;：:]$/u.test(pending)) { out.push(pending.trim()); pending = ''; }
  }
  if (pending) out.push(pending.trim());
  return out;
}

function keyName(id) { return `PE_PROFILE_${String(id).toUpperCase().replace(/[^A-Z0-9]/gu, '_')}_API_KEY`; }
const sttKeyName = 'PE_STT_API_KEY';

function cleanSttConfig(stt = {}) {
  return {
    enabled: Boolean(stt.enabled),
    endpoint: String(stt.endpoint || 'https://api.openai.com/v1/audio/transcriptions'),
    model: String(stt.model || 'whisper-1'),
    language: String(stt.language || 'zh'),
    apiKeyEnv: String(stt.apiKeyEnv || sttKeyName)
  };
}

async function transcribe(audio, language) {
  const data = await profiles();
  const stt = cleanSttConfig(data.stt);
  if (!stt.enabled) throw new Error('STT is disabled in Dashboard');
  const e = await readEnv();
  const apiKey = e[stt.apiKeyEnv];
  if (!apiKey) throw new Error('STT API key is not configured');
  const form = new FormData();
  form.append('file', new Blob([audio.buffer], { type: audio.mimetype || 'application/octet-stream' }), audio.filename || 'recording.webm');
  form.append('model', stt.model);
  form.append('language', String(language || stt.language));
  const response = await fetch(stt.endpoint, { method: 'POST', headers: { Authorization: `Bearer ${apiKey}` }, body: form });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`STT request failed: ${response.status} ${body.error?.message || body.error || ''}`.trim());
  const text = String(body.text || body.result?.text || '').trim();
  if (!text) throw new Error('STT provider returned no text');
  return { text, language: String(body.language || language || stt.language), model: stt.model };
}

async function getProfile(id, providerHint) {
  const data = await profiles();
  const p = data.profiles.find(x => x.id === id) || data.profiles.find(x => x.id === data.defaultProfile);
  if (p) return p;
  const e = await readEnv();
  return { id: 'legacy', name: 'Legacy MiniMax', provider: providerHint || 'minimax', model: e.MINIMAX_MODEL || 'speech-2.8-turbo', voiceId: e.MINIMAX_VOICE_ID || '', endpoint: 'https://api.minimaxi.com/v1/t2a_v2', apiKeyEnv: 'MINIMAX_API_KEY', options: {} };
}

async function synthesize(profile, text, signal) {
  const e = await readEnv();
  const provider = String(profile.provider || '').toLowerCase();
  const apiKey = e[profile.apiKeyEnv || keyName(profile.id)] || '';
  if (!apiKey) throw new Error(`${provider} API key is not configured`);
  const defaults = {
    minimax: 'https://api.minimaxi.com/v1/t2a_v2',
    elevenlabs: `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(profile.voiceId || '')}/stream`,
    mimo: 'https://api.xiaomimimo.com/v1/chat/completions',
    siliconflow: 'https://api.siliconflow.cn/v1/audio/speech',
    openai: 'https://api.openai.com/v1/audio/speech'
  };
  const endpoint = profile.endpoint || defaults[provider];
  if (!endpoint) throw new Error('Provider endpoint is missing');
  let headers = { 'Content-Type': 'application/json', ...(profile.headers || {}) };
  let body;
  if (provider === 'elevenlabs') {
    headers = { ...headers, 'xi-api-key': apiKey, Accept: 'audio/mpeg' };
    body = { text, model_id: profile.model || 'eleven_multilingual_v2', voice_settings: { stability: 0.45, similarity_boost: 0.8, ...(profile.options || {}) } };
  } else if (provider === 'minimax') {
    headers.Authorization = `Bearer ${apiKey}`;
    body = { model: profile.model || 'speech-2.8-turbo', text, stream: false, voice_setting: { voice_id: profile.voiceId, speed: 1, vol: 1, pitch: 0, ...(profile.options || {}) }, audio_setting: { sample_rate: 32000, bitrate: 128000, format: 'mp3', channel: 1 } };
  } else if (provider === 'mimo') {
    headers.Authorization = `Bearer ${apiKey}`;
    body = { model: profile.model || 'mimo-v2.5-tts', messages: [{ role: 'user', content: text }], audio: { voice: profile.voiceId }, ...(profile.options || {}) };
  } else {
    headers.Authorization = `Bearer ${apiKey}`;
    body = { model: profile.model, input: text, voice: profile.voiceId, response_format: profile.format || 'mp3', ...(profile.options || {}) };
  }
  const response = await fetch(endpoint, { method: profile.method || 'POST', signal, headers, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`${provider} request failed: ${response.status}`);
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('audio/')) return { mimeType: contentType.split(';')[0], audioBase64: Buffer.from(await response.arrayBuffer()).toString('base64') };
  const data = await response.json();
  const raw = data?.data?.audio || data?.choices?.[0]?.message?.audio?.data || data?.audio || data?.data;
  if (!raw) throw new Error(`${provider} returned no audio`);
  if (typeof raw === 'string' && /^https?:\/\//iu.test(raw)) {
    const audioResponse = await fetch(raw, { signal });
    if (!audioResponse.ok) throw new Error(`${provider} audio download failed: ${audioResponse.status}`);
    return {
      mimeType: (audioResponse.headers.get('content-type') || 'audio/mpeg').split(';')[0],
      audioBase64: Buffer.from(await audioResponse.arrayBuffer()).toString('base64')
    };
  }
  if (typeof raw === 'string' && raw.startsWith('data:')) return { mimeType: raw.slice(5, raw.indexOf(';')), audioBase64: raw.slice(raw.indexOf('base64,') + 7) };
  if (typeof raw === 'string' && raw.length % 2 === 0 && /^[0-9a-f]+$/iu.test(raw)) {
    return { mimeType: 'audio/mpeg', audioBase64: Buffer.from(raw, 'hex').toString('base64') };
  }
  return { mimeType: 'audio/mpeg', audioBase64: raw };
}

app.get('/healthz', async () => ({ ok: true, service: 'Panthera Echo Relay', profileCount: (await profiles()).profiles.length }));
app.get('/v1/profiles', { preHandler: (r, q) => requireAuth(r, q) }, async () => { const d = await profiles(); return { defaultProfile: d.defaultProfile, profiles: d.profiles }; });

app.post('/v1/tts', { preHandler: (r, q) => requireAuth(r, q) }, async (request, reply) => {
  const { profile: id, provider, text, turnId = crypto.randomUUID() } = request.body || {};
  if (typeof text !== 'string' || !text.trim()) return reply.code(400).send({ error: 'text is required' });
  const p = await getProfile(id, provider); const controller = new AbortController(); jobs.set(turnId, controller);
  try { return { turnId, profile: p.id, text: text.trim(), ...await synthesize(p, text.trim(), controller.signal) }; }
  finally { if (jobs.get(turnId) === controller) jobs.delete(turnId); }
});

app.post('/v1/tts/stream', { preHandler: (r, q) => requireAuth(r, q) }, async (request, reply) => {
  const { profile: id, provider, text, turnId = crypto.randomUUID() } = request.body || {};
  if (typeof text !== 'string' || !text.trim()) return reply.code(400).send({ error: 'text is required' });
  const p = await getProfile(id, provider); const controller = new AbortController(); jobs.set(turnId, controller);
  reply.raw.setHeader('Content-Type', 'text/event-stream; charset=utf-8'); reply.raw.setHeader('Cache-Control', 'no-cache, no-transform'); reply.raw.setHeader('Connection', 'keep-alive'); reply.hijack();
  try { for (const [index, chunk] of splitText(text).entries()) { if (controller.signal.aborted) break; reply.raw.write(`event: audio_ready\ndata: ${JSON.stringify({ turnId, index, profile: p.id, text: chunk, ...await synthesize(p, chunk, controller.signal) })}\n\n`); } reply.raw.write(`event: done\ndata: ${JSON.stringify({ turnId })}\n\n`); }
  catch (error) { if (!controller.signal.aborted) reply.raw.write(`event: error\ndata: ${JSON.stringify({ turnId, error: error.message })}\n\n`); }
  finally { if (jobs.get(turnId) === controller) jobs.delete(turnId); reply.raw.end(); }
});
app.post('/v1/turns/:turnId/cancel', { preHandler: (r, q) => requireAuth(r, q) }, async request => { const c = jobs.get(request.params.turnId); if (c) c.abort(); return { turnId: request.params.turnId, cancelled: Boolean(c) }; });
app.post('/v1/stt', { preHandler: (r, q) => requireAuth(r, q) }, async (request, reply) => {
  const audio = await request.file();
  if (!audio) return reply.code(400).send({ error: 'file is required' });
  const buffer = await audio.toBuffer();
  if (!buffer.length) return reply.code(400).send({ error: 'audio file is empty' });
  return transcribe({ buffer, filename: audio.filename, mimetype: audio.mimetype }, audio.fields?.language?.value);
});

app.get('/admin', async (_, reply) => reply.type('text/html').send(await fs.readFile('/app/public/dashboard.html', 'utf8')));
app.get('/admin/api/config', { preHandler: (r, q) => requireAuth(r, q, true) }, async () => {
  const data = await profiles();
  return { ...data, stt: cleanSttConfig(data.stt), providers: ['minimax', 'elevenlabs', 'mimo', 'siliconflow', 'openai', 'custom'] };
});
app.put('/admin/api/profiles', { preHandler: (r, q) => requireAuth(r, q, true) }, async request => {
  const body = request.body || {}; if (!Array.isArray(body.profiles)) throw new Error('profiles must be an array');
  const previous = await profiles(); const clean = { version: 1, defaultProfile: body.defaultProfile || body.profiles[0]?.id || '', profiles: body.profiles.map(p => ({ id: String(p.id), name: String(p.name || p.id), provider: String(p.provider), endpoint: p.endpoint || '', model: p.model || '', voiceId: p.voiceId || '', format: p.format || 'mp3', method: p.method || 'POST', options: p.options || {}, headers: p.headers || {}, apiKeyEnv: p.apiKeyEnv || keyName(p.id) })), stt: previous.stt || cleanSttConfig() };
  const patch = {}; for (const p of body.profiles) if (p.apiKey) patch[clean.profiles.find(x => x.id === String(p.id)).apiKeyEnv] = p.apiKey;
  await saveProfiles(clean); if (Object.keys(patch).length) await patchEnv(patch); return { ok: true, profileCount: clean.profiles.length, defaultProfile: clean.defaultProfile };
});
app.post('/admin/api/test', { preHandler: (r, q) => requireAuth(r, q, true) }, async request => { const started = Date.now(); const p = request.body?.profile || {}; const result = await synthesize(p, String(request.body?.text || 'Panthera Echo 语音测试。'), new AbortController().signal); return { ok: true, elapsedMs: Date.now() - started, ...result }; });
app.put('/admin/api/stt', { preHandler: (r, q) => requireAuth(r, q, true) }, async request => {
  const body = request.body || {}; const previous = await profiles(); const stt = cleanSttConfig(body.stt);
  const clean = { ...previous, stt }; const patch = {};
  if (body.apiKey) patch[stt.apiKeyEnv] = String(body.apiKey);
  await saveProfiles(clean); if (Object.keys(patch).length) await patchEnv(patch);
  return { ok: true, stt: cleanSttConfig(stt) };
});

const DASHBOARD_HTML = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Panthera Echo Dashboard</title><style>body{font-family:system-ui;background:#090612;color:#eee;max-width:900px;margin:auto;padding:24px}input,select,textarea,button{box-sizing:border-box;width:100%;padding:10px;margin:5px 0;background:#171126;color:#fff;border:1px solid #554080;border-radius:8px}button{cursor:pointer;background:#5c36a8}.card{border:1px solid #38265c;padding:16px;border-radius:14px;margin:12px 0}.grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}@media(max-width:650px){.grid{grid-template-columns:1fr}}#status{white-space:pre-wrap;color:#bca8ff}</style><h1>Panthera Echo</h1><p>Provider / Voice Profile Dashboard</p><div id="login" class="card"><input id="token" type="password" placeholder="Dashboard Token"><button onclick="login()">进入 Dashboard</button></div><main id="main" hidden><div class="card"><label>默认 Profile</label><select id="defaultProfile"></select><button onclick="addProfile()">新增 Profile</button></div><div id="profiles"></div><div class="card"><textarea id="testText" rows="3">Panthera Echo 语音测试。</textarea><button onclick="save()">保存并热更新 .env</button><button onclick="test()">测试首个 Profile</button></div></main><pre id="status"></pre><script>let token='',cfg={};const $=id=>document.getElementById(id);function api(path,opt={}){opt.headers={...(opt.headers||{}),Authorization:'Bearer '+token,'Content-Type':'application/json'};return fetch(path,opt).then(async r=>{let j=await r.json().catch(()=>({}));if(!r.ok)throw Error(j.error||r.status);return j})}function login(){token=$("token").value;api('/admin/api/config').then(j=>{cfg=j;$("login").hidden=true;$("main").hidden=false;render()}).catch(e=>$("status").textContent='登录失败：'+e.message)}function render(){let ps=cfg.profiles||[];$("defaultProfile").innerHTML=ps.map(p=>'<option>'+esc(p.id)+'</option>').join('');$("defaultProfile").value=cfg.defaultProfile;$("profiles").innerHTML=ps.map((p,i)=>card(p,i)).join('')}function esc(s){return String(s||'').replace(/[&<>"']/gu,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'"',"'":'&#39;'}[x]))}function card(p,i){return '<div class="card"><h3>'+esc(p.name||p.id)+'</h3><div class="grid"><input data-i="'+i+'" data-k="id" value="'+esc(p.id)+'" placeholder="id"><input data-i="'+i+'" data-k="name" value="'+esc(p.name)+'" placeholder="名称"><select data-i="'+i+'" data-k="provider"><option disabled>Provider</option>'+cfg.providers.map(x=>'<option '+(x===p.provider?'selected':'')+'>'+x+'</option>').join('')+'</select><input data-i="'+i+'" data-k="model" value="'+esc(p.model)+'" placeholder="模型"><input data-i="'+i+'" data-k="voiceId" value="'+esc(p.voiceId)+'" placeholder="Voice ID"><input data-i="'+i+'" data-k="endpoint" value="'+esc(p.endpoint)+'" placeholder="Endpoint"><input data-i="'+i+'" data-k="apiKey" type="password" placeholder="新 API Key（留空不修改）"><textarea data-i="'+i+'" data-k="options" placeholder="高级参数 JSON">'+esc(JSON.stringify(p.options||{},null,2))+'</textarea></div></div>'}function collect(){return [...document.querySelectorAll('[data-i]')].reduce((a,e)=>{let i=+e.dataset.i,k=e.dataset.k;a[i]??={};a[i][k]=k==='options'?JSON.parse(e.value||'{}'):e.value;return a},(cfg.profiles||[]).map(p=>({...p,apiKey:''})))}function save(){let ps;try{ps=collect()}catch(e){$("status").textContent='JSON 错误：'+e.message;return}api('/admin/api/profiles',{method:'PUT',body:JSON.stringify({defaultProfile:$("defaultProfile").value,profiles:ps})}).then(j=>{$("status").textContent='已保存并热更新：'+JSON.stringify(j);api('/admin/api/config').then(x=>{cfg=x;render()})}).catch(e=>$("status").textContent='保存失败：'+e.message)}function addProfile(){cfg.profiles.push({id:'profile-'+Date.now(),name:'新 Profile',provider:'minimax',model:'',voiceId:'',endpoint:'',options:{}});render()}function test(){let p=collect()[0];api('/admin/api/test',{method:'POST',body:JSON.stringify({profile:p,text:$("testText").value})}).then(j=>{$("status").textContent='测试成功，耗时 '+j.elapsedMs+'ms';new Audio('data:'+j.mimeType+';base64,'+j.audioBase64).play()}).catch(e=>$("status").textContent='测试失败：'+e.message)}</script>`;

await app.listen({ port, host: '0.0.0.0' });