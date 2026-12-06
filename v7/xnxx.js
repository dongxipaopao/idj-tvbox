// XNXX — 由 idj 插件 com.idj.bundled.xnxx v1.0.0 转换的 TVBox/影匣 JS 源
// 原插件: XNXX · HLS 自适应 + MP4（需代理）
// ==== idj host shim for TVBox (FongMi/影匣 JS spider runtime) ====
// Implements the idj plugin `host` API on top of the TVBox `req()` function.
const __idjStore = {};
function __idjResolve(base, rel) {
  try { return new URL(String(rel), String(base)).toString(); } catch (e) { return String(rel || ''); }
}
async function __idjHttp(o) {
  o = o || {};
  const opts = { headers: o.headers || {} };
  if (o.method) opts.method = o.method;
  // YingXia's req() is synchronous and takes the raw body via `body`
  // (passing `data` would make it form-encode the value). Await absorbs the
  // sync return, so the idj plugin's async code works unchanged.
  const rawBody = (o.body !== undefined && o.body !== null) ? o.body : o.data;
  if (rawBody !== undefined && rawBody !== null) opts.body = (typeof rawBody === 'string') ? rawBody : JSON.stringify(rawBody);
  if (o.timeout) opts.timeout = o.timeout;
  if (o.responseType) opts.responseType = o.responseType;
  let r = null;
  try { r = await req(o.url, opts); } catch (e) { r = null; }
  let body = '';
  if (r) {
    if (r.content !== undefined && r.content !== null) body = r.content;
    else if (r.body !== undefined && r.body !== null) body = r.body;
  }
  let status = 0;
  if (r) status = (r.code !== undefined ? r.code : (r.status !== undefined ? r.status : (body ? 200 : 0)));
  return { status: status, body: body, url: o.url, headers: (r && r.headers) || {} };
}
const host = {
  http: {
    request: __idjHttp,
    get: function (url, o) { return __idjHttp(Object.assign({}, o || {}, { url: url, method: 'GET' })); },
    post: function (url, o) { return __idjHttp(Object.assign({}, o || {}, { url: url, method: 'POST' })); },
    allowed: function () { return true; }
  },
  url: { resolve: function (base, rel) { return __idjResolve(base, rel); } },
  error: function (code, msg) { const e = new Error(msg || String(code || 'error')); e.code = code; return e; },
  log: function () {
    try {
      const parts = [];
      for (let i = 0; i < arguments.length; i++) { const a = arguments[i]; parts.push(typeof a === 'string' ? a : JSON.stringify(a)); }
      print(parts.join(' '));
    } catch (e) {}
  },
  storage: {
    get: function (k) { return __idjStore[k] !== undefined ? __idjStore[k] : null; },
    set: function (k, v) { __idjStore[k] = v; },
    remove: function (k) { delete __idjStore[k]; }
  }
};
// ==== end shim, plugin code follows ====

const BLOCKED = [
  'underage','under age','minor ','minors','preteen','pre-teen','child','kid ','kids','loli','shota',
  'schoolgirl','school girl','jailbait','rape','raped','forced','non-consensual','nonconsensual','non consent',
  'drugged','unconscious','sleeping','passed out','hidden cam','hidden camera','spy cam','upskirt',
  '未成年','幼女','萝莉','蘿莉','中学生','中學生','小学生','小學生','强奸','強姦','强暴','迷奸','迷姦','偷拍','下药','下藥'
];
function safeTitle(t) {
  const s = ' ' + String(t || '').toLowerCase() + ' ';
  for (let i = 0; i < BLOCKED.length; i++) if (s.indexOf(BLOCKED[i]) >= 0) return false;
  return true;
}
function unescapeHtml(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&#x27;/gi, "'")
    .replace(/&nbsp;/g, ' ').replace(/\\\//g, '/');
}
function cleanText(s) {
  return unescapeHtml(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}
function absUrl(base, u) {
  u = unescapeHtml(u).trim();
  if (!u || /^(?:data|javascript|about):/i.test(u)) return '';
  if (u.startsWith('//')) return 'https:' + u;
  if (/^http:\/\//i.test(u)) return 'https://' + u.slice(7);
  if (/^https:\/\//i.test(u)) return u;
  return host.url.resolve(base.endsWith('/') ? base : base + '/', u);
}
function pageNum(p) { const n = Number(p); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 1; }
function balancedArray(marker, h) {
  const idx = h.indexOf(marker);
  if (idx < 0) return null;
  const open = h.indexOf('[', idx + marker.length);
  if (open < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = open; i < h.length; i++) {
    const c = h[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '[') depth++;
    else if (c === ']') { depth--; if (depth === 0) return h.slice(open, i + 1); }
  }
  return null;
}
function fmtPage(tpl, page) {
  const parts = tpl.split('|');
  const s = page <= 1 ? parts[0] : (parts.length > 1 ? parts[1] : parts[0]);
  return s.replace(/\{p0\}/g, String(Math.max(0, page - 1))).replace(/\{p\}/g, String(Math.max(1, page)));
}
function lastMonth() {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - 1);
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  return d.getUTCFullYear() + '-' + m;
}
const SITE = 'https://www.xnxx.com';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15';
function cats() {
  const m = lastMonth();
  return [
    { id: 'today', name: '今日精选', path: '/todays-selection|/todays-selection/{p0}' },
    { id: 'best', name: '上月最佳', path: '/best/' + m + '|/best/' + m + '/{p0}', isRank: true },
    { id: 'hits', name: '热门', path: '/hits|/hits/{p0}', isRank: true },
  ];
}
async function get(path) {
  const url = /^https?:\/\//i.test(path) ? path : SITE + path;
  const res = await host.http.request({ url, headers: { 'User-Agent': UA, 'Referer': SITE + '/' }, timeout: 15000 });
  if (res.status < 200 || res.status >= 300) throw host.error('E_HTTP', 'HTTP ' + res.status);
  return { body: res.body, url: res.url || url };
}
function parseList(h, page) {
  const items = [], seen = {};
  for (const chunk of h.split('thumb-block').slice(1)) {
    const card = chunk.slice(0, 5000);
    const lm = card.match(/href="(\/video[.-]([a-z0-9]+)\/[^"]*)"/i);
    if (!lm || seen[lm[2]]) continue;
    const tm = card.match(/<p class="title">\s*<a[^>]*title="([^"]+)"/i) || card.match(/\balt="([^"]+)"/i) || card.match(/<a[^>]*href="\/video[.-][a-z0-9]+\/[^"]*"[^>]*\btitle="([^"]+)"/i);
    const title = tm ? unescapeHtml(tm[1]).trim() : '';
    if (!title || !safeTitle(title)) continue;
    seen[lm[2]] = 1;
    const cm = card.match(/data-src="(https:\/\/[^"]+\.jpg[^"]*)"/i);
    const dm = card.match(/(\d+\s*(?:h|min|sec)\b[^<]{0,12})/i);
    items.push({ id: lm[1], title, cover: cm ? cm[1] : '', remarks: dm ? cleanText(dm[1]) : '' });
  }
  return { items, page, hasMore: items.length > 0 };
}
function h5(fn, h) {
  const m = h.match(new RegExp('html5player\\.' + fn + "\\('([^']*)'\\)"));
  return m ? unescapeHtml(m[1]) : '';
}
const __IDJ_PLUGIN__ = {
  async home() {
    const cs = cats();
    const r = await get(fmtPage(cs[0].path, 1));
    const p = parseList(r.body, 1);
    return { categories: cs.map(c => ({ id: c.id, name: c.name, isRank: !!c.isRank })), items: p.items, hasMore: p.hasMore };
  },
  async category({ id, page }) {
    const p = pageNum(page), cs = cats();
    const cat = cs.find(c => c.id === id) || cs[0];
    const r = await get(fmtPage(cat.path, p));
    return parseList(r.body, p);
  },
  async search({ keyword, page }) {
    const p = pageNum(page), q = encodeURIComponent(String(keyword || '').trim());
    const r = await get(fmtPage('/search/' + q + '|/search/' + q + '/{p0}', p));
    return parseList(r.body, p);
  },
  async detail({ id }) {
    const r = await get(id);
    const title = h5('setVideoTitle', r.body) || id;
    const cover = h5('setThumbUrl169', r.body) || (r.body.match(/property="og:image"[^>]*content="([^"]+)"/i) || [])[1] || '';
    return { title, cover, lines: [{ name: 'XNXX', episodes: [{ id: r.url, name: title }] }] };
  },
  async play({ episodeId, id }) {
    const r = await get(episodeId || id);
    const hdr = { 'Referer': r.url, 'User-Agent': UA };
    const streams = [], seen = {};
    const hls = h5('setVideoHLS', r.body);
    if (hls.startsWith('https://')) { seen[hls] = 1; streams.push({ name: '自动 · HLS', url: hls, format: 'hls', headers: hdr }); }
    for (const [fn, q] of [['setVideoUrlHigh', '高清 MP4'], ['setVideoUrlLow', '标清 MP4']]) {
      const u = h5(fn, r.body);
      if (u.startsWith('https://') && !seen[u]) { seen[u] = 1; streams.push({ name: q, url: u, format: 'mp4', headers: hdr }); }
    }
    if (!streams.length) throw host.error('E_PARSE', 'XNXX 页面里没有播放地址');
    return { streams };
  }
};


// ==== TVBox adapter: maps idj plugin methods to the YingXia spider format ====
// Per tvbox-silicon's own loader (ScriptAssets/tvbox/prelude.js): the file is
// loaded with import(); the spider is resolved as globalThis.__JS_SPIDER__
// first, then the module's default export. Register BOTH (same object) so
// older app builds that only look for the global also work. There must be NO
// eval-return hook export: the loader calls it WITHOUT awaiting and would
// mistake its Promise for the spider object.
const __P = __IDJ_PLUGIN__;
function __vod(it) {
  it = it || {};
  return {
    vod_id: String(it.id !== undefined ? it.id : (it.vod_id !== undefined ? it.vod_id : '')),
    vod_name: String(it.title !== undefined ? it.title : (it.name !== undefined ? it.name : '')),
    vod_pic: String(it.cover !== undefined ? it.cover : (it.pic !== undefined ? it.pic : (it.poster || ''))),
    vod_remarks: String(it.remarks !== undefined ? it.remarks : (it.note || ''))
  };
}
function __listResult(r, page) {
  const items = (r && (r.items || r.list)) || [];
  const hasMore = !!(r && r.hasMore);
  const pg = parseInt(page) || 1;
  const n = items.length;
  return JSON.stringify({
    page: pg,
    pagecount: hasMore ? pg + 1 : pg,
    limit: n || 20,
    total: hasMore ? (pg + 1) * (n || 20) : pg * (n || 20),
    list: items.map(__vod)
  });
}
async function init(cfg) {
  try { if (__P.init) await __P.init(cfg || {}); } catch (e) {}
  return JSON.stringify({});
}
async function home(filter) {
  const r = await __P.home({});
  const classes = (((r && r.categories) || [])).map(function (c) {
    return { type_id: String(c.id), type_name: String(c.name || c.id) };
  });
  const out = { 'class': classes, list: (((r && r.items) || [])).map(__vod) };
  if (r && r.filters) out.filters = r.filters;
  return JSON.stringify(out);
}
async function homeVod() {
  // YingXia replaces home's list with homeVod's when the latter is non-empty;
  // home above already carries the list, so keep this empty.
  return JSON.stringify({ list: [] });
}
async function category(tid, pg, filter, extend) {
  const r = await __P.category({ id: String(tid), page: parseInt(pg) || 1, filter: extend || {}, extend: extend || {} });
  return __listResult(r, pg);
}
async function search(wd, quick, pg) {
  if (!__P.search) return __listResult({ items: [] }, pg);
  const r = await __P.search({ keyword: String(wd || ''), page: parseInt(pg) || 1 });
  return __listResult(r, pg);
}
async function detail(ids) {
  const id = Array.isArray(ids) ? String(ids[0]) : String(ids);
  const r = await __P.detail({ id: id });
  const froms = [], urls = [];
  const lines = (r && r.lines) || [];
  for (const line of lines) {
    froms.push(String(line.name || '默认'));
    const eps = (line.episodes || []).map(function (ep) {
      const eid = String(ep.id !== undefined ? ep.id : id);
      const token = (eid === id) ? eid : (id + '@@' + eid);
      return String(ep.name || '播放') + '$' + token;
    });
    urls.push(eps.join('#'));
  }
  const vod = {
    vod_id: id,
    vod_name: String((r && (r.title || r.name)) || ''),
    vod_pic: String((r && r.cover) || ''),
    vod_content: String((r && (r.desc || r.content)) || ''),
    type_name: String((r && r.typeName) || ''),
    vod_play_from: froms.join('$$$'),
    vod_play_url: urls.join('$$$')
  };
  return JSON.stringify({ list: [vod] });
}
async function play(flag, eid, flags) {
  let id = String(eid), episodeId = String(eid);
  const i = id.indexOf('@@');
  if (i >= 0) { id = id.slice(0, i); episodeId = String(eid).slice(i + 2); }
  const r = await __P.play({ episodeId: episodeId, id: id, flag: flag });
  const streams = (r && r.streams) || [];
  if (!streams.length) {
    if (r && r.url) return JSON.stringify({ parse: 0, url: r.url, header: r.headers || {} });
    return JSON.stringify({ parse: 1, url: '' });
  }
  let best = null;
  for (const s of streams) { if (/自动|auto|master/i.test(s.name || '')) { best = s; break; } }
  if (!best) {
    let mx = -2;
    for (const s of streams) {
      const m = /(\d{3,4})\s*[pP]/.exec(s.name || '');
      const v = m ? parseInt(m[1]) : -1;
      if (v > mx) { mx = v; best = s; }
    }
  }
  if (!best) best = streams[0];
  return JSON.stringify({ parse: 0, url: best.url, header: best.headers || {} });
}
const __SPIDER__ = { init: init, home: home, homeVod: homeVod, category: category, detail: detail, search: search, play: play };
try { globalThis.__JS_SPIDER__ = __SPIDER__; } catch (e) {}
try { globalThis.spider = __SPIDER__; } catch (e) {}
export default __SPIDER__;
