/* study-rank.js —— 做题记录上云 + 排行榜数据层（R014）
   约定：
   1. 只往服务端写，不改本地 studypage.done（本地进度的唯一写入口仍是 markDone）
   2. 上报失败进队列，下次进页面补传；任何失败都不阻塞做题界面
   3. AC 由前端比对样例输出得出，和本地进度同一信任级别；服务端只做去重、限流、按周归属
*/
(function (global) {
  "use strict";

  var SB = "https://rhfhtgjpnzasrlkcfdim.supabase.co";
  var KEY = "sb_publishable__dL04pGC3ZNvK8tsIfixvQ_l6p5FOMC";
  var AUTH_KEY = "carlosia:auth:v1";
  var DONE_KEY = "studypage.done";
  var QKEY = "studypage.reportQueue";
  var IMPKEY = "studypage.rankImported";
  var MAX_QUEUE = 200;

  function online() {
    return location.protocol === "http:" || location.protocol === "https:";
  }

  /* 当前登录的人；AuthGate 还没 boot 完也能从门票里读到 */
  function user() {
    var A = global.AuthGate;
    if (A && typeof A.user === "function") {
      var u = A.user();
      if (u && u.token && (!u.exp || Date.now() < u.exp)) return u;
    }
    try {
      var raw = localStorage.getItem(AUTH_KEY);
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (o && o.token && (!o.exp || Date.now() < o.exp)) return o;
    } catch (e) {}
    return null;
  }

  function rpc(fn, body) {
    return fetch(SB + "/rest/v1/rpc/" + fn, {
      method: "POST",
      headers: {
        "apikey": KEY,
        "Authorization": "Bearer " + KEY,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body || {})
    }).then(function (r) {
      return r.text().then(function (t) {
        var j = null;
        try { j = t ? JSON.parse(t) : null; } catch (e) { j = null; }
        if (!r.ok) {
          var msg = (j && (j.message || j.hint)) || ("HTTP " + r.status);
          throw new Error(msg);
        }
        return j;
      });
    });
  }

  /* ---------- 待补传队列 ---------- */
  function readQueue() {
    try {
      var l = JSON.parse(localStorage.getItem(QKEY) || "[]");
      return Array.isArray(l) ? l : [];
    } catch (e) { return []; }
  }

  function writeQueue(list) {
    try {
      localStorage.setItem(QKEY, JSON.stringify(list.slice(-MAX_QUEUE)));
    } catch (e) {}
  }

  function pushQueue(item) {
    var l = readQueue();
    // 同一题同一结论 1 分钟内只留一条，避免刷爆
    for (var i = l.length - 1; i >= 0; i--) {
      if (l[i].p === item.p && l[i].v === item.v && item.t - l[i].t < 60000) return;
    }
    l.push(item);
    writeQueue(l);
  }

  function submit(token, pid, verdict) {
    return rpc("study_submit", { p_token: token, p_pid: pid, p_verdict: verdict || "OTHER" })
      .then(function (res) {
        if (res && res.ok === false) {
          var err = new Error(res.code || "submit_failed");
          err.code = res.code;
          throw err;
        }
        return res;
      });
  }

  /* ---------- 对外：上报一次提交 ---------- */
  function report(pid, verdict) {
    var id = Number(pid) || 0;
    if (!id || !online()) return Promise.resolve(null);
    var u = user();
    if (!u) return Promise.resolve(null);
    return submit(u.token, id, verdict).catch(function (err) {
      // too_fast / 网络问题都进队列；no_session 说明门票过期，不排队
      if (err && err.code === "no_session") return null;
      pushQueue({ p: id, v: verdict || "OTHER", t: Date.now() });
      return null;
    });
  }

  /* ---------- 对外：补传队列 ---------- */
  function flush() {
    var u = user();
    var l = readQueue();
    if (!u || !online() || !l.length) return Promise.resolve(0);

    var sent = 0;
    var keep = [];
    var chain = Promise.resolve();

    l.forEach(function (it) {
      chain = chain.then(function () {
        if (!it || !it.p) return null;
        if (Date.now() - (it.t || 0) > 7 * 86400000) return null; // 超 7 天丢掉
        return submit(u.token, it.p, it.v).then(function () {
          sent++;
        }, function (err) {
          if (err && err.code === "no_session") return null;
          keep.push(it);
        });
      });
    });

    return chain.then(function () {
      writeQueue(keep);
      return sent;
    });
  }

  /* ---------- 对外：本地历史进度一次性补录 ---------- */
  function localPids() {
    var out = [];
    try {
      var arr = JSON.parse(localStorage.getItem(DONE_KEY) || "[]");
      if (!Array.isArray(arr)) return out;
      for (var i = 0; i < arr.length; i++) {
        var m = /^ybt(\d+)$/.exec(String(arr[i] || ""));
        if (m) out.push(Number(m[1]));
      }
    } catch (e) {}
    return out;
  }

  function importLocal(pids) {
    var u = user();
    var list = pids && pids.length ? pids : localPids();
    if (!u || !online() || !list.length) return Promise.resolve(null);

    var sig = "v1:" + list.length;
    try {
      if (localStorage.getItem(IMPKEY) === sig) return Promise.resolve(null);
    } catch (e) {}

    return rpc("study_import", { p_token: u.token, p_pids: list })
      .then(function (res) {
        if (res && res.ok) {
          try { localStorage.setItem(IMPKEY, sig); } catch (e) {}
        }
        return res;
      })
      .catch(function () { return null; });
  }

  /* ---------- 对外：取榜 ---------- */
  function rank(token) {
    var u = user();
    var body = {};
    if (token || (u && u.token)) body.p_token = token || u.token;
    return rpc("study_rank", body);
  }

  /* 题库唯一题号数（覆盖率分母） */
  function totalProblems() {
    var C = global.CATALOG;
    if (!C || !C.chapters) return 0;
    var seen = {}, n = 0;
    C.chapters.forEach(function (g) {
      (g.lessons || []).forEach(function (l) {
        (l.problems || []).forEach(function (p) {
          var pid = Number(p && p.pid);
          if (pid && !seen[pid]) { seen[pid] = 1; n++; }
        });
      });
    });
    return n;
  }

  global.StudyRank = {
    report: report,
    flush: flush,
    importLocal: importLocal,
    localPids: localPids,
    rank: rank,
    totalProblems: totalProblems,
    user: user
  };
})(window);
