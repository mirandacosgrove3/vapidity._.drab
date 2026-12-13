// vapidity._.drab synthesis worker — runs Kokoro (StyleTTS2) and Piper (VITS) fully on-device.
const PIPER_BASE = 'https://huggingface.co/diffusionstudio/piper-voices/resolve/main/';
const PIPER_WASM = 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize';
const ORT_VER = '1.22.0';
const ORT_BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VER}/dist/`;

let K = null, kokoro = null, kokoroLoading = null;
let ort = null, phonCreate = null;
const piper = new Map();          // voiceKey -> {session, cfg}
const blends = new Map();         // blendKey -> Float32Array
const cancelled = new Set();
let chain = Promise.resolve();

const post = (m, t) => self.postMessage(m, t || []);

self.onmessage = e => {
  const m = e.data;
  if (m.type === 'cancel') { (m.ids || []).forEach(id => cancelled.add(id)); return; }
  chain = chain.then(() => handle(m)).catch(() => {});
};

async function handle(m) {
  if (m.id != null && cancelled.has(m.id)) { cancelled.delete(m.id); post({ type: 'cancelled', id: m.id }); return; }
  try {
    if (m.type === 'kokoro-load') return await loadKokoro(m);
    if (m.type === 'piper-load') { await loadPiper(m.voice, m.id); return post({ type: 'piper-ready', id: m.id, key: m.voice.k }); }
    if (m.type === 'gen') {
      const r = m.engine === 'kokoro' ? await genKokoro(m) : await genPiper(m);
      return post({ type: 'audio', id: m.id, pcm: r.pcm, sr: r.sr }, [r.pcm.buffer]);
    }
  } catch (err) {
    post({ type: 'error', id: m.id, error: String((err && err.message) || err) });
  }
}

/* ---------------- Kokoro ---------------- */
async function loadKokoro(m) {
  if (kokoro) return post({ type: 'kokoro-ready', id: m.id, ...kokoro.info });
  if (!kokoroLoading) kokoroLoading = (async () => {
    K = await import('./vendor/kokoro.js');
    let device = m.device || 'auto';
    if (device === 'auto') {
      let ok = false;
      try { ok = !!(self.navigator.gpu && await self.navigator.gpu.requestAdapter()); } catch {}
      device = ok ? 'webgpu' : 'wasm';
    }
    const pick = d => (m.dtype && m.dtype !== 'auto') ? m.dtype : (d === 'webgpu' ? 'fp32' : 'q8');
    const progress = p => { if (p.status === 'progress') post({ type: 'progress', id: m.id, file: p.file, loaded: p.loaded, total: p.total }); };
    const make = d => K.KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: pick(d), device: d, progress_callback: progress });
    let tts;
    try { tts = await make(device); }
    catch (e) { if (device === 'webgpu') { device = 'wasm'; tts = await make('wasm'); } else throw e; }
    tts.info = { device, dtype: pick(device) };
    return tts;
  })();
  try { kokoro = await kokoroLoading; }
  catch (e) { kokoroLoading = null; throw e; }
  post({ type: 'kokoro-ready', id: m.id, ...kokoro.info });
}

async function styleFor(mix) {
  const key = mix.map(([v, w]) => v + ':' + w).join('|');
  if (blends.has(key)) return blends.get(key);
  const arrs = await Promise.all(mix.map(([v]) => K.loadVoice(v)));
  let st;
  if (arrs.length === 1) st = arrs[0];
  else {
    const tot = mix.reduce((a, [, w]) => a + w, 0) || 1;
    st = new Float32Array(arrs[0].length);
    arrs.forEach((a, i) => { const w = mix[i][1] / tot; for (let j = 0; j < st.length; j++) st[j] += a[j] * w; });
  }
  blends.set(key, st);
  return st;
}

async function genKokoro(m) {
  if (!kokoro) await loadKokoro({ id: null, device: m.device, dtype: m.dtype });
  const mix = m.voice.mix;
  const st = await styleFor(mix);
  const lang = mix[0][0][0] === 'b' ? 'b' : 'a';
  const ph = await K.phonemize(m.text, lang);
  const { input_ids } = kokoro.tokenizer(ph, { truncation: true });
  const n = input_ids.dims.at(-1);
  const off = 256 * Math.min(Math.max(n - 2, 0), 509);
  const T = input_ids.constructor;
  const { waveform } = await kokoro.model({
    input_ids,
    style: new T('float32', st.slice(off, off + 256), [1, 256]),
    speed: new T('float32', [m.speed || 1], [1]),
  });
  return { pcm: new Float32Array(waveform.data), sr: 24000 };
}

/* ---------------- Piper ---------------- */
async function ensureOrt() {
  if (ort) return;
  const mod = await import(ORT_BASE + 'ort.wasm.min.mjs');
  ort = mod.default || mod;
  ort.env.wasm.wasmPaths = ORT_BASE;
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, self.navigator.hardwareConcurrency || 2) : 1;
  phonCreate = (await import('./vendor/piper-phonemize.js')).createPiperPhonemize;
}

async function fetchCached(url, onp) {
  let c = null;
  try { c = await caches.open('vdrab-piper'); const hit = await c.match(url); if (hit) return hit.arrayBuffer(); } catch {}
  const res = await fetch(url);
  if (!res.ok) throw new Error('Download failed (' + res.status + ')');
  const total = +res.headers.get('content-length') || 0;
  const rd = res.body.getReader(); const parts = []; let got = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onp && onp(got, total); }
  const blob = new Blob(parts);
  if (c) { try { await c.put(url, new Response(blob)); } catch {} }
  return blob.arrayBuffer();
}

async function loadPiper(v, id) {
  if (piper.has(v.k)) return piper.get(v.k);
  await ensureOrt();
  const cfg = JSON.parse(new TextDecoder().decode(await fetchCached(PIPER_BASE + v.p + '.json')));
  const buf = await fetchCached(PIPER_BASE + v.p, (l, t) => post({ type: 'progress', id, file: v.k, loaded: l, total: t || v.b }));
  const session = await ort.InferenceSession.create(buf, { executionProviders: ['wasm'] });
  if (piper.size >= 2) { const [k0, s0] = piper.entries().next().value; try { s0.session.release(); } catch {} piper.delete(k0); }
  const entry = { session, cfg };
  piper.set(v.k, entry);
  return entry;
}

function phonemize(text, lang) {
  return new Promise(async (res, rej) => {
    try {
      const mod = await phonCreate({
        print: d => { try { res(JSON.parse(d).phoneme_ids); } catch (e) { rej(e); } },
        printErr: () => {},
        locateFile: u => u.endsWith('.wasm') ? PIPER_WASM + '.wasm' : u.endsWith('.data') ? PIPER_WASM + '.data' : u,
      });
      mod.callMain(['-l', lang, '--input', JSON.stringify([{ text }]), '--espeak_data', '/espeak-ng-data']);
    } catch (e) { rej(e); }
  });
}

async function genPiper(m) {
  const { session, cfg } = await loadPiper(m.voice, m.id);
  const ids = await phonemize(m.text, cfg.espeak.voice);
  const inf = cfg.inference || {};
  const p = m.params || {};
  const big = a => BigInt64Array.from(a.map(x => BigInt(x)));
  const feeds = {
    input: new ort.Tensor('int64', big(ids), [1, ids.length]),
    input_lengths: new ort.Tensor('int64', big([ids.length]), [1]),
    scales: new ort.Tensor('float32', Float32Array.from([
      p.noise ?? inf.noise_scale ?? 0.667,
      (inf.length_scale ?? 1) / (m.speed || 1),
      p.noiseW ?? inf.noise_w ?? 0.8,
    ]), [3]),
  };
  if ((cfg.num_speakers || 1) > 1) feeds.sid = new ort.Tensor('int64', big([Math.min(m.voice.sid || 0, cfg.num_speakers - 1)]), [1]);
  const out = await session.run(feeds);
  return { pcm: new Float32Array(out.output.data), sr: cfg.audio.sample_rate };
}
