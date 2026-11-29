/* problems/body.js —— 题面按需加载（R002-BANK-02）
   owner: problems
   约定：
   1. 只搬运字段，不拼 HTML、不转义、不碰 DOM 以外的状态。
   2. 分片用 <script> 注入（file:// 下也能用），禁止 fetch。
   3. 同片并发只发一次请求；失败不写缓存，可重试。
   4. window.PSET 存在时（?pset=full 回落）直接读全量，不加载分片。 */
(function (global) {
  "use strict";
  var LK = global.LK || (global.LK = { version: "unset" });
  LK.problems = LK.problems || {};

  var BASE = "problems/data/pset/";
  var loaded = {};   /* shard -> true */
  var pending = {};  /* shard -> Promise */
  var byPid = {};    /* pid -> shard（索引里查一次就记住） */

  function makeError(code, message, retryable) {
    if (LK.contracts && LK.contracts.makeError) {
      var e = LK.contracts.makeError(code, message);
      e.retryable = !!retryable;
      return e;
    }
    return { code: code, message: String(message || ""), retryable: !!retryable, cause: null };
  }

  /* '3001' / 3001 / 'ybt3001' / {key} / {id} / {pid} → '3001' */
  function pidOf(ref) {
    if (ref === null || ref === undefined) return "";
    if (typeof ref === "number") return isFinite(ref) ? String(ref) : "";
    if (typeof ref === "object") {
      if (ref.pid !== undefined) return pidOf(ref.pid);
      if (ref.key) return pidOf(ref.key);
      if (ref.id !== undefined) return pidOf(ref.id);
      return "";
    }
    var s = String(ref).trim();
    var m = /^ybt(\d+)$/i.exec(s);
    if (m) return m[1];
    return /^\d+$/.test(s) ? s : "";
  }

  function shardOf(pid) {
    if (byPid[pid]) return byPid[pid];
    var idx = global.PSET_INDEX;
    if (!idx || !idx[pid]) return "";
    byPid[pid] = idx[pid][1];
    return byPid[pid];
  }

  function loadShard(name) {
    if (loaded[name]) return Promise.resolve();
    if (pending[name]) return pending[name];
    pending[name] = new Promise(function (resolve, reject) {
      var s = global.document.createElement("script");
      s.src = BASE + "ch-" + name + ".js";
      s.async = true;
      s.onload = function () {
        if (global.PSET_SHARD && global.PSET_SHARD[name]) {
          loaded[name] = true;
          resolve();
        } else {
          delete pending[name];
          reject(makeError("PROBLEM_SHARD_FAILED", "分片为空：" + name, true));
        }
      };
      s.onerror = function () {
        delete pending[name];
        reject(makeError("PROBLEM_SHARD_FAILED", "分片加载失败：" + name, true));
      };
      (global.document.head || global.document.documentElement).appendChild(s);
    });
    return pending[name];
  }

  function pick(raw, pid) {
    return {
      key: "ybt" + pid,
      pid: pid,
      title: raw.title || "",
      group: raw.group || "未分类",
      time: raw.time || 0,
      mem: raw.mem || 0,
      ac: raw.ac || 0,
      sub: raw.sub || 0,
      desc: raw.desc || "",
      hin: raw.hin || "",
      hout: raw.hout || "",
      sin: raw.sin || "",
      sout: raw.sout || ""
    };
  }

  function loadProblemBody(ref) {
    var pid = pidOf(ref);
    if (!pid) return Promise.reject(makeError("BAD_REQUEST", "题号无法解析：" + String(ref), false));

    /* 回落：全量 pset.js 已加载 */
    var full = global.PSET;
    if (full && full[pid]) return Promise.resolve(pick(full[pid], pid));

    var shard = shardOf(pid);
    if (!shard) return Promise.reject(makeError("PROBLEM_NOT_FOUND", "索引里没有这道题：" + pid, false));

    var cached = global.PSET_SHARD && global.PSET_SHARD[shard];
    if (cached && cached[pid]) return Promise.resolve(pick(cached[pid], pid));

    return loadShard(shard).then(function () {
      var box = global.PSET_SHARD && global.PSET_SHARD[shard];
      if (!box || !box[pid]) throw makeError("PROBLEM_NOT_FOUND", "分片里没有这道题：" + pid, false);
      return pick(box[pid], pid);
    });
  }

  LK.problems.loadProblemBody = loadProblemBody;
  LK.problems.loadProblemBody.pidOf = pidOf;
})(typeof globalThis !== "undefined" ? globalThis : this);
