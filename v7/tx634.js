// 634影视 — 由 idj 插件 com.idj.bundled.tx634 v1.1.2 转换的 TVBox/影匣 JS 源
// 原插件: 634.tv：12 分区、排序筛选、搜索联想、多线路按码率择优 ｜ 18+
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

// iDuanJu idj1 插件 · 634.tv（MacCMS10 聚合源）
// 站点: 苹果CMS v10 + stui 模板 / Cloudflare
// 关键面:
//   列表  /index.php/vod/show/id/{tid}/page/{p}.html      36 卡/页，可深翻
//   搜索  /index.php/vod/search/wd/{kw}.html  (第2页起 /page/{p}/wd/{kw}.html)
//   详情  /index.php/vod/detail/id/{id}.html
//   播放  /index.php/vod/play/id/{id}/sid/{sid}/nid/1.html  → player_aaaa.url = 明文 m3u8
// 说明: 播放地址有多个 sid 线路，主线路失败时依次回退；HLS 若带 AES-128 由播放器自动取 key。

const BASE = 'https://634.tv';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';

const CATS = [
  { id: '1', name: '麻豆视频' },
  { id: '2', name: '日本视频' },
  { id: '3', name: '欧美视频' },
  { id: '4', name: '动漫视频' },
  { id: '5', name: '国产视频' },
  { id: '6', name: '麻豆原创' },
  { id: '7', name: '91制片厂' },
  { id: '8', name: '天美传媒' },
  { id: '9', name: '蜜桃影像' },
  { id: '10', name: '星空传媒' },
  { id: '11', name: '皇家华人' },
  { id: '12', name: '精东影业' }
];

// 排序（站点 /vod/show/by/{sort}/id/{tid}/page/{p}.html）；无"全部"路由，tid 必带
const SORTS = [
  { id: 'sort:time', key: 'time', name: '最新' },
  { id: 'sort:hits', key: 'hits', name: '人气' },
  { id: 'sort:score', key: 'score', name: '评分' }
];
const PER = 36;   // 列表页固定 36 卡/页

// 已声明的 CDN 家族（与 manifest.permissions.media 对齐）；命中未知域名时写日志提醒发版
const KNOWN_CDN = ['634.tv', '97img.com', 'cdn2020.com', 'jpm3u8.vip', 'thm3u8.co', 'hs100.top',
  'cctv05.com', 'thjpg16.vip', '98jpg1.vip', 'qmjpg20.xyz'];
function cdnKnown(u) {
  const m = String(u || '').match(/^https?:\/\/([^\/]+)/i);
  if (!m) return true;
  const h = m[1].split(':')[0].toLowerCase();
  for (let i = 0; i < KNOWN_CDN.length; i++) {
    const d = KNOWN_CDN[i];
    if (h === d || h.slice(-(d.length + 1)) === '.' + d) return true;
  }
  return false;
}

// ---------- 工具 ----------
function unesc(s) {
  return String(s == null ? '' : s)
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&#x27;/gi, "'")
    .replace(/&nbsp;/g, ' ').replace(/\\\//g, '/');
}
function clean(s) {
  return unesc(String(s == null ? '' : s).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}
function abs(u) {
  u = unesc(u).trim();
  if (!u || /^(?:data|javascript|about):/i.test(u)) return '';
  if (u.indexOf('//') === 0) return 'https:' + u;
  if (/^https?:\/\//i.test(u)) return u;
  return host.url.resolve(BASE + '/', u);
}
// 封面修复：
//  · 站点新片封面落在裸 IP:port（如 23.225.11.173:8443），App 权限不允许 IP/端口 → 必须换域名
//  · /video/m3u8/YYYY/MM/DD/<hash>/vod.jpg 形态在 t27.cdn2020.com 同路径可取到（实测 200 image）
//  · /images/... 形态没有公开域名镜像 → 只能留空，交给 detail() 用 m3u8 同目录海报兜底
const IMG_MIRROR = 'https://t27.cdn2020.com';
const IMG_OK = ['thjpg16.vip', 'thjpg12.top', 'thjpg15.vip', '98jpg1.vip', '98jpg2.vip',
  'qmjpg20.xyz', 'cctv05.com', 'thm3u8.co', 'cdn2020.com', '97img.com', 'jpm3u8.vip', 'hs100.top'];
function hostAllowed(h) {
  h = String(h || '').toLowerCase();
  if (!h || /^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return false;
  for (let i = 0; i < IMG_OK.length; i++) {
    const d = IMG_OK[i];
    if (h === d || h.slice(-(d.length + 1)) === '.' + d) return true;
  }
  return false;
}
function cover(u) {
  const v = abs(u);
  if (!v) return '';
  const m = v.match(/^https?:\/\/([^\/]+)(\/[^\s]*)?$/i);
  if (!m) return '';
  const host = m[1].split(':')[0];
  const path = m[2] || '/';
  if (hostAllowed(host)) return v;
  if (path.indexOf('/video/m3u8/') === 0) return IMG_MIRROR + path;
  return '';
}
function pageNum(p) {
  const n = Number(p);
  return isFinite(n) && n > 0 ? Math.floor(n) : 1;
}

async function getText(url, referer) {
  let res;
  try {
    res = await host.http.request({
      url: url,
      method: 'GET',
      headers: {
        'User-Agent': UA,
        'Referer': referer || (BASE + '/'),
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9'
      },
      timeout: 15000
    });
  } catch (e) {
    throw host.error('E_NETWORK', '连接 634.tv 失败：' + (e && e.message ? e.message : e));
  }
  if (res.status < 200 || res.status >= 300) {
    throw host.error('E_HTTP', 'HTTP ' + res.status + ' · ' + url);
  }
  return res.body || '';
}

// ---------- 列表解析 ----------
// <a class="stui-vodlist__thumb lazyload" href="/index.php/vod/play/id/405744/sid/1/nid/1.html"
//    title="标题" data-original="封面">
const CARD = /<a[^>]*class="[^"]*stui-vodlist__thumb[^"]*"[^>]*href="([^"]+)"[^>]*title="([^"]*)"[^>]*data-original="([^"]*)"/g;

function parseList(h, p) {
  const items = [];
  const seen = {};
  let m;
  CARD.lastIndex = 0;
  while ((m = CARD.exec(h)) !== null) {
    const href = m[1] || '';
    const idm = href.match(/\/vod\/play\/id\/(\d+)\//);
    if (!idm) continue;
    const id = idm[1];
    if (seen[id]) continue;
    seen[id] = 1;
    const title = clean(m[2]);
    if (!title) continue;
    const it = { id: id, title: title, cover: cover(m[3]) };
    if (!it.cover) delete it.cover;
    items.push(it);
  }
  const hasMore = items.length > 0 && h.indexOf('/page/' + (p + 1) + '.html') >= 0;
  return { items: items, page: p, hasMore: hasMore };
}

// ---------- 详情 ----------
function parseDetail(h) {
  let title = '';
  const h1 = h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1) title = clean(h1[1]).replace(/\s+[0-9]+(\.[0-9]+)?$/, '').trim();
  if (!title) {
    const t = h.match(/<title>([^<]*)<\/title>/i);
    if (t) title = clean(t[1]).split('详情介绍')[0].trim();
  }
  let pic = '';
  const pm = h.match(/stui-content__thumb[\s\S]{0,400}?data-original="([^"]+)"/i)
    || h.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i);
  if (pm) pic = cover(pm[1]);

  const desc = [];
  const block = h.match(/stui-content__detail[\s\S]{0,1500}?<\/div>\s*<\/div>/i);
  if (block) {
    const txt = clean(block[0]);
    const keys = ['类型', '地区', '年份', '主演', '导演', '更新'];
    for (let i = 0; i < keys.length; i++) {
      const r = txt.match(new RegExp(keys[i] + '：\\s*([^\\s]+(?:\\s+[^\\s：]+)*?)(?=\\s+(?:类型|地区|年份|主演|导演|更新|简介)：|$)'));
      if (r) {
        const v = clean(r[1]);
        if (v && v !== '未知' && v !== '详情') desc.push(keys[i] + '：' + v);
      }
    }
  }
  const mk = h.match(/<meta[^>]+name="keywords"[^>]+content="([^"]*)"/i);
  if (mk) {
    const kw = clean(mk[1]).split(',').slice(0, 6).join(' · ');
    if (kw) desc.push(kw);
  }
  return { title: title, cover: pic, desc: desc.join('\n') };
}

// ---------- 播放 ----------
function parsePlayer(h) {
  const i = h.indexOf('player_aaaa');
  if (i < 0) return null;
  const s = h.indexOf('{', i);
  if (s < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let k = s; k < h.length; k++) {
    const c = h.charAt(k);
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(h.slice(s, k + 1)); } catch (e) { return null; }
      }
    }
  }
  return null;
}

// ---------- 导出 ----------
const __IDJ_PLUGIN__ = {
  async init() { },

  // 首页走 tid5(国产) + tid2(日本) 交错：这两类封面全在可用 CDN 上（麻豆/欧美新片封面在裸 IP，
  // App 无法加载，留在分类里按需进入即可）
  // 首页：麻豆(源码率最高)里挑有封面的 + 国产补足；两侧都过封面可用性筛选
  async home() {
    const h1 = await getText(BASE + '/index.php/vod/show/id/1/page/1.html');
    const h2 = await getText(BASE + '/index.php/vod/show/id/5/page/1.html');
    const a = parseList(h1, 1).items.filter(function (i) { return i.cover; });
    const b = parseList(h2, 1).items.filter(function (i) { return i.cover; });
    const items = [];
    const seen = {};
    // 麻豆(源码 720p/2Mbps)优先，国产(480p/0.3Mbps)垫后
    for (let i = 0; i < a.length && items.length < 36; i++) {
      if (!seen[a[i].id]) { seen[a[i].id] = 1; items.push(a[i]); }
    }
    for (let i = 0; i < b.length && items.length < 36; i++) {
      if (!seen[b[i].id]) { seen[b[i].id] = 1; items.push(b[i]); }
    }
    return {
      categories: CATS.map(function (c) { return { id: c.id, name: c.name }; }),
      items: items,
      hasMore: true
    };
  },

  async category(a) {
    a = a || {};
    const isFilter = a.id === '__filter';
    let tid = '1', sortKey = 'time';
    if (isFilter) {
      const fs = a.filters || [];
      for (let i = 0; i < fs.length; i++) {
        const m = String(fs[i]).match(/^(tid|sort):(.+)$/);
        if (!m) continue;
        if (m[1] === 'tid') tid = m[2];
        else sortKey = m[2];
      }
    } else if (a.id) {
      tid = String(a.id);
    }
    if (!/^\d+$/.test(tid)) throw host.error('E_PARSE', '未知分类 ' + tid);
    for (let i = 0; i < SORTS.length; i++) if (SORTS[i].key === sortKey) break;
    if (sortKey !== 'time' && sortKey !== 'hits' && sortKey !== 'score') sortKey = 'time';

    const off = isFilter ? Math.max(0, Math.floor(Number(a.offset) || 0)) : 0;
    const p = isFilter ? (Math.floor(off / PER) + 1) : pageNum(a.page);
    const url = BASE + '/index.php/vod/show/by/' + sortKey + '/id/' + tid + '/page/' + p + '.html';
    const h = await getText(url);
    const r = parseList(h, p);
    // 只有"列表容器都不在"才判改版；翻过尾页返回空是正常现象
    if (!r.items.length && p === 1 && h.indexOf('stui-vodlist') < 0) {
      throw host.error('E_PARSE', '分类页没有解析到条目，可能站点改版');
    }
    if (!isFilter) return r;

    const skip = off % PER;
    const items = skip ? r.items.slice(skip) : r.items;
    const hasMore = r.hasMore || (skip + items.length < r.items.length);
    return { items: items, page: p, hasMore: hasMore, nextOffset: off + items.length };
  },

  // 多维筛选面板：分类 × 排序（站点没有"全部"路由，tid 必带）
  async filterPanel() {
    return {
      rows: [
        { type: 'tid', name: '分类', selectType: 'single',
          items: CATS.map(function (c) { return { id: 'tid:' + c.id, name: c.name }; }) },
        { type: 'sort', name: '排序', selectType: 'single',
          items: SORTS.map(function (s) { return { id: s.id, name: s.name }; }) }
      ]
    };
  },

  // 搜索联想：/index.php/ajax/suggest?mid=1&wd=
  async suggestions(a) {
    const kw = String((a && a.keyword) || '').trim();
    const limit = Math.min(Math.max(Math.floor(Number((a && a.limit) || 10)), 1), 20);
    if (!kw) return { items: [] };
    const t = await getText(BASE + '/index.php/ajax/suggest?mid=1&wd=' + encodeURIComponent(kw));
    let d = null;
    try { d = JSON.parse(t); } catch (e) { return { items: [] }; }
    const list = (d && d.list) || [];
    const out = [];
    for (let i = 0; i < list.length && out.length < limit; i++) {
      const it = list[i] || {};
      const id = String(it.id || '');
      const title = clean(it.name);
      if (!id || !title) continue;
      const o = { id: id, title: title };
      const c = cover(it.pic);
      if (c) o.cover = c;
      out.push(o);
    }
    return { items: out };
  },

  async search(a) {
    const p = pageNum(a && a.page);
    const kw = String((a && a.keyword) || '').trim();
    if (!kw) return { items: [], page: p, hasMore: false };
    const path = p <= 1
      ? '/index.php/vod/search/wd/' + encodeURIComponent(kw) + '.html'
      : '/index.php/vod/search/page/' + p + '/wd/' + encodeURIComponent(kw) + '.html';
    const h = await getText(BASE + path);
    return parseList(h, p);
  },

  async detail(a) {
    const id = String((a && a.id) || '');
    if (!/^\d+$/.test(id)) throw host.error('E_PARSE', '非法 id');
    const h = await getText(BASE + '/index.php/vod/detail/id/' + id + '.html');
    const d = parseDetail(h);
    if (!d.title) throw host.error('E_PARSE', '详情页解析失败');
    if (!d.cover) {
      // 列表/详情封面落在裸 IP 时，用播放线路的 m3u8 同目录海报兜底（一次额外请求）
      try {
        const ph = await getText(BASE + '/index.php/vod/play/id/' + id + '/sid/1/nid/1.html');
        const pd = parsePlayer(ph);
        if (pd && pd.url) {
          const v = abs(pd.url);
          const cand = v.slice(0, v.lastIndexOf('/')) + '/vod.jpg';
          if (cdnKnown(cand) && cover(cand)) d.cover = cand;
        }
      } catch (e) { }
    }
    return {
      title: d.title,
      cover: d.cover,
      desc: d.desc,
      lines: [{ name: '默认线路', episodes: [{ id: id, name: d.title }] }]
    };
  },

  async play(a) {
    const raw = String((a && a.episodeId) || (a && a.id) || '');
    const idm = raw.match(/(\d+)/);
    if (!idm) throw host.error('E_PARSE', '非法播放 id');
    const id = idm[1];

    // 逐条线路：页面 → m3u8 → 首片字节数，换算成 kbps 后降序，最好的排第一
    const lines = [];
    let lastErr = null;
    for (let sid = 1; sid <= 3; sid++) {
      let h;
      try { h = await getText(BASE + '/index.php/vod/play/id/' + id + '/sid/' + sid + '/nid/1.html'); }
      catch (e) { lastErr = e; continue; }
      const pd = parsePlayer(h);
      if (!pd || !pd.url) { lastErr = lastErr || host.error('E_PARSE', 'sid' + sid + ' 没有播放地址'); continue; }
      const url = abs(pd.url);
      if (!url) continue;
      const from = pd.from ? String(pd.from).toUpperCase() : 'HLS';

      let kbps = 0;
      try {
        const m8 = await getText(url);
        const tgt = Number((m8.match(/TARGETDURATION:(\d+)/) || [0, 10])[1]) || 10;
        const arr = m8.split('\n');
        let seg = '';
        for (let i = 0; i < arr.length; i++) {
          const t = arr[i].trim();
          if (t && t.charAt(0) !== '#') { seg = t; break; }
        }
        if (seg) {
          const segUrl = seg.indexOf('http') === 0 ? seg : url.slice(0, url.lastIndexOf('/') + 1) + seg;
          const r = await host.http.request({ url: segUrl, method: 'GET', headers: { 'User-Agent': UA, 'Referer': BASE + '/' }, timeout: 8000 });
          if (r && r.body) kbps = Math.round(String(r.body).length * 8 / tgt / 1000);
        }
      } catch (e) { }

      const label = kbps > 0 ? from + ' · ' + (kbps >= 1000 ? (kbps / 1000).toFixed(1) + 'Mbps' : kbps + 'kbps') : from;
      lines.push({ kbps: kbps, stream: { name: label, url: url, format: 'hls', headers: { 'Referer': BASE + '/', 'User-Agent': UA } } });
    }
    if (!lines.length) throw lastErr || host.error('E_PARSE', '所有线路都没有拿到播放地址');
    lines.sort(function (x, y) { return y.kbps - x.kbps; });

    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const st = lines[i].stream;
      if (!cdnKnown(st.url)) {
        try { host.log('⚠ 未声明 CDN：' + st.url.split('/')[2]); } catch (e) { }
      }
      out.push(st);
    }
    return { streams: out };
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
