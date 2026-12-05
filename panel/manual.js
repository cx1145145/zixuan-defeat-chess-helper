/* 手动摆局版象棋助手 */
(function () {
  "use strict";

  const COLS = 9, ROWS = 10;
  const CELL = 62, PAD = 40;
  const GLYPH = { r: "車", n: "馬", b: "象", a: "士", k: "將", c: "砲", p: "卒",
                  R: "俥", N: "傌", B: "相", A: "仕", K: "帥", C: "炮", P: "兵" };
  const START = ["rnbakabnr", "9", "1c5c1", "p1p1p1p1p", "9", "9",
                 "P1P1P1P1P", "1C5C1", "9", "RNBAKABNR"];

  const cv = document.getElementById("cv");
  const ctx = cv.getContext("2d");
  const $ = (id) => document.getElementById(id);

  let grid = expand(START);
  let turn = "w";
  let sel = null;          // 选中的格子 [x,y]
  let brush = null;        // 摆子笔刷字符
  let best = null;
  let history = [];

  function expand(rows) {
    return rows.map((row) => {
      const line = [];
      for (const ch of row) {
        if (ch >= "1" && ch <= "9") for (let i = 0; i < +ch; i++) line.push(".");
        else line.push(ch);
      }
      return line;
    });
  }

  function toFen() {
    const rows = grid.map((row) => {
      let s = "", n = 0;
      for (const c of row) {
        if (c === ".") n++;
        else { if (n) { s += n; n = 0; } s += c; }
      }
      if (n) s += n;
      return s;
    });
    return rows.join("/") + " " + turn + " - - 0 1";
  }

  function pt(x, y) { return [PAD + x * CELL, PAD + y * CELL]; }

  function draw() {
    ctx.clearRect(0, 0, cv.width, cv.height);
    // 底
    const g = ctx.createLinearGradient(0, 0, 0, cv.height);
    g.addColorStop(0, "#2d1b33");
    g.addColorStop(1, "#1c1024");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, cv.width, cv.height);

    const [x0, y0] = pt(0, 0);
    const [x1, y1] = pt(COLS - 1, ROWS - 1);

    ctx.fillStyle = "#3a2340";
    ctx.fillRect(x0 - 10, y0 - 10, x1 - x0 + 20, y1 - y0 + 20);
    ctx.strokeStyle = "#d6ac62";
    ctx.lineWidth = 2;
    ctx.strokeRect(x0 - 10, y0 - 10, x1 - x0 + 20, y1 - y0 + 20);

    ctx.strokeStyle = "rgba(214,172,98,.45)";
    ctx.lineWidth = 1;
    for (let j = 0; j < ROWS; j++) {
      ctx.beginPath(); ctx.moveTo(x0, y0 + j * CELL); ctx.lineTo(x1, y0 + j * CELL); ctx.stroke();
    }
    for (let i = 0; i < COLS; i++) {
      if (i === 0 || i === COLS - 1) {
        ctx.beginPath(); ctx.moveTo(x0 + i * CELL, y0); ctx.lineTo(x0 + i * CELL, y1); ctx.stroke();
      } else {
        ctx.beginPath(); ctx.moveTo(x0 + i * CELL, y0); ctx.lineTo(x0 + i * CELL, y0 + 4 * CELL); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x0 + i * CELL, y0 + 5 * CELL); ctx.lineTo(x0 + i * CELL, y1); ctx.stroke();
      }
    }
    // 九宫
    for (const cy of [0, 7]) {
      ctx.beginPath();
      ctx.moveTo(x0 + 3 * CELL, y0 + cy * CELL);
      ctx.lineTo(x0 + 5 * CELL, y0 + (cy + 2) * CELL);
      ctx.moveTo(x0 + 5 * CELL, y0 + cy * CELL);
      ctx.lineTo(x0 + 3 * CELL, y0 + (cy + 2) * CELL);
      ctx.stroke();
    }

    ctx.fillStyle = "rgba(214,172,98,.28)";
    ctx.font = "15px 'Microsoft JhengHei'";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("楚  河", (x0 + x1) / 2 - 70, y0 + 4.5 * CELL);
    ctx.fillText("漢  界", (x0 + x1) / 2 + 70, y0 + 4.5 * CELL);

    const r = CELL * 0.42;
    for (let j = 0; j < ROWS; j++) {
      for (let i = 0; i < COLS; i++) {
        const ch = grid[j][i];
        if (ch === ".") continue;
        const [cx, cy] = pt(i, j);
        const red = ch === ch.toUpperCase();
        const grd = ctx.createRadialGradient(cx - r * .3, cy - r * .3, r * .2, cx, cy, r);
        grd.addColorStop(0, red ? "#fff5dc" : "#efe3c8");
        grd.addColorStop(1, red ? "#e8d3a8" : "#ceb894");
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = grd; ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = red ? "#b03020" : "#302020";
        ctx.stroke();
        ctx.fillStyle = red ? "#b02010" : "#1a1010";
        ctx.font = "bold " + Math.round(CELL * 0.42) + "px 'Microsoft JhengHei'";
        ctx.fillText(GLYPH[ch] || ch, cx, cy + 1);
      }
    }

    if (sel) {
      const [cx, cy] = pt(sel[0], sel[1]);
      ctx.strokeStyle = "#7CFC9A";
      ctx.lineWidth = 3;
      ctx.strokeRect(cx - r, cy - r, r * 2, r * 2);
    }

    if (best && best.length >= 4) {
      const fx = best.charCodeAt(0) - 97, fy = +best[1];
      const tx = best.charCodeAt(2) - 97, ty = +best[3];
      const [ax, ay] = pt(fx, 9 - fy);
      const [bx, by] = pt(tx, 9 - ty);
      ctx.strokeStyle = "#ffd766";
      ctx.lineWidth = 3.5;
      ctx.strokeRect(ax - r, ay - r, r * 2, r * 2);
      ctx.strokeStyle = "#7CFC9A";
      ctx.strokeRect(bx - r, by - r, r * 2, r * 2);
      ctx.beginPath();
      ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
      ctx.strokeStyle = "rgba(124,252,154,.9)";
      ctx.lineWidth = 3;
      ctx.stroke();
      // 箭头
      const ang = Math.atan2(by - ay, bx - ax);
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(bx - 16 * Math.cos(ang - 0.4), by - 16 * Math.sin(ang - 0.4));
      ctx.lineTo(bx - 16 * Math.cos(ang + 0.4), by - 16 * Math.sin(ang + 0.4));
      ctx.closePath();
      ctx.fillStyle = "#7CFC9A";
      ctx.fill();
    }
  }

  function snapshot() {
    history.push({ grid: grid.map((r) => r.slice()), turn });
    if (history.length > 200) history.shift();
  }

  cv.addEventListener("click", (ev) => {
    const rect = cv.getBoundingClientRect();
    const sx = (ev.clientX - rect.left) * (cv.width / rect.width);
    const sy = (ev.clientY - rect.top) * (cv.height / rect.height);
    const x = Math.round((sx - PAD) / CELL);
    const y = Math.round((sy - PAD) / CELL);
    if (x < 0 || x >= COLS || y < 0 || y >= ROWS) return;

    if (brush !== null) {
      snapshot();
      grid[y][x] = brush;
      draw();
      return;
    }

    if (sel === null) {
      if (grid[y][x] !== ".") { sel = [x, y]; draw(); }
      return;
    }
    if (sel[0] === x && sel[1] === y) { sel = null; draw(); return; }

    const piece = grid[sel[1]][sel[0]];
    if (piece !== ".") {
      snapshot();
      grid[y][x] = piece;
      grid[sel[1]][sel[0]] = ".";
      turn = turn === "w" ? "b" : "w";
      log((turn === "b" ? "红走：" : "黑走：") + nameOf(piece));
    }
    sel = null;
    draw();
    analyse();
  });

  function nameOf(ch) {
    const red = ch === ch.toUpperCase();
    return (red ? "红" : "黑") + (GLYPH[ch] || ch);
  }

  // 调色板
  const pal = $("pal");
  ["K", "A", "B", "N", "R", "C", "P", "k", "a", "b", "n", "r", "c", "p", "."].forEach((ch) => {
    const b = document.createElement("button");
    b.textContent = GLYPH[ch] || "空";
    b.className = ch === "." ? "empty" : (ch === ch.toUpperCase() ? "" : "black");
    b.onclick = () => {
      brush = brush === ch ? null : ch;
      Array.from(pal.children).forEach((c) => c.classList.remove("sel"));
      if (brush !== null) b.classList.add("sel");
      $("stat").textContent = brush === null ? "就绪" : ("摆子模式：" + (GLYPH[brush] || "空") + "（再点一次退出）");
    };
    pal.appendChild(b);
  });

  async function analyse() {
    const movetime = +$("ms").value;
    $("stat").textContent = "分析中…";
    try {
      const r = await fetch("/__xq_analyse", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fen: toFen(), movetime }),
      }).then((x) => x.json());
      if (r.error) { $("stat").textContent = "错误：" + r.error; return; }
      best = r.best;
      $("mv").textContent = r.best || "—";
      $("cn").textContent = r.chinese || "";
      $("sc").textContent = r.score != null
        ? "评分 " + (r.score > 0 ? "+" : "") + r.score + "（正 = 红优）" : "";
      $("pv").textContent = (r.pv || "").slice(0, 160);
      $("stat").textContent = "就绪 · " + new Date().toLocaleTimeString();
      draw();
    } catch (e) {
      $("stat").textContent = "请求失败";
    }
  }

  function log(s) {
    const el = $("log");
    el.insertAdjacentHTML("beforeend", s + "<br>");
    el.scrollTop = el.scrollHeight;
  }

  $("go").onclick = analyse;
  $("ms").oninput = () => { $("mslab").textContent = $("ms").value; };
  $("apply").onclick = () => {
    if (!best || best.length < 4) return;
    const fx = best.charCodeAt(0) - 97, fy = +best[1];
    const tx = best.charCodeAt(2) - 97, ty = +best[3];
    snapshot();
    const piece = grid[9 - fy][fx];
    grid[9 - ty][tx] = piece;
    grid[9 - fy][fx] = ".";
    turn = turn === "w" ? "b" : "w";
    log("应用：" + $("cn").textContent);
    best = null;
    draw();
    analyse();
  };
  $("undo").onclick = () => {
    const s = history.pop();
    if (!s) return;
    grid = s.grid; turn = s.turn; best = null;
    draw();
  };
  $("reset").onclick = () => {
    snapshot();
    grid = expand(START); turn = "w"; best = null; sel = null;
    draw(); analyse();
  };
  $("clear").onclick = () => {
    snapshot();
    grid = Array.from({ length: ROWS }, () => Array(COLS).fill("."));
    turn = "w"; best = null; sel = null;
    draw();
  };

  draw();
  analyse();
})();
