/* 宠物弹窗 v2：结构修正 + 快捷操作（不改 app.js 业务逻辑、不碰存档写入）
   1) app.js:8907 会把 #petActionBar 塞进右栏滚动容器，低分辨率下按钮被顶出屏幕。
      这里把它挪回 #petInfoView 末尾，配合 CSS 变成整宽底栏。
   2) 快捷：搜索定位（名字/系别）、排序跳转（最强/最低/亲密度/最新）、键盘 ←→ 翻页、
      1–6 直选当前页第 N 只、Enter 设为出战、Esc 关闭、Home/End 首末页。
      搜索/排序只「翻页 + 高亮」，不替用户改出战。 */
(function () {
  "use strict";

  var PER_PAGE_FALLBACK = 6;

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function log() {}

  /* ---------- 1. 操作栏归位 ---------- */
  function ensureActionBar() {
    var view = document.getElementById("petInfoView");
    var bar = document.getElementById("petActionBar");
    if (!view || !bar) return false;
    if (bar.parentElement !== view) { view.appendChild(bar); return true; }
    return false;
  }

  /* ---------- 2. 读存档：拿到全部宠物（含未显示在第 1 页的） ---------- */
  function readPets() {
    var out = [];
    try {
      var keys = [];
      for (var i = 0; i < localStorage.length; i += 1) {
        var k = localStorage.key(i);
        if (k && k.indexOf("carlosia_phase1_save_v1") === 0) keys.push(k);
      }
      // 云档键优先（登录态写的是它）
      keys.sort(function (a, b) { return b.length - a.length; });
      for (var j = 0; j < keys.length; j += 1) {
        var raw = localStorage.getItem(keys[j]);
        if (!raw) continue;
        var data = JSON.parse(raw);
        if (!data || !data.profiles || !data.profiles.length) continue;
        var prof = data.profiles.filter(function (p) { return p && p.id === data.selectedId; })[0] || data.profiles[0];
        if (prof && prof.pets && prof.pets.length) {
          out = prof.pets.map(function (p, idx) {
            return {
              index: idx,
              name: (p && (p.nickname || p.name)) || "",
              type: (p && p.type) || "",
              level: (p && p.level) || 1,
              bond: (p && p.bond) || 0,
              born: (p && p.hatchedAt) || ""
            };
          });
          break;
        }
      }
    } catch (e) { log("readPets", e); }
    return out;
  }

  /* ---------- 3. 翻页 + 高亮 ---------- */
  function listEl() { return $("#petColList .pet-team-list"); }
  function cardsOnPage() { return $all("#petColList .pet-team-item[data-index]"); }

  function pagerButtons() {
    var bar = $("#petColList .pet-team-pager");
    if (!bar) return { prev: null, next: null, dots: [] };
    var btns = $all("button", bar).filter(function (b) { return !b.classList.contains("pet-page-dot"); });
    var dots = $all(".pet-page-dot", bar);
    return { prev: btns[0] || null, next: btns[btns.length - 1] || null, dots: dots };
  }

  function currentPageStart() {
    var cards = cardsOnPage();
    if (!cards.length) return 0;
    return parseInt(cards[0].dataset.index, 10) || 0;
  }

  function perPage(total) {
    var cards = cardsOnPage();
    if (cards.length && currentPageStart() === 0) return cards.length;
    var dots = pagerButtons().dots;
    if (dots.length > 1 && total) return Math.ceil(total / dots.length);
    return PER_PAGE_FALLBACK;
  }

  function goPageDelta(delta) {
    var p = pagerButtons();
    var btn = delta > 0 ? p.next : p.prev;
    if (!btn || btn.disabled) return false;
    var before = currentPageStart();
    btn.click();
    return currentPageStart() !== before;
  }

  function jumpToIndex(index) {
    var total = readPets().length || (cardsOnPage().length || PER_PAGE_FALLBACK);
    var pp = perPage(total);
    var targetPage = Math.floor(index / pp);
    var guard = 0;
    while (Math.floor(currentPageStart() / pp) !== targetPage && guard < 60) {
      var delta = targetPage > Math.floor(currentPageStart() / pp) ? 1 : -1;
      if (!goPageDelta(delta)) break;
      guard += 1;
    }
    return highlightIndex(index);
  }

  function highlightIndex(index) {
    $all("#petColList .pet-team-item.is-search-hit").forEach(function (c) { c.classList.remove("is-search-hit"); });
    var card = $('#petColList .pet-team-item[data-index="' + index + '"]');
    if (!card) return false;
    card.classList.add("is-search-hit");
    if (card.scrollIntoView) card.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
    window.setTimeout(function () { card.classList.remove("is-search-hit"); }, 2400);
    return true;
  }

  /* ---------- 4. 搜索条 + 排序跳转 ---------- */
  function buildToolbar() {
    var head = $("#petColList .panel-heading") || $("#petColList");
    if (!head || document.getElementById("petQuickBar")) return;    var bar = document.createElement("div");
    bar.id = "petQuickBar";
    bar.className = "pet-quick-bar";
    bar.innerHTML =
      '<input id="petQuickSearch" class="pet-quick-input" type="search" placeholder="搜名字 / 系别，回车定位" autocomplete="off" />' +
      '<select id="petQuickSort" class="pet-quick-select" aria-label="快捷定位">' +
      '<option value="">快捷定位</option>' +
      '<option value="lv-desc">等级最高</option>' +
      '<option value="lv-asc">等级最低</option>' +
      '<option value="bond-desc">亲密度最高</option>' +
      '<option value="new">最近获得</option>' +
      "</select>";

    // 紧贴卡片列表上方（标题行下、卡片上）
    var list = listEl();
    if (list && list.parentElement) list.parentElement.insertBefore(bar, list);
    else head.appendChild(bar);

    var input = $("#petQuickSearch");
    var select = $("#petQuickSort");

    function doSearch() {
      var q = (input.value || "").trim().toLowerCase();
      if (!q) return;
      var pets = readPets();
      var hit = pets.filter(function (p) {
        return p.name.toLowerCase().indexOf(q) >= 0 || (p.type || "").toLowerCase().indexOf(q) >= 0;
      })[0];
      if (!hit) { input.classList.add("is-miss"); window.setTimeout(function () { input.classList.remove("is-miss"); }, 900); return; }
      jumpToIndex(hit.index);
    }

    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); doSearch(); }
      if (e.key === "Escape") { e.stopPropagation(); input.blur(); }
    });
    input.addEventListener("input", function () {
      if (!input.value) $all("#petColList .pet-team-item.is-search-hit").forEach(function (c) { c.classList.remove("is-search-hit"); });
    });

    select.addEventListener("change", function () {
      var mode = select.value;
      if (!mode) return;
      var pets = readPets().slice();
      if (!pets.length) return;
      pets.sort(function (a, b) {
        if (mode === "lv-desc") return b.level - a.level;
        if (mode === "lv-asc") return a.level - b.level;
        if (mode === "bond-desc") return b.bond - a.bond;
        return String(b.born).localeCompare(String(a.born));
      });
      jumpToIndex(pets[0].index);
      select.value = "";
    });
  }

  /* ---------- 5. 键盘 ---------- */
  var kbCursor = -1;

  function modalOpen() {
    var m = document.getElementById("petModal");
    if (!m) return false;
    if (m.hasAttribute("hidden")) return false;
    return m.getBoundingClientRect().width > 0;
  }

  function onKey(e) {
    if (!modalOpen()) return;
    var tag = (e.target && e.target.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    var cards = cardsOnPage();
    if (e.key === "ArrowRight") { if (goPageDelta(1)) e.preventDefault(); return; }
    if (e.key === "ArrowLeft") { if (goPageDelta(-1)) e.preventDefault(); return; }
    if (e.key === "Home") { var g = 0; while (goPageDelta(-1) && g < 60) g += 1; e.preventDefault(); return; }
    if (e.key === "End") { var h = 0; while (goPageDelta(1) && h < 60) h += 1; e.preventDefault(); return; }
    if (/^[1-9]$/.test(e.key)) {
      var n = parseInt(e.key, 10) - 1;
      if (cards[n]) {
        kbCursor = n;
        cards.forEach(function (c) { c.classList.remove("is-kb-focus"); });
        cards[n].classList.add("is-kb-focus");
        cards[n].scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
        e.preventDefault();
      }
      return;
    }
    if (e.key === "Enter" && kbCursor >= 0 && cards[kbCursor]) {
      cards[kbCursor].click();
      cards[kbCursor].classList.remove("is-kb-focus");
      kbCursor = -1;
      e.preventDefault();
    }
  }

  /* ---------- 6. 启动 ---------- */
  function boot() {
    ensureActionBar();
    buildToolbar();
    var modal = document.getElementById("petModal");
    if (modal && window.MutationObserver) {
      var pending = false;
      var wasOpen = false;
      var obs = new MutationObserver(function () {
        if (pending) return;
        pending = true;
        window.requestAnimationFrame(function () {
          pending = false;
          ensureActionBar();
          buildToolbar();
          var open = modalOpen();
          if (open && !wasOpen) { kbCursor = -1; }
          wasOpen = open;
        });
      });
      obs.observe(modal, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "class", "style"] });
    }
    var dock = document.getElementById("dockPet");
    if (dock) dock.addEventListener("click", function () { window.setTimeout(function () { ensureActionBar(); buildToolbar(); }, 0); });
    document.addEventListener("keydown", onKey, true);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
