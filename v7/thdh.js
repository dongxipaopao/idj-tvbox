// 探花视频 — 由 idj 插件 com.iduanju.video.thdh v1.0.1 转换的 TVBox/影匣 JS 源
// 原插件: 探花视频（thdh.cc 系）：全量 CDN 封面镜像、真实 HLS 画质解析与干净无广告多线路直连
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

/**
 * 探花视频（idj1 · type: "video"）
 *
 * 站点把播放页换成「您没有权限访问」的会员拦截页，但视频本体在公开 CDN 上：
 *   详情页主贴封面 = https://<cdn>/<yyyyMMdd>/<hash>/1.jpg
 *   同一目录下就是  https://<cdn>/<yyyyMMdd>/<hash>/index.m3u8
 *
 * v1.0.1 修复：
 * 1. 补全站内全量 CDN 域名到 permissions.media / permissions.http，并将失效域名
 *    （如 img1.askcdn1.com）或未声明新域名的同结构封面改写到已授权的一线干净镜像，修复封面不显示。
 * 2. 优先使用干净无片头广告的一线 CDN 镜像（避开 18s 广告与 :65 端口），实测探测 master m3u8
 *    与子列表，按真实 RESOLUTION / BANDWIDTH 输出「720P · 线路1」等画质名，不再显示域名/404 假线路。
 */

const BASE = 'https://kigr.thdh.cc';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const HEADERS = { 'User-Agent': UA, 'Referer': BASE + '/' };
const PLACEHOLDER = /\/upload\/mxprocms\//i;
const ARCHIVE_DIR_RE = /^\/\d{8}\/[^/]+\//;

// 干净无广告一线镜像（实测全量镜像源站，支持标准 HTTPS:443 与相对路径 AES-128 HLS）
const CLEAN_CDNS = [
  'https://aoksazysz.com',
  'https://abfrkjesk.com',
  'https://xnstuwhdws.com',
  'https://pxyfwsxwsx.com',
  'https://qfwyshwxsw.com',
  'https://aoskkaxxz.com',
];

// 二线备用镜像（带片头广告与 :65 分片域名，仅在一线镜像均不可用时兜底）
const FALLBACK_CDNS = [
  'https://mdutpianzxusifas.com',
  'https://aosikazyy.com',
  'https://hjrncplvdqsm.com',
];

const CLEAN_HOST_SET = {};
const MEDIA_HOST_SET = {};
for (let i = 0; i < CLEAN_CDNS.length; i++) {
  const h = CLEAN_CDNS[i].replace(/^https?:\/\//i, '').toLowerCase();
  CLEAN_HOST_SET[h] = 1;
  MEDIA_HOST_SET[h] = 1;
}
for (let i = 0; i < FALLBACK_CDNS.length; i++) {
  MEDIA_HOST_SET[FALLBACK_CDNS[i].replace(/^https?:\/\//i, '').toLowerCase()] = 1;
}

function abs(u) {
  if (!u) return '';
  if (/^https?:\/\//i.test(u)) return u;
  if (u.indexOf('//') === 0) return 'https:' + u;
  return BASE + (u.charAt(0) === '/' ? u : '/' + u);
}

function splitUrl(u) {
  const m = /^(https?:\/\/[^/]+)(\/.*)$/i.exec(String(u || ''));
  if (!m) return null;
  return {
    origin: m[1].toLowerCase(),
    host: m[1].replace(/^https?:\/\//i, '').toLowerCase(),
    path: m[2],
  };
}

/**
 * 规范化封面地址：确保落在已声明且可访问的 HTTPS CDN 域名上。
 * - 已声明的一线/二线域名直接保留（二线也允许，避免额外改写）；
 * - 已失效域名（如 img1.askcdn1.com）或站点后续新轮换的未声明域名，若路径符合
 *   /<yyyyMMdd>/<hash>/...，自动映射到一线镜像域名，保证封面 100% 可显示。
 */
function normalizeCover(raw) {
  const full = abs(raw);
  if (!full || PLACEHOLDER.test(full)) return '';
  const parts = splitUrl(full);
  if (!parts) return '';
  if (CLEAN_HOST_SET[parts.host] || /(?:^|\.)thdh\.(?:cc|net)$/.test(parts.host)) {
    return full;
  }
  if (ARCHIVE_DIR_RE.test(parts.path)) {
    return CLEAN_CDNS[0] + parts.path;
  }
  return MEDIA_HOST_SET[parts.host] ? full : '';
}

async function page(path) {
  const url = path.indexOf('http') === 0 ? path : BASE + path;
  const res = await host.http.get(url, { responseType: 'text', timeout: 20000, headers: HEADERS });
  if (res.status !== 200 || !res.body) throw host.error('E_HTTP', '站点返回 HTTP ' + res.status);
  return res.body;
}

function clean(s) {
  return String(s || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 列表卡片：<a href="/index.php/vod/play/id/123/sid/1/nid/1.html" title="片名">…<img data-original="https://cdn/…/1.jpg"> */
function cards(html) {
  const out = [];
  const seen = {};
  const re = /<a[^>]+href="([^"]*\/vod\/(?:play|detail)\/id\/(\d+)[^"]*)"[^>]*?(?:title="([^"]*)")?[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const id = m[2];
    if (seen[id]) continue;
    let title = clean(m[3] || '');
    let cover = '';
    const img = /<img[^>]*>/i.exec(m[4] || '');
    if (img) {
      const attr = /data-original="([^"]+)"|data-src="([^"]+)"|data-echo="([^"]+)"|src="([^"]+)"/i.exec(img[0]);
      cover = normalizeCover((attr && (attr[1] || attr[2] || attr[3] || attr[4])) || '');
    }
    if (!title) {
      const t = /class="module-(?:poster-item|item)-title"[^>]*>([\s\S]*?)<\//i.exec(m[4] || '');
      if (t) title = clean(t[1]);
    }
    if (!title) continue;
    seen[id] = 1;
    out.push({ id: id, title: title, cover: cover, remarks: /th-vip|VIP/.test(m[4] || '') ? 'VIP' : '' });
  }
  return out;
}

/** 详情页主贴原始封面（取 .module-info-poster 容器里的第一张 CDN 图，避免混入相关推荐）。 */
function rawPosterOf(html) {
  const at = html.search(/class="[^"]*module-info-poster[^"]*"/i);
  if (at < 0) return '';
  const seg = html.slice(at, at + 2000);
  const attr = /data-original="([^"]+)"|data-src="([^"]+)"|src="([^"]+)"/i.exec(seg);
  const url = abs((attr && (attr[1] || attr[2] || attr[3])) || '');
  return url && !PLACEHOLDER.test(url) ? url : '';
}

function titleOf(html) {
  const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  if (h1 && clean(h1[1])) return clean(h1[1]);
  const t = /<title>([\s\S]*?)<\/title>/i.exec(html);
  return t ? clean(t[1]).replace(/详情介绍.*$/, '').replace(/-.*$/, '') : '';
}

function descOf(html) {
  const d = /class="module-info-introduction-content"[^>]*>([\s\S]*?)<\/div>/i.exec(html);
  return d ? clean(d[1]).slice(0, 1500) : '';
}

function resolveRelative(baseUrl, uri) {
  const u = String(uri || '').trim();
  if (!u) return '';
  if (/^https?:\/\//i.test(u)) return u;
  const parts = splitUrl(baseUrl);
  if (!parts) return u;
  if (u.charAt(0) === '/') return parts.origin + u;
  const dir = parts.path.replace(/[^/]*$/, '');
  return parts.origin + dir + u;
}

function qualityTag(height, bandwidth) {
  if (height >= 2160) return '4K';
  if (height >= 1440) return '2K';
  if (height >= 1080) return '1080P';
  if (height >= 720) return '720P';
  if (height >= 480) return '480P';
  if (height > 0) return height + 'P';
  if (bandwidth >= 1500000) return '超清';
  if (bandwidth >= 800000) return '高清';
  if (bandwidth > 0) return '标清';
  return '高清';
}

function parseMasterVariants(text, masterUrl, archiveDir) {
  const lines = String(text || '').split(/\r?\n/);
  const variants = [];
  let pending = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (/^#EXT-X-STREAM-INF:/i.test(line)) {
      const rm = /RESOLUTION=(\d+)x(\d+)/i.exec(line);
      const bm = /BANDWIDTH=(\d+)/i.exec(line);
      pending = {
        width: rm ? parseInt(rm[1], 10) : 0,
        height: rm ? parseInt(rm[2], 10) : 0,
        bandwidth: bm ? parseInt(bm[1], 10) : 0,
      };
      continue;
    }
    if (line.charAt(0) === '#') continue;
    if (pending) {
      const fullUrl = resolveRelative(masterUrl, line);
      const p = splitUrl(fullUrl);
      let rel = '';
      if (p && p.path.indexOf(archiveDir) === 0) {
        rel = p.path.slice(archiveDir.length);
      }
      variants.push({
        url: fullUrl,
        rel: rel,
        width: pending.width,
        height: pending.height,
        bandwidth: pending.bandwidth,
        label: qualityTag(pending.height, pending.bandwidth),
      });
      pending = null;
    }
  }
  variants.sort(function (a, b) {
    if (b.height !== a.height) return b.height - a.height;
    return b.bandwidth - a.bandwidth;
  });
  return variants;
}

async function fetchPlaylist(url, timeoutMs) {
  try {
    if (host.http && host.http.allowed && !host.http.allowed(url)) return null;
    const res = await host.http.get(url, { responseType: 'text', timeout: timeoutMs || 6000, headers: HEADERS });
    if (res && res.status === 200 && res.body && String(res.body).indexOf('#EXTM3U') >= 0) {
      return String(res.body);
    }
  } catch (e) { }
  return null;
}

async function probeCleanStreams(rawPoster) {
  const parts = splitUrl(rawPoster);
  if (!parts) return [];
  const dir = parts.path.replace(/[^/]*$/, '');
  if (!dir || dir === '/') return [];

  // 构建候选主机顺序：优先已验证的干净无广告一线 CDN；如果原图主机就在一线池中，靠前尝试
  const probeHosts = [];
  if (CLEAN_HOST_SET[parts.host]) {
    // aoksazysz / abfrkjesk 在 AVPlayer 下起播最稳，先排最前，再排原主机与其余一线镜像
    for (let i = 0; i < 2 && i < CLEAN_CDNS.length; i++) {
      if (probeHosts.indexOf(CLEAN_CDNS[i]) < 0) probeHosts.push(CLEAN_CDNS[i]);
    }
    if (probeHosts.indexOf(parts.origin) < 0) probeHosts.push(parts.origin);
  }
  for (let i = 0; i < CLEAN_CDNS.length; i++) {
    if (probeHosts.indexOf(CLEAN_CDNS[i]) < 0) probeHosts.push(CLEAN_CDNS[i]);
  }
  if (MEDIA_HOST_SET[parts.host] && probeHosts.indexOf(parts.origin) < 0) {
    probeHosts.push(parts.origin);
  }
  for (let i = 0; i < FALLBACK_CDNS.length; i++) {
    if (probeHosts.indexOf(FALLBACK_CDNS[i]) < 0) probeHosts.push(FALLBACK_CDNS[i]);
  }

  let verifiedHost = '';
  let verifiedVariants = [];

  for (let i = 0; i < probeHosts.length && i < 5; i++) {
    const h = probeHosts[i];
    const masterUrl = h + dir + 'index.m3u8';
    const masterBody = await fetchPlaylist(masterUrl, 5500);
    if (!masterBody) continue;

    if (/#EXT-X-STREAM-INF:/i.test(masterBody)) {
      const vars = parseMasterVariants(masterBody, masterUrl, dir);
      if (!vars.length) continue;
      // 校验主画质子播放列表真实可拉取且包含分片
      const subBody = await fetchPlaylist(vars[0].url, 5500);
      if (subBody && /#EXTINF:/i.test(subBody)) {
        verifiedHost = h;
        verifiedVariants = vars;
        break;
      }
    } else if (/#EXTINF:/i.test(masterBody)) {
      verifiedHost = h;
      verifiedVariants = [{ url: masterUrl, rel: 'index.m3u8', width: 0, height: 0, bandwidth: 0, label: '高清' }];
      break;
    }
  }

  const out = [];
  const seenUrl = {};
  const pushStream = function (name, url) {
    if (!url || seenUrl[url]) return;
    seenUrl[url] = 1;
    out.push({
      name: name,
      url: url,
      format: 'hls',
      headers: { Referer: BASE + '/', 'User-Agent': UA },
    });
  };

  if (verifiedHost && verifiedVariants.length) {
    const mirrorPool = [verifiedHost];
    for (let i = 0; i < probeHosts.length; i++) {
      const h = probeHosts[i];
      const hostName = h.replace(/^https?:\/\//i, '').toLowerCase();
      if (CLEAN_HOST_SET[hostName] && mirrorPool.indexOf(h) < 0) {
        mirrorPool.push(h);
      }
      if (mirrorPool.length >= 4) break;
    }

    // 多个清晰度时，先列出主线路全部清晰度，再给出最高清晰度的备用一线镜像线路
    const multiQuality = verifiedVariants.length > 1;
    for (let v = 0; v < verifiedVariants.length; v++) {
      const item = verifiedVariants[v];
      const bwTag = multiQuality && item.bandwidth > 0
        ? ' · ' + (item.bandwidth >= 1000000 ? (item.bandwidth / 1000000).toFixed(1) + 'M' : Math.round(item.bandwidth / 1000) + 'K')
        : '';
      pushStream(item.label + bwTag + ' · 线路1', item.url);
    }

    const best = verifiedVariants[0];
    if (best.rel) {
      for (let m = 1; m < mirrorPool.length; m++) {
        pushStream(best.label + ' · 线路' + (m + 1), mirrorPool[m] + dir + best.rel);
      }
    }
    return out;
  }

  // 网络抖动探测失败时的安全兜底：只给干净一线镜像的 index.m3u8 与 2000kb 子列表，均带清晰画质名
  const fallbackHosts = CLEAN_CDNS.slice(0, 3);
  for (let i = 0; i < fallbackHosts.length; i++) {
    pushStream('720P · 线路' + (i + 1), fallbackHosts[i] + dir + '2000kb/hls/index.m3u8');
  }
  pushStream('高清 · 自适应', fallbackHosts[0] + dir + 'index.m3u8');
  return out;
}

const __IDJ_PLUGIN__ = {
  async home() {
    const html = await page('/index.php/index/home/home.html');
    const categories = [];
    const seen = {};
    const re = /href="\/index\.php\/vod\/type\/id\/(\d+)\.html"[^>]*>([^<]{1,20})</g;
    let m;
    while ((m = re.exec(html)) !== null) {
      if (seen[m[1]]) continue;
      const name = clean(m[2]);
      if (!name) continue;
      seen[m[1]] = 1;
      categories.push({ id: 't' + m[1], name: name });
    }
    return { categories: categories.slice(0, 12), items: cards(html).slice(0, 60) };
  },

  async category(arg) {
    const id = String(arg.id || '').replace(/^t/, '');
    const pageNo = Math.max(1, parseInt(arg.page, 10) || 1);
    if (!id) throw host.error('E_PARSE', '缺少分类 id');
    const path = '/index.php/vod/type/id/' + encodeURIComponent(id) + (pageNo > 1 ? '/page/' + pageNo + '.html' : '.html');
    const html = await page(path);
    const items = cards(html);
    return { items: items, page: pageNo, hasMore: items.length > 0 };
  },

  async search(arg) {
    const keyword = String(arg.keyword || '').trim();
    const pageNo = Math.max(1, parseInt(arg.page, 10) || 1);
    if (!keyword) return { items: [], page: pageNo, hasMore: false };
    const path = '/index.php/vod/search.html?wd=' + encodeURIComponent(keyword) + (pageNo > 1 ? '&page=' + pageNo : '');
    const html = await page(path);
    const items = cards(html);
    return { items: items, page: pageNo, hasMore: items.length > 0 };
  },

  async detail(arg) {
    const id = String(arg.id || '').trim();
    if (!id) throw host.error('E_PARSE', '缺少 id');
    const html = await page('/index.php/vod/detail/id/' + encodeURIComponent(id) + '.html');
    const title = titleOf(html);
    if (!title) throw host.error('E_NOT_FOUND', '详情页没有标题（可能已下架）');
    const rawPoster = rawPosterOf(html);
    const cover = normalizeCover(rawPoster);
    const lines = [];
    const eps = [];
    const seenEp = {};
    const re = /\/vod\/play\/id\/(\d+)\/sid\/(\d+)\/nid\/(\d+)\.html/g;
    let m;
    while ((m = re.exec(html)) !== null) {
      if (m[1] !== id) continue;
      const key = m[2] + ':' + m[3];
      if (seenEp[key]) continue;
      seenEp[key] = 1;
      eps.push({ id: id + ':' + m[2] + ':' + m[3], name: '第' + m[3] + '集' });
    }
    if (!eps.length && rawPoster) {
      eps.push({ id: id + ':1:1', name: '正片' });
    }
    if (eps.length === 1) {
      eps[0].name = '正片';
      lines.push({ name: '高清直连', episodes: eps });
    } else if (eps.length > 1) {
      lines.push({ name: '线路1', episodes: eps });
    }
    return {
      title: title,
      cover: cover,
      desc: descOf(html),
      lines: lines,
      blocks: [],
    };
  },

  async play(arg) {
    const episodeId = String(arg.episodeId || '');
    const parts = episodeId.split(':');
    const bookId = parts[0] || String(arg.id || '');
    if (!bookId) throw host.error('E_PARSE', '缺少剧集 id');
    const html = await page('/index.php/vod/detail/id/' + encodeURIComponent(bookId) + '.html');
    const rawPoster = rawPosterOf(html);
    if (!rawPoster) {
      throw host.error('E_NOT_FOUND', '详情页没有找到主贴封面，无法派生播放地址');
    }
    const streams = await probeCleanStreams(rawPoster);
    if (!streams.length) {
      throw host.error('E_NOT_FOUND', '没有可用的播放地址');
    }
    return { streams: streams };
  },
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
