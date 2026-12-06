# 央视频直播 for 影匣 (tvbox-silicon) — Python spider, live only (v1.4).
# Ported from ysp-live-v11.3-fused.py (the APTV gateway Yoshida confirmed working
# on 2026-12-04): the BK signing chain (cKey/TEA -> bkliveinfo -> playlist) is
# carried over verbatim; the standalone HTTP server shell is replaced by the
# spider's own loopback proxy (playlists and segments are relayed through
# proxy(), with Range-resume on truncated segment downloads — the fix that made
# the gateway stable). No subprocess, no third-party packages: stdlib only.
import base64
import binascii
import hashlib
import hmac as _hmac
import http.client
import json
import os
import random
import re
import struct
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import collections

def log(msg, min_interval=0.0):
    try:
        print('[ysp] ' + str(msg), flush=True)
    except Exception:
        pass

class YsptpError (Exception ):
    pass


class BroadcastRestricted(RuntimeError):
    pass


class InvalidMediaPlaylist(RuntimeError):
    pass


_CK_PLATFORM =4330403


_CK_APPVER ='V8.22.1035.3031'


_CK_TEA =bytes .fromhex ('59b2f7cf725ef43c34fdd7c123411ed3')


_CK_GTEA =bytes .fromhex ('110DBEC10C23E7D2E56A1CAD6914EF1B')


_CK_XOR =bytes ([132 ,46 ,237 ,8 ,240 ,102 ,230 ,234 ,72 ,180 ,202 ,169 ,145 ,237 ,111 ,243 ])


_CK_GXOR =bytes ([179 ,201 ,83 ,160 ,105 ,19 ,173 ,77 ])


def _u32 (v ):
    return v &4294967295


def _tea_blk (blk ,key ):
    y ,z =struct .unpack ('>2I',blk )
    k =struct .unpack ('>4I',key )
    s =0 
    for _ in range (16 ):
        s =_u32 (s +2654435769 )
        y =_u32 (y +_u32 (_u32 (_u32 (z <<4 )+k [0 ])^_u32 (z +s )^_u32 ((z >>5 )+k [1 ])))
        z =_u32 (z +_u32 (_u32 (_u32 (y <<4 )+k [2 ])^_u32 (y +s )^_u32 ((y >>5 )+k [3 ])))
    return struct .pack ('>2I',y ,z )


def _cksum (buf ):
    v =0 
    for b in buf :
        v =131 *v +b &2147483647 
    return v


def _tea_pkt (data ,key ):
    pad =(8 -(len (data )+10 )%8 )%8 
    plain =bytes ([os .urandom (1 )[0 ]&248 |pad ])+os .urandom (pad )+os .urandom (2 )+data +bytes (7 )
    out ,pp ,pc =(b'',bytes (8 ),bytes (8 ))
    for off in range (0 ,len (plain ),8 ):
        mixed =bytes ((a ^b for a ,b in zip (plain [off :off +8 ],pc )))
        enc =_tea_blk (mixed ,key )
        cipher =bytes ((a ^b for a ,b in zip (enc ,pp )))
        out +=cipher 
        pp ,pc =(mixed ,cipher )
    return out


def _lp (s ):
    d =s .encode ()if isinstance (s ,str )else s 
    return struct .pack ('>H',len (d ))+d


def _ck_guard (ts ,guid ):
    def tail (v ):
        t =str (v )
        return t [-5 :]if len (t )>=5 else ''
    body =struct .pack ('>I',ts )+_lp (tail (guid ))+_lp (tail ('null'))+_lp (tail ('null'))+_lp ('-1')
    plain =_lp (body )
    enc =_tea_pkt (plain ,_CK_GTEA )+struct .pack ('>I',_cksum (plain ))
    enc =bytes ((a ^_CK_GXOR [i &7 ]for i ,a in enumerate (enc )))
    return enc .hex ().upper ()


def _ckey (channel_id ):
    ts =int (time .time ())
    guid =os .urandom (16 ).hex ()
    guard =_ck_guard (ts ,guid )
    uid =os .urandom (4 ).hex ().upper ()
    body =bytes .fromhex ('0000004200000004000004d2')+struct .pack ('>I',_CK_PLATFORM )+struct .pack ('>I',0 )+struct .pack ('>I',ts )+_lp ('dcgh')+_lp ('_zj1A5Gh6QYcxWjIUGos2w==')+_lp (_CK_APPVER )+_lp (str (channel_id ))+_lp (guid )+struct .pack ('>I',1 )+struct .pack ('>I',1 )+_lp (uid )+_lp ('nil')+_lp ('57eab0c4-2c58-44c6-8ae9-dd2757525dc5')+_lp ('nil')+_lp ('v0.1.000')+_lp ('com.cctv.yangshipin.app.iphone')+_lp (str (_CK_PLATFORM ))+_lp ('ex_json_bus')+_lp ('ex_json_vs')+_lp (guard )
    pkt =bytearray (struct .pack ('>H',len (body ))+body )
    pkt [18 :22 ]=struct .pack ('>I',_cksum (bytes (pkt )))
    pkt =bytes (pkt )
    enc =_tea_pkt (pkt ,_CK_TEA )+struct .pack ('>I',_cksum (pkt ))
    enc =bytes ((a ^_CK_XOR [i &15 ]for i ,a in enumerate (enc )))
    b64 =base64 .b64encode (enc ).decode ().replace ('+','_').replace ('/','-').rstrip ('=')
    return {'cKey':'--01'+b64 ,'guid':guid ,'ts':ts ,'flowId':'%s_%d'%(uuid .uuid4 ().hex .upper (),_CK_PLATFORM )}


_BK_H264 =base64 .b64encode (b'H(30:1080,60:1080|30:1080,60:1080)').decode ()


class ApiFlowLimiter :
    def __init__ (self ,min_interval_ms :int =700 ,jitter_ms :int =250 ):
        self .min_interval =min_interval_ms /1000.0 
        self .jitter =jitter_ms /1000.0 
        self .lock =threading .Lock ()
        self .last_call =0.0 
    def wait_slot (self ):
        with self .lock :
            now =time .time ()
            target_delay =self .min_interval +random .uniform (0.0 ,self .jitter )
            diff =now -self .last_call 
            if diff <target_delay :
                time .sleep (target_delay -diff )
            self .last_call =time .time ()


def bk_playurls (channel_id ,live_pid ,defn ='fhd'):
    global_flow_limiter.wait_slot()
    t =_ckey (channel_id )
    q =urllib .parse .urlencode ({'atime':'120','livepid':live_pid ,'cnlid':channel_id ,'appVer':_CK_APPVER ,'app_version':'300090','caplv':'1','cmd':'2','defn':defn ,'device':'iPhone','encryptVer':'4.2','getpreviewinfo':'0','hevclv':'0','lang':'zh-Hans_CN','livequeue':'0','logintype':'1','nettype':'1','newnettype':'1','newplatform':str (_CK_PLATFORM ),'platform':str (_CK_PLATFORM ),'sdtfrom':'v3021','spacode':'23','spaudio':'1','spdemuxer':'6','spdrm':'2','spdynamicrange':'1','spflv':'1','spflvaudio':'1','sphdrfps':'60','sphttps':'1','spvcode':_BK_H264 ,'spvideo':'4','stream':'1','system':'1','sysver':'ios18.2.1','uhd_flag':'0','cKey':t ['cKey'],'guid':t ['guid'],'fntick':str (t ['ts']),'flowid':t ['flowId'],'playbacktime':'0'})
    req =urllib .request .Request ('https://bkliveinfo.ysp.cctv.cn/?'+q ,headers ={'User-Agent':'qqlive','Accept':'application/json'})
    with urllib .request .urlopen (req ,timeout =5 )as r :
        p =json .loads (r .read ().decode ())
    if int (p .get ('iretcode',-1 ))!=0 :
        reason = str(p.get('errinfo', ''))
        if '地区' in reason and '版权' in reason:
            raise BroadcastRestricted(reason)
        if "版权方" in reason and "暂停提供直播" in reason:
            raise BroadcastRestricted(reason)
        raise RuntimeError('iretcode=%s %s' % (p.get('iretcode'), reason))
    urls =[]
    if p .get ('playurl'):
        urls .append (p ['playurl'])
    bu =p .get ('backurl_list')or p .get ('backurlList')or p .get ('backurl')
    if isinstance (bu ,list ):
        for it in bu :
            urls .append (it if isinstance (it ,str )else it .get ('url')or it .get ('playurl')or '')
    elif isinstance (bu ,str ):
        urls.extend(x.strip() for x in re.split(r'[;,]\s*(?=https?://)', bu) if x.strip())
    urls =[u for u in dict .fromkeys (urls )if u and '.cctv.'in u ]
    if not urls :
        raise RuntimeError ('no playurl')
    return urls


def fetch_abs_playlist (url ,depth =0, *, timeout=10):
    req =urllib .request .Request (url ,headers ={'User-Agent':'qqlive','Referer':'https://live.cctv.cn/','Accept':'application/vnd.apple.mpegurl,application/json,*/*'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        text =r .read ().decode ('utf-8','replace')
        final =r .geturl ()
    if depth <2 :
        lines =text .splitlines ()
        for i ,ln in enumerate (lines ):
            if ln .strip ().startswith ('#EXT-X-STREAM-INF'):
                for j in range (i +1 ,len (lines )):
                    s =lines [j ].strip ()
                    if s and (not s .startswith ('#')):
                        return fetch_abs_playlist(urllib.parse.urljoin(final, s), depth + 1, timeout=timeout)
                break 
    out =[]
    for ln in text .splitlines ():
        s =ln .strip ()
        if s and (not s .startswith ('#')):
            out .append (urllib .parse .urljoin (final ,s ))
        else :
            out.append(re.sub(r'\bURI="([^"]+)"', lambda m: 'URI="' + urllib.parse.urljoin(final, m[1]) + '"', ln))
    return '\n'.join (out )


class MediaRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


media_opener = urllib.request.build_opener(MediaRedirectHandler())


loopback_media_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), MediaRedirectHandler())


def open_media(url, headers, *, method="GET", timeout=20):
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise YsptpError("invalid media URL")
    req = urllib.request.Request(url, headers=headers, method=method)
    try:
        opener = loopback_media_opener if parts.hostname in ('127.0.0.1', 'localhost', '::1') else media_opener
        return opener.open(req, timeout=timeout)
    except urllib.error.HTTPError as response:
        return response


def is_engine_media_host(host):
    return any(host == suffix[1:] or host.endswith(suffix) for suffix in ALLOWED_ENGINE_PROXY_SUFFIXES)


DEFAULT_CHANNELS =[
('cctv1','CCTV-1 综合','2024078201','600001859','fhd'),
('cctv2','CCTV-2 财经','2024075401','600001800','fhd'),
('cctv3','CCTV-3 综艺','2024068501','600001801','fhd'),
('cctv4','CCTV-4 中文国际','2029797101','600001814','fhd'),
('cctv5','CCTV-5 体育','2024078401','600001818','fhd'),
('cctv5p','CCTV-5+ 体育赛事','2024078001','600001817','fhd'),
('cctv6','CCTV-6 电影','2013693901','600108442','fhd'),
('cctv7','CCTV-7 国防军事','2024072001','600004092','fhd'),
('cctv8','CCTV-8 电视剧','2029793001','600001803','fhd'),
('cctv9','CCTV-9 纪录','2024078601','600004078','fhd'),
('cctv10','CCTV-10 科教','2024078701','600001805','fhd'),
('cctv11','CCTV-11 戏曲','2027248701','600001806','fhd'),
('cctv12','CCTV-12 社会与法','2027248801','600001807','fhd'),
('cctv13','CCTV-13 新闻','2029797201','600001811','fhd'),
('cctv14','CCTV-14 少儿','2027248901','600001809','fhd'),
('cctv15','CCTV-15 音乐','2027249001','600001815','fhd'),
('cctv16','CCTV-16 奥林匹克','2027249101','600098637','fhd'),
('cctv164k','CCTV-16 4K','2027249301','600099502','fhd'),
('cctv17','CCTV-17 农业农村','2027249401','600001810','fhd'),
('cctv4k','CCTV-4K 超高清','2029810301','600002264','fhd'),
('cctv8k','CCTV-8K 超高清','2026774101','600156816','fhd'),
('cgtn','CGTN','2024181701','600014550','fhd'),
('cgtnfr','CGTN 法语','2024181801','600084704','fhd'),
('cgtnru','CGTN 俄语','2024181901','600084758','fhd'),
('cgtnar','CGTN 阿拉伯语','2024182001','600084782','fhd'),
('cgtnes','CGTN 西班牙语','2024182101','600084744','fhd'),
('cgtndoc','CGTN 纪录','2024182301','600084781','fhd'),
('cctvfyjc','CCTV 风云剧场','2025637102','600099658','shd'),
('cctvdyjc','CCTV 第一剧场','2026874202','600099655','shd'),
('cctvhjjc','CCTV 怀旧剧场','2026874302','600099620','shd'),
('bjws','北京卫视','2024052703','600002309','fhd'),
('jsws','江苏卫视','2024171103','600002521','fhd'),
('dfws','东方卫视','2024054503','600002483','fhd'),
('zjws','浙江卫视','2024054703','600002520','fhd'),
('hnws','湖南卫视','2024054803','600002475','fhd'),
('hbws','湖北卫视','2024171203','600002508','fhd'),
('gdws','广东卫视','2024060903','600002485','fhd'),
('gxws','广西卫视','2024060703','600002509','fhd'),
('hljws','黑龙江卫视','2029797003','600002498','fhd'),
('hainanws','海南卫视','2024055603','600002506','fhd'),
('cqws','重庆卫视','2024061103','600002531','fhd'),
('szws','深圳卫视','2024061303','600002481','fhd'),
('scws','四川卫视','2024061403','600002516','fhd'),
('henanws','河南卫视','2029797303','600002525','fhd'),
('dnws','东南卫视','2024061503','600002484','fhd'),
('gzws','贵州卫视','2024061603','600002490','fhd'),
('jxws','江西卫视','2024061703','600002503','fhd'),
('lnws','辽宁卫视','2024171303','600002505','fhd'),
('ahws','安徽卫视','2024171403','600002532','fhd'),
('hebws','河北卫视','2024171503','600002493','fhd'),
('sdws','山东卫视','2029787903','600002513','fhd'),
('tjws','天津卫视','2019927003','600152137','fhd'),
('jlws','吉林卫视','2025561503','600190405','fhd'),
('saxws','陕西卫视','2029795103','600190400','fhd'),
('nxws','宁夏卫视','2025608503','600190737','fhd'),
('nmgws','内蒙古卫视','2025561203','600190401','fhd'),
('ynws','云南卫视','2025561303','600190402','fhd'),
('shanxiws','山西卫视','2025560803','600190407','fhd'),
('gsws','甘肃卫视','2025561703','600190408','fhd'),
('qhws','青海卫视','2025559103','600190406','fhd'),
('xizangws','西藏卫视','2025558003','600190403','fhd'),
('xjws','新疆卫视','2050898603','600152138','fhd'),
('cetv1','CETV-1','2022823801','600171827','fhd'),
('guoxue','国学频道','2029360403','600213139','fhd')
]


ALIAS_MAP ={
'anhuiws':'ahws','beijingws':'bjws','cctv16hd':'cctv16','cctv5plus':'cctv5p',
'cctvdiyijuchang':'cctvdyjc','cctvfengyunjuchang':'cctvfyjc','cctvhuaijiujuchang':'cctvhjjc',
'cgtnalaboyu':'cgtnar','cgtneyu':'cgtnru','cgtnfayu':'cgtnfr','cgtnwaiyujilu':'cgtndoc',
'cgtnxibanyayu':'cgtnes','chongqingws':'cqws','dongfangws':'dfws','fujiandongnanws':'dnws',
'guangdongws':'gdws','guangxiws':'gxws','guizhouws':'gzws','hebeiws':'hebws',
'heilongjiangws':'hljws','hubeiws':'hbws','hunanws':'hnws','jiangsuws':'jsws',
'jiangxiws':'jxws','jilinws':'jlws','liaoningws':'lnws','neimengguws':'nmgws',
'ningxiaws':'nxws','qinghaiws':'qhws','shandongws':'sdws','shannxiws':'saxws',
'shenzhenws':'szws','sichuanws':'scws','tianjinws':'tjws','xinjiangws':'xjws',
'yunnanws':'ynws','zhejiangws':'zjws'
}


TVG_IDS ={
'cctv1':'CCTV1','cctv2':'CCTV2','cctv3':'CCTV3','cctv4':'CCTV4',
'cctv5':'CCTV5','cctv5p':'CCTV5+','cctv6':'CCTV6','cctv7':'CCTV7',
'cctv8':'CCTV8','cctv9':'CCTV9','cctv10':'CCTV10','cctv11':'CCTV11',
'cctv12':'CCTV12','cctv13':'CCTV13','cctv14':'CCTV14','cctv15':'CCTV15',
'cctv16':'CCTV16','cctv164k':'CCTV16','cctv17':'CCTV17','cctv4k':'CCTV4K',
'cctv8k':'CCTV-8K','cgtn':'CGTN英语','cgtnfr':'CGTN法语','cgtnru':'CGTN俄语',
'cgtnar':'CGTN阿语','cgtnes':'CGTN西语','cgtndoc':'CGTN纪录',
'cctvdyjc':'CCTV第一剧场','cctvfyjc':'CCTV风云剧场','cctvhjjc':'CCTV怀旧剧场',
'cetv1':'CETV1','bjws':'北京卫视','jsws':'江苏卫视','dfws':'东方卫视',
'zjws':'浙江卫视','hnws':'湖南卫视','hbws':'湖北卫视','gdws':'广东卫视',
'gxws':'广西卫视','hljws':'黑龙江卫视','hainanws':'海南卫视','cqws':'重庆卫视',
'szws':'深圳卫视','scws':'四川卫视','henanws':'河南卫视','dnws':'东南卫视',
'gzws':'贵州卫视','jxws':'江西卫视','lnws':'辽宁卫视','ahws':'安徽卫视',
'hebws':'河北卫视','sdws':'山东卫视','tjws':'天津卫视','jlws':'吉林卫视',
'saxws':'陕西卫视','nxws':'宁夏卫视','nmgws':'内蒙古卫视','ynws':'云南卫视',
'shanxiws':'山西卫视','qhws':'青海卫视','xizangws':'西藏卫视','xjws':'新疆卫视',
'gsws':'甘肃卫视','guoxue':'国学'
}


LOGO_BASE ='https://garysclub.sharewithyou.dpdns.org/logos/ysp-live-logos'


BK_URL_TTL =300


def get_channel_group (slug :str )->str :
    s =ALIAS_MAP .get (slug .lower (),slug .lower ())
    if s .startswith ("cctv")or s .startswith ("cgtn"):
        return "央视"
    return "卫视"


class ChannelDirectory :
    def __init__ (self ):
        self .lock =threading .Lock ()
        self .channels_meta :dict [str ,dict ]={}
        self .canonical_slugs :list [str ]=[]
        self .load_defaults ()
    def load_defaults (self ):
        self .canonical_slugs .clear ()
        for slug ,name ,sid ,pid ,defn in DEFAULT_CHANNELS :
            grp =get_channel_group (slug )
            tid =TVG_IDS .get (slug ,slug .upper ())
            logo =f"{LOGO_BASE }/{slug }.png"
            self .channels_meta [slug ]={
            'slug':slug ,'name':name ,'sid':sid ,'pid':pid ,'defn':defn ,
            'logo':logo ,'group':grp ,'tvg_id':tid 
            }
            self .canonical_slugs .append (slug )
    def get_meta (self ,slug :str )->dict |None :
        slug =ALIAS_MAP .get (slug .lower (),slug .lower ())
        with self .lock :
            return self .channels_meta .get (slug )
    def all_channels (self )->list [dict ]:
        return self .unique_channels ()
    def unique_channels (self )->list [dict ]:
        with self .lock :
            return [self .channels_meta [s ]for s in self .canonical_slugs if s in self .channels_meta ]

global_flow_limiter = ApiFlowLimiter()
global_channel_dir = ChannelDirectory()


# ================= Spider shell (影匣 PythonHost) =================
# Import pattern per the app's own py template: the base package sits one
# level above the script's working directory. All play/segment URLs are
# minted with the runtime's own proxyUrl() (real session loopback address):
# the app validates the play URL as HTTP before playing, and the proxy://
# placeholder form is not rewritten on that path.
import sys as _sys
if '..' not in _sys.path:
    _sys.path.append('..')
try:
    from base.spider import Spider as _BaseSpider
except Exception:  # re-based onto the real base by the host at load time
    class _BaseSpider:
        pass


def _read_body(r):
    buf = bytearray()
    while True:
        try:
            chunk = r.read1(65536) if hasattr(r, 'read1') else r.read(65536)
        except http.client.IncompleteRead as e:
            if e.partial:
                buf.extend(e.partial)
            break
        if not chunk:
            break
        buf.extend(chunk)
    return bytes(buf)


def _seg_fetch(url, budget_s=40):
    """Download one media segment completely, exactly as the gateway's
    fetch_live_segment does: a plain GET, validated against Content-Length,
    retried whole on truncation. (The live CDN ignores Range requests —
    verified: every Range gets a 200 full body — so resume cannot work
    against it; on a healthy network the first attempt succeeds.)"""
    ctype = 'video/MP2T'
    total = None
    data = bytearray()
    deadline = time.time() + budget_s
    attempts = 0
    while attempts < 6 and time.time() < deadline:
        attempts += 1
        try:
            with open_media(url, {'Range': 'bytes=0-'}, timeout=10) as r:
                if r.status not in (200, 206):
                    raise InvalidMediaPlaylist('segment HTTP %s' % r.status)
                mt = r.headers.get_content_type() if r.headers else None
                if mt and mt != 'text/html':
                    ctype = mt
                if r.headers and (r.headers.get('Content-Length') or '').isdigit():
                    total = int(r.headers.get('Content-Length'))
                buf = _read_body(r)
                if len(buf) > len(data):
                    data = bytearray(buf)
        except InvalidMediaPlaylist:
            raise
        except Exception:
            pass
        if total is not None and len(data) >= total:
            return bytes(data[:total]), ctype
        if total is None and data:
            return bytes(data), ctype
        time.sleep(0.2)
    if total is not None and len(data) != total:
        raise InvalidMediaPlaylist('segment incomplete %d/%d' % (len(data), total))
    raise InvalidMediaPlaylist('segment empty')



def _seg_fetch_fast(url):
    """One quick attempt for the player's own segment requests. The host
    serializes proxy calls, so a long retry here starves the playlist
    refresh and AVPlayer kills the stream ('Playlist File unchanged').
    Retries belong to the background prefetch path (_seg_fetch)."""
    with open_media(url, {'Range': 'bytes=0-'}, timeout=8) as r:
        if r.status not in (200, 206):
            raise InvalidMediaPlaylist('segment HTTP %s' % r.status)
        ctype = 'video/mp2t'
        mt = r.headers.get_content_type() if r.headers else None
        if mt and mt != 'text/html':
            ctype = mt
        total = None
        if r.headers and (r.headers.get('Content-Length') or '').isdigit():
            total = int(r.headers.get('Content-Length'))
        data = _read_body(r)
        if total is not None and len(data) != total:
            raise InvalidMediaPlaylist('segment incomplete %d/%d' % (len(data), total))
        if not data:
            raise InvalidMediaPlaylist('segment empty')
        return bytes(data), ctype

class Spider(_BaseSpider):
    def init(self, extend=''):
        from concurrent.futures import ThreadPoolExecutor
        self._pl_lock = threading.Lock()
        self._pl_cache = {}    # slug -> (fetched_at, rewritten_playlist_text)
        self._url_cache = {}   # slug -> (fetched_at, [bk urls])
        self._seg_cache = collections.OrderedDict()  # url -> (bytes, ctype)
        self._seg_cache_bytes = 0
        self._seg_lock = threading.Lock()
        self._inflight = {}    # url -> threading.Event
        self._pool = ThreadPoolExecutor(max_workers=4)
        self._pl_refresh_at = {}  # slug -> last background refresh attempt
        self._warm_until = {}  # slug -> epoch; a background loop keeps the
        self._warming = set()  # channel's playlist fresh + segments prefetched

    # ---------- helpers ----------
    def _channels(self):
        return global_channel_dir.unique_channels()

    def _vod(self, meta):
        return {'vod_id': meta['slug'], 'vod_name': meta['name'], 'vod_pic': meta['logo'],
                'vod_remarks': meta['group']}

    def _proxy_url(self, params):
        try:
            return self.proxyUrl(params)
        except Exception:
            return 'proxy://?' + urllib.parse.urlencode(params)

    def _bk_urls(self, meta):
        now = time.time()
        hit = self._url_cache.get(meta['slug'])
        if hit and now - hit[0] <= BK_URL_TTL:
            return hit[1]
        last_err = None
        for _ in range(3):
            try:
                urls = bk_playurls(meta['sid'], meta['pid'], 'shd')
                self._url_cache[meta['slug']] = (time.time(), urls)
                return urls
            except Exception as e:
                last_err = e
                time.sleep(0.4)
        raise last_err

    def _fetch_playlist_raw(self, slug):
        """Sign + fetch the channel's current BK playlist; returns
        (rewritten_text, [upstream segment urls])."""
        meta = global_channel_dir.get_meta(slug)
        if not meta:
            raise InvalidMediaPlaylist('unknown channel ' + slug)
        last_err = ''
        urls = list(self._bk_urls(meta))
        for _round in range(3):
            for u in urls:
                try:
                    pl = fetch_abs_playlist(u, timeout=10)
                    if not pl.lstrip().startswith('#EXTM3U') or '#EXTINF:' not in pl:
                        last_err = '未取得媒体清单'
                        continue
                    seg_urls = [ln.strip() for ln in pl.splitlines()
                                if ln.strip() and not ln.strip().startswith('#')]
                    return self._rewrite(pl), seg_urls
                except Exception as e:
                    last_err = '%s: %s' % (type(e).__name__, e)
            time.sleep(0.4)
        raise InvalidMediaPlaylist(last_err[:160] or 'BK 未返回媒体清单')

    def _playlist(self, slug):
        now = time.time()
        with self._pl_lock:
            hit = self._pl_cache.get(slug)
        if hit:
            if now - hit[0] > 4 and now - self._pl_refresh_at.get(slug, 0) > 3:
                self._pl_refresh_at[slug] = now
                try:
                    self._pool.submit(self._refresh_playlist, slug)
                except Exception:
                    pass
            return hit[1]
        text, seg_urls = self._fetch_playlist_raw(slug)
        with self._pl_lock:
            self._pl_cache[slug] = (time.time(), text)
        self._prefetch(seg_urls)
        self._start_warmer(slug)
        return text

    def _refresh_playlist(self, slug):
        try:
            text, seg_urls = self._fetch_playlist_raw(slug)
            with self._pl_lock:
                self._pl_cache[slug] = (time.time(), text)
            self._prefetch(seg_urls)
        except Exception:
            pass

    def _rewrite(self, playlist):
        out = []
        for line in playlist.splitlines():
            s = line.strip()
            if s and not s.startswith('#'):
                out.append(self._proxy_url({'t': 'seg', 'u': s}))
            elif 'URI="' in s:
                out.append(re.sub(r'URI="([^"]+)"',
                                  lambda m: 'URI="' + self._proxy_url({'t': 'seg', 'u': m.group(1)}) + '"',
                                  line))
            else:
                out.append(line)
        return '\n'.join(out) + '\n'

    # ---------- segment cache + prefetch + warmer ----------
    def _segment(self, url, fast=False):
        with self._seg_lock:
            hit = self._seg_cache.get(url)
            if hit:
                self._seg_cache.move_to_end(url)
                return hit
            ev = self._inflight.get(url)
            if ev is None:
                ev = threading.Event()
                self._inflight[url] = ev
                owner = True
            else:
                owner = False
        if not owner:
            ev.wait(timeout=10 if fast else 45)  # another fetch (prefetch or player) is on it
            with self._seg_lock:
                hit = self._seg_cache.get(url)
                if hit:
                    return hit
            if fast:
                raise InvalidMediaPlaylist('segment busy')
            return self._segment(url)  # that fetch failed: take a turn
        try:
            body, ctype = _seg_fetch_fast(url) if fast else _seg_fetch(url)
            with self._seg_lock:
                self._seg_cache[url] = (body, ctype)
                self._seg_cache_bytes += len(body)
                while self._seg_cache_bytes > 96 * 1024 * 1024 and self._seg_cache:
                    _, (old, _) = self._seg_cache.popitem(last=False)
                    self._seg_cache_bytes -= len(old)
            return body, ctype
        finally:
            with self._seg_lock:
                self._inflight.pop(url, None)
            ev.set()

    def _prefetch(self, seg_urls):
        for u in seg_urls:
            with self._seg_lock:
                if u in self._seg_cache or u in self._inflight:
                    continue
            try:
                self._pool.submit(self._segment_quiet, u)
            except Exception:
                pass

    def _segment_quiet(self, url):
        try:
            self._segment(url)
        except Exception:
            pass

    def _start_warmer(self, slug):
        self._warm_until[slug] = time.time() + 120
        with self._seg_lock:
            if slug in self._warming:
                return
            self._warming.add(slug)
        try:
            self._pool.submit(self._warm_loop, slug)
        except Exception:
            with self._seg_lock:
                self._warming.discard(slug)

    def _warm_loop(self, slug):
        try:
            while time.time() < self._warm_until.get(slug, 0):
                time.sleep(4)
                try:
                    text, seg_urls = self._fetch_playlist_raw(slug)
                    with self._pl_lock:
                        self._pl_cache[slug] = (time.time(), text)
                    self._prefetch(seg_urls)
                except Exception:
                    pass
        finally:
            with self._seg_lock:
                self._warming.discard(slug)

    # ---------- TVBox site interface ----------
    def homeContent(self, filter):
        groups = []
        for meta in self._channels():
            if meta['group'] not in groups:
                groups.append(meta['group'])
        return {'class': [{'type_id': g, 'type_name': g} for g in groups], 'filters': {}}

    def homeVideoContent(self):
        return {'list': [self._vod(m) for m in self._channels()]}

    def categoryContent(self, tid, pg, filter, extend):
        items = [self._vod(m) for m in self._channels() if m['group'] == tid]
        return {'list': items, 'page': 1, 'pagecount': 1, 'limit': len(items), 'total': len(items)}

    def detailContent(self, ids):
        slug = ids[0] if isinstance(ids, (list, tuple)) else str(ids)
        meta = global_channel_dir.get_meta(str(slug))
        if not meta:
            return {'list': []}
        vod = self._vod(meta)
        vod['vod_content'] = '央视频直播 · ' + meta['group']
        vod['vod_play_from'] = '直播'
        vod['vod_play_url'] = '直播$' + meta['slug']
        return {'list': [vod]}

    def playerContent(self, flag, id, vipFlags):
        slug = str(id)
        return {'parse': 0, 'url': self._proxy_url({'t': 'pl', 'ch': slug}),
                'header': {'User-Agent': 'qqlive'}}

    def searchContent(self, key, quick, pg='1'):
        items = [self._vod(m) for m in self._channels() if key in m['name'] or key.lower() in m['slug']]
        return {'list': items}

    # ---------- live interface (if a future build dispatches it) ----------
    def liveContent(self, url):
        lines = ['#EXTM3U']
        for meta in self._channels():
            lines.append('#EXTINF:-1 tvg-id="%s" tvg-name="%s" tvg-logo="%s" group-title="%s",%s' % (
                meta['tvg_id'], meta['name'], meta['logo'], meta['group'], meta['name']))
            lines.append(self._proxy_url({'t': 'pl', 'ch': meta['slug']}))
        return '\n'.join(lines) + '\n'

    # ---------- loopback proxy ----------
    def proxy(self, params):
        try:
            t = params.get('t')
            if t == 'pl':
                ch = params.get('ch', '')
                self._warm_until[ch] = time.time() + 120
                text = self._playlist(ch)
                return [200, 'application/vnd.apple.mpegurl', text]
            if t == 'seg':
                body, ctype = self._segment(params.get('u', ''), fast=True)
                return [200, ctype, body]
            return [404, 'text/plain', 'not found']
        except Exception as e:
            return [502, 'text/plain', '%s: %s' % (type(e).__name__, e)]

    def destroy(self):
        try:
            self._pool.shutdown(wait=False)
        except Exception:
            pass
