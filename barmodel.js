// Bar model drawer: Singapore-style bar models. Everything stays in this browser
// (saved automatically), and drawings can be exported as PNG, including a 16:9
// version sized for videos.

const BM_COLORS = ["#ffffff", "#cfe6ff", "#ffd8b0", "#d3f0c2", "#f9cfe1", "#e4dbff", "#fff1a8", "#d9d9d9"];
const BM_W = 1000;             // drawing width in SVG units
const BM_BAR_H = 52;
const BM_BRACE_SPACE = 58;
const BM_GAP = 18;
const bmId = () => Math.random().toString(36).slice(2, 9);
const seg = (w, text = "", color = "#ffffff", dashed = false) => ({ id: bmId(), w, text, color, dashed });

const BM_TEMPLATES = {
  partwhole: () => {
    const a = seg(4, "350", BM_COLORS[1]), b = seg(6, "?", BM_COLORS[2]);
    return { caption: "", rows: [{ id: bmId(), name: "", segs: [a, b], braces: [{ id: bmId(), from: a.id, to: b.id, text: "800", side: "top" }] }] };
  },
  compare: () => {
    const a = seg(5, "", BM_COLORS[1]), b1 = seg(5, "", BM_COLORS[2]), b2 = seg(3, "?", BM_COLORS[2], true);
    return { caption: "", rows: [
      { id: bmId(), name: "Ali", segs: [a], braces: [] },
      { id: bmId(), name: "Ben", segs: [b1, b2], braces: [{ id: bmId(), from: b1.id, to: b2.id, text: "120", side: "bottom" }] },
    ] };
  },
  equal: () => {
    const parts = [1, 2, 3, 4, 5].map(() => seg(2, "", BM_COLORS[3]));
    parts[0].text = "?";
    return { caption: "", rows: [{ id: bmId(), name: "", segs: parts, braces: [{ id: bmId(), from: parts[0].id, to: parts[4].id, text: "$150", side: "top" }] }] };
  },
  blank: () => ({ caption: "", rows: [{ id: bmId(), name: "", segs: [seg(5, "", BM_COLORS[1])], braces: [] }] }),
};

let bm = null, bmSel = null, bmUndo = [], bmRedo = [], bmFrozenU = null;
const bmKey = () => "barmodel:" + (session ? session.username : "");
function bmPersist() { try { localStorage.setItem(bmKey(), JSON.stringify(bm)); } catch {} }
function bmLoad() { try { return JSON.parse(localStorage.getItem(bmKey()) || "null"); } catch { return null; } }
function bmSnapshot() { bmUndo.push(JSON.stringify(bm)); if (bmUndo.length > 100) bmUndo.shift(); bmRedo = []; }
function bmChange(fn) { bmSnapshot(); fn(); bmPersist(); bmDraw(); }

VIEWS.push({ id: "bars", label: "Bar models", order: 30, roles: ["admin", "student"], render: renderBarModel });

function renderBarModel() {
  bm = bmLoad() || BM_TEMPLATES.partwhole();
  bmSel = null; bmUndo = []; bmRedo = [];
  document.body.classList.add("wide");
  $app.innerHTML = `<div class="bm">
    <div class="bm-bar">
      <div class="bm-group"><span class="bm-label">Start from</span>
        <button class="chipbtn" data-tpl="partwhole">Part–whole</button>
        <button class="chipbtn" data-tpl="compare">Comparison</button>
        <button class="chipbtn" data-tpl="equal">Equal parts</button>
        <button class="chipbtn" data-tpl="blank">Blank</button></div>
      <div class="bm-group">
        <button class="chipbtn" id="bmAddRow">+ Bar</button>
        <button class="chipbtn" id="bmUndoBtn" title="Undo (Ctrl+Z)">↶ Undo</button>
        <button class="chipbtn" id="bmRedoBtn" title="Redo (Ctrl+Y)">↷ Redo</button></div>
    </div>
    <div class="bm-main">
      <div class="bm-paper-wrap">
        <input class="bm-caption" id="bmCaption" maxlength="200" placeholder="Question or caption (optional, shows in the picture)">
        <svg id="bmSvg" class="bm-paper" xmlns="http://www.w3.org/2000/svg"></svg>
        <p class="bm-tip">Click a part to select it (Shift+click to select several). Drag a part's right edge to resize it. Drag a bar up or down to reorder.</p>
      </div>
      <aside class="bm-side card" id="bmPanel"></aside>
    </div>
  </div>`;
  $("#bmCaption").value = bm.caption || "";
  $("#bmCaption").oninput = (e) => { bm.caption = e.target.value; bmPersist(); bmDraw(false); };
  $("#bmCaption").onfocus = () => bmSnapshot();
  $(".bm-bar").onclick = (e) => {
    const t = e.target.closest("[data-tpl]");
    if (t) { bmChange(() => { bm = BM_TEMPLATES[t.dataset.tpl](); bmSel = null; }); $("#bmCaption").value = ""; }
  };
  $("#bmAddRow").onclick = () => bmChange(() => {
    const color = BM_COLORS[1 + (bm.rows.length % (BM_COLORS.length - 2))];
    const r = { id: bmId(), name: "", segs: [seg(5, "", color)], braces: [] };
    bm.rows.push(r); bmSel = { type: "row", row: r.id };
  });
  $("#bmUndoBtn").onclick = bmDoUndo;
  $("#bmRedoBtn").onclick = bmDoRedo;
  bmWireSvg();
  const onKey = (e) => {
    if (e.target.closest("input, textarea, select")) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? bmDoRedo() : bmDoUndo(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); bmDoRedo(); }
    else if ((e.key === "Delete" || e.key === "Backspace") && bmSel) { e.preventDefault(); bmDeleteSel(); }
    else if (e.key === "Escape") { bmSel = null; bmDraw(); }
  };
  document.addEventListener("keydown", onKey);
  setCleanup(() => document.removeEventListener("keydown", onKey));
  bmDraw();
}

function bmDoUndo() { if (!bmUndo.length) return; bmRedo.push(JSON.stringify(bm)); bm = JSON.parse(bmUndo.pop()); bmAfterHistory(); }
function bmDoRedo() { if (!bmRedo.length) return; bmUndo.push(JSON.stringify(bm)); bm = JSON.parse(bmRedo.pop()); bmAfterHistory(); }
function bmAfterHistory() { bmSel = bmSelValid() ? bmSel : null; $("#bmCaption").value = bm.caption || ""; bmPersist(); bmDraw(); }
function bmSelValid() {
  if (!bmSel) return false;
  const r = bm.rows.find((x) => x.id === bmSel.row); if (!r) return false;
  if (bmSel.type === "segs") return bmSel.ids.every((id) => r.segs.some((s) => s.id === id));
  if (bmSel.type === "brace") return r.braces.some((b) => b.id === bmSel.id);
  return true;
}

// ---------- layout ----------
function bmLayout(model, frozenU) {
  const hasNames = model.rows.some((r) => r.name.trim());
  const nameCol = hasNames ? 130 : 30;
  const maxUnits = Math.max(8, ...model.rows.map((r) => r.segs.reduce((a, s) => a + s.w, 0)));
  const U = frozenU || Math.min(64, (BM_W - nameCol - 50) / maxUnits);
  let y = model.caption && model.caption.trim() ? 64 : 20;
  const rows = model.rows.map((r) => {
    const top = r.braces.some((b) => b.side === "top") ? BM_BRACE_SPACE : 10;
    const bottom = r.braces.some((b) => b.side === "bottom") ? BM_BRACE_SPACE : 10;
    const barY = y + top;
    let x = nameCol;
    const segs = r.segs.map((s) => { const g = { s, x, w: s.w * U }; x += s.w * U; return g; });
    const out = { r, y, barY, segs, end: x, h: top + BM_BAR_H + bottom };
    y += out.h + BM_GAP;
    return out;
  });
  const right = Math.max(...rows.map((r) => r.end), nameCol + 100);
  return { U, nameCol, rows, height: Math.max(y + 10, 160), right };
}

function bmBracePath(x1, x2, y, up) {
  const d = up ? -1 : 1, h = 16, r = Math.min(12, (x2 - x1) / 4), m = (x1 + x2) / 2, yy = y + d * h / 2;
  return `M${x1} ${y} Q${x1} ${yy} ${x1 + r} ${yy} L${m - r} ${yy} Q${m} ${yy} ${m} ${y + d * h} Q${m} ${yy} ${m + r} ${yy} L${x2 - r} ${yy} Q${x2} ${yy} ${x2} ${y}`;
}

// ---------- drawing ----------
function bmSvgContent(model, sel, L, forExport) {
  const ink = "#202124";
  const font = `font-family="system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif"`;
  let out = "";
  if (model.caption && model.caption.trim())
    out += `<text x="${L.nameCol}" y="38" font-size="24" font-weight="600" fill="${ink}" ${font}>${esc(model.caption)}</text>`;
  for (const row of L.rows) {
    const r = row.r, cy = row.barY + BM_BAR_H / 2;
    const rowSel = sel && sel.row === r.id;
    if (!forExport) out += `<rect class="ui" data-rowhit="${r.id}" x="0" y="${row.y}" width="${BM_W}" height="${row.h}" fill="transparent"/>`;
    if (r.name.trim() || (!forExport && rowSel && sel.type === "row"))
      out += `<text data-rowname="${r.id}" x="${L.nameCol - 14}" y="${cy + 7}" text-anchor="end" font-size="20" font-weight="500" fill="${ink}" ${font} style="cursor:grab">${esc(r.name.trim() || "Name…")}</text>`;
    if (!forExport && !r.name.trim() && !(rowSel && sel.type === "row"))
      out += `<text class="ui" data-rowname="${r.id}" x="${L.nameCol - 10}" y="${cy + 6}" text-anchor="end" font-size="18" fill="#9aa0a6" ${font} style="cursor:grab">⋮⋮</text>`;
    for (const g of row.segs) {
      const s = g.s, picked = !forExport && sel && sel.type === "segs" && sel.row === r.id && sel.ids.includes(s.id);
      out += `<rect data-seg="${s.id}" data-row="${r.id}" x="${g.x}" y="${row.barY}" width="${g.w}" height="${BM_BAR_H}" fill="${s.dashed ? "none" : s.color}" stroke="${ink}" stroke-width="2" ${s.dashed ? 'stroke-dasharray="8 6"' : ""} style="cursor:pointer"/>`;
      if (s.text) out += `<text x="${g.x + g.w / 2}" y="${cy + 7}" text-anchor="middle" font-size="20" fill="${ink}" ${font} pointer-events="none">${esc(s.text)}</text>`;
      if (picked) out += `<rect class="ui" x="${g.x + 3}" y="${row.barY + 3}" width="${Math.max(0, g.w - 6)}" height="${BM_BAR_H - 6}" fill="rgba(26,115,232,.12)" stroke="#1a73e8" stroke-width="3" pointer-events="none"/>`;
    }
    // resize handles go on top of every part, so the next part can't cover them
    if (!forExport) for (const g of row.segs) {
      const picked = sel && sel.type === "segs" && sel.row === r.id && sel.ids.includes(g.s.id);
      out += `<rect class="ui" data-handle="${g.s.id}" data-row="${r.id}" x="${g.x + g.w - 7}" y="${row.barY}" width="14" height="${BM_BAR_H}" fill="${picked ? "#1a73e8" : "transparent"}" fill-opacity="${picked ? 0.85 : 0}" rx="3" style="cursor:ew-resize"/>`;
    }
    for (const b of r.braces) {
      const i1 = r.segs.findIndex((s) => s.id === b.from), i2 = r.segs.findIndex((s) => s.id === b.to);
      if (i1 < 0 || i2 < 0) continue;
      const a = row.segs[Math.min(i1, i2)], z = row.segs[Math.max(i1, i2)];
      const x1 = a.x + 2, x2 = z.x + z.w - 2, up = b.side === "top";
      const y = up ? row.barY - 6 : row.barY + BM_BAR_H + 6;
      const picked = !forExport && sel && sel.type === "brace" && sel.id === b.id;
      out += `<path d="${bmBracePath(x1, x2, y, up)}" fill="none" stroke="${picked ? "#1a73e8" : ink}" stroke-width="${picked ? 3 : 2}"/>`;
      out += `<path class="ui" data-brace="${b.id}" data-row="${r.id}" d="${bmBracePath(x1, x2, y, up)}" fill="none" stroke="transparent" stroke-width="16" style="cursor:pointer"/>`;
      if (b.text) out += `<text data-brace="${b.id}" data-row="${r.id}" x="${(x1 + x2) / 2}" y="${up ? y - 24 : y + 38}" text-anchor="middle" font-size="20" font-weight="600" fill="${picked ? "#1a73e8" : ink}" ${font} style="cursor:pointer">${esc(b.text)}</text>`;
    }
  }
  return out;
}

function bmDraw(withPanel = true) {
  const svg = $("#bmSvg"); if (!svg) return;
  const L = bmLayout(bm, bmFrozenU);
  svg.setAttribute("viewBox", `0 0 ${BM_W} ${L.height}`);
  svg.innerHTML = bmSvgContent(bm, bmSel, L, false);
  if (withPanel) bmPanel();
  $("#bmUndoBtn").disabled = !bmUndo.length;
  $("#bmRedoBtn").disabled = !bmRedo.length;
}

// ---------- selection helpers ----------
const bmRow = (id) => bm.rows.find((r) => r.id === id);
function bmSelectedSegs() {
  const r = bmRow(bmSel.row);
  const idx = bmSel.ids.map((id) => r.segs.findIndex((s) => s.id === id)).filter((i) => i >= 0).sort((a, b) => a - b);
  return { r, idx, segs: idx.map((i) => r.segs[i]), contiguous: idx.length > 0 && idx[idx.length - 1] - idx[0] === idx.length - 1 };
}

function bmDeleteSel() {
  if (!bmSel) return;
  bmChange(() => {
    const r = bmRow(bmSel.row);
    if (bmSel.type === "brace") r.braces = r.braces.filter((b) => b.id !== bmSel.id);
    else if (bmSel.type === "row") bm.rows = bm.rows.filter((x) => x.id !== r.id);
    else {
      r.segs = r.segs.filter((s) => !bmSel.ids.includes(s.id));
      r.braces = r.braces.filter((b) => r.segs.some((s) => s.id === b.from) && r.segs.some((s) => s.id === b.to));
      if (!r.segs.length) bm.rows = bm.rows.filter((x) => x.id !== r.id);
    }
    bmSel = null;
  });
}

// ---------- side panel ----------
function bmPanel() {
  const p = $("#bmPanel");
  const swatches = (cur) => `<div class="swatches">${BM_COLORS.map((c) => `<button class="sw ${c === cur ? "on" : ""}" data-color="${c}" style="background:${c}" aria-label="Colour"></button>`).join("")}</div>`;
  let html = "";
  if (!bmSel) {
    html = `<h3>Bar model</h3><p class="hint">Pick a starting template above, or click a part of a bar to change it.</p>
      <p class="hint"><b>Tips</b><br>• Split a part into equal units.<br>• Select parts, then add a brace to label a total.<br>• Use a dashed part for a "difference" or unknown.</p>`;
  } else if (bmSel.type === "segs") {
    const { segs, contiguous } = bmSelectedSegs();
    const one = segs.length === 1 ? segs[0] : null;
    html = `<h3>${one ? "Part" : segs.length + " parts"}</h3>
      ${one ? `<div class="field"><label for="bmText">Label</label><input id="bmText" maxlength="40" value="${esc(one.text)}" placeholder="e.g. 45, ?, 1 u"></div>` : ""}
      ${one ? `<div class="field"><label>Split into equal parts</label><div class="btnrow">${[2, 3, 4, 5, 6].map((n) => `<button class="chipbtn" data-split="${n}">${n}</button>`).join("")}<button class="chipbtn" data-split="ask">…</button></div></div>
      <div class="field"><label>Length</label><div class="btnrow"><button class="chipbtn" data-len="-0.5">−</button><span class="len">${one.w} units</span><button class="chipbtn" data-len="0.5">+</button></div></div>` : ""}
      <div class="field"><label>Colour</label>${swatches(one ? one.color : null)}</div>
      <label class="check"><input type="checkbox" id="bmDashed" ${segs.every((s) => s.dashed) ? "checked" : ""}> Dashed (unknown / difference)</label>
      <div class="field"><label>Brace over ${one ? "this part" : "these parts"}</label><div class="btnrow"><button class="chipbtn" data-brace-add="top">Above</button><button class="chipbtn" data-brace-add="bottom">Below</button></div></div>
      <div class="btnrow">${one ? `<button class="chipbtn" id="bmAddAfter">+ Part after</button>` : ""}${segs.length > 1 && contiguous ? `<button class="chipbtn" id="bmMerge">Merge</button>` : ""}</div>
      <button class="text-btn danger" id="bmDel">Delete ${one ? "part" : "parts"}</button>`;
  } else if (bmSel.type === "brace") {
    const b = bmRow(bmSel.row).braces.find((x) => x.id === bmSel.id);
    html = `<h3>Brace</h3>
      <div class="field"><label for="bmText">Label</label><input id="bmText" maxlength="40" value="${esc(b.text)}" placeholder="e.g. 120, ?, total"></div>
      <div class="btnrow"><button class="chipbtn" id="bmFlip">Move ${b.side === "top" ? "below" : "above"}</button></div>
      <button class="text-btn danger" id="bmDel">Delete brace</button>`;
  } else {
    const r = bmRow(bmSel.row), i = bm.rows.indexOf(r);
    html = `<h3>Bar</h3>
      <div class="field"><label for="bmText">Name (left of the bar)</label><input id="bmText" maxlength="24" value="${esc(r.name)}" placeholder="e.g. Ali, Before, Boys"></div>
      <div class="btnrow"><button class="chipbtn" data-move="-1" ${i === 0 ? "disabled" : ""}>▲ Up</button><button class="chipbtn" data-move="1" ${i === bm.rows.length - 1 ? "disabled" : ""}>▼ Down</button><button class="chipbtn" id="bmAddPart">+ Part</button><button class="chipbtn" id="bmDup">Copy bar</button></div>
      <button class="text-btn danger" id="bmDel">Delete bar</button>`;
  }
  html += `<hr><h3>Export</h3>
    <label class="check"><input type="checkbox" id="bmTransparent"> Transparent background</label>
    <label class="check"><input type="checkbox" id="bmVideo"> 16:9 for video (1920×1080)</label>
    <div class="btnrow"><button class="btn" id="bmPng">Download PNG</button><button class="chipbtn" id="bmCopy">Copy image</button></div>
    <p class="msg" id="bmMsg"></p>`;
  const exp = { t: $("#bmTransparent") && $("#bmTransparent").checked, v: $("#bmVideo") && $("#bmVideo").checked };
  p.innerHTML = html;
  $("#bmTransparent").checked = !!exp.t; $("#bmVideo").checked = !!exp.v;
}

function bmWirePanel() {
  const p = $("#bmPanel");
  p.addEventListener("focusin", (e) => { if (e.target.id === "bmText") bmSnapshot(); });
  p.addEventListener("input", (e) => {
    if (e.target.id !== "bmText" || !bmSel) return;
    const r = bmRow(bmSel.row), v = e.target.value;
    if (bmSel.type === "segs") r.segs.find((s) => s.id === bmSel.ids[0]).text = v;
    else if (bmSel.type === "brace") r.braces.find((b) => b.id === bmSel.id).text = v;
    else r.name = v;
    bmPersist(); bmDraw(false);
  });
  p.addEventListener("change", (e) => {
    if (e.target.id === "bmDashed") bmChange(() => bmSelectedSegs().segs.forEach((s) => (s.dashed = e.target.checked)));
  });
  p.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const d = b.dataset;
    if (b.id === "bmPng") return bmExport("download");
    if (b.id === "bmCopy") return bmExport("copy");
    if (b.id === "bmDel") return bmDeleteSel();
    if (!bmSel) return;
    const r = bmRow(bmSel.row);
    if (d.color) bmChange(() => bmSelectedSegs().segs.forEach((s) => { s.color = d.color; s.dashed = false; }));
    else if (d.split) {
      let n = d.split === "ask" ? parseInt(prompt("Split into how many equal parts? (2-20)", "7"), 10) : Number(d.split);
      if (!(n >= 2 && n <= 20)) return;
      bmChange(() => {
        const i = r.segs.findIndex((s) => s.id === bmSel.ids[0]), old = r.segs[i];
        const parts = Array.from({ length: n }, (_, k) => ({ ...old, id: k === 0 ? old.id : bmId(), w: Math.round((old.w / n) * 1000) / 1000, text: k === 0 ? old.text : "" }));
        r.segs.splice(i, 1, ...parts);
        r.braces.forEach((br) => { if (br.to === old.id) br.to = parts[n - 1].id; });
        bmSel = { type: "segs", row: r.id, ids: [parts[0].id] };
      });
    } else if (d.len) bmChange(() => { const s = r.segs.find((x) => x.id === bmSel.ids[0]); s.w = Math.max(0.5, Math.round((s.w + Number(d.len)) * 2) / 2); });
    else if (d.braceAdd) bmChange(() => {
      const { segs } = bmSelectedSegs();
      const br = { id: bmId(), from: segs[0].id, to: segs[segs.length - 1].id, text: "?", side: d.braceAdd };
      r.braces.push(br); bmSel = { type: "brace", row: r.id, id: br.id };
    });
    else if (d.move) bmChange(() => { const i = bm.rows.indexOf(r), j = i + Number(d.move); [bm.rows[i], bm.rows[j]] = [bm.rows[j], bm.rows[i]]; });
    else if (b.id === "bmMerge") bmChange(() => {
      const { idx, segs } = bmSelectedSegs();
      const merged = { ...segs[0], w: segs.reduce((a, s) => a + s.w, 0), text: segs.map((s) => s.text).filter(Boolean).join(" ") };
      const ids = segs.map((s) => s.id);
      r.segs.splice(idx[0], idx.length, merged);
      r.braces.forEach((br) => { if (ids.includes(br.from)) br.from = merged.id; if (ids.includes(br.to)) br.to = merged.id; });
      bmSel = { type: "segs", row: r.id, ids: [merged.id] };
    });
    else if (b.id === "bmAddAfter") bmChange(() => {
      const i = r.segs.findIndex((s) => s.id === bmSel.ids[0]), s = seg(r.segs[i].w, "", r.segs[i].color, r.segs[i].dashed);
      r.segs.splice(i + 1, 0, s); bmSel = { type: "segs", row: r.id, ids: [s.id] };
    });
    else if (b.id === "bmAddPart") bmChange(() => { const last = r.segs[r.segs.length - 1]; r.segs.push(seg(last ? last.w : 3, "", last ? last.color : BM_COLORS[1])); });
    else if (b.id === "bmDup") bmChange(() => {
      const map = {}, copy = { id: bmId(), name: r.name, segs: r.segs.map((s) => { const n = { ...s, id: bmId() }; map[s.id] = n.id; return n; }), braces: [] };
      copy.braces = r.braces.map((br) => ({ ...br, id: bmId(), from: map[br.from], to: map[br.to] }));
      bm.rows.splice(bm.rows.indexOf(r) + 1, 0, copy); bmSel = { type: "row", row: copy.id };
    });
    else if (b.id === "bmFlip") bmChange(() => { const br = r.braces.find((x) => x.id === bmSel.id); br.side = br.side === "top" ? "bottom" : "top"; });
  });
}

// ---------- pointer interaction on the drawing ----------
function bmWireSvg() {
  bmWirePanel();
  const svg = $("#bmSvg");
  let drag = null;
  const pt = (e) => { const m = svg.getScreenCTM().inverse(); return { x: e.clientX * m.a + e.clientY * m.c + m.e, y: e.clientX * m.b + e.clientY * m.d + m.f }; };

  svg.addEventListener("pointerdown", (e) => {
    const t = e.target, d = t.dataset || {};
    const p = pt(e);
    if (d.handle) {
      const r = bmRow(d.row), s = r.segs.find((x) => x.id === d.handle), L = bmLayout(bm);
      const g = L.rows.find((x) => x.r.id === r.id).segs.find((x) => x.s.id === s.id);
      bmSnapshot();
      bmFrozenU = L.U;
      drag = { kind: "resize", s, x0: g.x, id: e.pointerId };
      bmSel = { type: "segs", row: r.id, ids: [s.id] };
    } else if (d.seg) {
      const multi = e.shiftKey || e.ctrlKey || e.metaKey;
      if (multi && bmSel && bmSel.type === "segs" && bmSel.row === d.row) {
        bmSel.ids = bmSel.ids.includes(d.seg) ? bmSel.ids.filter((x) => x !== d.seg) : [...bmSel.ids, d.seg];
        if (!bmSel.ids.length) bmSel = null;
      } else bmSel = { type: "segs", row: d.row, ids: [d.seg] };
      drag = { kind: "row", row: d.row, y0: p.y, id: e.pointerId, started: false };
    } else if (d.brace) {
      bmSel = { type: "brace", row: d.row, id: d.brace };
    } else if (d.rowname || d.rowhit) {
      const row = d.rowname || d.rowhit;
      bmSel = { type: "row", row };
      drag = { kind: "row", row, y0: p.y, id: e.pointerId, started: false };
    } else bmSel = null;
    if (drag) svg.setPointerCapture(e.pointerId);
    bmDraw();
  });
  svg.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const p = pt(e);
    if (drag.kind === "resize") {
      const w = Math.max(0.5, Math.round(((p.x - drag.x0) / bmFrozenU) * 2) / 2);
      if (w !== drag.s.w) { drag.s.w = w; bmDraw(); }
    } else if (drag.kind === "row") {
      if (!drag.started) { if (Math.abs(p.y - drag.y0) < 8 || bm.rows.length < 2) return; drag.started = true; bmSnapshot(); svg.classList.add("dragging"); }
      const L = bmLayout(bm);
      const from = bm.rows.findIndex((r) => r.id === drag.row);
      let to = L.rows.findIndex((x) => p.y < x.barY + BM_BAR_H / 2);
      if (to < 0) to = bm.rows.length - 1;
      if (to !== from) { const [r] = bm.rows.splice(from, 1); bm.rows.splice(to, 0, r); bmDraw(); }
    }
  });
  const end = () => {
    if (!drag) return;
    if (drag.kind === "resize") { bmFrozenU = null; }
    svg.classList.remove("dragging");
    drag = null; bmPersist(); bmDraw();
  };
  svg.addEventListener("pointerup", end);
  svg.addEventListener("pointercancel", end);
  svg.addEventListener("dblclick", () => { const i = $("#bmText"); if (i) { i.focus(); i.select(); } });
}

// ---------- export ----------
async function bmExport(how) {
  const msg = $("#bmMsg");
  const transparent = $("#bmTransparent").checked, video = $("#bmVideo").checked;
  const L = bmLayout(bm);
  const pad = 24, x0 = 0, w = Math.ceil(L.right + pad), h = Math.ceil(L.height);
  const svgText = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} 0 ${w} ${h}" width="${w}" height="${h}">${bmSvgContent(bm, null, L, true)}</svg>`;
  const img = new Image();
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgText);
  try { await img.decode(); } catch { return say(msg, "Couldn't make the picture."); }

  const canvas = document.createElement("canvas");
  let dw, dh;
  if (video) {
    canvas.width = 1920; canvas.height = 1080;
    const s = Math.min((1920 * 0.9) / w, (1080 * 0.85) / h);
    dw = w * s; dh = h * s;
  } else {
    const s = 3; canvas.width = w * s; canvas.height = h * s; dw = canvas.width; dh = canvas.height;
  }
  const ctx = canvas.getContext("2d");
  if (!transparent) { ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, canvas.width, canvas.height); }
  ctx.drawImage(img, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
  const blob = await new Promise((res) => canvas.toBlob(res, "image/png"));
  if (how === "copy") {
    try { await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]); say(msg, "Copied. Paste it into your slides or video editor.", true); }
    catch { say(msg, "This browser can't copy images. Use Download instead."); }
    return;
  }
  const a = document.createElement("a");
  const name = (bm.caption || "bar-model").replace(/[^\w\- ]+/g, "").trim().slice(0, 40).replace(/\s+/g, "-") || "bar-model";
  a.href = URL.createObjectURL(blob); a.download = name + (video ? "-1080p" : "") + ".png";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  say(msg, "Downloaded " + a.download, true);
}
