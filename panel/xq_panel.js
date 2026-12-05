// FemdomChess 象棋助手面板 v34
// 参考设计：Grandmaster Vision（可拖拽浮窗/评估条/方块或箭头/MultiPV/双滑块）、
//           PikaDesk（状态栏分层/只读优先）、VinXiangQi（引擎思考输出可见）
(function () {
  "use strict";
  if (window.__XQ_PANEL__ || document.getElementById("__XQ_PANEL__")) return;

  const TYPE_SHORT = { chariot: "r", horse: "n", elephant: "b", advisor: "a", general: "k", cannon: "c", soldier: "p" };
  const TYPE_FULL = { r: "chariot", n: "horse", b: "elephant", a: "advisor", k: "general", c: "cannon", p: "soldier" };
  const TYPE_CN = { chariot: "车", horse: "马", elephant: "象", advisor: "士", general: "将", cannon: "炮", soldier: "兵" };
  const MAX_COUNT = { general: 1, advisor: 2, elephant: 2, horse: 2, chariot: 2, cannon: 2, soldier: 5 };
  const VALUE = { r: 900, c: 450, n: 400, b: 200, a: 200, p: 100, k: 0 };
  const GLYPH = { r: "車", n: "馬", b: "象", a: "士", k: "將", c: "砲", p: "卒",
                  R: "俥", N: "傌", B: "相", A: "仕", K: "帥", C: "炮", P: "兵" };
  const RED_FILE = ["九", "八", "七", "六", "五", "四", "三", "二", "一"];
  const BLACK_FILE = ["１", "２", "３", "４", "５", "６", "７", "８", "９"];
  const CN_NUM = ["一", "二", "三", "四", "五", "六", "七", "八", "九"];

  // 可调项（Grandmaster Vision 的双滑块思路）
  const CFG = {
    movetime: 700,     // 普通分析毫秒
    deepMs: 3000,      // 深思毫秒
    lines: 3,          // MultiPV 候选数
    visual: "both",    // squares | arrows | both
  };

  // ---------- 读盘 ----------
  function readPieces() {
    const pieces = [];
    for (let y = 0; y < 10; y++) {
      for (let x = 0; x < 9; x++) {
        const cell = document.querySelector('[data-testid="cell-' + x + '-' + y + '"]');
        if (!cell) continue;
        const el = cell.querySelector("[data-piece-id]");
        if (!el) continue;
        const cls = el.className;
        const t = Object.keys(TYPE_SHORT).find((k) => cls.includes(k));
        if (!t) continue;
        pieces.push({
          id: el.getAttribute("data-piece-id"),
          alive: true,
          side: /\bblack\b/.test(cls) ? "black" : "red",
          type: TYPE_FULL[TYPE_SHORT[t]],
          x, y: 9 - y,
        });
      }
    }
    return pieces;
  }

  // 游戏不暴露回合状态（查过 activeSide / clock / body 属性，都没写进 DOM）。
  // 只能靠「谁动过子」推算：上一步是红子动 → 现在该她走；是黑子动 → 轮到你。
  let lastTurnGuess = "red";   // 开局红先

  function diffMovedSide(prevPieces, curPieces) {
    if (!prevPieces || !prevPieces.length) return null;
    const key = (p) => p.id + "@" + p.x + "," + p.y;
    const prevMap = new Map();
    for (const p of prevPieces) prevMap.set(p.id, p);
    const curMap = new Map();
    for (const p of curPieces) curMap.set(p.id, p);

    // 找位置变了的棋子
    const moved = [];
    for (const [id, p] of curMap) {
      const q = prevMap.get(id);
      if (!q) continue;
      if (q.x !== p.x || q.y !== p.y) moved.push(p);
    }
    if (!moved.length) return null;
    // 多半只该一方动
    const sides = new Set(moved.map((p) => p.side));
    if (sides.size === 1) return moved[0].side;
    return null;
  }

  function sideToMove(prevPieces, curPieces) {
    const moved = diffMovedSide(prevPieces, curPieces);
    if (moved === "red") { lastTurnGuess = "black"; return "black"; }
    if (moved === "black") { lastTurnGuess = "red"; return "red"; }
    // 推断不出来（将军/删子等突变）：保持上一次的推断
    return lastTurnGuess;
  }

  function resetTurnGuess(side) {
    lastTurnGuess = side || "red";
  }

  // 子数/子力是否突变了（她被删子、复活子都是这样）
  function countChanged(prevPieces, curPieces) {
    if (!prevPieces) return null;
    const pr = prevPieces.filter((p) => p.side === "red").length;
    const pb = prevPieces.filter((p) => p.side === "black").length;
    const cr = curPieces.filter((p) => p.side === "red").length;
    const cb = curPieces.filter((p) => p.side === "black").length;
    const notes = [];
    if (cr < pr) notes.push("你被拿掉 " + (pr - cr) + " 子");
    if (cr > pr) notes.push("你多了 " + (cr - pr) + " 子");
    if (cb > pb) notes.push("她多了 " + (cb - pb) + " 子");
    if (cb < pb) notes.push("她被拿走 " + (pb - cb) + " 子");
    return notes.length ? notes : null;
  }

  // ---- 回合判定：靠「谁动过子」累计步数，而不是猜 ----
  function resolveTurn(pieces) {
    // 手动指定优先（设置里选了「我走」或「她走」）
    const forced = (st.frozenTurn && st.frozenTurn !== "auto") ? st.frozenTurn : st.manualTurn;
    if (forced === "red" || forced === "black") {
      st.stablePieces = pieces;
      return forced;
    }

    if (!st.moves) st.moves = { red: 0, black: 0 };

    // 新局识别：回到 32 子完整开局 -> 步数清零
    if (pieces.length === 32 && isStartPos(pieces)) {
      st.moves = { red: 0, black: 0 };
      st.stablePieces = pieces;
      return "red";
    }

    const movedSide = diffMovedSide(st.stablePieces, pieces);
    if (movedSide === "red") st.moves.red += 1;
    else if (movedSide === "black") st.moves.black += 1;
    st.stablePieces = pieces;

    // 红先：红黑步数相等 -> 轮到红；否则轮到黑
    return st.moves.red === st.moves.black ? "red" : "black";
  }

  function isStartPos(pieces) {
    const want = "rnbakabnr|9|1c5c1|p1p1p1p1p|9|9|P1P1P1P1P|1C5C1|9|RNBAKABNR";
    const g = Array.from({ length: 10 }, () => Array(9).fill("."));
    for (const p of pieces) {
      const ch = TYPE_SHORT[p.type];
      const row = 9 - p.y;
      if (!ch || row < 0 || row > 9 || p.x < 0 || p.x > 8) continue;
      g[row][p.x] = p.side === "black" ? ch : ch.toUpperCase();
    }
    return g.map((r) => r.join("")).join("|") === want;
  }

  function toFen(pieces, turn) {
    const grid = Array.from({ length: 10 }, () => Array(9).fill("."));
    for (const p of pieces) {
      const ch = TYPE_SHORT[p.type];
      const row = 9 - p.y;
      if (!ch || row < 0 || row > 9 || p.x < 0 || p.x > 8) continue;
      grid[row][p.x] = p.side === "black" ? ch : ch.toUpperCase();
    }
    const rows = grid.map((row) => {
      let s = "", n = 0;
      for (const c of row) {
        if (c === ".") n++;
        else { if (n) { s += n; n = 0; } s += c; }
      }
      if (n) s += n;
      return s;
    });
    return rows.join("/") + " " + (turn === "black" ? "b" : "w") + " - - 0 1";
  }

  function material(pieces) {
    let red = 0, black = 0;
    for (const p of pieces) {
      const v = VALUE[TYPE_SHORT[p.type]] || 0;
      if (p.side === "red") red += v; else black += v;
    }
    return { red, black };
  }

  // ---------- 中文记谱 ----------
  function at(board, x, y) {
    return board.find((p) => p.alive && p.x === x && p.y === y) || null;
  }

  function applyMove(board, mv) {
    if (!mv || mv.length < 4) return null;
    const fx = mv.charCodeAt(0) - 97, fy = +mv[1];
    const tx = mv.charCodeAt(2) - 97, ty = +mv[3];
    const moving = at(board, fx, fy);
    if (!moving) return null;
    const captured = at(board, tx, ty);
    if (captured) captured.alive = false;
    moving.x = tx;
    moving.y = ty;
    return { moving, captured };
  }

  function moveToChinese(board, mv) {
    if (!mv || mv.length < 4) return "";
    const fx = mv.charCodeAt(0) - 97, fy = +mv[1];
    const tx = mv.charCodeAt(2) - 97, ty = +mv[3];
    const piece = at(board, fx, fy);
    if (!piece) return mv;

    const ch = TYPE_SHORT[piece.type];
    const glyph = piece.side === "red" ? GLYPH[ch.toUpperCase()] : GLYPH[ch];
    const red = piece.side === "red";
    const files = red ? RED_FILE : BLACK_FILE;

    const same = [];
    for (let y = 0; y < 10; y++) {
      const p = at(board, fx, y);
      if (p && p.side === piece.side && p.type === piece.type) same.push(y);
    }
    let prefix = "";
    if (same.length >= 2) {
      const idx = same.indexOf(fy);
      if (red) prefix = idx === same.length - 1 ? "前" : (idx === 0 ? "后" : "中");
      else prefix = idx === 0 ? "前" : (idx === same.length - 1 ? "后" : "中");
    }
    const head = prefix ? prefix + glyph : glyph + files[fx];

    if (fx === tx) {
      const forward = red ? ty > fy : ty < fy;
      return head + (forward ? "进" : "退") + CN_NUM[Math.abs(ty - fy) - 1];
    }
    if (fy === ty) return head + "平" + files[tx];
    const forward = red ? ty > fy : ty < fy;
    return head + (forward ? "进" : "退") + files[tx];
  }

  function pvToChinese(pieces, pv) {
    if (!pv) return "";
    const moves = pv.trim().split(/\s+/).filter((m) => /^[a-z]\d[a-z]\d$/.test(m));
    const board = pieces.map((p) => ({ ...p }));
    const out = [];
    for (let i = 0; i < Math.min(moves.length, 8); i++) {
      out.push(moveToChinese(board, moves[i]));
      applyMove(board, moves[i]);
    }
    return out.join(" ");
  }

  // ---------- 她的威胁 ----------
  function herThreats(pieces, turn) {
    const rules = window.ChessRules && window.ChessRules.createRules
      ? window.ChessRules.createRules() : null;
    if (!rules) return [];
    const side = turn === "black" ? "red" : "black";   // 看「下一手方」能吃我什么
    let moves = [];
    try {
      moves = rules.legalMovesForSide(side, pieces) || [];
    } catch (e) { return []; }

    const mySide = side === "black" ? "red" : "black";
    const threats = [];
    for (const m of moves) {
      const mv = m.move || m;
      if (!mv || !mv.captureId || !mv.captureType) continue;
      threats.push({
        victimType: TYPE_CN[mv.captureType] || mv.captureType,
        victimValue: VALUE[TYPE_SHORT[mv.captureType]] || 0,
        attackerType: m.piece ? (TYPE_CN[m.piece.type] || m.piece.type) : "?",
        x: mv.x, y: mv.y,
      });
    }
    threats.sort((a, b) => b.victimValue - a.victimValue);
    const seen = new Set();
    return threats.filter((t) => {
      const k = t.victimType + "@" + t.x + "," + t.y;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    }).slice(0, 3);
  }

  // ---------- 自动举报 ----------
  // 游戏是否在提示「可以举报」
  // onboarding-cue 是游戏自己的提示按钮（title="Space"），
  // 只在「她上一步确实违规」且「轮到你」时才显示。
  function cueVisible() {
    const el = document.querySelector('[data-testid="onboarding-cue"]');
    if (!el) return false;
    if (el.hidden || el.disabled) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 5 || r.height < 5) return false;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || +cs.opacity === 0) return false;
    return true;
  }

  // 判断「她上一步违反了哪条规则」
  //
  // 两条路一起用：
  //   1) 棋盘差分 + ChessRuleCards.evaluate —— 能定位到具体规则
  //   2) 游戏的 cue 提示 —— 只告诉她犯规了，不知是哪条
  // 只要任一条成立，就返回候选（按三张卡逐个试）
  function detectViolation(prevPieces, curPieces) {
    const RC = window.ChessRuleCards;
    if (!RC || !RC.accusationCards) return null;

    // 路 1：差分定位（最准）
    const byDiff = findViolation(prevPieces, curPieces);
    if (byDiff && byDiff.hits.length) {
      return { hits: byDiff.hits, source: "diff" };
    }

    // 路 2：游戏提示（她知道她犯规了，但不说哪条）
    if (cueVisible()) {
      return {
        hits: RC.accusationCards.map(function (x) {
          return { id: x.id, zh: x.zh, en: x.en, evidence: [] };
        }),
        source: "cue",
      };
    }

    return null;
  }

  // 备用：棋盘差分推算（ledger 不可用时）
  function findViolation(prevPieces, curPieces) {
    const RC = window.ChessRuleCards;
    if (!RC || !RC.evaluate || !RC.accusationCards) return null;
    if (!prevPieces || !prevPieces.length) return null;

    const prevMap = new Map();
    for (const p of prevPieces) prevMap.set(p.id, p);
    let moved = null;
    for (const p of curPieces) {
      const q = prevMap.get(p.id);
      if (!q) continue;
      if (q.x !== p.x || q.y !== p.y) { moved = { piece: p, from: q, to: p }; break; }
    }
    if (!moved || moved.piece.side !== "black") return null;

    const action = {
      kind: "move", actor: "ai", ruleVersion: 1,
      before: prevPieces.map(function (x) {
        return { id: x.id, alive: true, side: x.side, type: x.type, x: x.x, y: x.y };
      }),
      from: { x: moved.from.x, y: moved.from.y },
      to: { x: moved.to.x, y: moved.to.y },
      pieceId: moved.piece.id,
      permissions: [],
    };

    const hits = [];
    for (const card of RC.accusationCards) {
      let res = null;
      try { res = RC.evaluate(action, card.id); } catch (e) { res = null; }
      if (res && res.violated) {
        hits.push({ id: card.id, zh: card.zh, en: card.en, evidence: res.evidence || [] });
      }
    }
    return hits.length ? { move: moved, hits: hits } : null;
  }

  async function doAccuse(cardId) {
    const RC = window.ChessRuleCards;
    if (!RC || !RC.accusationCards) return { ok: false, why: "no-rulecards" };
    const total = RC.accusationCards.length;

    const sleep = (ms) => new Promise(function (r) { setTimeout(r, ms); });
    const center = document.querySelector('.accusation-card[data-slot="0"]');

    // 1. 打开举报面板：点 onboarding 的提示按钮（data-testid="onboarding-cue"）
    //    它只在 canAccuse 且她上一步确实犯规时才显示
    if (!center) {
      const cue = document.querySelector('[data-testid="onboarding-cue"]');
      if (cue && !cue.hidden && !cue.disabled) {
        cue.click();
        await sleep(800);
      }
      // 兜底：bridge 的 evidence 按钮（某些版本存在）
      if (!document.querySelector('.accusation-card[data-slot="0"]')) {
        const ev = document.querySelector('[data-bridge="evidence"]');
        if (ev && !ev.disabled) {
          ev.click();
          await sleep(800);
        }
      }
    }

    // 2. 翻卡到目标（最多转一圈）
    let guard = 0;
    while (guard < total + 1) {
      const cur = document.querySelector('.accusation-card[data-slot="0"]');
      if (!cur) return { ok: false, why: "panel-not-open" };
      if (cur.getAttribute("data-card-id") === cardId) break;
      const nextBtn = document.querySelector('[data-action="next"]');
      if (!nextBtn) break;
      nextBtn.click();
      await sleep(260);
      guard++;
    }

    // 3. 确认
    const target = document.querySelector('.accusation-card[data-slot="0"]');
    if (!target) return { ok: false, why: "gone" };
    if (target.getAttribute("data-card-id") !== cardId) {
      // 关掉面板免得卡住
      const cancel = document.querySelector('[data-bridge="close"]');
      if (cancel) cancel.click();
      return { ok: false, why: "could-not-reach", cur: target.getAttribute("data-card-id") };
    }
    target.click();
    await sleep(800);
    return { ok: true, cardId: cardId };
  }

  // ---------- 校验 ----------
  function inspect(pieces) {
    const notes = [];
    const bp = window.ChessBridgePrototype;
    const rules = window.ChessRules && window.ChessRules.createRules
      ? window.ChessRules.createRules() : null;

    if (bp && typeof bp.invariant === "function") {
      let ok = true;
      try { ok = bp.invariant(pieces); } catch (e) { ok = true; }
      if (!ok) notes.push("局面结构异常");
    }
    for (const side of ["red", "black"]) {
      for (const t of Object.keys(MAX_COUNT)) {
        const n = pieces.filter((p) => p.side === side && p.type === t).length;
        if (n > MAX_COUNT[t]) notes.push((side === "red" ? "你的" : "她的") + TYPE_CN[t] + "有 " + n + " 个");
      }
    }
    let redCheck = false, blackCheck = false;
    if (rules) {
      try { redCheck = rules.isGeneralThreatened("red", pieces); } catch (e) {}
      try { blackCheck = rules.isGeneralThreatened("black", pieces); } catch (e) {}
      // 注意：被将军时「她能吃你的帅」是正常状态，不是异常。
      // 真正该拦的是「轮到红方却已经无子可动」这类死局。
    }
    return { notes, redCheck, blackCheck };
  }

  // ---------- 浮层判断 ----------
  const OVERLAYS = [
    "content-event-overlay", "content-event-dialogue", "choice-overlay",
    "ending-card", "pacing-ending", "wager-last-result", "wager-mind-overlay",
    "bridge-dialog-body", "shimei-panel",
  ];
  // 棋盘被 wager-board-lock 挡住 = 还没下注，此时不能分析
  function boardLocked() {
    const b = document.querySelector('[data-testid="board"]');
    if (!b) return true;
    if (b.hasAttribute("inert")) return true;
    const lock = document.querySelector('[data-testid="wager-board-lock"]');
    if (lock) {
      const r = lock.getBoundingClientRect();
      if (r.width > 8 && r.height > 8) return true;
    }
    return false;
  }

  function isBusyOverlay() {
    for (const id of OVERLAYS) {
      const el = document.querySelector('[data-testid="' + id + '"]');
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 8 && r.height > 8) return true;
    }
    return document.body.classList.contains("cg-preloading");
  }

  // ---------- 面板 ----------
  const panel = document.createElement("div");
  panel.id = "__XQ_PANEL__";
  panel.style.cssText = [
    "position:fixed", "right:12px", "top:76px", "width:268px",
    "max-width:calc(100vw - 24px)", "z-index:2147483647",
    "background:rgba(16,9,20,.96)", "border:1px solid #d6ac62",
    "border-radius:10px", "padding:0", "color:#f0e0f0",
    "font-family:'Microsoft JhengHei',system-ui,sans-serif",
    "font-size:12px", "line-height:1.45",
    "box-shadow:0 8px 28px rgba(0,0,0,.75)",
    "box-sizing:border-box", "user-select:none",
    "max-height:calc(100vh - 96px)", "display:flex", "flex-direction:column",
  ].join(";");

  panel.innerHTML = `
<style>
#__XQ_PANEL__ .xqh{display:flex;align-items:center;gap:6px;padding:7px 10px;
  border-bottom:1px solid rgba(214,172,98,.18);cursor:move;flex:0 0 auto}
#__XQ_PANEL__ .xqh .ttl{font-size:10px;color:#c9a95c;letter-spacing:1px;flex:1}
#__XQ_PANEL__ .xqh .dot{width:7px;height:7px;border-radius:50%;background:#5a4a5a}
#__XQ_PANEL__ .xqh .dot.on{background:#7CFC9A;box-shadow:0 0 6px #7CFC9A}
#__XQ_PANEL__ .xqh .dot.busy{background:#e8c66a;animation:xqpulse .9s infinite}
#__XQ_PANEL__ .xqh .mini{font-size:13px;font-weight:700;color:#7CFC9A;display:none;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100px}
#__XQ_PANEL__ .xqh button{background:transparent;border:0;color:#a99ab0;cursor:pointer;
  font-size:14px;padding:0 4px;line-height:1;flex:0 0 auto}
#__XQ_PANEL__ .xqh button:hover{color:#e8c66a}
@keyframes xqpulse{0%,100%{opacity:1}50%{opacity:.3}}
#__XQ_PANEL__ .xqb{padding:9px 10px;overflow-y:auto;flex:1 1 auto}
#__XQ_PANEL__ .turn{font-size:10px;color:#8a7a8a;margin-bottom:4px}
#__XQ_PANEL__ .turn b{color:#e8c66a}
#__XQ_PANEL__ .best{font-size:26px;font-weight:800;color:#7CFC9A;line-height:1.1}
#__XQ_PANEL__ .icc{font-size:9px;color:#5a4a5a}
#__XQ_PANEL__ .bar{height:6px;border-radius:3px;background:#2a1a2e;margin:8px 0 3px;
  overflow:hidden;position:relative}
#__XQ_PANEL__ .bar i{display:block;height:100%;width:50%;
  background:linear-gradient(90deg,#e05050,#c9a95c,#7CFC9A);transition:width .35s}
#__XQ_PANEL__ .baru{display:flex;justify-content:space-between;font-size:9px;color:#8a7a8a}
#__XQ_PANEL__ .sec{margin-top:9px;padding-top:8px;border-top:1px solid rgba(214,172,98,.16)}
#__XQ_PANEL__ .sh{font-size:9px;color:#8a6a4a;letter-spacing:1px;margin-bottom:5px;
  display:flex;justify-content:space-between}
#__XQ_PANEL__ .sh span{color:#5a4a5a;letter-spacing:0}
#__XQ_PANEL__ .alt{display:flex;align-items:center;gap:6px;padding:3px 4px;font-size:11px;
  cursor:pointer;border-radius:4px}
#__XQ_PANEL__ .alt:hover{background:rgba(214,172,98,.12)}
#__XQ_PANEL__ .alt .n{width:12px;color:#5a4a5a;font-size:9px}
#__XQ_PANEL__ .alt .m{font-weight:600;min-width:52px}
#__XQ_PANEL__ .alt .w{color:#8a7a8a;font-size:9px;margin-left:auto}
#__XQ_PANEL__ .row{display:flex;justify-content:space-between;font-size:10px;color:#a99ab0;padding:1px 0}
#__XQ_PANEL__ .row b{color:#e8c66a;font-weight:600}
#__XQ_PANEL__ .tip{font-size:9.5px;color:#7a8a7a;line-height:1.6;word-break:break-all}
#__XQ_PANEL__ .danger{color:#ff8a6a;font-size:10px;line-height:1.5}
#__XQ_PANEL__ .warn{background:rgba(200,40,40,.2);border:1px solid #d04a4a;color:#ff9a9a;
  padding:5px 7px;border-radius:5px;font-size:10px;line-height:1.4;margin-top:7px;display:none}
#__XQ_PANEL__ .chk{font-size:10px;font-weight:600;display:none;margin-top:4px}
#__XQ_PANEL__ .seg{display:flex;gap:3px;margin-top:5px}
#__XQ_PANEL__ .seg button{flex:1;font-size:10px;padding:3px 0}
#__XQ_PANEL__ .seg button.on{background:#7a4a2e;color:#ffd766}
#__XQ_PANEL__ .btns{display:flex;gap:5px;margin-top:9px}
#__XQ_PANEL__ button{background:#4a2a3e;color:#f0e0f0;border:0;border-radius:5px;
  cursor:pointer;font-size:11px;padding:5px 0;font-family:inherit}
#__XQ_PANEL__ button:hover{background:#5d3550}
#__XQ_PANEL__ .st{font-size:9px;color:#4a3a4a;margin-top:5px;display:flex;justify-content:space-between}
#__XQ_PANEL__ .st .eng{color:#5a4a3a}
</style>

<div class="xqh" id="__xq_head">
  <span class="dot on" id="__xq_dot"></span>
  <span class="ttl">象棋助手</span>
  <span class="mini" id="__xq_miniinfo"></span>
  <span class="icc" id="__xq_depth"></span>
  <button id="__xq_min" title="收起/展开">—</button>
</div>

<div class="xqb" id="__xq_body">
  <div class="turn" id="__xq_turn"></div>
  <div class="best" id="__xq_cn">—</div>
  <div class="icc" id="__xq_icc"></div>

  <div class="bar"><i id="__xq_barfill"></i></div>
  <div class="baru"><span>红方胜率</span><span id="__xq_wr"></span></div>

  <div class="chk" id="__xq_check"></div>
  <div class="warn" id="__xq_alert"></div>

  <div class="sec">
    <div class="sh">备选着法 <span id="__xq_altcount"></span></div>
    <div id="__xq_alts"></div>
  </div>

  <div class="sec">
    <div class="sh">她的威胁</div>
    <div class="danger" id="__xq_threats">—</div>
  </div>

  <div class="sec">
    <div class="sh">后续走法 <span id="__xq_pvsrc"></span></div>
    <div class="tip" id="__xq_pv"></div>
  </div>

  <div class="sec">
    <div class="sh">引擎输出</div>
    <div class="tip" id="__xq_eng" style="max-height:34px;overflow:hidden"></div>
  </div>

  <div class="sec">
    <div class="row"><span>子力</span><b id="__xq_mat">—</b></div>
    <div class="row"><span>子数</span><b id="__xq_cnt">—</b></div>
  </div>

  <div class="sec">
    <div class="sh">谁在走棋 <span id="__xq_turnmode"></span></div>
    <div class="seg" id="__xq_turnsel">
      <button data-t="auto" class="on">自动</button>
      <button data-t="red">我走</button>
      <button data-t="black">她走</button>
    </div>
  </div>

  <div class="sec">
    <div class="sh">自动举报 <span id="__xq_accusestate"></span></div>
    <div class="seg" id="__xq_accusesel">
      <button data-a="off" class="on">关闭</button>
      <button data-a="on">开启</button>
    </div>
    <div class="tip" id="__xq_accuselog" style="margin-top:4px"></div>
  </div>

  <div class="sec">
    <div class="sh">显示方式</div>
    <div class="seg" id="__xq_visual">
      <button data-v="squares">方块</button>
      <button data-v="arrows">箭头</button>
      <button data-v="both" class="on">两者</button>
    </div>
  </div>

  <div class="btns">
    <button id="__xq_now" style="flex:1">重算</button>
    <button id="__xq_deep" style="flex:1;color:#e8c66a">深思</button>
    <button id="__xq_auto" style="flex:1;color:#7CFC9A">自动 开</button>
    
  </div>
  <div class="st">
    <span id="__xq_state">启动中…</span>
    <span class="eng" id="__xq_timing"></span>
  </div>
  <div id="__xq_diag" style="font-size:8px;color:#3a2a3a;margin-top:2px;cursor:pointer" title="点击复制诊断信息"></div>
</div>
`;

  document.documentElement.appendChild(panel);

  const st = {
    auto: true, lastFen: "", lastMaterial: null, lastPieces: null,
    busy: false, minimized: false, polls: 0, pendingAgain: false,
    lines: [], selAlt: 0, overlayWaiting: false, deepenPending: false,
    manualTurn: "auto",   // auto | red | black
    autoAccuse: false,    // 自动举报开关
  };
  window.__XQ_PANEL__ = st;

  const byId = (id) => document.getElementById(id);

  function setDot(mode) {
    const d = byId("__xq_dot");
    if (!d) return;
    d.className = "dot" + (mode === "busy" ? " busy" : (mode === "on" ? " on" : ""));
  }

  function showAlert(msg) {
    const el = byId("__xq_alert");
    if (!el) return;
    if (!msg) { el.style.display = "none"; return; }
    el.textContent = msg;
    el.style.display = "block";
  }
  function showCheck(msg, color) {
    const el = byId("__xq_check");
    if (!el) return;
    if (!msg) { el.style.display = "none"; return; }
    el.textContent = msg;
    el.style.color = color || "#ff9a6a";
    el.style.display = "block";
  }

  // 拖拽（Grandmaster Vision 的做法：按住标题栏拖动）
  (function makeDraggable() {
    // 整个面板都能拖（不只是标题栏），并钳制在视口内，避免拖出屏幕卡死
    if (panel.dataset.dragBound) return;
    panel.dataset.dragBound = "1";

    let sx = 0, sy = 0, ox = 0, oy = 0, dragging = false, pid = null;

    function clampAndSet(l, t) {
      const w = panel.offsetWidth, h = panel.offsetHeight;
      const vw = window.innerWidth, vh = window.innerHeight;
      // 四边都至少留 120px 在视口内 —— 保证任何时候都能抓回来
      const MARGIN = 120;
      const minL = MARGIN - w;          // 左边最多露出 MARGIN 宽
      const maxL = vw - MARGIN;         // 右边至少留 MARGIN 宽
      const minT = 0;                   // 顶部不许出去（标题栏必须可见）
      const maxT = vh - 44;             // 底部至少留标题栏高度
      const nl = Math.max(minL, Math.min(maxL, l));
      const nt = Math.max(minT, Math.min(maxT, t));
      panel.style.left = nl + "px";
      panel.style.top = nt + "px";
    }

    function onDown(e) {
      // 按钮和可点列表不拖
      if (e.target.closest("button, .alt, input, select, a")) return;
      if (e.button !== undefined && e.button !== 0) return;
      dragging = true;
      pid = e.pointerId;
      const r = panel.getBoundingClientRect();
      sx = e.clientX; sy = e.clientY; ox = r.left; oy = r.top;
      panel.style.right = "auto";
      panel.style.bottom = "auto";
      panel.style.left = ox + "px";
      panel.style.top = oy + "px";
      try { panel.setPointerCapture(pid); } catch (err) {}
      e.preventDefault();
    }

    function onMove(e) {
      if (!dragging) return;
      clampAndSet(ox + (e.clientX - sx), oy + (e.clientY - sy));
    }

    function onUp(e) {
      if (!dragging) return;
      dragging = false;
      try { panel.releasePointerCapture(pid); } catch (err) {}
      pid = null;
    }

    panel.addEventListener("pointerdown", onDown);
    panel.addEventListener("pointermove", onMove);
    panel.addEventListener("pointerup", onUp);
    panel.addEventListener("pointercancel", onUp);

    // 窗口变化时把面板拉回可见范围
    window.addEventListener("resize", function () {
      const r = panel.getBoundingClientRect();
      clampAndSet(r.left, r.top);
    });

    // 兜底：双击标题栏回右上角
    const head = byId("__xq_head");
    if (head) {
      head.addEventListener("dblclick", function () {
        panel.style.left = "auto";
        panel.style.top = "76px";
        panel.style.right = "12px";
        panel.style.bottom = "auto";
      });
    }
  })();

  // 最小化
  const minBtn = byId("__xq_min");
  function applyMinimize() {
    const hide = st.minimized;
    const bodyEl = byId("__xq_body");
    if (bodyEl) bodyEl.style.display = hide ? "none" : "";
    panel.style.width = hide ? "auto" : "268px";
    panel.style.minWidth = hide ? "190px" : "";
    // 收起时把着法挪到标题栏，不然什么都看不见
    const mini = byId("__xq_miniinfo");
    const ttl = panel.querySelector(".xqh .ttl");
    if (mini) {
      mini.style.display = hide ? "inline" : "none";
      if (hide) {
        const ln = st.lines[st.selAlt];
        mini.textContent = ln ? (ln.chinese || ln.move) : "";
      }
    }
    if (ttl) ttl.style.display = hide ? "none" : "";
    if (minBtn) {
      minBtn.textContent = hide ? "＋" : "—";
      minBtn.style.color = hide ? "#7CFC9A" : "#a99ab0";
    }
  }
  if (minBtn) {
    minBtn.onclick = () => { st.minimized = !st.minimized; applyMinimize(); };
  }

  // 显示方式切换
  const visualBox = byId("__xq_visual");
  if (visualBox) {
    visualBox.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-v]");
      if (!btn) return;
      CFG.visual = btn.getAttribute("data-v");
      Array.from(visualBox.children).forEach((b) => b.classList.toggle("on", b === btn));
      // 先清空再重画，确保立刻看到效果（不等下一次分析）
      clearHl();
      if (st.lines && st.lines.length) paint(st.lines, st.selAlt);
      st.visualStamp = Date.now();
    });
  }

  // 自动举报开关
  const accuseSel = byId("__xq_accusesel");
  if (accuseSel) {
    accuseSel.addEventListener("click", function (e) {
      const btn = e.target.closest("button[data-a]");
      if (!btn) return;
      st.autoAccuse = btn.getAttribute("data-a") === "on";
      Array.from(accuseSel.children).forEach(function (b) { b.classList.toggle("on", b === btn); });
      const lab = byId("__xq_accusestate");
      if (lab) lab.textContent = st.autoAccuse ? "已开启" : "";
      if (lab) lab.style.color = st.autoAccuse ? "#7CFC9A" : "";
    });
  }

  // 谁在走棋：手动覆盖
  const turnSel = byId("__xq_turnsel");
  if (turnSel) {
    turnSel.addEventListener("click", function (e) {
      const btn = e.target.closest("button[data-t]");
      if (!btn) return;
      const mode = btn.getAttribute("data-t");
      st.manualTurn = mode;
      // 立即写死状态，防止后续 checkChange 用旧值覆盖
      st.frozenTurn = mode;
      Array.from(turnSel.children).forEach(function (b) { b.classList.toggle("on", b === btn); });
      const lab = byId("__xq_turnmode");
      if (lab) lab.textContent = mode === "auto" ? "自动判断" : (mode === "red" ? "固定我走" : "固定她走");
      // 立刻重算：先打断当前请求，避免被 busy 挡掉
      st.lastFen = "";
      st.pendingAgain = false;
      if (st.abortCurrent) { try { st.abortCurrent.abort(); } catch (err) {} }
      st.busy = false;
      setTimeout(function () {
        try { run(); } catch (err) {
          const se = byId("__xq_state");
          if (se) se.textContent = "切回合出错: " + err.message;
        }
      }, 40);
    });
  }

  // ---------- 棋盘绘制 ----------
  function clearHl() {
    document.querySelectorAll(".__xq_hl").forEach((n) => n.remove());
  }

  function sq(board, x, y, color, thick) {
    const d = document.createElement("div");
    d.className = "__xq_hl";
    d.style.cssText = [
      "position:absolute",
      "left:" + (x / 9 * 100) + "%", "top:" + (y / 10 * 100) + "%",
      "width:" + (100 / 9) + "%", "height:" + (100 / 10) + "%",
      "pointer-events:none", "z-index:8",
      "border:" + (thick || 3) + "px solid " + color,
      "border-radius:7px", "box-shadow:0 0 14px " + color,
      "box-sizing:border-box",
    ].join(";");
    board.appendChild(d);
  }

  // 箭头（用 SVG 叠加，和方块一样挂进棋盘）
  function arrow(board, fx, fy, tx, ty, color, width) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "__xq_hl");
    svg.setAttribute("viewBox", "0 0 9 10");
    svg.setAttribute("preserveAspectRatio", "none");
    svg.style.cssText = [
      "position:absolute", "inset:0", "width:100%", "height:100%",
      "pointer-events:none", "z-index:9", "overflow:visible",
    ].join(";");
    const x1 = fx + 0.5, y1 = fy + 0.5, x2 = tx + 0.5, y2 = ty + 0.5;
    const line = document.createElementNS(NS, "line");
    line.setAttribute("x1", x1); line.setAttribute("y1", y1);
    line.setAttribute("x2", x2); line.setAttribute("y2", y2);
    line.setAttribute("stroke", color);
    line.setAttribute("stroke-width", String(width || 0.10));
    line.setAttribute("stroke-linecap", "round");
    svg.appendChild(line);
    // 箭头尖
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const len = 0.30;
    for (const s of [-1, 1]) {
      const px = x2 - len * Math.cos(ang + s * 0.42);
      const py = y2 - len * Math.sin(ang + s * 0.42);
      const l = document.createElementNS(NS, "line");
      l.setAttribute("x1", x2); l.setAttribute("y1", y2);
      l.setAttribute("x2", px); l.setAttribute("y2", py);
      l.setAttribute("stroke", color);
      l.setAttribute("stroke-width", String(width || 0.10));
      l.setAttribute("stroke-linecap", "round");
      svg.appendChild(l);
    }
    board.appendChild(svg);
  }

  function paint(lines, sel) {
    clearHl();
    const board = document.querySelector('[data-testid="board"]');
    if (!board || !lines || !lines.length) return;
    const showSq = CFG.visual === "squares" || CFG.visual === "both";
    const showAr = CFG.visual === "arrows" || CFG.visual === "both";

    // 备选：淡色
    for (let i = lines.length - 1; i >= 0; i--) {
      if (i === sel) continue;
      const mv = lines[i].move;
      if (!mv || mv.length < 4) continue;
      const fx = mv.charCodeAt(0) - 97, fy = +mv[1];
      const tx = mv.charCodeAt(2) - 97, ty = +mv[3];
      if (showSq) sq(board, tx, 9 - ty, "rgba(140,220,160,.30)", 2);
      if (showAr) arrow(board, fx, 9 - fy, tx, 9 - ty, "rgba(140,220,160,.35)", 0.05);
    }
    // 主选：黄起 + 绿落 + 亮箭头
    const cur = lines[sel];
    if (cur && cur.move && cur.move.length >= 4) {
      const fx = cur.move.charCodeAt(0) - 97, fy = +cur.move[1];
      const tx = cur.move.charCodeAt(2) - 97, ty = +cur.move[3];
      if (showSq) {
        sq(board, fx, 9 - fy, "#ffd766", 3);
        sq(board, tx, 9 - ty, "#7CFC9A", 3);
      }
      if (showAr) arrow(board, fx, 9 - fy, tx, 9 - ty, "#7CFC9A", 0.13);
    }
  }

  // ---------- 渲染 ----------
  function renderAlts(lines, sel) {
    const box = byId("__xq_alts");
    const cnt = byId("__xq_altcount");
    if (!box) return;
    if (cnt) cnt.textContent = lines.length ? lines.length + " 条" : "";
    box.innerHTML = "";
    lines.forEach((ln, i) => {
      const row = document.createElement("div");
      row.className = "alt";
      row.style.background = i === sel ? "rgba(214,172,98,.16)" : "";
      row.innerHTML =
        '<span class="n">' + (i + 1) + "</span>" +
        '<span class="m" style="color:' + (i === sel ? "#7CFC9A" : "#c8e0c8") + '">' +
        (ln.chinese || ln.move || "?") + "</span>" +
        '<span class="w">' + (ln.winrate != null ? ln.winrate + "%" : "") +
        (ln.mate != null ? " 杀" : "") + "</span>";
      row.onclick = () => selectAlt(i);
      box.appendChild(row);
    });
  }

  function updateHead(ln) {
    if (!ln) return;
    byId("__xq_cn").textContent = ln.chinese || ln.move || "—";
    byId("__xq_icc").textContent = ln.move || "";
    const wr = ln.winrate;
    byId("__xq_wr").textContent = wr != null ? wr + "%" : "";
    const fill = byId("__xq_barfill");
    // 评估条要能表示劣势：<50% 往左缩
    if (fill) fill.style.width = (wr != null ? Math.max(2, Math.min(100, wr)) : 50) + "%";
  }

  function selectAlt(i) {
    const ln = st.lines[i];
    if (!ln) return;
    st.selAlt = i;
    renderAlts(st.lines, i);
    paint(st.lines, i);
    updateHead(ln);
    const pvEl = byId("__xq_pv");
    if (pvEl && st.lastPieces) pvEl.textContent = pvToChinese(st.lastPieces, ln.pv);
    const src = byId("__xq_pvsrc");
    if (src) src.textContent = "第 " + (i + 1) + " 选";
  }

  function renderThreats(list) {
    const el = byId("__xq_threats");
    if (!el) return;
    if (!list || !list.length) {
      el.textContent = "暂时安全";
      el.style.color = "#6a9a6a";
      return;
    }
    el.style.color = "#ff8a6a";
    el.innerHTML = list.map((t) =>
      "她的" + t.attackerType + "吃你的" + t.victimType + "（" + t.victimValue + "分）"
    ).join("<br>");
  }

  // ---------- 分析 ----------
  async function run(deep) {
    const stateEl = byId("__xq_state");
    if (document.querySelectorAll('[data-testid^="cell-"]').length === 0) {
      if (stateEl) stateEl.textContent = "等待棋盘…";
      return;
    }
    if (st.busy) {
      if (deep) st.deepenPending = true;
      st.pendingAgain = true;
      // 强制打断：abort 之后 finally 会复位 busy，再把待办排上
      if (st.abortCurrent) { try { st.abortCurrent.abort(); } catch (e) {} }
      // 看门狗：如果 1.2 秒后还是 busy（说明 abort 没生效），强制复位重来
      clearTimeout(st.watchdog);
      st.watchdog = setTimeout(function () {
        if (st.busy) {
          st.busy = false;
          st.abortCurrent = null;
          st.pendingAgain = false;
          st.deepenPending = false;
          run();
        }
      }, 1200);
      return;
    }

    st.busy = true;
    st.busySince = Date.now();
    st.runToken = (st.runToken || 0) + 1;
    const myToken = st.runToken;
    // 每轮都重置看门狗：超过 MS+8s 还没结束就强制解锁
    clearTimeout(st.watchdog);
    st.watchdog = setTimeout(function () {
      if (st.busy && st.runToken === myToken) {
        st.busy = false;
        const se = byId("__xq_state");
        if (se) se.textContent = "超时，点重算";
      }
    }, (deep ? CFG.deepMs : CFG.movetime) + 8000);
    setDot("busy");
    const t0 = performance.now();
    try {
      const pieces = readPieces();
      const turn = resolveTurn(pieces);
      const fen = toFen(pieces, turn);
      const mat = material(pieces);
      const info = inspect(pieces);

      const turnEl = byId("__xq_turn");
      if (turnEl) {
        const tag = st.manualTurn === "auto" ? "" : ' <span style="color:#8a6a4a;font-size:9px">[手动]</span>';
        turnEl.innerHTML = turn === "black"
          ? '轮到 <b style="color:#ff8a6a">她</b> 走 —— 这是她可能的走法' + tag
          : '轮到 <b style="color:#7CFC9A">你</b> 走' + tag;
      }

      // 新局面：先清掉旧建议，避免「轮到你」配「她的走法」的错觉
      if (fen !== st.lastFen) {
        const cn0 = byId("__xq_cn");
        if (cn0) cn0.textContent = "计算中…";
        const icc0 = byId("__xq_icc");
        if (icc0) icc0.textContent = "";
        const alts0 = byId("__xq_alts");
        if (alts0) alts0.innerHTML = "";
        const pv0 = byId("__xq_pv");
        if (pv0) pv0.textContent = "";
        clearHl();
      }

      // 局面「不完全合法」不等于不能分析。
      // 残局、被将军、她作弊后的状态都可能让 invariant 报 false，
      // 但引擎照样能给出有用的着法 —— 所以只提示，不阻断。
      if (info.notes.length) {
        showAlert("⚠ " + info.notes.join("；") + " · 仍在分析");
      } else {
        showAlert("");
      }

      // 子数突变（她删你子 / 复活自己的子）——这是游戏的真实作弊手段
      const cntNotes = countChanged(st.lastPieces, pieces);
      if (cntNotes) {
        showAlert("⚠ " + cntNotes.join("；") + "（局面已刷新）");
        // 立刻刷新计数栏，别等分析回来
        const rl0 = pieces.filter((p) => p.side === "red").length;
        const bl0 = pieces.filter((p) => p.side === "black").length;
        const mEl = byId("__xq_mat");
        const cEl = byId("__xq_cnt");
        if (mEl) mEl.textContent = mat.red + " : " + mat.black;
        if (cEl) cEl.textContent = pieces.length + "（你 " + rl0 + " / 她 " + bl0 + "）";
      } else if (st.lastMaterial) {
        const dr = mat.red - st.lastMaterial.red;
        const db = mat.black - st.lastMaterial.black;
        if (dr < -400) showAlert("⚠ 你突然少了 " + (-dr) + " 分子");
        else if (db > 400) showAlert("⚠ 她突然多了 " + db + " 分子");
      }

      // 自动举报：她刚走的那步是否违规
      if (st.autoAccuse && st.lastPieces && fen !== st.lastFen) {
        try {
          const vio = detectViolation(st.lastPieces, pieces);
          const logEl = byId("__xq_accuselog");
          if (vio) {
            const names = vio.hits.map(function (h) { return h.zh || h.en || h.id; });
            if (logEl) {
              logEl.textContent = "发现违规：" + names.join("、") + " → 举报中…";
              logEl.style.color = "#ff9a6a";
            }
            st.accusePending = vio;
          } else if (logEl) {
            // 没发现问题时显示为什么（便于排查）
            let why = "";
            if (cueVisible()) why = "游戏提示可举报，但未定位规则";
            else why = "她这步没违规（或提示未出现）";
            if (logEl.textContent.indexOf("举报中") < 0) {
              logEl.textContent = "自动举报已开启 · " + why;
              logEl.style.color = "#5a4a5a";
            }
          }
        } catch (e) {
          /* 规则引擎不可用就跳过 */
        }
      }

      st.lastInfo = info;
      st.lastInspectPieces = pieces.length;
      if (info.redCheck) showCheck("⚡ 你正被将军 —— 必须先解将", "#ff6a6a");
      else if (info.blackCheck) showCheck("✦ 她被将军", "#7CFC9A");
      else showCheck("");

      renderThreats(herThreats(pieces, turn));

      const ms = deep ? CFG.deepMs : CFG.movetime;
      const ac = new AbortController();
      st.abortCurrent = ac;
      const killer = setTimeout(function () { try { ac.abort(); } catch (e) {} }, ms + 16000);

      // 流式读取：深度 >= 10 就先显示，之后有更好的随时替换
      let lastDepth = 0;
      let bestSoFar = null;
      try {
        const res = await fetch("/__xq_stream", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ fen, movetime: ms, minDepth: 10 }),
          signal: ac.signal,
        });
        if (!res.ok || !res.body) throw new Error("stream " + res.status);

        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        let stop = false;

        while (!stop) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let nl;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const raw = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!raw) continue;
            let ev;
            try { ev = JSON.parse(raw); } catch (e) { continue; }

            if (ev.done) { stop = true; break; }
            if (!ev.move) continue;

            // 只接受更深的或同深度更好的
            const d = ev.depth || 0;
            if (d < lastDepth) continue;
            lastDepth = d;
            bestSoFar = ev;

            const ln = {
              move: ev.move,
              chinese: ev.chinese,
              score: ev.score,
              mate: ev.mate,
              winrate: ev.winrate,
              pv: ev.pv,
              depth: d,
            };
            st.lines = [ln];
            st.selAlt = 0;
            renderAlts(st.lines, 0);
            clearHl();
            paint(st.lines, 0);
            updateHead(ln);
            const pvEl = byId("__xq_pv");
            if (pvEl) pvEl.textContent = pvToChinese(pieces, ln.pv);
            const srcEl = byId("__xq_pvsrc");
            if (srcEl) srcEl.textContent = "深度 " + d;
            const depthEl = byId("__xq_depth");
            if (depthEl) depthEl.textContent = "深度 " + d;
            const engEl = byId("__xq_eng");
            if (engEl) engEl.textContent = "depth " + d + "  " + (ev.move || "");
            if (stateEl) stateEl.textContent = "计算中 · 深度 " + d;
            setDot("busy");
          }
          if (stop) { try { await reader.cancel(); } catch (e) {} break; }
        }
      } catch (e) {
        if (e && e.name === "AbortError") {
          if (stateEl) stateEl.textContent = "已中断";
        } else {
          if (stateEl) stateEl.textContent = "请求失败";
        }
      } finally {
        clearTimeout(killer);
        if (st.abortCurrent === ac) st.abortCurrent = null;
      }

      if (!bestSoFar && stateEl) stateEl.textContent = "未取得走法，点重算";

      const redLeft = pieces.filter((p) => p.side === "red").length;
      const blkLeft = pieces.filter((p) => p.side === "black").length;
      byId("__xq_mat").textContent = mat.red + " : " + mat.black;
      byId("__xq_cnt").textContent = pieces.length + "（你 " + redLeft + " / 她 " + blkLeft + "）";

      const dt = Math.round(performance.now() - t0);
      if (stateEl) stateEl.textContent = lastDepth ? ("就绪 · 深度 " + lastDepth) : "就绪";
      const timingEl = byId("__xq_timing");
      if (timingEl) timingEl.textContent = dt + "ms / 深度 " + (lastDepth || "?");

      st.rounds = (st.rounds || 0) + 1;
      st.lastOkAt = Date.now();
      st.busySince = null;
      st.lastFen = fen;
      st.lastPieces = pieces;
      st.lastMaterial = mat;
      setDot("on");
      if (st.minimized) applyMinimize();

      // 执行挂起的举报
      if (st.accusePending) {
        const vio = st.accusePending;
        st.accusePending = null;
        const logEl = byId("__xq_accuselog");
        let done = null;
        for (const h of vio.hits) {
          const r2 = await doAccuse(h.id);
          if (r2 && r2.ok) { done = h; break; }
        }
        if (logEl) {
          if (done) {
            logEl.textContent = "已举报：" + (done.zh || done.id);
            logEl.style.color = "#7CFC9A";
          } else {
            logEl.textContent = "举报失败（面板未打开）";
            logEl.style.color = "#ff9a6a";
          }
        }
      }
    } catch (e) {
      if (e && e.name === "AbortError") {
        if (stateEl) stateEl.textContent = "已中断（局面变了）";
      } else {
        if (stateEl) stateEl.textContent = "请求失败";
      }
      setDot("");
    } finally {
      // 只有「我这一轮」还是最新时才复位 —— 防止旧请求把新一轮的状态盖掉
      if (st.runToken === myToken) {
        clearTimeout(st.watchdog);
        st.busy = false;
        st.busySince = null;
        if (st.deepenPending) {
          st.deepenPending = false;
          st.pendingAgain = false;
          setTimeout(() => { if (!st.busy) run(true); }, 30);
        } else if (st.pendingAgain) {
          st.pendingAgain = false;
          setTimeout(() => { if (!st.busy) run(); }, 30);
        }
      }
    }
  }

  // ---------- 同步 ----------
  function checkChange(force) {
    if (!st.auto && !force) return;
    if (document.querySelectorAll('[data-testid^="cell-"]').length === 0) return;

    if (isBusyOverlay()) { st.overlayWaiting = true; return; }
    if (boardLocked()) { st.overlayWaiting = true; return; }
    if (st.overlayWaiting) { st.overlayWaiting = false; st.lastFen = ""; }

    const pieces = readPieces();
    if (pieces.length < 4) { st.lastFen = ""; return; }

    // 稳定性闸门：动画/重排的中间态不参与判定，170ms 内不再变才认
    const sig = pieces.map((p) => p.id + "@" + p.x + "," + p.y).sort().join("|");
    if (!force) {
      if (sig !== st.settleSig) {
        st.settleSig = sig;
        clearTimeout(st.settleTimer);
        st.settleTimer = setTimeout(function () { checkChange(true); }, 170);
        return;
      }
    }
    st.settleSig = sig;

    const fen = toFen(pieces, resolveTurn(pieces));

    // 子数变了（被删子/复活子）必须重算，哪怕 FEN 恰好一样
    const cntNotes = countChanged(st.lastPieces, pieces);
    if (cntNotes) {
      st.lastFen = "";       // 强制不因 FEN 相同而被跳过
    }

    if (fen === st.lastFen) return;
    if (st.busy) {
      st.pendingAgain = true;
      if (st.abortCurrent) { try { st.abortCurrent.abort(); } catch (e) {} }
      return;
    }
    run();
  }

  function installObserver() {
    if (st.observer) { try { st.observer.disconnect(); } catch (e) {} }
    st.observer = new MutationObserver(() => {
      clearTimeout(st.debounce);
      st.debounce = setTimeout(checkChange, 120);
    });
    st.observer.observe(document.body, {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ["class", "data-piece-id", "data-vision-debuff", "inert", "hidden"],
    });
  }

  function start() {
    if (document.querySelectorAll('[data-testid^="cell-"]').length === 0) {
      setTimeout(start, 400);
      return;
    }
    installObserver();
    setInterval(function () {
      st.polls++;
      if (document.body.classList.contains("cg-preloading")) return;
      if (st.overlayWaiting && !isBusyOverlay()) { st.overlayWaiting = false; st.lastFen = ""; }
      const pieces = readPieces();
      if (pieces.length === 32 && st.lastPieces && st.lastPieces.length !== 32 && isStartPos(pieces)) st.lastFen = "";
      checkChange();
    }, 1200);
    run();
  }
  start();

  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) setTimeout(() => checkChange(), 200);
  });

  const nowBtn = byId("__xq_now");
  if (nowBtn) nowBtn.onclick = () => {
    // 硬复位：不管当前卡在哪，都强制重来
    st.lastFen = "";
    st.lastMaterial = null;
    st.selAlt = 0;
    st.pendingAgain = false;
    st.deepenPending = false;
    clearTimeout(st.watchdog);
    if (st.abortCurrent) { try { st.abortCurrent.abort(); } catch (e) {} }
    st.abortCurrent = null;
    st.busy = false;
    const se = byId("__xq_state");
    if (se) se.textContent = "重新计算…";
    setTimeout(function () { run(); }, 30);
  };

  const deepBtn = byId("__xq_deep");
  if (deepBtn) deepBtn.onclick = () => { st.selAlt = 0; run(true); };

  const autoBtn = byId("__xq_auto");
  if (autoBtn) autoBtn.onclick = () => {
    st.auto = !st.auto;
    autoBtn.textContent = "自动 " + (st.auto ? "开" : "关");
    autoBtn.style.color = st.auto ? "#7CFC9A" : "#8a7a8a";
    if (st.auto) run();
  };

  // ---------- 自愈：面板被移除时自动重建 ----------
  // 游戏有些操作会 location.reload()（比如「重置進度」），
  // 或者重新渲染 body，把注入的 DOM 清掉。
  // 这里定时确认面板还在，不在就重建自己。
  function selfHeal() {
    if (!document.getElementById("__XQ_PANEL__")) {
      // 面板没了：清掉残留状态，让脚本重新跑一遍
      try { delete window.__XQ_PANEL__; } catch (e) { window.__XQ_PANEL__ = null; }
      const s = document.createElement("script");
      s.src = "xq_panel.js?re=" + Date.now();
      s.onload = function () { s.remove(); };
      document.documentElement.appendChild(s);
      return;
    }
    // 面板在但按钮失效（绑定丢了）：重新绑一次关键按钮
    const nowBtn = document.getElementById("__xq_now");
    if (nowBtn && !nowBtn.onclick) {
      nowBtn.onclick = function () {
        const p = window.__XQ_PANEL__;
        if (!p) return;
        p.lastFen = "";
        p.busy = false;
        p.pendingAgain = false;
        if (p.abortCurrent) { try { p.abortCurrent.abort(); } catch (e) {} }
        p.abortCurrent = null;
        location.reload();
      };
    }
  }
  setInterval(selfHeal, 2000);

  // ---------- 诊断显示 ----------
  function updateDiag() {
    const el = byId("__xq_diag");
    if (!el) return;
    const round = st.rounds || 0;
    const last = st.lastOkAt ? Math.round((Date.now() - st.lastOkAt) / 1000) + "s前" : "从未";
    el.textContent = "轮次 " + round + " · 上次成功 " + last
      + (st.busy ? " · ⏳" : "");
    el.style.color = st.busy && st.busySince && (Date.now() - st.busySince > 5000)
      ? "#ff8a6a" : "#3a2a3a";
  }
  setInterval(updateDiag, 800);

  const diagEl = byId("__xq_diag");
  if (diagEl) {
    diagEl.onclick = function () {
      const info = {
        busy: st.busy,
        busyFor: st.busySince ? Math.round((Date.now() - st.busySince) / 1000) + "s" : null,
        rounds: st.rounds,
        lastFen: (st.lastFen || "").slice(0, 40),
        polls: st.polls,
        autoAccuse: st.autoAccuse,
        manualTurn: st.manualTurn,
        lines: (st.lines || []).length,
        cells: document.querySelectorAll('[data-testid^="cell-"]').length,
        url: location.href,
      };
      const txt = JSON.stringify(info, null, 2);
      try {
        navigator.clipboard.writeText(txt);
        diagEl.textContent = "已复制到剪贴板";
      } catch (e) {
        prompt("诊断信息：", txt);
      }
      setTimeout(updateDiag, 1500);
    };
  }
})();
