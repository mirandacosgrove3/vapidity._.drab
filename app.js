/* vapidity._.drab — on-device TTS reader. No accounts, no limits. */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fmtMin = s => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return h ? `${h}h ${m}m` : s < 60 ? `${s}s` : `${m} min`; };
const MB = b => (b / 1048576).toFixed(b > 1e8 ? 0 : 1) + ' MB';

/* ---------------- settings ---------------- */
const DEF = {
  engine: 'kokoro', kokoroVoice: { mix: [['af_heart', 1]] }, kokoroQuality: 'auto', kokoroDevice: 'auto',
  piperVoice: { k: 'en_US-lessac-high', sid: 0 }, piperNoise: 0.667, piperNoiseW: 0.8, systemVoice: '',
  speed: 1, speedMode: 'instant', pitch: 1, volume: 1, pauseSentence: 150, pausePara: 500, lookahead: 4,
  highlight: 'word', autoscroll: true, wake: true,
  theme: 'auto', fontFam: 'serif', fontSize: 20, lineH: 1.65, width: 42,
  rules: { urls: 'skip', emails: true, citations: true, brackets: false, parens: false, emoji: true, code: true, headings: 'read', pagenums: true, abbrev: true, symbols: true, minLetters: 1 },
  dict: [], blends: [], piperFavs: [], favs: [], stats: { kokoro: 14.5, piper: 15, system: 14 }, lastDoc: null,
};
let S;
try { S = Object.assign(structuredClone(DEF), JSON.parse(localStorage.getItem('vdrab:s') || '{}')); S.rules = Object.assign({}, DEF.rules, S.rules); S.stats = Object.assign({}, DEF.stats, S.stats); }
catch { S = structuredClone(DEF); }
let saveT;
const save = () => { clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem('vdrab:s', JSON.stringify(S)); } catch {} }, 200); };

/* ---------------- storage (IndexedDB) ---------------- */
const DB = (() => {
  let p = null;
  const open = () => p || (p = new Promise((res, rej) => {
    const r = indexedDB.open('vdrab', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('docs', { keyPath: 'id' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => { const db = await open(); return new Promise((res, rej) => { const t = db.transaction('docs', mode); const st = t.objectStore('docs'); const out = fn(st); t.oncomplete = () => res(out && out.result !== undefined ? out.result : out); t.onerror = () => rej(t.error); }); };
  const mem = new Map();
  return {
    async all() { try { return await tx('readonly', s => s.getAll()); } catch { return [...mem.values()]; } },
    async get(id) { try { return await tx('readonly', s => s.get(id)); } catch { return mem.get(id); } },
    async put(d) { mem.set(d.id, d); try { await tx('readwrite', s => s.put(d)); } catch {} },
    async del(id) { mem.delete(id); try { await tx('readwrite', s => s.delete(id)); } catch {} },
  };
})();

/* ---------------- voice catalogs ---------------- */
const KV = [['af_heart','Heart','A'],['af_bella','Bella','A-'],['af_nicole','Nicole','B-'],['af_aoede','Aoede','C+'],['af_kore','Kore','C+'],['af_sarah','Sarah','C+'],['af_alloy','Alloy','C'],['af_nova','Nova','C'],['af_sky','Sky','C-'],['af_jessica','Jessica','D'],['af_river','River','D'],['am_fenrir','Fenrir','C+'],['am_michael','Michael','C+'],['am_puck','Puck','C+'],['am_echo','Echo','D'],['am_eric','Eric','D'],['am_liam','Liam','D'],['am_onyx','Onyx','D'],['am_santa','Santa','D-'],['am_adam','Adam','F+'],['bf_emma','Emma','B-'],['bf_isabella','Isabella','C'],['bf_alice','Alice','D'],['bf_lily','Lily','D'],['bm_george','George','C'],['bm_fable','Fable','C'],['bm_lewis','Lewis','D+'],['bm_daniel','Daniel','D']]
  .map(([id, n, g]) => ({ id, n, g, acc: id[0] === 'b' ? 'UK' : 'US', sex: id[1] === 'f' ? 'F' : 'M' }));
const KVmap = Object.fromEntries(KV.map(v => [v.id, v]));
const KQ = { auto: 'Auto (best for this device)', q8: 'Lite · q8 · ~92 MB', fp16: 'Balanced · fp16 · ~163 MB', fp32: 'Max · fp32 · ~326 MB' };
let PV = [], PVmap = {};
const PIPER_PICKS = ['en_US-lessac-high', 'en_US-ryan-high', 'en_US-libritts_r-medium', 'en_GB-cori-high', 'en_GB-alan-medium', 'en_GB-northern_english_male-medium', 'en_US-joe-medium', 'en_US-norman-medium', 'en_US-kristin-medium', 'en_GB-jenny_dioco-medium', 'en_GB-vctk-medium', 'en_US-hfc_female-medium', 'en_US-hfc_male-medium'];

const MODES = [
  { n: 'Audiobook', d: 'Warm narrator, unhurried, longer breaths between paragraphs', set: { engine: 'kokoro', kokoroVoice: { mix: [['af_heart', 1]] }, speed: 0.95, pauseSentence: 220, pausePara: 800 } },
  { n: 'British narrator', d: 'Classic UK storytelling voice', set: { engine: 'kokoro', kokoroVoice: { mix: [['bm_fable', 1]] }, speed: 0.95, pauseSentence: 220, pausePara: 800 } },
  { n: 'News briefing', d: 'Crisp and quick, minimal pauses', set: { engine: 'kokoro', kokoroVoice: { mix: [['am_michael', 1]] }, speed: 1.2, pauseSentence: 80, pausePara: 300 } },
  { n: 'Study / skim', d: 'Fast; skips citations, brackets, parentheses and links', set: { speed: 1.7, pauseSentence: 60, pausePara: 250 }, rules: { citations: true, brackets: true, parens: true, urls: 'skip', emails: true } },
  { n: 'Research paper', d: 'Drops citations, URLs and page furniture; measured British voice', set: { engine: 'kokoro', kokoroVoice: { mix: [['bf_emma', 1]] }, speed: 1.05 }, rules: { citations: true, brackets: true, urls: 'skip', emails: true, pagenums: true } },
  { n: 'Bedtime', d: 'Soft and slow, long rests, 30-minute sleep timer', set: { engine: 'kokoro', kokoroVoice: { mix: [['af_nicole', 1]] }, speed: 0.85, pauseSentence: 350, pausePara: 1200 }, sleep: 30 },
  { n: 'Conversational', d: 'Relaxed blended voice for articles and posts', set: { engine: 'kokoro', kokoroVoice: { mix: [['af_bella', 0.6], ['af_sarah', 0.4]] }, speed: 1.1, pauseSentence: 120, pausePara: 450 } },
  { n: 'Deep & cinematic', d: 'Low male blend, dramatic pacing', set: { engine: 'kokoro', kokoroVoice: { mix: [['am_fenrir', 0.6], ['bm_george', 0.4]] }, speed: 0.92, pauseSentence: 260, pausePara: 900 } },
  { n: 'Lightweight', d: 'Piper voice: smaller download, quick on older phones', set: { engine: 'piper', piperVoice: { k: 'en_US-lessac-medium', sid: 0 } } },
];

/* ---------------- worker bridge ---------------- */
let W = null, rid = 0;
const waits = new Map();
const E = { kokoro: 'idle', kokoroInfo: null, piper: new Set() };
function makeWorker() {
  W = new Worker('worker.js', { type: 'module' });
  W.onmessage = e => {
    const m = e.data, w = waits.get(m.id);
    if (!w) return;
    if (m.type === 'progress') { const now = performance.now(); if (w.prog && (now - (w.pt || 0) > 200 || m.loaded >= m.total)) { w.pt = now; w.prog(m); } return; }
    waits.delete(m.id);
    if (m.type === 'error') w.rej(new Error(m.error));
    else if (m.type === 'cancelled') w.rej(new Error('cancelled'));
    else w.res(m);
  };
  W.onerror = e => { console.error('worker', e); for (const [, w] of waits) w.rej(new Error(e.message || 'Worker crashed')); waits.clear(); };
  E.kokoro = 'idle'; E.kokoroInfo = null; E.piper.clear();
}
const IS_SAFARI = (() => { const ua = navigator.userAgent; return /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) || (/Safari/.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS/.test(ua)); })();
const kDevice = () => S.kokoroDevice !== 'auto' ? S.kokoroDevice : IS_SAFARI ? 'wasm' : 'auto';
const kDtype = () => S.kokoroQuality !== 'auto' ? S.kokoroQuality : (kDevice() === 'wasm' ? 'q8' : 'auto');
const engLabel = () => S.engine === 'kokoro' ? (E.kokoroInfo ? `Kokoro · ${E.kokoroInfo.device === 'webgpu' ? 'GPU' : 'CPU'} ${E.kokoroInfo.dtype}` : 'Kokoro') : S.engine === 'piper' ? 'Piper · CPU' : 'System';
const rpc = (msg, prog) => { const id = ++rid; const p = new Promise((res, rej) => waits.set(id, { res, rej, prog })); p.id = id; W.postMessage({ ...msg, id }); return p; };
function cancelGen() { const ids = [...waits.entries()].filter(([, w]) => w.gen).map(([id]) => id); if (ids.length) W.postMessage({ type: 'cancel', ids }); }

function progText(label, m) { return m.total ? `${label} ${Math.round(m.loaded / m.total * 100)}% of ${MB(m.total)} · one-time` : `${label} ${MB(m.loaded)}`; }

async function ensureEngine(engine = S.engine, piperV = S.piperVoice) {
  if (engine === 'kokoro') {
    if (E.kokoro === 'ready') return;
    E.kokoro = 'loading';
    const files = {};
    try {
      const r = await rpc({ type: 'kokoro-load', device: kDevice(), dtype: kDtype() }, m => {
        files[m.file] = m; let l = 0, t = 0; for (const f of Object.values(files)) { l += f.loaded || 0; t += f.total || 0; }
        status(progText('Downloading Kokoro voice model', { loaded: l, total: t }));
      });
      E.kokoro = 'ready'; E.kokoroInfo = r; status('');
    } catch (e) { E.kokoro = 'idle'; status(''); throw e; }
  } else if (engine === 'piper') {
    const v = PVmap[piperV.k]; if (!v) throw new Error('Unknown Piper voice');
    if (E.piper.has(v.k)) return;
    await rpc({ type: 'piper-load', voice: v }, m => status(progText(`Downloading ${prettyPiper(v)}`, m)));
    E.piper.add(v.k); if (E.piper.size > 2) E.piper.delete(E.piper.values().next().value);
    status('');
  }
}

/* ---------------- text model ---------------- */
let doc = null;          // {id,title,text,created,updated,pos,skips[],start,end}
let B = [], SN = [];     // blocks, sentences
let SAY = [];            // spoken text cache
const seg = (typeof Intl !== 'undefined' && Intl.Segmenter) ? new Intl.Segmenter('en', { granularity: 'sentence' }) : null;
function splitSentences(t) {
  if (seg) return [...seg.segment(t)].map(x => x.segment.trim()).filter(Boolean);
  return (t.match(/[^.!?…]+(?:[.!?…]+["'”’)\]]*|$)/g) || [t]).map(s => s.trim()).filter(Boolean);
}
function parse(text) {
  text = String(text).replace(/\r\n?/g, '\n').replace(/ /g, ' ');
  const blocks = []; let buf = [], code = null;
  const flush = () => {
    if (!buf.length) return;
    let t = buf.join('\n').replace(/(\w)-\n(\p{Ll})/gu, '$1$2').replace(/\s*\n\s*/g, ' ').trim();
    if (t) {
      const head = buf.length === 1 && t.length < 72 && !/[.!?,;:"”]$/.test(t) && /^[\p{Lu}\d]/u.test(t) && blocks.length >= 0 && t.split(' ').length <= 12;
      blocks.push({ kind: head ? 'h' : 'p', text: t });
    }
    buf = [];
  };
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) { if (code) { blocks.push({ kind: 'code', text: code.join('\n') }); code = null; } else { flush(); code = []; } continue; }
    if (code) { code.push(line); continue; }
    if (!line.trim()) { flush(); continue; }
    if (/^\s{0,3}#{1,6}\s/.test(line)) { flush(); blocks.push({ kind: 'h', text: line.replace(/^\s*#+\s*/, '').trim() }); continue; }
    if (/^\s*([-*•▪◦]|\d{1,3}[.)])\s+/.test(line)) { flush(); buf.push(line.replace(/^\s*[-*▪◦]\s+/, '• ')); flush(); continue; }
    buf.push(line);
  }
  if (code) blocks.push({ kind: 'code', text: code.join('\n') });
  flush();
  B = []; SN = [];
  for (const b of blocks) {
    const s0 = SN.length;
    const parts = b.kind === 'code' ? [b.text] : b.kind === 'h' ? [b.text] : splitSentences(b.text);
    for (const t of parts) SN.push({ t, b: B.length });
    B.push({ kind: b.kind, s0, s1: SN.length - 1 });
  }
  SAY = [];
}

const ABBR = [[/\be\.g\./gi, 'for example'], [/\bi\.e\./gi, 'that is'], [/\betc\./gi, 'et cetera'], [/\bvs\.?(?=\s)/gi, 'versus'], [/\bapprox\./gi, 'approximately'], [/\bw\/o\b/gi, 'without'], [/\bw\//gi, 'with '], [/\bfig\.\s?(?=\d)/gi, 'figure '], [/\bno\.\s?(?=\d)/gi, 'number ']];
function say(i) {
  if (SAY[i] !== undefined) return SAY[i];
  const s = SN[i], blk = B[s.b], R = S.rules;
  let t = s.t;
  if (blk.kind === 'code' && R.code) return (SAY[i] = '');
  if (blk.kind === 'h' && R.headings === 'skip') return (SAY[i] = '');
  if (R.pagenums && /^\s*(page\s*)?\d{1,4}(\s*(of|\/)\s*\d{1,4})?\s*$/i.test(t)) return (SAY[i] = '');
  t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\((?:[^)]+)\)/g, '$1');
  if (R.urls !== 'read') t = t.replace(/\b(?:https?:\/\/|www\.)[^\s)<>\]]+/gi, R.urls === 'link' ? ' link ' : ' ');
  if (R.emails) t = t.replace(/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, ' ');
  if (R.citations) t = t.replace(/\[(?:\d+(?:\s*[-–,]\s*\d+)*|citation needed|clarification needed|\w+ \d{4})\]/gi, '').replace(/(?<=[a-z.,;”"')])[¹²³⁴⁵⁶⁷⁸⁹⁰]+/g, '');
  if (R.brackets) t = t.replace(/\[[^\]]*\]/g, ' ');
  if (R.parens) t = t.replace(/\([^)]*\)/g, ' ');
  if (R.emoji) t = t.replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}‍️]/gu, '');
  if (R.abbrev) for (const [re, r] of ABBR) t = t.replace(re, r);
  if (R.symbols) t = t.replace(/\s&\s/g, ' and ').replace(/(\d)\s?%/g, '$1 percent').replace(/(^|\s)#(\d)/g, '$1number $2').replace(/\s[-–—]{1,2}\s/g, ', ').replace(/[→⇒]/g, ' to ').replace(/~(?=\d)/g, 'about ');
  t = t.replace(/(\*\*|__|`|\*(?=\S)|(?<=\S)\*)/g, '').replace(/^\s*>\s*/, '').replace(/^•\s*/, '');
  for (const d of S.dict) {
    if (!d.f) continue;
    try { const re = d.re ? new RegExp(d.f, d.cs ? 'g' : 'gi') : new RegExp(`(?<![\\p{L}\\p{N}])${d.f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, d.cs ? 'gu' : 'giu'); t = t.replace(re, d.r ?? ''); } catch {}
  }
  t = t.replace(/\s+/g, ' ').trim();
  if ((t.match(/\p{L}|\p{N}/gu) || []).length < (R.minLetters || 1)) t = '';
  return (SAY[i] = t);
}
const userSkip = () => new Set(doc?.skips || []);
let SKIP = new Set();
function inRange(i) {
  const r = P.tmp || [doc?.start ?? 0, doc?.end ?? SN.length - 1];
  return i >= r[0] && i <= r[1];
}
const playable = i => i >= 0 && i < SN.length && !SKIP.has(i) && inRange(i) && !!say(i);
function nextPlayable(i) {
  const r = P.tmp || [doc?.start ?? 0, doc?.end ?? SN.length - 1];
  if (i < r[0]) i = r[0];
  for (; i <= r[1] && i < SN.length; i++) if (playable(i)) return i;
  return -1;
}
function prevPlayable(i) { for (i = i - 1; i >= 0; i--) if (playable(i)) return i; return -1; }
const lastInBlock = i => SN[i] && B[SN[i].b].s1 === i;

/* ---------------- audio utils ---------------- */
function wav(f32, sr) {
  const n = f32.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0, o = 44; i < n; i++, o += 2) { const x = clamp(f32[i], -1, 1); v.setInt16(o, x < 0 ? x * 32768 : x * 32767, true); }
  return buf;
}
function chunkText(t, max = 260) {
  if (t.length <= max) return [t];
  const out = []; let rest = t;
  while (rest.length > max) {
    let cut = -1;
    for (const re of [/[;:]\s/g, /,\s/g, /\s[-–—]\s/g, /\s/g]) {
      let m, last = -1; re.lastIndex = 0;
      while ((m = re.exec(rest)) && m.index < max) last = m.index + 1;
      if (last > max * 0.35) { cut = last; break; }
    }
    if (cut < 0) cut = max;
    out.push(rest.slice(0, cut).trim()); rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out.filter(Boolean);
}
const trimSilence = (f, th = 0.004) => { let a = 0, b = f.length; while (a < b && Math.abs(f[a]) < th) a++; while (b > a && Math.abs(f[b - 1]) < th) b--; return f.subarray(Math.max(0, a - 240), Math.min(f.length, b + 480)); };

const curVoice = () => S.engine === 'kokoro' ? S.kokoroVoice : S.engine === 'piper' ? { ...PVmap[S.piperVoice.k], sid: S.piperVoice.sid } : null;
const genSpeed = () => S.speedMode === 'natural' ? clamp(S.speed, 0.5, 2) : 1;
const playRate = () => S.speed / genSpeed();
const voiceKey = () => JSON.stringify([S.engine, curVoice(), genSpeed(), S.engine === 'piper' ? [S.piperNoise, S.piperNoiseW] : 0]);

let genStart = 0, genTick = null;
function genStatus(on, label = 'Generating') {
  clearInterval(genTick); genTick = null;
  if (!on) return status('');
  genStart = Date.now();
  const f = () => { const s = Math.round((Date.now() - genStart) / 1000); status(s < 2 ? `${label}…` : `${label}… ${s}s · ${engLabel()}`); };
  f(); genTick = setInterval(f, 1000);
}
async function synth(text, { engine = S.engine, voice = curVoice(), speed = genSpeed(), track } = {}) {
  const pcs = []; let sr = 24000;
  for (const c of chunkText(text)) {
    const p = rpc({ type: 'gen', engine, text: c, voice, speed, params: { noise: S.piperNoise, noiseW: S.piperNoiseW }, device: kDevice(), dtype: kDtype() });
    waits.get(p.id).gen = true; track && track.push(p.id);
    let to;
    const limit = Math.max(45, c.length * 0.6) * 1000;
    const watchdog = new Promise((_, rej) => to = setTimeout(() => rej(new Error('stalled')), limit));
    let r;
    try { r = await Promise.race([p, watchdog]); }
    catch (e) {
      if (e.message !== 'stalled') throw e;
      const gpu = engine === 'kokoro' && E.kokoroInfo && E.kokoroInfo.device === 'webgpu';
      makeWorker(); dropClips();
      if (gpu) { S.kokoroDevice = 'wasm'; save(); throw new Error('The GPU stalled, so I switched Kokoro to CPU. Press play again'); }
      throw new Error(`${engine === 'kokoro' ? 'Kokoro' : 'This voice'} is too slow on this device (no audio after ${Math.round(limit / 1000)}s). Try a Piper voice: Voices › Modes › Lightweight`);
    } finally { clearTimeout(to); }
    sr = r.sr; pcs.push(trimSilence(r.pcm));
  }
  return { pcs, sr };
}

/* ---------------- player ---------------- */
const P = { idx: 0, playing: false, token: 0, clips: new Map(), audio: $('#audio'), resumeAt: 0, cur: null, tmp: null, vk: '', sleepAt: 0, sleepMode: null, wl: null, editSel: null, userScrollT: 0 };
P.audio.preservesPitch = true;
function pauseMs(i) { const s = SN[i]; return B[s.b].kind === 'h' ? S.pausePara * 1.2 : lastInBlock(i) ? S.pausePara : S.pauseSentence; }
function dropClips() { for (const c of P.clips.values()) c.then(x => URL.revokeObjectURL(x.url)).catch(() => {}); P.clips.clear(); cancelGen(); }
function getClip(i) {
  const vk = voiceKey();
  if (vk !== P.vk) { dropClips(); P.vk = vk; }
  const key = i + '|' + say(i);
  if (P.clips.has(key)) return P.clips.get(key);
  const pr = (async () => {
    const { pcs, sr } = await synth(say(i));
    const speech = pcs.reduce((a, p) => a + p.length, 0);
    const gap = Math.round(pauseMs(i) / 1000 * sr * Math.min(playRate(), 1.6) * (S.speedMode === 'natural' ? 1 / clamp(S.speed, .5, 2) : 1));
    const all = new Float32Array(speech + gap); let o = 0;
    for (const p of pcs) { all.set(p, o); o += p.length; }
    const dur = speech / sr;
    const cps = say(i).length / (dur * genSpeed());
    if (say(i).length > 30 && isFinite(cps)) { S.stats[S.engine] = S.stats[S.engine] * 0.9 + cps * 0.1; save(); }
    return { i, url: URL.createObjectURL(new Blob([wav(all, sr)], { type: 'audio/wav' })), dur };
  })();
  pr.catch(() => P.clips.delete(key));
  P.clips.set(key, pr);
  if (P.clips.size > 160) { const k0 = P.clips.keys().next().value; P.clips.get(k0).then(x => URL.revokeObjectURL(x.url)).catch(() => {}); P.clips.delete(k0); }
  return pr;
}
function prefetch(i) { let n = 0, j = i; while (n < S.lookahead) { j = nextPlayable(j + 1); if (j < 0) break; getClip(j).catch(() => {}); n++; } }

async function play(i = P.idx, at = 0) {
  if (!doc || !SN.length) return toast('Open or paste something to read first');
  const tok = ++P.token; P.playing = true; uiPlay(); wake(true); mediaMeta();
  if (S.engine === 'system') return sysLoop(i, tok);
  const ready = S.engine === 'kokoro' ? E.kokoro === 'ready' : E.piper.has(S.piperVoice.k);
  if (!ready && 'speechSynthesis' in window && speechSynthesis.getVoices().length) {
    // start instantly with a built-in voice; hand over to the HD voice once it has downloaded
    P.fb = true; P.fbReady = false; uiVoice();
    toast('Playing with a built-in voice while the HD voice downloads');
    const eng = S.engine;
    ensureEngine().then(() => { if (P.fb && S.engine === eng) { P.fbReady = true; toast('HD voice ready: switching at the next sentence'); } })
      .catch(e => { P.fb = false; uiVoice(); errBox('Could not load the HD voice: ' + e.message + '. Still reading with the built-in voice.'); });
    return sysLoop(i, tok);
  }
  P.fb = false; uiVoice();
  try { await ensureEngine(); }
  catch (e) { if (tok === P.token) { stopUI(); errBox('Could not load the voice: ' + e.message); } return; }
  while (tok === P.token) {
    i = nextPlayable(i);
    if (i < 0) { finished(); return; }
    setCur(i); prefetch(i);
    let clip; const t0 = setTimeout(() => tok === P.token && genStatus(true), 350);
    try { clip = await getClip(i); }
    catch (e) { clearTimeout(t0); genStatus(false); if (tok !== P.token || e.message === 'cancelled') return; stopUI(); errBox(e.message); return; }
    clearTimeout(t0); genStatus(false); if (tok !== P.token) return;
    const ok = await playClip(clip, tok, at); at = 0;
    if (tok !== P.token || !ok) return;
    if (sleepHit(i)) return;
    i++;
  }
}
function playClip(clip, tok, at) {
  return new Promise(res => {
    const a = P.audio; P.cur = clip;
    a.src = clip.url; a.playbackRate = playRate(); a.defaultPlaybackRate = playRate(); a.volume = S.volume;
    const end = () => { a.removeEventListener('ended', end); P.endW = null; res(true); };
    a.addEventListener('ended', end);
    P.endW = () => { a.removeEventListener('ended', end); res(false); };
    const start = () => { if (at) try { a.currentTime = at; } catch {} a.playbackRate = playRate(); a.play().catch(err => { if (tok === P.token) { P.endW && P.endW(); pause(); toast(err.name === 'NotAllowedError' ? 'Tap play to start audio' : 'Playback error'); } }); };
    if (at) a.addEventListener('loadedmetadata', start, { once: true }); else start();
    tick();
  });
}
function tick() {
  cancelAnimationFrame(P.raf);
  const loop = () => {
    if (!P.playing || S.engine === 'system') return;
    const c = P.cur; if (c && c.i === P.idx && c.dur) hlFrac(P.idx, P.audio.currentTime / c.dur);
    P.raf = requestAnimationFrame(loop);
  };
  P.raf = requestAnimationFrame(loop);
}
function sysVoice() { const vs = speechSynthesis.getVoices(); const en = vs.filter(v => v.lang.startsWith('en')); return vs.find(v => v.voiceURI === S.systemVoice) || en.find(v => /premium/i.test(v.name)) || en.find(v => /enhanced|natural|neural/i.test(v.name)) || en.find(v => /^(Samantha|Ava|Zoe|Evan|Nathan|Daniel|Karen)\b/.test(v.name)) || en.find(v => v.default) || en[0] || vs[0]; }
function sysLoop(i, tok) {
  if (!('speechSynthesis' in window)) { stopUI(); return toast('This browser has no system voices'); }
  speechSynthesis.cancel();
  const go = i => {
    if (tok !== P.token) return;
    i = nextPlayable(i); if (i < 0) return finished();
    setCur(i);
    const text = say(i), u = new SpeechSynthesisUtterance(text), v = sysVoice();
    if (v) { u.voice = v; u.lang = v.lang; }
    u.rate = clamp(S.speed, 0.1, 10); u.pitch = S.pitch; u.volume = S.volume;
    u.onboundary = e => { if (tok === P.token && (e.name === 'word' || !e.name)) hlFrac(i, e.charIndex / Math.max(1, text.length)); };
    u.onend = () => { if (tok !== P.token) return; if (sleepHit(i)) return; if (P.fb && P.fbReady) { P.fb = false; uiVoice(); play(i + 1); return; } setTimeout(() => go(i + 1), pauseMs(i) / S.speed); };
    u.onerror = e => { if (tok !== P.token || e.error === 'interrupted' || e.error === 'canceled') return; go(i + 1); };
    P.utter = u; speechSynthesis.speak(u);
  };
  setTimeout(() => go(i), 60);
}
function pause() {
  if (!P.playing) return;
  P.token++; P.playing = false;
  if (S.engine === 'system' || P.fb) { try { speechSynthesis.cancel(); } catch {} P.resumeAt = 0; }
  else { P.resumeAt = P.cur && P.cur.i === P.idx ? P.audio.currentTime : 0; P.audio.pause(); P.endW && P.endW(); }
  stopUI();
}
function stopUI() { P.playing = false; uiPlay(); wake(false); status(''); }
function finished() { P.token++; stopUI(); P.tmp = null; P.resumeAt = 0; renderRangeBar(); toast('Finished'); }
const toggle = () => P.playing ? pause() : play(P.idx, P.resumeAt);
function seek(i, autoplay) {
  if (i < 0 || i >= SN.length) return;
  const was = P.playing || autoplay;
  if (P.playing) { P.token++; P.audio.pause(); P.endW && P.endW(); try { speechSynthesis.cancel(); } catch {} P.playing = false; }
  if (P.tmp && !(i >= P.tmp[0] && i <= P.tmp[1])) P.tmp = null;
  P.resumeAt = 0; setCur(i, true);
  if (was) play(i); else uiPlay();
}
const step = d => seek(d > 0 ? Math.max(nextPlayable(P.idx + 1), -1) : prevPlayable(P.idx), false);
function paraStep(d) {
  const b = SN[P.idx]?.b ?? 0;
  let nb = d > 0 ? b + 1 : (P.idx > B[b].s0 && !P.playing ? b : b - 1);
  if (d < 0 && P.playing && P.idx > B[b].s0) nb = b;
  nb = clamp(nb, 0, B.length - 1);
  seek(B[nb].s0);
}
function restartIfPlaying() { if (P.playing) { const i = P.idx; P.token++; P.audio.pause(); P.endW && P.endW(); try { speechSynthesis.cancel(); } catch {} P.playing = false; play(i); } }

/* sleep */
let sleepT = null;
function setSleep(mode) {
  clearTimeout(sleepT); P.sleepAt = 0; P.sleepMode = null;
  if (typeof mode === 'number' && mode > 0) { P.sleepAt = Date.now() + mode * 60000; sleepT = setTimeout(() => { pause(); P.sleepAt = 0; toast('Sleep timer: paused'); uiSleep(); }, mode * 60000); }
  else if (mode === 'para' || mode === 'chapter') P.sleepMode = mode;
  uiSleep();
}
function sleepHit(i) {
  if (!P.sleepMode) return false;
  const hit = P.sleepMode === 'para' ? lastInBlock(i) : (SN[i + 1] && B[SN[i + 1].b].kind === 'h');
  if (hit) { P.sleepMode = null; uiSleep(); pause(); P.idx = Math.min(i + 1, SN.length - 1); toast('Sleep timer: paused'); return true; }
  return false;
}
setInterval(() => { if (P.sleepAt) uiSleep(); }, 15000);

async function wake(on) {
  try {
    if (on && S.wake && 'wakeLock' in navigator && !P.wl) { P.wl = await navigator.wakeLock.request('screen'); P.wl.addEventListener('release', () => P.wl = null); }
    if (!on && P.wl) { await P.wl.release(); P.wl = null; }
  } catch {}
}

/* media session */
function mediaMeta() {
  if (!('mediaSession' in navigator) || !doc) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({ title: doc.title, artist: voiceLabel(), album: 'vapidity._.drab', artwork: [{ src: 'icon-512.png', sizes: '512x512', type: 'image/png' }] });
    const h = { play: () => play(P.idx, P.resumeAt), pause, previoustrack: () => step(-1), nexttrack: () => step(1), seekbackward: () => paraStep(-1), seekforward: () => paraStep(1), stop: pause };
    for (const [k, f] of Object.entries(h)) { try { navigator.mediaSession.setActionHandler(k, f); } catch {} }
  } catch {}
}

/* ---------------- reader rendering ---------------- */
const reader = $('#reader');
function renderDoc() {
  SKIP = userSkip();
  const sp = i => {
    const c = ['s']; if (SKIP.has(i) || !say(i)) c.push('x'); if (!inRange(i)) c.push('out');
    if (doc.start === i) c.push('mark-a'); if (doc.end === i) c.push('mark-b'); if (i === P.idx) c.push('cur');
    return `<span class="${c.join(' ')}" data-i="${i}">${esc(SN[i].t)}</span>`;
  };
  const h = [];
  B.forEach((b, bi) => {
    let inner = ''; for (let i = b.s0; i <= b.s1; i++) inner += sp(i) + ' ';
    h.push(b.kind === 'h' ? `<h2 data-b="${bi}">${inner}</h2>` : b.kind === 'code' ? `<div class="code" data-b="${bi}">${inner}</div>` : `<p data-b="${bi}">${inner}</p>`);
  });
  reader.innerHTML = h.join('');
  P.wordsEl = null; setCur(P.idx, true);
  renderInfo(); renderRangeBar();
}
const spanOf = i => reader.querySelector(`.s[data-i="${i}"]`);
function setCur(i, scroll) {
  const prev = spanOf(P.idx);
  if (prev) { prev.classList.remove('cur'); if (P.wordsEl === prev) { prev.textContent = SN[P.idx]?.t ?? ''; P.wordsEl = null; } }
  P.idx = clamp(i, 0, Math.max(0, SN.length - 1));
  const el = spanOf(P.idx);
  if (el) {
    el.classList.add('cur');
    if (S.highlight === 'word' && B[SN[P.idx].b].kind !== 'code') {
      el.innerHTML = SN[P.idx].t.split(/(\s+)/).map(w => /^\s+$/.test(w) ? w : `<span class="w">${esc(w)}</span>`).join('');
      P.wordsEl = el; P.words = [...el.querySelectorAll('.w')]; P.wordW = P.words.map(w => w.textContent.length + 1); P.wordTot = P.wordW.reduce((a, b) => a + b, 0); P.lastW = -1;
    }
    if ((scroll || S.autoscroll) && Date.now() - P.userScrollT > 4000) {
      const r = el.getBoundingClientRect(), mr = $('#main').getBoundingClientRect();
      if (scroll || r.top < mr.top + 70 || r.bottom > mr.bottom - 40) el.scrollIntoView({ block: 'center', behavior: scroll ? 'auto' : 'smooth' });
    }
  }
  if (doc && doc.pos !== P.idx) { doc.pos = P.idx; doc.updated = Date.now(); persistDoc(); }
  renderProg(); renderInfo();
  if (S.highlight === 'none' && el) el.classList.remove('cur');
}
function hlFrac(i, f) {
  if (i !== P.idx || !P.wordsEl || !P.words.length) return;
  let target = clamp(f, 0, 1) * P.wordTot, k = 0;
  while (k < P.words.length - 1 && target > P.wordW[k]) { target -= P.wordW[k]; k++; }
  if (k === P.lastW) return;
  if (P.lastW >= 0 && P.words[P.lastW]) P.words[P.lastW].classList.remove('on');
  P.words[k].classList.add('on'); P.lastW = k;
}
let pdT; const persistDoc = () => { clearTimeout(pdT); pdT = setTimeout(() => doc && DB.put(doc), 600); };

function remaining(from = P.idx) {
  let ch = 0; for (let i = Math.max(from, 0); i < SN.length; i++) if (playable(i)) ch += say(i).length;
  return ch / (S.stats[S.engine] * S.speed);
}
function totalPlayable() { let ch = 0, n = 0; for (let i = 0; i < SN.length; i++) if (playable(i)) { ch += say(i).length; n++; } return { ch, n }; }
function renderInfo() {
  if (!doc) return;
  const rem = remaining(); $('#timeLeft').textContent = `${fmtMin(rem)} left at ${S.speed.toFixed(2).replace(/0$/, '')}×`;
  $('#tbInfo').textContent = `${P.idx + 1} / ${SN.length}`;
}
function renderProg() { $('#progFill').style.width = (SN.length ? (P.idx / Math.max(1, SN.length - 1)) * 100 : 0) + '%'; }
function renderRangeBar() {
  const r = P.tmp || (doc && (doc.start != null || doc.end != null) ? [doc.start ?? 0, doc.end ?? SN.length - 1] : null);
  const el = $('#progRng');
  if (!r || !SN.length) { el.style.display = 'none'; return; }
  const n = Math.max(1, SN.length - 1); el.style.display = 'block'; el.style.left = r[0] / n * 100 + '%'; el.style.width = (r[1] - r[0]) / n * 100 + '%';
}

/* ---------------- UI bits ---------------- */
const status = t => { $('#status').textContent = t || ''; };
let toastT; function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on'), 2800); }
function uiPlay() { $('#playIco').innerHTML = P.playing ? '<path d="M7 5h4v14H7zM13 5h4v14h-4z"/>' : '<path d="M8 5v14l11-7z"/>'; try { navigator.mediaSession.playbackState = P.playing ? 'playing' : 'paused'; } catch {} }
function uiSpeed() { $('#speedChip').textContent = S.speed.toFixed(2).replace(/0$/, '') + '×'; renderInfo(); }
function uiSleep() {
  const c = $('#sleepChip');
  c.textContent = P.sleepAt ? `Sleep ${Math.max(1, Math.ceil((P.sleepAt - Date.now()) / 60000))}m` : P.sleepMode === 'para' ? 'Sleep ¶' : P.sleepMode === 'chapter' ? 'Sleep §' : 'Sleep';
}
function prettyPiper(v) { if (!v) return 'Piper'; const n = v.n.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()); return `${n} (${v.l.replace('_', '-')}, ${v.q})`; }
function voiceLabel() {
  if (S.engine === 'kokoro') {
    const m = S.kokoroVoice; const bl = S.blends.find(b => JSON.stringify(b.mix) === JSON.stringify(m.mix));
    if (bl) return bl.name; return m.mix.map(([id]) => KVmap[id]?.n || id).join(' + ');
  }
  if (S.engine === 'piper') { const v = PVmap[S.piperVoice.k]; const fav = S.piperFavs.find(f => f.k === S.piperVoice.k && f.sid === S.piperVoice.sid); return fav ? fav.name : prettyPiper(v).split(' (')[0] + (v && v.s > 1 ? ` #${S.piperVoice.sid}` : ''); }
  const v = typeof speechSynthesis !== 'undefined' && sysVoice(); return v ? v.name : 'System voice';
}
function uiVoice() { const eng = { kokoro: 'Kokoro', piper: 'Piper', system: 'System' }[S.engine]; $('#voiceChip').textContent = P.fb ? `Built-in voice · ${eng} downloading` : `${voiceLabel()} · ${eng}`; mediaMeta(); }
function applyLook() {
  const r = document.documentElement;
  if (S.theme === 'auto') r.removeAttribute('data-theme'); else r.dataset.theme = S.theme;
  r.style.setProperty('--fs', S.fontSize + 'px'); r.style.setProperty('--lh', S.lineH); r.style.setProperty('--mw', S.width + 'rem');
  r.style.setProperty('--rf', S.fontFam === 'serif' ? "'Literata',Georgia,serif" : S.fontFam === 'dys' ? "'OpenDyslexic','Comic Sans MS',sans-serif" : "'Inter',system-ui,sans-serif");
}

function errBox(msg) { modal(`<h3>Couldn't play</h3><p>${esc(msg)}</p><p class="note">${esc(engLabel())} · ${IS_SAFARI ? 'Safari' : 'Chromium/other'} · ${self.crossOriginIsolated ? 'multi-thread' : 'single-thread'}</p><div class="acts"><button class="btn ghost" id="eb1">Try Piper instead</button><button class="btn" id="eb0">OK</button></div>`, m => { m.querySelector('#eb0').onclick = closeModal; m.querySelector('#eb1').onclick = () => { closeModal(); setEngine('piper', { piperVoice: { k: 'en_US-lessac-medium', sid: 0 } }); toast('Switched to Piper · Lessac'); }; }); }
/* modal helpers */
function modal(html, bind) { const m = $('#modal'); $('#mbox').innerHTML = html; m.classList.add('on'); bind && bind($('#mbox')); }
const closeModal = () => $('#modal').classList.remove('on');
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal' && !$('#modal').dataset.lock) closeModal(); });
function ask(title, msg, okLabel = 'OK') { return new Promise(res => modal(`<h3>${esc(title)}</h3><p>${esc(msg)}</p><div class="acts"><button class="btn ghost" data-a="0">Cancel</button><button class="btn" data-a="1">${esc(okLabel)}</button></div>`, b => b.querySelectorAll('[data-a]').forEach(x => x.onclick = () => { closeModal(); res(x.dataset.a === '1'); }))); }
function promptText(title, val = '', ph = '') { return new Promise(res => modal(`<h3>${esc(title)}</h3><input type="text" id="pt" style="width:100%" value="${esc(val)}" placeholder="${esc(ph)}"><div class="acts"><button class="btn ghost" data-a="0">Cancel</button><button class="btn" data-a="1">OK</button></div>`, b => { const i = b.querySelector('#pt'); i.focus(); i.select(); const done = ok => { closeModal(); res(ok ? i.value.trim() : null); }; i.onkeydown = e => e.key === 'Enter' && done(true); b.querySelectorAll('[data-a]').forEach(x => x.onclick = () => done(x.dataset.a === '1')); })); }

/* ---------------- sheets ---------------- */
let panel = null;
function openPanel(name) {
  if (panel === name) return closePanel();
  panel = name; $('#sheet').classList.add('on'); $('#scrim').classList.add('on');
  document.querySelectorAll('[data-panel]').forEach(b => b.classList.toggle('on', b.dataset.panel === name));
  renderPanel();
}
function closePanel() { panel = null; $('#sheet').classList.remove('on'); $('#scrim').classList.remove('on'); document.querySelectorAll('[data-panel]').forEach(b => b.classList.remove('on')); stopPreview(); }
function renderPanel() {
  const T = { library: 'Library', voices: 'Voices', rules: 'What gets read', settings: 'Settings' };
  $('#sheetTitle').textContent = T[panel];
  const body = $('#sheetBody'); const st = body.scrollTop;
  ({ library: libPanel, voices: voicePanel, rules: rulesPanel, settings: setPanel })[panel](body);
  body.scrollTop = st;
}
const ICON = {
  play: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><path d="M7 7h10v10H7z"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/></svg>',
  del: '<svg viewBox="0 0 24 24"><path d="M6 7h12l-1 13H7zM9 4h6l1 2H8z"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" stroke="currentColor" stroke-width="1.6" fill="none"/></svg>',
  dice: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="9" cy="9" r="1.4"/><circle cx="15" cy="15" r="1.4"/><circle cx="15" cy="9" r="1.4"/><circle cx="9" cy="15" r="1.4"/></svg>',
};

/* library */
async function libPanel(b) {
  const docs = (await DB.all()).sort((a, c) => (c.updated || 0) - (a.updated || 0));
  b.innerHTML = `<div class="menu"><button class="btn sm" id="lNew">Paste text</button><button class="btn sm ghost" id="lImp">Import file</button><button class="btn sm ghost" id="lUrl">From link</button></div>
  <p class="note">PDF, EPUB, Word (.docx), HTML, Markdown, TXT, SRT/VTT. Everything is stored on this device only.</p>
  <div class="sec">${docs.length} document${docs.length === 1 ? '' : 's'}</div>
  ${docs.map(d => { const w = d.words || 0, pct = d.count ? Math.round((d.pos || 0) / Math.max(1, d.count - 1) * 100) : 0; return `<div class="doc ${doc && d.id === doc.id ? 'sel' : ''}"><div class="nm" data-o="${esc(d.id)}"><b>${esc(d.title)}</b><small>${w.toLocaleString()} words · ~${fmtMin(w / 160 * 60)} · ${pct}%</small><div class="bar2"><i style="width:${pct}%"></i></div></div><button class="v ic" style="border:0" data-r="${esc(d.id)}" title="Rename">${ICON.edit}</button><button class="v ic" style="border:0" data-d="${esc(d.id)}" title="Delete">${ICON.del}</button></div>`; }).join('') || '<p class="note">Nothing yet.</p>'}`;
  b.querySelector('#lNew').onclick = pasteModal; b.querySelector('#lImp').onclick = () => $('#fileIn').click(); b.querySelector('#lUrl').onclick = urlModal;
  b.querySelectorAll('[data-o]').forEach(x => x.onclick = async () => { await openDoc(x.dataset.o); if (innerWidth < 760) closePanel(); else renderPanel(); });
  b.querySelectorAll('[data-r]').forEach(x => x.onclick = async () => { const d = await DB.get(x.dataset.r); const t = await promptText('Rename', d.title); if (t) { d.title = t; await DB.put(d); if (doc && doc.id === d.id) { doc.title = t; $('#docTitle').textContent = t; } renderPanel(); } });
  b.querySelectorAll('[data-d]').forEach(x => x.onclick = async () => { const d = await DB.get(x.dataset.d); if (!(await ask('Delete document?', `"${d.title}" will be removed from this device.`, 'Delete'))) return; await DB.del(d.id); if (doc && doc.id === d.id) closeDoc(); renderPanel(); });
}

/* voices */
let vTab = null, kFilt = { acc: '', sex: '' }, pFilt = { lang: 'en', q: '', s: '' }, pCached = new Set(), sysFilt = 'en';
let prevAudio = new Audio();
function stopPreview() { try { prevAudio.pause(); } catch {} try { if (!P.playing) speechSynthesis.cancel(); } catch {} document.querySelectorAll('[data-pv].on').forEach(x => { x.classList.remove('on'); x.innerHTML = ICON.play; }); }
async function preview(btn, engine, voice, text) {
  if (btn.classList.contains('on')) return stopPreview();
  stopPreview(); if (P.playing) pause();
  btn.classList.add('on'); btn.innerHTML = ICON.stop;
  try {
    if (engine === 'system') {
      const u = new SpeechSynthesisUtterance(text); u.voice = voice; u.lang = voice.lang; u.rate = S.speed; u.pitch = S.pitch;
      u.onend = u.onerror = () => { btn.classList.remove('on'); btn.innerHTML = ICON.play; };
      speechSynthesis.cancel(); speechSynthesis.speak(u); return;
    }
    if (engine === 'piper' && !pCached.has(voice.k) && !E.piper.has(voice.k)) {
      prevAudio.src = 'https://huggingface.co/rhasspy/piper-voices/resolve/main/' + voice.p.replace(/[^/]+$/, '') + 'samples/speaker_' + (voice.sid || 0) + '.mp3';
      prevAudio.playbackRate = 1; prevAudio.onended = prevAudio.onerror = () => { btn.classList.remove('on'); btn.innerHTML = ICON.play; };
      status('Official sample: nothing downloaded'); setTimeout(() => status(''), 2500);
      await prevAudio.play(); return;
    }
    cancelGen();
    await ensureEngine(engine, engine === 'piper' ? voice : undefined);
    genStatus(true, 'Generating preview');
    const { pcs, sr } = await synth(text, { engine, voice, speed: 1 }).finally(() => genStatus(false));
    if (!btn.classList.contains('on')) return;
    const all = new Float32Array(pcs.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of pcs) { all.set(p, o); o += p.length; }
    prevAudio.src = URL.createObjectURL(new Blob([wav(all, sr)], { type: 'audio/wav' })); prevAudio.playbackRate = S.speed; prevAudio.preservesPitch = true;
    prevAudio.onended = () => { btn.classList.remove('on'); btn.innerHTML = ICON.play; };
    await prevAudio.play();
    if (engine === 'piper') { pCached.add(voice.k); }
  } catch (e) { genStatus(false); btn.classList.remove('on'); btn.innerHTML = ICON.play; if (e.message !== 'cancelled') errBox(e.message); }
}
function setEngine(e, patch) { Object.assign(S, patch || {}); S.engine = e; save(); dropClips(); SAY = []; uiVoice(); renderInfo(); restartIfPlaying(); }

function voicePanel(b) {
  vTab = vTab || (S.engine === 'system' ? 'system' : S.engine);
  const tabs = [['modes', 'Modes'], ['kokoro', 'Kokoro'], ['piper', 'Piper'], ['system', 'System']];
  b.innerHTML = `<div class="tabs">${tabs.map(([k, n]) => `<button data-t="${k}" class="${vTab === k ? 'on' : ''}">${n}${S.engine === k ? ' •' : ''}</button>`).join('')}</div><div id="vt"></div>`;
  b.querySelectorAll('[data-t]').forEach(x => x.onclick = () => { vTab = x.dataset.t; stopPreview(); renderPanel(); });
  const t = b.querySelector('#vt');
  ({ modes: modesTab, kokoro: kokoroTab, piper: piperTab, system: sysTab })[vTab](t);
}
function modesTab(t) {
  t.innerHTML = `<p class="note">One-tap reading setups: each sets a voice, pacing and what gets skipped. You can tweak anything afterwards.</p><div class="vlist">${MODES.map((m, i) => `<div class="v"><div class="nm" data-m="${i}"><b>${esc(m.n)}</b><small>${esc(m.d)}</small></div><button class="btn sm ghost" data-m="${i}">Use</button></div>`).join('')}</div>`;
  t.querySelectorAll('[data-m]').forEach(x => x.onclick = () => {
    const m = MODES[+x.dataset.m];
    const set = structuredClone(m.set); const eng = set.engine || S.engine; delete set.engine;
    if (m.rules) Object.assign(S.rules, m.rules);
    setEngine(eng, set); uiSpeed(); if (m.sleep) setSleep(m.sleep);
    if (doc) renderDoc(); toast(`${m.n} mode on`); renderPanel();
  });
}
function kokoroTab(t) {
  const info = E.kokoroInfo;
  const sel = JSON.stringify(S.kokoroVoice.mix);
  const list = KV.filter(v => (!kFilt.acc || v.acc === kFilt.acc) && (!kFilt.sex || v.sex === kFilt.sex));
  const isSel = mix => S.engine === 'kokoro' && JSON.stringify(mix) === sel;
  const row = (v) => `<div class="v ${isSel([[v.id, 1]]) ? 'sel' : ''}"><button class="ic" data-pv="${v.id}" title="Preview">${ICON.play}</button><div class="nm" data-k="${v.id}"><b>${v.n}</b> <span class="tag ${v.g[0] === 'A' || v.g[0] === 'B' ? 'g' : ''}">${v.g}</span><small>${v.acc === 'UK' ? 'British' : 'American'} · ${v.sex === 'F' ? 'female' : 'male'}</small></div><button class="ic star ${S.favs.includes(v.id) ? 'on' : ''}" data-f="${v.id}" title="Favorite">${ICON.star}</button></div>`;
  const favs = KV.filter(v => S.favs.includes(v.id));
  t.innerHTML = `<p class="note">Kokoro-82M runs on your device (${info ? `ready on ${info.device === 'webgpu' ? 'GPU' : 'CPU'}, ${info.dtype}` : E.kokoro === 'loading' ? 'loading…' : 'downloads once, the first time you press play'}). Grades are the model authors' quality ratings, so start with the green ones. Kokoro has no official samples, so previews need the one model download. After that, all 28 voices and any blends cost almost nothing extra (about 0.5 MB each).</p>
  <div class="row"><span class="lb">Model quality<small>Bigger = slightly cleaner audio, slower on phones</small></span><select id="kq">${Object.entries(KQ).map(([k, n]) => `<option value="${k}" ${S.kokoroQuality === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
  <div class="row"><span class="lb">Run on</span><select id="kd">${[['auto', IS_SAFARI ? 'Auto (CPU on Safari)' : 'Auto'], ['webgpu', 'GPU (WebGPU)'], ['wasm', 'CPU']].map(([k, n]) => `<option value="${k}" ${S.kokoroDevice === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
  ${S.blends.length ? `<div class="sec">Your blends</div><div class="vlist">${S.blends.map((bl, i) => `<div class="v ${isSel(bl.mix) ? 'sel' : ''}"><button class="ic" data-pb="${i}" data-pv="b${i}" title="Preview">${ICON.play}</button><div class="nm" data-b="${i}"><b>${esc(bl.name)}</b><small>${bl.mix.map(([id, w]) => `${KVmap[id]?.n} ${Math.round(w * 100)}%`).join(' · ')}</small></div><button class="ic" data-bd="${i}" title="Delete">${ICON.del}</button></div>`).join('')}</div>` : ''}
  ${favs.length ? `<div class="sec">Favorites</div><div class="vlist">${favs.map(row).join('')}</div>` : ''}
  <div class="sec">All 28 voices</div>
  <div class="filters"><select id="fa"><option value="">All accents</option><option value="US" ${kFilt.acc === 'US' ? 'selected' : ''}>American</option><option value="UK" ${kFilt.acc === 'UK' ? 'selected' : ''}>British</option></select><select id="fs"><option value="">All</option><option value="F" ${kFilt.sex === 'F' ? 'selected' : ''}>Female</option><option value="M" ${kFilt.sex === 'M' ? 'selected' : ''}>Male</option></select></div>
  <div class="vlist">${list.map(row).join('')}</div>
  <div class="lab"><b>Voice lab</b><p class="note">Blend up to three voices into a new one. The mix happens inside the model's voice space, so you get a single new speaker rather than two people talking over each other.</p>
   ${[0, 1, 2].map(i => { const m = (labMix[i] || ['', 0]); return `<div class="mixrow"><select data-lv="${i}"><option value="">${i ? '(none)' : 'Pick a voice'}</option>${KV.map(v => `<option value="${v.id}" ${m[0] === v.id ? 'selected' : ''}>${v.n} (${v.acc} ${v.sex})</option>`).join('')}</select><input type="range" min="5" max="100" step="5" value="${Math.round((m[1] || .5) * 100)}" data-lw="${i}"><output>${Math.round((m[1] || .5) * 100)}</output></div>`; }).join('')}
   <div class="menu" style="margin-top:8px"><button class="btn sm ghost" id="labPv" data-pv="lab">Preview blend</button><button class="btn sm" id="labUse">Use</button><button class="btn sm ghost" id="labSave">Save as…</button></div></div>`;
  const sample = id => `Hi, I'm ${KVmap[id]?.n || 'a blend'}. Here's how I sound reading a page aloud, at a natural, even pace.`;
  t.querySelector('#kq').onchange = e => { S.kokoroQuality = e.target.value; save(); pause(); makeWorker(); dropClips(); toast('Model will reload on next play'); renderPanel(); };
  t.querySelector('#kd').onchange = e => { S.kokoroDevice = e.target.value; save(); pause(); makeWorker(); dropClips(); toast('Model will reload on next play'); renderPanel(); };
  t.querySelector('#fa').onchange = e => { kFilt.acc = e.target.value; renderPanel(); };
  t.querySelector('#fs').onchange = e => { kFilt.sex = e.target.value; renderPanel(); };
  t.querySelectorAll('[data-k]').forEach(x => x.onclick = () => { setEngine('kokoro', { kokoroVoice: { mix: [[x.dataset.k, 1]] } }); renderPanel(); });
  t.querySelectorAll('[data-pv]').forEach(x => {
    const id = x.dataset.pv; if (id === 'lab') return;
    if (id[0] === 'b' && x.dataset.pb != null) { const bl = S.blends[+x.dataset.pb]; x.onclick = () => preview(x, 'kokoro', { mix: bl.mix }, `This is ${bl.name}, a custom blended voice.`); }
    else x.onclick = () => preview(x, 'kokoro', { mix: [[id, 1]] }, sample(id));
  });
  t.querySelectorAll('[data-f]').forEach(x => x.onclick = () => { const id = x.dataset.f; S.favs = S.favs.includes(id) ? S.favs.filter(f => f !== id) : [...S.favs, id]; save(); renderPanel(); });
  t.querySelectorAll('[data-b]').forEach(x => x.onclick = () => { setEngine('kokoro', { kokoroVoice: { mix: S.blends[+x.dataset.b].mix } }); renderPanel(); });
  t.querySelectorAll('[data-bd]').forEach(x => x.onclick = async () => { if (await ask('Delete blend?', S.blends[+x.dataset.bd].name, 'Delete')) { S.blends.splice(+x.dataset.bd, 1); save(); renderPanel(); } });
  t.querySelectorAll('[data-lv]').forEach(x => x.onchange = () => { const i = +x.dataset.lv; labMix[i] = x.value ? [x.value, (labMix[i] && labMix[i][1]) || .5] : null; });
  t.querySelectorAll('[data-lw]').forEach(x => x.oninput = () => { const i = +x.dataset.lw; x.nextElementSibling.textContent = x.value; if (labMix[i]) labMix[i][1] = x.value / 100; });
  const mix = () => { const m = labMix.filter(Boolean).filter(x => x[0]); const tot = m.reduce((a, x) => a + x[1], 0) || 1; return m.map(([id, w]) => [id, Math.round(w / tot * 100) / 100]); };
  t.querySelector('#labPv').onclick = e => { const m = mix(); if (!m.length) return toast('Pick at least one voice'); preview(e.currentTarget, 'kokoro', { mix: m }, 'This is my new blended voice. Does it sound like someone you would listen to for an hour?'); };
  t.querySelector('#labUse').onclick = () => { const m = mix(); if (!m.length) return toast('Pick at least one voice'); setEngine('kokoro', { kokoroVoice: { mix: m } }); renderPanel(); };
  t.querySelector('#labSave').onclick = async () => { const m = mix(); if (m.length < 1) return toast('Pick at least one voice'); const name = await promptText('Name this voice', '', 'e.g. Late-night narrator'); if (!name) return; S.blends.push({ name, mix: m }); setEngine('kokoro', { kokoroVoice: { mix: m } }); renderPanel(); };
}
let labMix = [['af_heart', .5], ['bm_fable', .5], null];

async function refreshCached() { try { const c = await caches.open('vdrab-piper'); const keys = await c.keys(); pCached = new Set(PV.filter(v => keys.some(k => k.url.endsWith(v.p))).map(v => v.k)); } catch {} }
function piperTab(t) {
  const langs = [...new Map(PV.map(v => [v.l.split('_')[0], v.ln])).entries()].sort((a, c) => a[1].localeCompare(c[1]));
  const cur = PVmap[S.piperVoice.k];
  let list = PV.filter(v => (!pFilt.lang || v.l.startsWith(pFilt.lang + '_')) && (!pFilt.q || v.q === pFilt.q) && (!pFilt.s || (v.k + v.c).toLowerCase().includes(pFilt.s.toLowerCase())));
  list.sort((a, c) => (PIPER_PICKS.indexOf(c.k) > -1) - (PIPER_PICKS.indexOf(a.k) > -1) || a.k.localeCompare(c.k));
  const totalSpk = PV.reduce((a, v) => a + v.s, 0);
  const row = v => `<div class="v ${S.engine === 'piper' && S.piperVoice.k === v.k ? 'sel' : ''}"><button class="ic" data-pv="${v.k}" title="Preview">${ICON.play}</button><div class="nm" data-p="${v.k}"><b>${esc(prettyPiper(v).split(' (')[0])}</b> <span class="tag">${v.q}</span>${PIPER_PICKS.includes(v.k) ? '<span class="tag g">pick</span>' : ''}${v.s > 1 ? `<span class="tag">${v.s} speakers</span>` : ''}<small>${esc(v.ln)} (${esc(v.c)}) · ${pCached.has(v.k) ? 'on this device' : MB(v.b) + ' to download'}</small></div>${pCached.has(v.k) ? `<button class="ic" data-pdel="${v.k}" title="Remove download">${ICON.del}</button>` : ''}</div>`;
  t.innerHTML = `<p class="note">${PV.length} Piper models in ${langs.length} languages, ${totalSpk.toLocaleString()} speakers in total. Several models hold whole speaker banks (LibriTTS-R has 904, VCTK has 109). Previews play official samples instantly, so nothing downloads until you pick a voice and press play. Each model then stays on this device and works offline.</p>
  ${cur && S.engine === 'piper' && cur.s > 1 ? `<div class="lab"><b>Speaker bank · ${esc(prettyPiper(cur))}</b><p class="note">Speaker ${S.piperVoice.sid} of ${cur.s - 1}. Browse for a voice you like, then save it.</p>
   <div class="row"><button class="btn sm ghost" id="spPrev">‹</button><input type="range" id="spR" min="0" max="${cur.s - 1}" value="${S.piperVoice.sid}"><input type="number" id="spN" min="0" max="${cur.s - 1}" value="${S.piperVoice.sid}" style="width:84px"><button class="btn sm ghost" id="spNext">›</button></div>
   <div class="menu"><button class="v ic" id="spRand" title="Random speaker" style="border:1px solid var(--line)">${ICON.dice}</button><button class="btn sm ghost" id="spPv" data-pv="sp">Preview</button><button class="btn sm" id="spSave">Save speaker…</button></div></div>` : ''}
  ${S.piperFavs.length ? `<div class="sec">Saved speakers</div><div class="vlist">${S.piperFavs.map((f, i) => `<div class="v ${S.engine === 'piper' && S.piperVoice.k === f.k && S.piperVoice.sid === f.sid ? 'sel' : ''}"><button class="ic" data-pfv="${i}" data-pv="f${i}">${ICON.play}</button><div class="nm" data-pf="${i}"><b>${esc(f.name)}</b><small>${esc(prettyPiper(PVmap[f.k]))} · #${f.sid}</small></div><button class="ic" data-pfd="${i}">${ICON.del}</button></div>`).join('')}</div>` : ''}
  <div class="sec">Expressiveness</div>
  <div class="row"><span class="lb">Variation<small>Higher = more lively, lower = flatter</small></span><input type="range" id="pn" min="0" max="1" step="0.01" value="${S.piperNoise}"><output>${S.piperNoise.toFixed(2)}</output></div>
  <div class="row"><span class="lb">Rhythm variation</span><input type="range" id="pw" min="0" max="1.5" step="0.01" value="${S.piperNoiseW}"><output>${S.piperNoiseW.toFixed(2)}</output></div>
  <div class="sec">Models</div>
  <div class="filters"><select id="pl"><option value="">All languages</option>${langs.map(([c, n]) => `<option value="${c}" ${pFilt.lang === c ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select><select id="pq"><option value="">Any quality</option>${['x_low', 'low', 'medium', 'high'].map(q => `<option ${pFilt.q === q ? 'selected' : ''}>${q}</option>`).join('')}</select><input type="search" id="ps" placeholder="Search" value="${esc(pFilt.s)}"></div>
  <div class="vlist">${list.map(row).join('') || '<p class="note">No matches.</p>'}</div>`;
  const sample = 'Hello there. This is a quick sample of how this voice reads a page aloud.';
  t.querySelector('#pl').onchange = e => { pFilt.lang = e.target.value; renderPanel(); };
  t.querySelector('#pq').onchange = e => { pFilt.q = e.target.value; renderPanel(); };
  const ps = t.querySelector('#ps'); ps.oninput = () => { pFilt.s = ps.value; clearTimeout(ps.t); ps.t = setTimeout(() => { renderPanel(); const n = $('#ps'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 300); };
  t.querySelector('#pn').oninput = e => { S.piperNoise = +e.target.value; e.target.nextElementSibling.textContent = S.piperNoise.toFixed(2); save(); };
  t.querySelector('#pn').onchange = () => { dropClips(); restartIfPlaying(); };
  t.querySelector('#pw').oninput = e => { S.piperNoiseW = +e.target.value; e.target.nextElementSibling.textContent = S.piperNoiseW.toFixed(2); save(); };
  t.querySelector('#pw').onchange = () => { dropClips(); restartIfPlaying(); };
  t.querySelectorAll('[data-p]').forEach(x => x.onclick = () => { setEngine('piper', { piperVoice: { k: x.dataset.p, sid: 0 } }); renderPanel(); });
  t.querySelectorAll('[data-pv]').forEach(x => { const k = x.dataset.pv; if (PVmap[k]) x.onclick = () => preview(x, 'piper', { ...PVmap[k], sid: 0 }, sample); });
  t.querySelectorAll('[data-pdel]').forEach(x => x.onclick = async () => { const v = PVmap[x.dataset.pdel]; if (!(await ask('Remove voice?', `${prettyPiper(v)} frees ${MB(v.b)}. It downloads again if you use it.`, 'Remove'))) return; try { const c = await caches.open('vdrab-piper'); const base = 'https://huggingface.co/diffusionstudio/piper-voices/resolve/main/' + v.p; await c.delete(base); await c.delete(base + '.json'); } catch {} pCached.delete(v.k); E.piper.delete(v.k); renderPanel(); });
  t.querySelectorAll('[data-pf]').forEach(x => x.onclick = () => { const f = S.piperFavs[+x.dataset.pf]; setEngine('piper', { piperVoice: { k: f.k, sid: f.sid } }); renderPanel(); });
  t.querySelectorAll('[data-pfv]').forEach(x => x.onclick = () => { const f = S.piperFavs[+x.dataset.pfv]; preview(x, 'piper', { ...PVmap[f.k], sid: f.sid }, `I'm ${f.name}. ${sample}`); });
  t.querySelectorAll('[data-pfd]').forEach(x => x.onclick = () => { S.piperFavs.splice(+x.dataset.pfd, 1); save(); renderPanel(); });
  if (t.querySelector('#spR')) {
    const setSid = n => { n = clamp(Math.round(n) || 0, 0, cur.s - 1); S.piperVoice = { k: cur.k, sid: n }; save(); dropClips(); uiVoice(); t.querySelector('#spR').value = n; t.querySelector('#spN').value = n; t.querySelector('.lab .note').textContent = `Speaker ${n} of ${cur.s - 1}. Browse for a voice you like, then save it.`; };
    t.querySelector('#spR').oninput = e => setSid(+e.target.value);
    t.querySelector('#spN').onchange = e => setSid(+e.target.value);
    t.querySelector('#spPrev').onclick = () => setSid(S.piperVoice.sid - 1);
    t.querySelector('#spNext').onclick = () => setSid(S.piperVoice.sid + 1);
    t.querySelector('#spRand').onclick = () => { setSid(Math.floor(Math.random() * cur.s)); t.querySelector('#spPv').click(); };
    t.querySelector('#spPv').onclick = e => preview(e.currentTarget, 'piper', { ...cur, sid: S.piperVoice.sid }, `I am speaker ${S.piperVoice.sid}. ${sample}`);
    t.querySelector('#spSave').onclick = async () => { const name = await promptText('Name this speaker', '', 'e.g. Calm Scottish reader'); if (!name) return; S.piperFavs.push({ name, k: cur.k, sid: S.piperVoice.sid }); save(); uiVoice(); renderPanel(); };
  }
}
function sysTab(t) {
  const all = ('speechSynthesis' in window) ? speechSynthesis.getVoices() : [];
  const langs = [...new Set(all.map(v => v.lang.split(/[-_]/)[0]))].sort();
  const list = all.filter(v => !sysFilt || v.lang.toLowerCase().startsWith(sysFilt)).sort((a, c) => (c.localService - a.localService) || a.name.localeCompare(c.name));
  const cur = sysVoice();
  t.innerHTML = `<p class="note">Voices built into this device and browser. They're instant and need no download, but they're less natural than Kokoro, and browsers can't record them, so no export. On Mac and iPhone you can add Premium/Enhanced voices under Settings › Accessibility › Spoken Content › Voices (Siri voices aren't available to web apps).</p>
  <div class="row"><span class="lb">Pitch</span><input type="range" id="sp" min="0.5" max="2" step="0.05" value="${S.pitch}"><output>${S.pitch.toFixed(2)}</output></div>
  <div class="filters"><select id="sl"><option value="">All languages (${all.length})</option>${langs.map(l => `<option ${sysFilt === l ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
  <div class="vlist">${list.map((v, i) => `<div class="v ${S.engine === 'system' && cur && v.voiceURI === cur.voiceURI ? 'sel' : ''}"><button class="ic" data-pv="s${i}">${ICON.play}</button><div class="nm" data-s="${i}"><b>${esc(v.name)}</b><small>${esc(v.lang)}${v.localService ? ' · on-device' : ' · online'}${/premium|enhanced|natural|neural/i.test(v.name) ? ' · high quality' : ''}</small></div></div>`).join('') || '<p class="note">No voices reported yet. Try again in a second.</p>'}</div>`;
  t.querySelector('#sp').oninput = e => { S.pitch = +e.target.value; e.target.nextElementSibling.textContent = S.pitch.toFixed(2); save(); };
  t.querySelector('#sl').onchange = e => { sysFilt = e.target.value; renderPanel(); };
  t.querySelectorAll('[data-s]').forEach(x => x.onclick = () => { setEngine('system', { systemVoice: list[+x.dataset.s].voiceURI }); renderPanel(); });
  t.querySelectorAll('[data-pv]').forEach(x => x.onclick = () => preview(x, 'system', list[+x.dataset.pv.slice(1)], `Hello, I'm ${list[+x.dataset.pv.slice(1)].name}.`));
}

/* reading rules */
function rulesPanel(b) {
  const R = S.rules;
  const sw = (k, n, d) => `<div class="row"><label for="r_${k}">${n}${d ? `<small>${d}</small>` : ''}</label><input type="checkbox" class="sw" id="r_${k}" data-r="${k}" ${R[k] ? 'checked' : ''}></div>`;
  let stats = '';
  if (doc) { let rs = 0, us = (doc.skips || []).length; for (let i = 0; i < SN.length; i++) if (!say(i)) rs++; const { ch } = totalPlayable(); stats = `<p class="note">This document: ${SN.length.toLocaleString()} sentences · ${rs} skipped by rules · ${us} skipped by you · ${fmtMin(ch / (S.stats[S.engine] * S.speed))} at ${S.speed}×</p>`; }
  b.innerHTML = `${stats}
  <div class="sec">Skip</div>
  <div class="row"><span class="lb">Links (URLs)</span><select id="r_urls">${[['skip', 'Skip'], ['link', 'Say “link”'], ['read', 'Read them']].map(([k, n]) => `<option value="${k}" ${R.urls === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
  ${sw('emails', 'Email addresses')}${sw('citations', 'Citation markers', '[12], [3–5], footnote numbers, [citation needed]')}${sw('brackets', 'Anything in [square brackets]')}${sw('parens', 'Anything in (parentheses)', 'Good for skimming asides')}${sw('emoji', 'Emoji')}${sw('code', 'Code blocks')}${sw('pagenums', 'Page numbers', 'Lines that are just “12” or “Page 3 of 40”')}
  <div class="row"><span class="lb">Headings</span><select id="r_headings">${[['read', 'Read, with a pause'], ['skip', 'Skip']].map(([k, n]) => `<option value="${k}" ${R.headings === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
  <div class="row"><span class="lb">Skip fragments shorter than<small>letters; catches stray symbols</small></span><input type="number" id="r_min" min="1" max="20" value="${R.minLetters}" style="width:80px"></div>
  <div class="sec">Say it better</div>
  ${sw('abbrev', 'Expand abbreviations', 'e.g. → for example, i.e. → that is, vs → versus')}${sw('symbols', 'Speak symbols', '& → and, % → percent, → → to')}
  <div class="sec">Pronunciation & replacements</div>
  <p class="note">Change how words are spoken, or leave “Say as” empty to drop a word. Turn on regex for patterns.</p>
  <div id="dict">${S.dict.map((d, i) => `<div class="dict"><input type="text" data-df="${i}" value="${esc(d.f)}" placeholder="Find"><input type="text" data-dr="${i}" value="${esc(d.r)}" placeholder="Say as"><span style="display:flex;gap:4px;align-items:center"><label title="Regex" style="font-size:12px"><input type="checkbox" data-dx="${i}" ${d.re ? 'checked' : ''}> re</label><button class="v ic" style="border:0" data-dd="${i}">${ICON.del}</button></span></div>`).join('')}</div>
  <div class="menu" style="margin-top:6px"><button class="btn sm ghost" id="dAdd">Add rule</button><button class="btn sm ghost" id="dTest">Test a phrase</button></div>
  <div class="sec">Range & skipping by hand</div>
  <p class="note">In the reader, tap <b>Edit range</b>, then tap any sentence to skip it or set where reading starts and stops. Skipped sentences are crossed out; text outside the range is faded.</p>
  <div class="menu"><button class="btn sm ghost" id="clrSkips" ${doc && (doc.skips || []).length ? '' : 'disabled'}>Clear my skips</button><button class="btn sm ghost" id="clrRange" ${doc && (doc.start != null || doc.end != null) ? '' : 'disabled'}>Clear range</button></div>`;
  const changed = () => { save(); SAY = []; dropClips(); if (doc) renderDoc(); };
  b.querySelectorAll('[data-r]').forEach(x => x.onchange = () => { R[x.dataset.r] = x.checked; changed(); renderPanel(); });
  b.querySelector('#r_urls').onchange = e => { R.urls = e.target.value; changed(); };
  b.querySelector('#r_headings').onchange = e => { R.headings = e.target.value; changed(); };
  b.querySelector('#r_min').onchange = e => { R.minLetters = clamp(+e.target.value || 1, 1, 20); changed(); };
  b.querySelectorAll('[data-df]').forEach(x => x.onchange = () => { S.dict[+x.dataset.df].f = x.value; changed(); });
  b.querySelectorAll('[data-dr]').forEach(x => x.onchange = () => { S.dict[+x.dataset.dr].r = x.value; changed(); });
  b.querySelectorAll('[data-dx]').forEach(x => x.onchange = () => { S.dict[+x.dataset.dx].re = x.checked; changed(); });
  b.querySelectorAll('[data-dd]').forEach(x => x.onclick = () => { S.dict.splice(+x.dataset.dd, 1); changed(); renderPanel(); });
  b.querySelector('#dAdd').onclick = () => { S.dict.push({ f: '', r: '', re: false }); save(); renderPanel(); const ins = b.querySelectorAll('[data-df]'); ins[ins.length - 1]?.focus(); };
  b.querySelector('#dTest').onclick = async () => {
    const t = await promptText('Test a phrase', 'Read the README, e.g. at https://example.com [12] 😀'); if (!t) return;
    const bk = [B, SN, SAY]; B = [{ kind: 'p', s0: 0, s1: 0 }]; SN = [{ t, b: 0 }]; SAY = []; const out = say(0); [B, SN, SAY] = bk;
    modal(`<h3>Spoken as</h3><p>${esc(out) || '<i>(skipped entirely)</i>'}</p><div class="acts"><button class="btn" id="ok">OK</button></div>`, m => m.querySelector('#ok').onclick = closeModal);
  };
  b.querySelector('#clrSkips').onclick = () => { doc.skips = []; persistDoc(); dropClips(); renderDoc(); renderPanel(); };
  b.querySelector('#clrRange').onclick = () => { doc.start = doc.end = null; persistDoc(); renderDoc(); renderPanel(); };
}

/* settings */
async function setPanel(b) {
  const rng = (id, n, min, max, st, v, fmt, d) => `<div class="row"><span class="lb">${n}${d ? `<small>${d}</small>` : ''}</span><input type="range" id="${id}" min="${min}" max="${max}" step="${st}" value="${v}"><output>${fmt(v)}</output></div>`;
  const sel = (id, n, opts, v, d) => `<div class="row"><span class="lb">${n}${d ? `<small>${d}</small>` : ''}</span><select id="${id}">${opts.map(([k, l]) => `<option value="${k}" ${String(v) === String(k) ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`;
  const sw = (id, n, v, d) => `<div class="row"><label for="${id}">${n}${d ? `<small>${d}</small>` : ''}</label><input type="checkbox" class="sw" id="${id}" ${v ? 'checked' : ''}></div>`;
  b.innerHTML = `<div class="sec">Playback</div>
  ${sel('st_sm', 'Speed method', [['instant', 'Instant (time-stretch)'], ['natural', 'Natural (re-synthesize)']], S.speedMode, 'Natural sounds cleaner at extreme speeds; Instant reacts immediately')}
  ${rng('st_vol', 'Volume', 0, 1, .05, S.volume, v => Math.round(v * 100) + '%')}
  ${rng('st_ps', 'Pause between sentences', 0, 1500, 10, S.pauseSentence, v => v + ' ms')}
  ${rng('st_pp', 'Pause between paragraphs', 0, 3000, 10, S.pausePara, v => v + ' ms')}
  ${rng('st_la', 'Generate ahead', 1, 12, 1, S.lookahead, v => v, 'Sentences prepared in advance. Higher = smoother with the screen locked')}
  ${sel('st_hl', 'Highlight', [['word', 'Word + sentence'], ['sentence', 'Sentence'], ['none', 'Off']], S.highlight)}
  ${sw('st_as', 'Follow along (auto-scroll)', S.autoscroll)}
  ${sw('st_wk', 'Keep screen on while playing', S.wake)}
  <div class="sec">Appearance</div>
  ${sel('st_th', 'Theme', [['auto', 'Match device'], ['light', 'Light'], ['dark', 'Dark'], ['sepia', 'Sepia']], S.theme)}
  ${sel('st_ff', 'Reading font', [['serif', 'Literata (serif)'], ['sans', 'Inter (sans)'], ['dys', 'Dyslexia-friendly']], S.fontFam)}
  ${rng('st_fs', 'Text size', 14, 34, 1, S.fontSize, v => v + 'px')}
  ${rng('st_lh', 'Line spacing', 1.2, 2.2, .05, S.lineH, v => (+v).toFixed(2))}
  ${rng('st_w', 'Column width', 28, 70, 1, S.width, v => v + 'rem')}
  <div class="sec">Storage on this device</div><div id="stor"><p class="note">Checking…</p></div>
  <div class="sec">Install</div>
  <p class="note">iPhone: Share › Add to Home Screen. Mac: Chrome menu › Cast, save and share › Install page as app, or Safari › File › Add to Dock. Installed, it opens full-screen, works offline, and shows lock-screen controls.</p>
  <div class="sec">About</div>
  <p class="note">Build v5 · ${esc(engLabel())}. vapidity._.drab runs Kokoro-82M (Apache-2.0) via Transformers.js and Piper voices (MIT, with per-voice dataset licenses) via ONNX Runtime Web, all on your device. Your text never leaves it, except when you import from a link (fetched through the r.jina.ai reader).</p>`;
  const on = (id, f, ev = 'input') => { const el = b.querySelector('#' + id); el.addEventListener(ev, () => { f(el); const o = el.nextElementSibling; if (o && o.tagName === 'OUTPUT') o.textContent = el.id === 'st_vol' ? Math.round(el.value * 100) + '%' : el.id.match(/st_p[sp]/) ? el.value + ' ms' : el.id === 'st_fs' ? el.value + 'px' : el.id === 'st_w' ? el.value + 'rem' : el.id === 'st_lh' ? (+el.value).toFixed(2) : el.value; save(); }); };
  on('st_sm', el => { S.speedMode = el.value; dropClips(); restartIfPlaying(); }, 'change');
  on('st_vol', el => { S.volume = +el.value; P.audio.volume = S.volume; });
  on('st_ps', el => { S.pauseSentence = +el.value; }); b.querySelector('#st_ps').onchange = () => dropClips();
  on('st_pp', el => { S.pausePara = +el.value; }); b.querySelector('#st_pp').onchange = () => dropClips();
  on('st_la', el => { S.lookahead = +el.value; });
  on('st_hl', el => { S.highlight = el.value; if (doc) renderDoc(); }, 'change');
  on('st_as', el => { S.autoscroll = el.checked; }, 'change');
  on('st_wk', el => { S.wake = el.checked; if (!el.checked) wake(false); }, 'change');
  on('st_th', el => { S.theme = el.value; applyLook(); }, 'change');
  on('st_ff', el => { S.fontFam = el.value; applyLook(); }, 'change');
  on('st_fs', el => { S.fontSize = +el.value; applyLook(); });
  on('st_lh', el => { S.lineH = +el.value; applyLook(); });
  on('st_w', el => { S.width = +el.value; applyLook(); });
  const st = b.querySelector('#stor');
  const caches_ = [['transformers-cache', 'Kokoro model'], ['kokoro-voices', 'Kokoro voice styles'], ['vdrab-piper', 'Piper voices']];
  const rows = [];
  for (const [name, label] of caches_) {
    let n = 0, bytes = 0;
    try { if (await caches.has(name)) { const c = await caches.open(name); const ks = await c.keys(); n = ks.length; for (const k of ks.slice(0, 400)) { const r = await c.match(k); const l = +r.headers.get('content-length'); bytes += l || (name === 'vdrab-piper' ? (PV.find(v => k.url.endsWith(v.p))?.b || 0) : 0); } } } catch {}
    rows.push(`<div class="row"><span class="lb">${label}<small>${n} file${n === 1 ? '' : 's'}${bytes ? ' · ' + MB(bytes) : ''}</small></span><button class="btn sm ghost" data-cc="${name}" ${n ? '' : 'disabled'}>Remove</button></div>`);
  }
  let est = ''; try { const e = await navigator.storage.estimate(); est = `Using ${MB(e.usage || 0)} of ${MB(e.quota || 0)} available.`; } catch {}
  let pers = false; try { pers = await navigator.storage.persisted(); } catch {}
  st.innerHTML = rows.join('') + `<p class="note">${est} ${pers ? 'Storage is protected from automatic cleanup.' : ''}</p>${pers ? '' : '<button class="btn sm ghost" id="persist">Protect downloads from cleanup</button>'}`;
  st.querySelectorAll('[data-cc]').forEach(x => x.onclick = async () => { if (!(await ask('Remove downloads?', 'They will download again next time you use these voices.', 'Remove'))) return; await caches.delete(x.dataset.cc); pause(); makeWorker(); dropClips(); renderPanel(); });
  const pb = st.querySelector('#persist'); if (pb) pb.onclick = async () => { try { const ok = await navigator.storage.persist(); toast(ok ? 'Protected' : 'Browser declined. Installing the app usually helps'); } catch {} renderPanel(); };
}

/* ---------------- documents ---------------- */
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
async function addDoc(title, text) {
  text = String(text || '').trim();
  if (!text) return toast('Nothing to read in that');
  const d = { id: newId(), title: (title || text.split('\n')[0]).slice(0, 120).trim() || 'Untitled', text, created: Date.now(), updated: Date.now(), pos: 0, skips: [], start: null, end: null };
  parse(text); d.count = SN.length; d.words = (text.match(/\S+/g) || []).length;
  await DB.put(d); await openDoc(d.id, d);
  toast(`Added “${d.title.slice(0, 40)}”`);
}
async function openDoc(id, d) {
  pause();
  d = d || await DB.get(id); if (!d) return;
  doc = d; S.lastDoc = d.id; save();
  parse(d.text); P.tmp = null; P.resumeAt = 0; P.idx = clamp(d.pos || 0, 0, Math.max(0, SN.length - 1)); P.editSel = null;
  if (d.count !== SN.length) { d.count = SN.length; persistDoc(); }
  dropClips();
  $('#empty').hidden = true; $('#toolbar').hidden = false; $('#docTitle').textContent = d.title;
  renderDoc(); mediaMeta();
}
function closeDoc() { pause(); doc = null; B = []; SN = []; reader.innerHTML = ''; $('#empty').hidden = false; $('#toolbar').hidden = true; $('#docTitle').textContent = 'No document'; $('#timeLeft').textContent = ''; renderProg(); }

function pasteModal() {
  modal(`<h3>Paste text</h3><input type="text" id="pTitle" placeholder="Title (optional)" style="width:100%;margin-bottom:8px"><textarea id="pText" rows="10" placeholder="Paste or type anything…"></textarea><div class="acts"><button class="btn ghost" id="pClip">Paste from clipboard</button><button class="btn ghost" id="pCancel">Cancel</button><button class="btn" id="pOk">Add & open</button></div>`, m => {
    const ta = m.querySelector('#pText'); ta.focus();
    m.querySelector('#pClip').onclick = async () => { try { ta.value = await navigator.clipboard.readText(); } catch { toast('Clipboard blocked: long-press the box and choose Paste'); } };
    m.querySelector('#pCancel').onclick = closeModal;
    m.querySelector('#pOk').onclick = () => { const t = ta.value; if (!t.trim()) return toast('Paste something first'); closeModal(); closePanel(); addDoc(m.querySelector('#pTitle').value, t); };
  });
}
function urlModal() {
  modal(`<h3>Read a web page</h3><input type="url" id="uIn" placeholder="https://…" style="width:100%"><p class="note">The article text is fetched through the free r.jina.ai reader, since browsers block reading other sites directly. Paywalled pages won't come through.</p><div class="acts"><button class="btn ghost" id="uC">Cancel</button><button class="btn" id="uOk">Fetch</button></div>`, m => {
    const i = m.querySelector('#uIn'); i.focus();
    const go = () => { const u = i.value.trim(); if (!/^https?:\/\//i.test(u)) return toast('Enter a full link starting with http'); closeModal(); closePanel(); importUrl(u); };
    i.onkeydown = e => e.key === 'Enter' && go(); m.querySelector('#uOk').onclick = go; m.querySelector('#uC').onclick = closeModal;
  });
}
const mdClean = t => t.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^\s*[-*_]{3,}\s*$/gm, '').replace(/(\*\*|__)(.*?)\1/g, '$2').replace(/^\s*>\s?/gm, '');
async function importUrl(u) {
  status('Fetching page…');
  try {
    const r = await fetch('https://r.jina.ai/' + u); if (!r.ok) throw new Error('HTTP ' + r.status);
    const raw = await r.text();
    const title = (raw.match(/^Title:\s*(.+)$/m) || [])[1] || u;
    const body = raw.includes('Markdown Content:') ? raw.split('Markdown Content:').slice(1).join('Markdown Content:') : raw;
    status(''); await addDoc(title, mdClean(body));
  } catch (e) { status(''); toast('Could not fetch that page: ' + e.message); }
}

/* ---------------- import ---------------- */
const scripts = {};
const loadScript = src => scripts[src] || (scripts[src] = new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => { delete scripts[src]; rej(new Error('Could not load ' + src)); }; document.head.appendChild(s); }));
function htmlToText(html) {
  const d = new DOMParser().parseFromString(html, 'text/html');
  d.querySelectorAll('script,style,noscript,svg,nav,footer,iframe,form,button,template').forEach(x => x.remove());
  const SEL = 'h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,dd,dt,figcaption,td,th,caption';
  const out = [];
  d.body && d.body.querySelectorAll(SEL).forEach(el => {
    if (el.querySelector(SEL)) return;
    const t = el.textContent.replace(/\s+/g, ' ').trim(); if (!t) return;
    if (/^H\d$/.test(el.tagName)) out.push('# ' + t);
    else if (el.tagName === 'PRE') out.push('```\n' + el.textContent + '\n```');
    else if (el.tagName === 'LI') out.push('• ' + t);
    else out.push(t);
  });
  return out.length ? out.join('\n\n') : (d.body ? d.body.textContent : html);
}
async function readPdf(buf) {
  const base = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/';
  const pdfjs = await import(base + 'pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs';
  const pdf = await pdfjs.getDocument({ data: buf }).promise;
  const pages = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    status(`Reading PDF page ${p} of ${pdf.numPages}…`);
    const tc = await (await pdf.getPage(p)).getTextContent();
    const lines = []; let cur = '', y = null, h = 0;
    for (const it of tc.items) {
      if (!('str' in it)) continue;
      const iy = it.transform[5];
      if (y !== null && Math.abs(iy - y) > Math.max(2, (it.height || 10) * 0.5) && cur.trim()) { lines.push({ t: cur.trim(), y, h }); cur = ''; }
      cur += it.str; y = iy; h = Math.max(h, it.height || 0);
      if (it.hasEOL) { if (cur.trim()) lines.push({ t: cur.trim(), y, h }); cur = ''; y = null; h = 0; }
    }
    if (cur.trim()) lines.push({ t: cur.trim(), y, h });
    pages.push(lines);
  }
  const norm = t => t.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
  const cnt = new Map(); pages.forEach(ls => new Set(ls.map(l => norm(l.t))).forEach(k => cnt.set(k, (cnt.get(k) || 0) + 1)));
  const minRep = Math.max(3, Math.ceil(pages.length * 0.4));
  const paras = [];
  for (const ls of pages) {
    const kept = ls.filter(l => !(l.t.length < 120 && cnt.get(norm(l.t)) >= minRep) && !/^\s*(page\s*)?\d{1,4}(\s*(of|\/)\s*\d{1,4})?\s*$/i.test(l.t));
    const gaps = []; for (let i = 1; i < kept.length; i++) { const g = kept[i - 1].y - kept[i].y; if (g > 0) gaps.push(g); }
    gaps.sort((a, c) => a - c); const med = gaps[Math.floor(gaps.length / 2)] || 14;
    let buf = '';
    kept.forEach((l, i) => {
      const gap = i ? kept[i - 1].y - l.y : 0;
      if (i && (gap > med * 1.45 || gap < 0)) { if (buf) paras.push(buf); buf = ''; }
      buf = buf ? (buf.endsWith('-') && /^\p{Ll}/u.test(l.t) ? buf.slice(0, -1) + l.t : buf + ' ' + l.t) : l.t;
    });
    if (buf) paras.push(buf);
  }
  // merge paragraphs split across pages
  const out = [];
  for (const p of paras) { const last = out[out.length - 1]; if (last && !/[.!?:"”)]$/.test(last) && /^\p{Ll}/u.test(p)) out[out.length - 1] = last + ' ' + p; else out.push(p); }
  return out.join('\n\n');
}
async function readEpub(buf) {
  await loadScript('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js');
  const zip = await JSZip.loadAsync(buf);
  const cont = await zip.file('META-INF/container.xml').async('string');
  const opfPath = new DOMParser().parseFromString(cont, 'application/xml').querySelector('rootfile').getAttribute('full-path');
  const opf = new DOMParser().parseFromString(await zip.file(opfPath).async('string'), 'application/xml');
  const base = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const man = {}; opf.querySelectorAll('manifest > item').forEach(i => man[i.getAttribute('id')] = i.getAttribute('href'));
  const title = opf.getElementsByTagName('dc:title')[0]?.textContent || '';
  const parts = []; const ids = [...opf.querySelectorAll('spine > itemref')].map(i => i.getAttribute('idref'));
  for (let k = 0; k < ids.length; k++) {
    status(`Reading EPUB section ${k + 1} of ${ids.length}…`);
    const href = man[ids[k]]; if (!href) continue;
    const path = decodeURIComponent(new URL(href, 'http://x/' + base).pathname.slice(1));
    const f = zip.file(path); if (!f) continue;
    parts.push(htmlToText(await f.async('string')));
  }
  return { title, text: parts.join('\n\n') };
}
async function importFile(f) {
  const name = f.name, ext = (name.split('.').pop() || '').toLowerCase(), title = name.replace(/\.[^.]+$/, '');
  try {
    let text = '', t2 = '';
    if (ext === 'pdf' || f.type === 'application/pdf') text = await readPdf(await f.arrayBuffer());
    else if (ext === 'epub') { const r = await readEpub(await f.arrayBuffer()); text = r.text; t2 = r.title; }
    else if (ext === 'docx') { status('Reading Word file…'); await loadScript('https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js'); const r = await mammoth.convertToHtml({ arrayBuffer: await f.arrayBuffer() }); text = htmlToText(r.value); }
    else if (/^html?$/.test(ext) || f.type === 'text/html') text = htmlToText(await f.text());
    else if (ext === 'srt' || ext === 'vtt') text = (await f.text()).split(/\n\s*\n/).map(b => b.split('\n').filter(l => !/^\d+$/.test(l.trim()) && !/-->/.test(l) && !/^WEBVTT/.test(l)).join(' ')).filter(Boolean).join('\n\n');
    else if (/^(md|markdown)$/.test(ext)) text = mdClean(await f.text());
    else text = await f.text();
    status('');
    await addDoc(t2 || title, text);
  } catch (e) { status(''); console.error(e); toast(`Couldn't read ${name}: ${e.message}`); }
}

/* ---------------- export ---------------- */
let exp = null;
function exportModal() {
  if (!doc) return toast('Open a document first');
  if (S.engine === 'system') {
    return modal(`<h3>Export audio</h3><p>Browsers don't let web apps record built-in system voices. Switch to a Kokoro or Piper voice to export MP3/WAV. Both run on your device, with no length limit.</p><div class="acts"><button class="btn ghost" id="x0">Close</button><button class="btn" id="x1">Choose a neural voice</button></div>`, m => { m.querySelector('#x0').onclick = closeModal; m.querySelector('#x1').onclick = () => { closeModal(); vTab = 'kokoro'; openPanel('voices'); }; });
  }
  const hasRange = doc.start != null || doc.end != null;
  modal(`<h3>Export audio</h3>
  <div class="row"><span class="lb">What</span><select id="xr"><option value="all">Whole document</option>${hasRange ? '<option value="range" selected>Start–end range</option>' : ''}<option value="here">From current sentence</option><option value="para">Current paragraph</option>${P.tmp ? '<option value="sel">Selection</option>' : ''}</select></div>
  <div class="row"><span class="lb">Format</span><select id="xf"><option value="mp3">MP3 (smaller)</option><option value="wav">WAV (lossless)</option></select></div>
  <div class="row"><span class="lb">MP3 bitrate</span><select id="xb"><option>64</option><option selected>96</option><option>128</option><option>160</option></select></div>
  <div class="row"><label for="xs">Subtitles (.srt)<small>Timed to each sentence</small></label><input type="checkbox" class="sw" id="xs"></div>
  <p class="note" id="xi"></p>
  <div class="pbar" id="xpb" hidden><i></i></div><p class="note" id="xp"></p>
  <div class="acts" id="xa"><button class="btn ghost" id="xc">Cancel</button><button class="btn" id="xgo">Export</button></div>`, m => {
    const rangeOf = v => { const a = doc.start ?? 0, b = doc.end ?? SN.length - 1, blk = B[SN[P.idx].b]; return v === 'all' ? [0, SN.length - 1] : v === 'range' ? [a, b] : v === 'here' ? [P.idx, SN.length - 1] : v === 'para' ? [blk.s0, blk.s1] : P.tmp; };
    const ids = v => { const [a, b] = rangeOf(v); const o = []; for (let i = a; i <= b; i++) if (!SKIP.has(i) && say(i)) o.push(i); return o; };
    const info = () => { const L = ids(m.querySelector('#xr').value); const ch = L.reduce((a, i) => a + say(i).length, 0); const dur = ch / (S.stats[S.engine] * S.speed); m.querySelector('#xi').textContent = `${L.length} sentences · about ${fmtMin(dur)} of audio at ${S.speed}× with ${voiceLabel()}. Rendering speed depends on your device; keep the app open.`; };
    info(); m.querySelector('#xr').onchange = info;
    m.querySelector('#xc').onclick = () => { if (exp) { exp.cancel = true; } else closeModal(); };
    m.querySelector('#xgo').onclick = () => runExport(m, ids(m.querySelector('#xr').value), m.querySelector('#xf').value, +m.querySelector('#xb').value, m.querySelector('#xs').checked);
  });
}
const srtTime = s => { const ms = Math.round(s * 1000), h = Math.floor(ms / 3600000), mi = Math.floor(ms / 60000) % 60, se = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}:${String(se).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
async function runExport(m, L, fmt, kbps, srt) {
  if (!L.length) return toast('Nothing to export in that range');
  if (P.playing) pause();
  $('#modal').dataset.lock = 1;
  exp = { cancel: false };
  const pb = m.querySelector('#xpb'), pi = pb.querySelector('i'), pt = m.querySelector('#xp'), go = m.querySelector('#xgo');
  pb.hidden = false; go.disabled = true; m.querySelectorAll('select,input').forEach(x => x.disabled = true);
  const speed = clamp(S.speed, 0.5, 2.5);
  try {
    await ensureEngine();
    let enc = null, sr = 0, out = [], t = 0; const subs = []; const t0 = Date.now();
    if (fmt === 'mp3') await loadScript('https://cdn.jsdelivr.net/npm/lamejs@1.2.1/lame.min.js');
    for (let k = 0; k < L.length; k++) {
      if (exp.cancel) throw new Error('cancelled');
      const i = L[k];
      const { pcs, sr: r } = await synth(say(i), { speed });
      if (!sr) { sr = r; if (fmt === 'mp3') enc = new lamejs.Mp3Encoder(1, sr, kbps); }
      const gap = Math.round(pauseMs(i) / 1000 * sr / Math.max(1, speed * 0.8));
      const len = pcs.reduce((a, p) => a + p.length, 0);
      const f = new Float32Array(len + gap); let o = 0; for (const p of pcs) { f.set(p, o); o += p.length; }
      subs.push([t, t + len / sr, SN[i].t]); t += f.length / sr;
      const pcm = new Int16Array(f.length); for (let j = 0; j < f.length; j++) { const x = clamp(f[j], -1, 1); pcm[j] = x < 0 ? x * 32768 : x * 32767; }
      if (enc) { for (let j = 0; j < pcm.length; j += 1152 * 20) { const b = enc.encodeBuffer(pcm.subarray(j, j + 1152 * 20)); if (b.length) out.push(new Uint8Array(b)); } }
      else out.push(pcm);
      const el = (Date.now() - t0) / 1000, eta = el / (k + 1) * (L.length - k - 1);
      pi.style.width = ((k + 1) / L.length * 100) + '%';
      pt.textContent = `${k + 1} / ${L.length} sentences · ${fmtMin(t)} rendered · ~${fmtMin(eta)} to go`;
      if (k % 4 === 3) await sleep(0);
    }
    let blob;
    if (enc) { const end = enc.flush(); if (end.length) out.push(new Uint8Array(end)); blob = new Blob(out, { type: 'audio/mpeg' }); }
    else { const n = out.reduce((a, p) => a + p.length, 0), h = new DataView(new ArrayBuffer(44)); const w = (o, s) => { for (let i = 0; i < 4; i++) h.setUint8(o + i, s.charCodeAt(i)); }; w(0, 'RIFF'); h.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true); h.setUint32(24, sr, true); h.setUint32(28, sr * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true); w(36, 'data'); h.setUint32(40, n * 2, true); blob = new Blob([h, ...out], { type: 'audio/wav' }); }
    const base = doc.title.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().slice(0, 80) || 'vapidity._.drab';
    const links = [`<a class="btn" download="${esc(base)}.${fmt}" href="${URL.createObjectURL(blob)}">Save ${fmt.toUpperCase()} · ${MB(blob.size)}</a>`];
    if (srt) { const s = subs.map(([a, b, x], i) => `${i + 1}\n${srtTime(a)} --> ${srtTime(b)}\n${x}\n`).join('\n'); links.push(`<a class="btn ghost" download="${esc(base)}.srt" href="${URL.createObjectURL(new Blob([s], { type: 'text/plain' }))}">Save subtitles</a>`); }
    pt.textContent = `Done: ${fmtMin(t)} of audio in ${fmtMin((Date.now() - t0) / 1000)}.`;
    m.querySelector('#xa').innerHTML = `<button class="btn ghost" id="xdone">Close</button>` + links.join('');
    m.querySelector('#xdone').onclick = closeModal;
  } catch (e) {
    if (e.message === 'cancelled') closeModal(); else { pt.textContent = 'Export failed: ' + e.message; go.disabled = false; }
  } finally { exp = null; delete $('#modal').dataset.lock; }
}

/* ---------------- speed & sleep pickers ---------------- */
function speedModal() {
  const pre = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
  modal(`<h3>Speed</h3><div class="row"><input type="range" id="spd" min="0.5" max="4" step="0.05" value="${S.speed}"><output id="spo">${S.speed.toFixed(2)}×</output></div>
  <div class="menu">${pre.map(v => `<button class="chip ${Math.abs(S.speed - v) < .01 ? 'on' : ''}" data-v="${v}">${v}×</button>`).join('')}</div>
  <p class="note">${S.speedMode === 'instant' ? 'Instant mode time-stretches, so changes apply immediately.' : 'Natural mode re-synthesizes at the new speed, so it may take a moment.'} Shortcuts: [ and ] on a keyboard.</p><div class="acts"><button class="btn" id="spok">Done</button></div>`, m => {
    const set = v => { setSpeed(v); m.querySelector('#spo').textContent = S.speed.toFixed(2) + '×'; m.querySelector('#spd').value = S.speed; m.querySelectorAll('[data-v]').forEach(c => c.classList.toggle('on', Math.abs(S.speed - c.dataset.v) < .01)); };
    m.querySelector('#spd').oninput = e => set(+e.target.value);
    m.querySelectorAll('[data-v]').forEach(c => c.onclick = () => set(+c.dataset.v));
    m.querySelector('#spok').onclick = closeModal;
  });
}
let spT;
function setSpeed(v) {
  S.speed = Math.round(clamp(v, 0.5, 4) * 100) / 100; save(); uiSpeed();
  if (S.engine === 'system' || S.speedMode === 'natural') { clearTimeout(spT); spT = setTimeout(() => { if (S.speedMode === 'natural') dropClips(); restartIfPlaying(); }, 400); }
  else { P.audio.playbackRate = playRate(); }
}
function sleepModal() {
  const opts = [[0, 'Off'], [5, '5 min'], [10, '10 min'], [15, '15 min'], [30, '30 min'], [45, '45 min'], [60, '1 hour'], [90, '90 min'], ['para', 'End of paragraph'], ['chapter', 'End of chapter / section']];
  modal(`<h3>Sleep timer</h3><div class="menu">${opts.map(([k, n]) => `<button class="chip" data-v="${k}">${n}</button>`).join('')}</div><div class="acts"><button class="btn ghost" id="slc">Close</button></div>`, m => {
    m.querySelectorAll('[data-v]').forEach(c => c.onclick = () => { const v = c.dataset.v; setSleep(isNaN(+v) ? v : +v); closeModal(); toast(v === '0' ? 'Sleep timer off' : 'Sleep timer set'); });
    m.querySelector('#slc').onclick = closeModal;
  });
}

/* ---------------- edit range / find / selection ---------------- */
function setEdit(on) {
  document.body.classList.toggle('edit', on); $('#editBtn').classList.toggle('on', on);
  $('#editBtn').textContent = on ? 'Done editing' : 'Edit range';
  ['#startBtn', '#endBtn', '#clearRangeBtn'].forEach(s => $(s).hidden = !on);
  if (on) toast('Tap a sentence to skip it, or select it, then set start/end');
}
reader.addEventListener('click', e => {
  const s = e.target.closest('.s'); if (!s || !doc) return;
  if (getSelection && String(getSelection()).length > 1) return;
  const i = +s.dataset.i;
  if (document.body.classList.contains('edit')) {
    P.editSel = i;
    const set = new Set(doc.skips || []); set.has(i) ? set.delete(i) : set.add(i); doc.skips = [...set]; persistDoc();
    SKIP = set; s.classList.toggle('x', set.has(i) || !say(i)); P.clips.forEach((v, k) => {}); return;
  }
  seek(i, P.playing);
});
$('#editBtn').onclick = () => setEdit(!document.body.classList.contains('edit'));
$('#startBtn').onclick = () => { const i = P.editSel ?? P.idx; doc.start = i; if (doc.end != null && doc.end < i) doc.end = null; doc.skips = (doc.skips || []).filter(x => x !== i); persistDoc(); renderDoc(); toast('Reading will start here'); };
$('#endBtn').onclick = () => { const i = P.editSel ?? P.idx; doc.end = i; if (doc.start != null && doc.start > i) doc.start = null; doc.skips = (doc.skips || []).filter(x => x !== i); persistDoc(); renderDoc(); toast('Reading will stop here'); };
$('#clearRangeBtn').onclick = () => { doc.start = doc.end = null; persistDoc(); renderDoc(); };
$('#findBtn').onclick = async () => {
  const q = await promptText('Find in document', P.lastFind || ''); if (!q) return; P.lastFind = q;
  const ql = q.toLowerCase(); let found = -1;
  for (let k = 1; k <= SN.length; k++) { const i = (P.idx + k) % SN.length; if (SN[i].t.toLowerCase().includes(ql)) { found = i; break; } }
  found < 0 ? toast('Not found') : seek(found, false);
};
document.addEventListener('selectionchange', () => {
  const sel = getSelection(); const ok = sel && !sel.isCollapsed && reader.contains(sel.anchorNode) && String(sel).trim().length > 1;
  $('#selBtn').hidden = !ok;
});
$('#selBtn').onclick = () => {
  const sel = getSelection(); const sp = n => (n.nodeType === 3 ? n.parentElement : n)?.closest('.s');
  let a = sp(sel.anchorNode), b = sp(sel.focusNode); if (!a || !b) return;
  let i = +a.dataset.i, j = +b.dataset.i; if (i > j) [i, j] = [j, i];
  sel.removeAllRanges(); $('#selBtn').hidden = true;
  P.tmp = [i, j]; renderRangeBar(); seek(i, true);
};

/* ---------------- wiring ---------------- */
document.querySelectorAll('[data-panel]').forEach(b => b.onclick = () => openPanel(b.dataset.panel));
$('#sheetClose').onclick = closePanel; $('#scrim').onclick = closePanel;
$('#bPlay').onclick = toggle; $('#bPrev').onclick = () => step(-1); $('#bNext').onclick = () => step(1);
$('#bPara').onclick = () => paraStep(-1); $('#bParaN').onclick = () => paraStep(1);
$('#speedChip').onclick = speedModal; $('#sleepChip').onclick = sleepModal; $('#exportChip').onclick = exportModal;
$('#voiceChip').onclick = () => openPanel('voices');
$('#pasteBtn').onclick = pasteModal; $('#importBtn').onclick = () => $('#fileIn').click(); $('#urlBtn').onclick = urlModal;
$('#fileIn').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) { closePanel(); importFile(f); } };
$('#sampleBtn').onclick = () => addDoc('Welcome to vapidity._.drab', SAMPLE);
const prog = $('#prog');
const progSeek = e => { if (!SN.length) return; const r = prog.getBoundingClientRect(); const f = clamp((e.clientX - r.left) / r.width, 0, 1); const i = Math.round(f * (SN.length - 1)); return i; };
prog.addEventListener('pointerdown', e => { prog.setPointerCapture(e.pointerId); prog.dragging = true; const i = progSeek(e); if (i != null) { $('#progFill').style.width = i / Math.max(1, SN.length - 1) * 100 + '%'; status(`Sentence ${i + 1}: ${SN[i].t.slice(0, 60)}`); prog.pi = i; } });
prog.addEventListener('pointermove', e => { if (!prog.dragging) return; const i = progSeek(e); if (i != null) { $('#progFill').style.width = i / Math.max(1, SN.length - 1) * 100 + '%'; status(`Sentence ${i + 1}: ${SN[i].t.slice(0, 60)}`); prog.pi = i; } });
prog.addEventListener('pointerup', () => { if (!prog.dragging) return; prog.dragging = false; status(''); if (prog.pi != null) seek(prog.pi, P.playing); });
$('#main').addEventListener('wheel', () => P.userScrollT = Date.now(), { passive: true });
$('#main').addEventListener('touchmove', () => P.userScrollT = Date.now(), { passive: true });
document.addEventListener('keydown', e => {
  if (e.target.closest('input,textarea,select') || $('#modal').classList.contains('on')) { if (e.key === 'Escape') closeModal(); return; }
  if (e.key === ' ') { e.preventDefault(); toggle(); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); e.shiftKey ? paraStep(1) : step(1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); e.shiftKey ? paraStep(-1) : step(-1); }
  else if (e.key === ']') setSpeed(S.speed + 0.1);
  else if (e.key === '[') setSpeed(S.speed - 0.1);
  else if (e.key === 'Escape') closePanel();
});
['dragenter', 'dragover'].forEach(t => document.addEventListener(t, e => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); document.body.classList.add('dragging'); } }));
['dragleave', 'drop'].forEach(t => document.addEventListener(t, e => { if (t === 'dragleave' && e.relatedTarget) return; document.body.classList.remove('dragging'); }));
document.addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer?.files?.[0]; if (f) importFile(f); });
document.addEventListener('paste', e => { if (e.target.closest('input,textarea') || doc) return; const t = e.clipboardData?.getData('text'); if (t && t.trim().length > 20) addDoc('', t); });
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => { uiVoice(); if (panel === 'voices' && vTab === 'system') renderPanel(); };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && P.playing) wake(true); });

const SAMPLE = `# Welcome to vapidity._.drab

vapidity._.drab reads anything aloud with neural voices that run entirely on your device. There are no accounts, no character limits and no monthly fees.

Press play below. The first time, the Kokoro voice model downloads once (about 90 MB on a phone), and after that it works offline. Tap any sentence to jump there.

# Make it read your way

Open Voices to pick from 28 Kokoro voices, blend them into your own in the Voice lab, or browse over 2,600 Piper speakers in 34 languages. Reading modes set everything up at once, from Audiobook to Study.

Under Reading you decide what gets read. Citation markers like this one [12] are skipped by default, and so are links such as https://example.com. You can also skip anything in parentheses (like this aside), and add pronunciation fixes for names the voice gets wrong.

Tap Edit range to cross out sentences or choose where reading starts and stops. Export turns any range into an MP3 or WAV, with optional subtitles.

# Listening away from the screen

Install vapidity._.drab to your home screen and lock-screen controls will work. For long listens with the screen off, raise Generate ahead in Settings so audio is ready before it's needed.`;

/* ---------------- boot ---------------- */
(async () => {
  applyLook(); uiSpeed(); uiSleep(); makeWorker();
  const hh = () => document.documentElement.style.setProperty('--hh', document.querySelector('header').offsetHeight + 'px'); hh(); addEventListener('resize', hh);
  try { PV = await (await fetch('vendor/piper-voices.json')).json(); PVmap = Object.fromEntries(PV.map(v => [v.k, v])); } catch { PV = []; }
  if (!PVmap[S.piperVoice.k] && S.engine === 'piper') S.piperVoice = { k: 'en_US-lessac-medium', sid: 0 };
  uiVoice(); refreshCached();
  const q = new URLSearchParams(location.search);
  if (q.get('url') && /^https?:/.test(q.get('url'))) { history.replaceState(null, '', location.pathname); importUrl(q.get('url')); }
  else if (q.get('text')) { history.replaceState(null, '', location.pathname); const tx = q.get('text'); const u = tx.match(/^https?:\/\/\S+$/) ? tx : null; u ? importUrl(u) : addDoc(q.get('title') || '', tx); }
  else if (S.lastDoc) { await openDoc(S.lastDoc); }
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
