// Minimal client for public Hugging Face Gradio Spaces (Gradio 4/5 queue protocol, sse_v3),
// called straight from the browser. Same requests as the official clients:
// POST /upload, POST /queue/join, then read GET /queue/data as server-sent events.
// The optional Hugging Face token goes in X-HF-Authorization (as gradio_client sends it),
// so a free account's GPU quota is used instead of the anonymous one.

export class SpaceError extends Error {
  constructor(code, message, extra) {
    super(message || code);
    this.code = code; // quota | sleeping | network | busy | token | api | server | timeout | cancelled | gpu
    this.extra = extra || {};
  }
}

const configCache = {};

function randomId() {
  return Math.random().toString(36).slice(2, 13);
}

function authHeaders(token) {
  return token ? { 'X-HF-Authorization': 'Bearer ' + token } : {};
}

function merge(a, b) {
  const out = {};
  Object.keys(a || {}).forEach((k) => { out[k] = a[k]; });
  Object.keys(b || {}).forEach((k) => { out[k] = b[k]; });
  return out;
}

function trimBase(base) {
  return String(base || '').replace(/\/+$/, '');
}

async function request(url, options, signal) {
  try {
    return await fetch(url, merge(options, { signal: signal, credentials: 'omit', referrerPolicy: 'no-referrer' }));
  } catch (e) {
    if (signal && signal.aborted) throw new SpaceError('cancelled');
    throw new SpaceError('network', e && e.message);
  }
}

async function errorFromResponse(res, base) {
  let detail = '';
  try {
    const text = await res.text();
    try {
      const json = JSON.parse(text);
      detail = typeof json.detail === 'string' ? json.detail : (json.error || json.message || text);
    } catch (e) {
      detail = text;
    }
  } catch (e) { /* ignore */ }
  detail = String(detail || '').slice(0, 300);
  if (res.status === 401 || res.status === 403) return new SpaceError('token', detail);
  if (res.status === 502 || res.status === 503 || res.status === 504) {
    if (/queue is full|too many/i.test(detail)) return new SpaceError('busy', detail);
    return new SpaceError('sleeping', detail, { base: base });
  }
  if (res.status === 404 || res.status === 422) return new SpaceError('api', detail);
  if (res.status === 429) return new SpaceError('busy', detail);
  return new SpaceError('server', detail || ('HTTP ' + res.status));
}

// Classifies an error message that the Space (or Hugging Face's ZeroGPU) sent back.
export function classifyMessage(message, title) {
  const text = String((title || '') + ' ' + (message || ''));
  const retry = /try again in\s+([0-9:]+)/i.exec(text);
  const extra = { retryIn: retry ? retry[1] : '' };
  if (/runs limit/i.test(text)) extra.kind = 'runs';
  else if (/gpu quota|requested vs/i.test(text)) extra.kind = 'time';
  if (/zerogpu|gpu quota|runs limit|exceeded your|quota exceeded/i.test(text)) return new SpaceError('quota', message || title, extra);
  if (/no gpu was available|gpu is busy|queue is full|too many requests/i.test(text)) return new SpaceError('busy', message || title, extra);
  if (/gpu task aborted|aborted|timed? ?out|duration/i.test(text)) return new SpaceError('gpu', message || title, extra);
  if (/invalid (user token|credentials|token)|unauthori[sz]ed/i.test(text)) return new SpaceError('token', message || title, extra);
  return new SpaceError('server', message || title || '', extra);
}

export async function getConfig(base, signal, fresh) {
  const root = trimBase(base);
  if (!fresh && configCache[root]) return configCache[root];
  const res = await request(root + '/config', { method: 'GET' }, signal);
  if (!res.ok) throw await errorFromResponse(res, root);
  let config;
  try {
    config = await res.json();
  } catch (e) {
    throw new SpaceError('sleeping', 'config is not JSON', { base: root });
  }
  configCache[root] = config;
  return config;
}

function findEndpoint(config, apiName) {
  const deps = (config && config.dependencies) || [];
  const wanted = String(apiName).replace(/^\//, '');
  for (let i = 0; i < deps.length; i++) {
    const d = deps[i];
    if (d && (d.api_name === wanted || d.api_name === '/' + wanted)) {
      const fnIndex = typeof d.id === 'number' ? d.id : i;
      const target = d.targets && d.targets[0];
      const triggerId = Array.isArray(target) ? target[0] : (typeof target === 'number' ? target : null);
      return { fnIndex: fnIndex, triggerId: triggerId };
    }
  }
  return null;
}

export async function uploadFile(base, prefix, blob, filename, token, signal) {
  const form = new FormData();
  form.append('files', blob, filename);
  const url = trimBase(base) + prefix + '/upload?upload_id=' + randomId();
  const res = await request(url, { method: 'POST', body: form, headers: authHeaders(token) }, signal);
  if (!res.ok) throw await errorFromResponse(res, base);
  const paths = await res.json();
  if (!Array.isArray(paths) || typeof paths[0] !== 'string') throw new SpaceError('api', 'unexpected upload reply');
  return {
    path: paths[0],
    orig_name: filename,
    size: blob.size,
    mime_type: blob.type || 'audio/wav',
    meta: { _type: 'gradio.FileData' }
  };
}

// Reads a server-sent-events body; onEvent(json) returns true to stop reading.
async function readEvents(res, onEvent, idleMs, controller) {
  if (!res.body || !res.body.getReader) throw new SpaceError('network', 'streaming is not supported');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let timer = 0;
  let idle = false;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { idle = true; controller.abort(); }, idleMs);
  };
  arm();
  try {
    for (;;) {
      let chunk;
      try {
        chunk = await reader.read();
      } catch (e) {
        if (idle) throw new SpaceError('timeout');
        throw e;
      }
      if (chunk.done) return false;
      arm();
      buffer += decoder.decode(chunk.value, { stream: true });
      buffer = buffer.replace(/\r\n/g, '\n');
      let cut;
      while ((cut = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        const data = block.split('\n').filter((l) => l.indexOf('data:') === 0).map((l) => l.slice(5).trim()).join('\n');
        if (!data) continue;
        let json;
        try { json = JSON.parse(data); } catch (e) { continue; }
        if (onEvent(json)) {
          try { reader.cancel(); } catch (e) { /* ignore */ }
          return true;
        }
      }
    }
  } finally {
    clearTimeout(timer);
  }
}

// Runs one Space endpoint. files: [{ blob, name }] are uploaded first and passed to
// buildData(fileDatas) which returns the positional inputs. Resolves to the output list.
export async function callSpace(opts) {
  const base = trimBase(opts.base);
  const token = opts.token || '';
  const onStatus = opts.onStatus || function () {};
  const outer = opts.signal;
  const controller = new AbortController();
  const forward = () => controller.abort();
  if (outer) {
    if (outer.aborted) throw new SpaceError('cancelled');
    outer.addEventListener('abort', forward);
  }
  const signal = controller.signal;
  const cancelled = () => outer && outer.aborted;
  try {
    onStatus({ phase: 'connect' });
    let config = await getConfig(base, signal);
    const prefix = typeof config.api_prefix === 'string' ? config.api_prefix.replace(/\/+$/, '') : '/gradio_api';
    let endpoint = findEndpoint(config, opts.apiName);
    if (!endpoint) {
      config = await getConfig(base, signal, true);
      endpoint = findEndpoint(config, opts.apiName);
    }
    if (!endpoint) throw new SpaceError('api', 'endpoint ' + opts.apiName + ' not found');

    onStatus({ phase: 'upload' });
    const uploaded = [];
    for (const f of opts.files || []) {
      uploaded.push(await uploadFile(base, prefix, f.blob, f.name, token, signal));
    }

    const sessionHash = randomId();
    const join = await request(base + prefix + '/queue/join', {
      method: 'POST',
      headers: merge({ 'Content-Type': 'application/json' }, authHeaders(token)),
      body: JSON.stringify({
        data: opts.buildData(uploaded),
        event_data: null,
        fn_index: endpoint.fnIndex,
        trigger_id: endpoint.triggerId,
        session_hash: sessionHash
      })
    }, signal);
    if (!join.ok) throw await errorFromResponse(join, base);
    const joined = await join.json();
    const eventId = joined && joined.event_id;

    const stream = await request(base + prefix + '/queue/data?session_hash=' + encodeURIComponent(sessionHash), {
      method: 'GET',
      headers: authHeaders(token)
    }, signal);
    if (!stream.ok) throw await errorFromResponse(stream, base);

    let result = null;
    let failure = null;
    const finished = await readEvents(stream, (msg) => {
      if (msg.event_id && eventId && msg.event_id !== eventId) return false;
      switch (msg.msg) {
        case 'estimation':
          onStatus({ phase: 'queue', rank: msg.rank, size: msg.queue_size, eta: msg.rank_eta });
          return false;
        case 'process_starts':
          onStatus({ phase: 'running', eta: msg.eta });
          return false;
        case 'progress':
          onStatus({ phase: 'running', progress: msg.progress_data });
          return false;
        case 'process_completed': {
          const out = msg.output || {};
          if (msg.success === false || out.error !== undefined && out.error !== null || !out.data) {
            failure = classifyMessage(out.error || '', msg.title || out.title || '');
          } else {
            result = out.data;
          }
          return true;
        }
        case 'unexpected_error':
          failure = classifyMessage(msg.message || 'unexpected error', '');
          return true;
        case 'close_stream':
          return true;
        default:
          return false;
      }
    }, opts.idleMs || 150000, controller);
    if (failure) throw failure;
    if (!result) {
      if (cancelled()) throw new SpaceError('cancelled');
      throw new SpaceError(finished ? 'server' : 'network', 'no result');
    }
    return { data: result, base: base, prefix: prefix };
  } catch (e) {
    if (cancelled()) throw new SpaceError('cancelled');
    if (e instanceof SpaceError) throw e;
    throw new SpaceError('network', e && e.message);
  } finally {
    if (outer) outer.removeEventListener('abort', forward);
  }
}

// Downloads an output file (Gradio FileData or path) from the same Space.
export async function fetchOutput(file, base, prefix, signal) {
  let url = '';
  if (file && typeof file === 'object') {
    if (file.url && file.url.indexOf(trimBase(base) + '/') === 0) url = file.url;
    else if (file.path) url = trimBase(base) + prefix + '/file=' + file.path;
  } else if (typeof file === 'string') {
    url = trimBase(base) + prefix + '/file=' + file;
  }
  if (!url) throw new SpaceError('api', 'no output file');
  const res = await request(url, { method: 'GET' }, signal);
  if (!res.ok) throw await errorFromResponse(res, base);
  return res.arrayBuffer();
}

// Checks if a Space answers (used on the settings page).
export async function pingSpace(base, signal) {
  try {
    const config = await getConfig(base, signal, true);
    return { ok: true, version: config.version || '' };
  } catch (e) {
    return { ok: false, code: e.code || 'network' };
  }
}

// Checks a Hugging Face token; resolves to the account name or throws SpaceError('token').
export async function whoami(token, signal) {
  const res = await request('https://huggingface.co/api/whoami-v2', {
    method: 'GET',
    headers: { Authorization: 'Bearer ' + token }
  }, signal);
  if (res.status === 401 || res.status === 403) throw new SpaceError('token');
  if (!res.ok) throw await errorFromResponse(res, 'https://huggingface.co');
  const json = await res.json();
  return json && json.name ? json.name : '';
}
