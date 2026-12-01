// Exam timer board for the projector. Runs entirely in this browser and keeps going
// if the page is refreshed (it stores start times, not a ticking counter).

const TB_WARN_MIN = [10, 5];
const tbKey = () => "examtimer:" + (session ? session.username : "");
let tb = null, tbAudio = null;

function tbDefault() {
  return {
    title: "Mid-year exam",
    sections: [{ name: "Section A", min: 45 }, { name: "Section B", min: 45 }],
    extras: [],
    cur: 0, elapsed: 0, startedAt: null, adjust: 0, warned: {}, sound: true,
  };
}
function tbLoad() { try { return JSON.parse(localStorage.getItem(tbKey()) || "null"); } catch { return null; } }
function tbSave() { try { localStorage.setItem(tbKey(), JSON.stringify(tb)); } catch {} }

VIEWS.push({ id: "timer", label: "Exam timer", order: 40, roles: ["admin"], render: renderTimer });

// ---------- time maths ----------
const tbSection = () => tb.sections[tb.cur] || { name: "", min: 0 };
const tbDur = () => tbSection().min * 60000 + tb.adjust;
const tbElapsed = () => tb.elapsed + (tb.startedAt ? Date.now() - tb.startedAt : 0);
const tbExtraMs = (x) => (Number(x.min) || 0) * 60000;
const tbMaxExtra = () => Math.max(0, ...tb.extras.map(tbExtraMs));
function tbFmt(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}
const tbClock = (d) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

function tbBeep(times = 1, freq = 880, len = 0.25) {
  if (!tb.sound) return;
  try {
    tbAudio = tbAudio || new (window.AudioContext || window.webkitAudioContext)();
    for (let i = 0; i < times; i++) {
      const o = tbAudio.createOscillator(), g = tbAudio.createGain(), t = tbAudio.currentTime + i * (len + 0.15);
      o.frequency.value = freq; o.type = "sine";
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.4, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o.connect(g).connect(tbAudio.destination); o.start(t); o.stop(t + len + 0.05);
    }
  } catch {}
}

// ---------- view ----------
function renderTimer() {
  tb = tbLoad() || tbDefault();
  document.body.classList.add("wide");
  $app.innerHTML = `<div class="tb">
    <section class="tb-board" id="tbBoard">
      <div class="tb-top"><div class="tb-title" id="tbTitle"></div><div class="tb-now" id="tbNow"></div></div>
      <div class="tb-section" id="tbSectionName"></div>
      <div class="tb-time" id="tbTime">00:00</div>
      <div class="tb-progress"><div id="tbProg"></div></div>
      <div class="tb-alert" id="tbAlert" hidden></div>
      <div class="tb-info" id="tbInfo"></div>
      <div class="tb-extras" id="tbExtras"></div>
      <div class="tb-controls" id="tbControls">
        <button class="tb-btn primary" id="tbStart">Start</button>
        <button class="tb-btn" data-adj="-1" title="Take a minute off">−1 min</button>
        <button class="tb-btn" data-adj="1" title="Add a minute for everyone">+1 min</button>
        <button class="tb-btn" id="tbNext">Next section ▸</button>
        <button class="tb-btn" id="tbReset">Restart section</button>
        <button class="tb-btn" id="tbFull" title="Full screen (F)">⛶ Present</button>
      </div>
    </section>
    <section class="card pad tb-setup" id="tbSetup"></section>
  </div>`;
  tbSetupPanel();
  $("#tbStart").onclick = tbToggle;
  $("#tbNext").onclick = () => tbGo(tb.cur + 1);
  $("#tbReset").onclick = () => { if (confirm("Restart this section from the full time?")) tbGo(tb.cur, true); };
  $("#tbFull").onclick = tbFullscreen;
  $("#tbControls").addEventListener("click", (e) => {
    const b = e.target.closest("[data-adj]"); if (!b) return;
    tb.adjust += Number(b.dataset.adj) * 60000;
    if (tbDur() < 60000) tb.adjust = 60000 - tbSection().min * 60000;
    // let warnings fire again if we moved back above a threshold
    TB_WARN_MIN.forEach((m) => { if (tbDur() - tbElapsed() > m * 60000) delete tb.warned[tb.cur + ":" + m]; });
    tbSave(); tbTick();
  });
  const onKey = (e) => {
    if (e.target.closest("input, textarea, select, button")) return;
    if (e.code === "Space") { e.preventDefault(); tbToggle(); }
    else if (e.key.toLowerCase() === "f") tbFullscreen();
  };
  document.addEventListener("keydown", onKey);
  let idle;
  const board = $("#tbBoard");
  const wake = () => { board.classList.remove("idle"); clearTimeout(idle); idle = setTimeout(() => board.classList.add("idle"), 2500); };
  board.addEventListener("pointermove", wake);
  const iv = setInterval(tbTick, 200);
  setCleanup(() => { clearInterval(iv); clearTimeout(idle); document.removeEventListener("keydown", onKey); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); });
  tbTick();
}

function tbToggle() {
  if (!tb.sections.length) return;
  if (tb.startedAt) { tb.elapsed = tbElapsed(); tb.startedAt = null; }
  else {
    if (tbElapsed() >= tbDur() + tbMaxExtra()) return;
    tb.startedAt = Date.now();
    tbBeep(1, 660, 0.12); // also unlocks sound in the browser
  }
  tbSave(); tbTick();
}
function tbGo(i, sameSection) {
  if (!sameSection && i >= tb.sections.length) { alert("That was the last section."); return; }
  if (!sameSection && tb.startedAt && !confirm("The timer is still running. Move to the next section anyway?")) return;
  tb.cur = Math.max(0, i); tb.elapsed = 0; tb.startedAt = null; tb.adjust = 0;
  Object.keys(tb.warned).forEach((k) => { if (k.startsWith(tb.cur + ":")) delete tb.warned[k]; });
  tbSave(); tbSetupPanel(); tbTick();
}
function tbFullscreen() {
  const b = $("#tbBoard");
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else if (b.requestFullscreen) b.requestFullscreen().catch(() => b.classList.toggle("fake-full"));
  else b.classList.toggle("fake-full");
}

function tbTick() {
  const board = $("#tbBoard"); if (!board) return;
  const sec = tbSection(), dur = tbDur(), el = tbElapsed(), left = dur - el, maxExtra = tbMaxExtra();
  const running = !!tb.startedAt, now = new Date();

  // warnings and alarms (fire once each)
  if (running) {
    for (const m of TB_WARN_MIN) {
      const k = tb.cur + ":" + m;
      if (dur > m * 60000 && left <= m * 60000 && left > 0 && !tb.warned[k]) { tb.warned[k] = Date.now(); tbBeep(m === 5 ? 3 : 2); tbSave(); }
    }
    if (left <= 0 && !tb.warned[tb.cur + ":end"]) { tb.warned[tb.cur + ":end"] = Date.now(); tbBeep(1, 520, 1.2); tbSave(); }
    tb.extras.forEach((x, i) => {
      const k = tb.cur + ":x" + i + ":" + x.min;
      if (tbExtraMs(x) > 0 && dur + tbExtraMs(x) - el <= 0 && !tb.warned[k]) { tb.warned[k] = Date.now(); tbBeep(1, 520, 0.6); tbSave(); }
    });
    if (el >= dur + maxExtra) { tb.elapsed = dur + maxExtra; tb.startedAt = null; tbSave(); }
  }

  $("#tbTitle").textContent = tb.title;
  $("#tbNow").textContent = tbClock(now);
  $("#tbSectionName").textContent = tb.sections.length ? `${sec.name}  ·  ${tb.cur + 1} of ${tb.sections.length}` : "Add a section to start";
  $("#tbTime").textContent = tbFmt(left);
  $("#tbProg").style.width = Math.min(100, (el / Math.max(1, dur)) * 100) + "%";

  const state = left <= 0 ? "over" : left <= 5 * 60000 ? "red" : left <= 10 * 60000 ? "amber" : "ok";
  board.dataset.state = state;
  board.classList.toggle("paused", !running && el > 0 && el < dur + maxExtra);

  // banner
  const alert = $("#tbAlert");
  const recent = (k) => tb.warned[k] && Date.now() - tb.warned[k] < 15000;
  if (left <= 0) {
    alert.hidden = false;
    alert.textContent = maxExtra > 0 && el < dur + maxExtra ? "Time's up. Pens down, except students with extra time" : "Time's up. Pens down, please";
  } else if (state === "red") { alert.hidden = false; alert.textContent = recent(tb.cur + ":5") ? "⚠ 5 minutes left" : "Less than 5 minutes left"; }
  else if (state === "amber") { alert.hidden = false; alert.textContent = recent(tb.cur + ":10") ? "⚠ 10 minutes left" : "Less than 10 minutes left"; }
  else alert.hidden = true;
  alert.classList.toggle("flash", recent(tb.cur + ":5") || recent(tb.cur + ":10") || recent(tb.cur + ":end"));

  // info line
  let info;
  if (!tb.sections.length) info = "";
  else if (el === 0 && !running) info = `${tbFmt(dur)} for this section. Press Start (or Space) to begin.`;
  else {
    const endAt = running ? new Date(Date.now() + left) : null;
    info = running ? (left > 0 ? `Ends at ${tbClock(endAt)}` : "Main time finished") : el >= dur + maxExtra ? "Section finished" : "Paused";
  }
  $("#tbInfo").textContent = info;

  // extra time list
  const ex = tb.extras.filter((x) => x.name.trim() && tbExtraMs(x) > 0);
  $("#tbExtras").innerHTML = ex.length ? `<div class="tb-extras-h">Extra time</div>` + ex.map((x) => {
    const l = dur + tbExtraMs(x) - el;
    const end = running ? `ends ${tbClock(new Date(Date.now() + l))}` : "";
    return `<div class="tb-x ${l <= 0 ? "done" : left <= 0 ? "live" : ""}"><span class="xn">${esc(x.name)}</span><span class="xm">+${x.min} min</span><span class="xl">${l <= 0 ? "Finished" : tbFmt(l)}</span><span class="xe">${l > 0 ? end : ""}</span></div>`;
  }).join("") : "";

  const st = $("#tbStart");
  st.textContent = running ? "Pause" : el > 0 && el < dur + maxExtra ? "Resume" : el >= dur + maxExtra ? "Finished" : "Start";
  st.disabled = !tb.sections.length || (!running && el >= dur + maxExtra);
  $("#tbNext").disabled = tb.cur >= tb.sections.length - 1;
}

// ---------- setup panel ----------
function tbSetupPanel() {
  const p = $("#tbSetup");
  p.innerHTML = `
    <h3>Set up</h3>
    <div class="field"><label for="tbT">Exam name</label><input id="tbT" maxlength="80" value="${esc(tb.title)}"></div>
    <div class="field"><label>Sections</label>
      <div id="tbSecs">${tb.sections.map((s, i) => `<div class="tb-row ${i === tb.cur ? "cur" : ""}" data-i="${i}">
        <input data-sf="name" value="${esc(s.name)}" maxlength="60" placeholder="Section name">
        <input data-sf="min" type="number" min="1" max="600" value="${s.min}" class="num" aria-label="Minutes"><span class="unit">min</span>
        <button class="icon" data-sgo="${i}" title="Switch to this section" ${i === tb.cur ? "disabled" : ""}>▸</button>
        <button class="icon" data-sdel="${i}" title="Remove">✕</button></div>`).join("")}</div>
      <button class="text-btn" id="tbAddSec">+ Add section</button></div>
    <div class="field"><label>Extra time for individual students (added to every section)</label>
      <div id="tbXs">${tb.extras.map((x, i) => `<div class="tb-row" data-i="${i}">
        <input data-xf="name" value="${esc(x.name)}" maxlength="40" placeholder="Student name" list="tbNames">
        <input data-xf="min" type="number" min="0" max="300" value="${x.min}" class="num" aria-label="Extra minutes"><span class="unit">min</span>
        <button class="icon" data-xpct="${i}" title="Set to 25% of this section">25%</button>
        <button class="icon" data-xdel="${i}" title="Remove">✕</button></div>`).join("") || `<p class="hint">Nobody yet.</p>`}</div>
      <datalist id="tbNames"></datalist>
      <button class="text-btn" id="tbAddX">+ Add student</button></div>
    <label class="check"><input type="checkbox" id="tbSound" ${tb.sound ? "checked" : ""}> Beep at 10 min, 5 min and time up</label>
    <p class="hint">Keys: <b>Space</b> start/pause · <b>F</b> full screen. The board keeps time if you refresh the page.</p>
    <button class="text-btn danger" id="tbClear">Reset everything</button>`;

  rpc("list_accounts", { p_token: session.token }).then((list) => {
    const dl = $("#tbNames"); if (dl) dl.innerHTML = list.filter((a) => a.role === "student").map((a) => `<option value="${esc(a.display_name)}">`).join("");
  }).catch(() => {});

  p.oninput = (e) => {
    const t = e.target, row = t.closest(".tb-row");
    if (t.id === "tbT") tb.title = t.value;
    else if (t.dataset.sf) { const s = tb.sections[row.dataset.i]; s[t.dataset.sf] = t.dataset.sf === "min" ? Math.max(1, Math.min(600, Number(t.value) || 1)) : t.value; }
    else if (t.dataset.xf) { const x = tb.extras[row.dataset.i]; x[t.dataset.xf] = t.dataset.xf === "min" ? Math.max(0, Math.min(300, Number(t.value) || 0)) : t.value; }
    tbSave(); tbTick();
  };
  p.onchange = (e) => { if (e.target.id === "tbSound") { tb.sound = e.target.checked; tbSave(); } };
  p.onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const d = b.dataset;
    if (b.id === "tbAddSec") tb.sections.push({ name: "Section " + String.fromCharCode(65 + tb.sections.length), min: 30 });
    else if (b.id === "tbAddX") tb.extras.push({ name: "", min: 10 });
    else if (d.sdel != null) {
      if (tb.sections.length <= 1) return alert("Keep at least one section.");
      const i = Number(d.sdel);
      tb.sections.splice(i, 1);
      if (i < tb.cur || tb.cur >= tb.sections.length) { tb.cur = Math.max(0, Math.min(tb.cur - (i < tb.cur ? 1 : 0), tb.sections.length - 1)); }
      if (i === tb.cur) { tb.elapsed = 0; tb.startedAt = null; tb.adjust = 0; }
    }
    else if (d.sgo != null) return tbGo(Number(d.sgo));
    else if (d.xdel != null) tb.extras.splice(Number(d.xdel), 1);
    else if (d.xpct != null) tb.extras[Number(d.xpct)].min = Math.round(tbSection().min * 0.25);
    else if (b.id === "tbClear") { if (!confirm("Clear all sections, extra time and the clock?")) return; tb = tbDefault(); }
    else return;
    tbSave(); tbSetupPanel(); tbTick();
  };
}
