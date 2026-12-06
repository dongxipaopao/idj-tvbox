// 探针：最小化的影匣 JS 源，用来确认它到底认哪种写法。
// 纯脚本、无模块语法、全局 spider 对象、同步方法、home 返回写死的内容（不发网络请求）。
var spider = {
  init: function (cfg) { return JSON.stringify({}); },
  home: function (filter) {
    return JSON.stringify({
      "class": [
        { type_id: "1", type_name: "测试分类一" },
        { type_id: "2", type_name: "测试分类二" }
      ],
      list: [
        { vod_id: "test1", vod_name: "探针条目（看到说明格式对了）", vod_pic: "", vod_remarks: "probe" }
      ]
    });
  },
  homeVod: function () { return JSON.stringify({ list: [] }); },
  category: function (tid, pg, filter, extend) {
    return JSON.stringify({ page: 1, pagecount: 1, limit: 1, total: 1, list: [{ vod_id: "test1", vod_name: "探针条目", vod_pic: "", vod_remarks: "" }] });
  },
  detail: function (id) {
    return JSON.stringify({ list: [{ vod_id: "test1", vod_name: "探针条目", vod_pic: "", vod_content: "probe", vod_play_from: "探针线路", vod_play_url: "第1集$test1" }] });
  },
  play: function (flag, id, flags) { return JSON.stringify({ parse: 1, url: "" }); },
  search: function (wd, quick, pg) { return JSON.stringify({ list: [] }); }
};
