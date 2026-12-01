// Proof builder: the teacher writes a proof in the right order; students drag the
// shuffled steps into order and press Check. The database says where the chain breaks,
// so the answer never reaches the student's browser.

const SYMBOLS = ["∠", "△", "≅", "∼", "∥", "⊥", "°", "²", "³", "√", "π", "×", "÷", "±", "≠", "≈", "≤", "≥", "∴", "∵", "⇒"];
let proofState = { mode: "list", id: null };

VIEWS.push({
  id: "proofs", label: "Proofs", order: 20, roles: ["admin", "student"],
  render: () => {
    if (proofState.mode === "solve") return renderProofSolve(proofState.id);
    if (proofState.mode === "edit" && session.role === "admin") return renderProofEdit(proofState.id);
    if (proofState.mode === "results" && session.role === "admin") return renderProofResults(proofState.id);
    return renderProofList();
  },
});
function goProof(mode, id = null) { proofState = { mode, id }; render(); window.scrollTo(0, 0); }

// ---------- list ----------
async function renderProofList() {
  const isAdmin = session.role === "admin";
  $app.innerHTML = `<div class="tool">
    <div class="tool-head">
      <div><h1>Proof builder</h1><p>${isAdmin ? "Write a proof or worked solution in the right order. Students get the steps shuffled and drag them back into order." : "Drag the steps into the right order, then press Check. If a step is wrong, you'll see where the chain breaks."}</p></div>
      ${isAdmin ? `<button class="btn" id="newProof">+ New proof</button>` : ""}
    </div>
    <div id="proofList"><p class="loading">Loading…</p></div>
  </div>`;
  if (isAdmin) $("#newProof").onclick = () => goProof("edit");
  let list;
  try { list = await rpc("list_proofs", { p_token: session.token }); }
  catch (err) { $("#proofList").innerHTML = `<div class="card empty">${esc(err.message)}</div>`; return; }
  if (!list.length) {
    $("#proofList").innerHTML = `<div class="card empty">${isAdmin ? "No proofs yet. Click <b>+ New proof</b> to make the first one." : "No proofs to solve yet. Check back soon!"}</div>`;
    return;
  }
  $("#proofList").innerHTML = `<div class="proof-grid">${list.map((p) => {
    const status = isAdmin
      ? `${p.published ? "" : `<span class="chip">Hidden from students</span>`}<span class="chip">${p.solved_count} solved · ${p.tried_count} tried</span>`
      : p.solved ? `<span class="chip good">✓ Solved</span>` : p.my_attempts ? `<span class="chip">${p.my_attempts} tr${p.my_attempts === 1 ? "y" : "ies"} so far</span>` : `<span class="chip new">New</span>`;
    return `<article class="card proof-card">
      <h3>${esc(p.title)}</h3>
      ${p.prompt ? `<p class="proof-prompt-snip">${esc(p.prompt.length > 140 ? p.prompt.slice(0, 140) + "…" : p.prompt)}</p>` : ""}
      <div class="chips"><span class="chip">${p.step_count} steps</span>${status}</div>
      <div class="row-end">
        ${isAdmin ? `<button class="text-btn danger" data-pdel="${p.id}">Delete</button>
          <button class="text-btn" data-pres="${p.id}">Results</button>
          <button class="text-btn" data-pedit="${p.id}">Edit</button>` : ""}
        <button class="btn" data-psolve="${p.id}">${isAdmin ? "Try it" : p.solved ? "Solve again" : "Solve"}</button>
      </div>
    </article>`;
  }).join("")}</div>`;
  $("#proofList").onclick = async (e) => {
    const t = e.target.closest("button"); if (!t) return;
    const d = t.dataset;
    if (d.psolve) goProof("solve", Number(d.psolve));
    else if (d.pedit) goProof("edit", Number(d.pedit));
    else if (d.pres) goProof("results", Number(d.pres));
    else if (d.pdel) {
      if (!confirm("Delete this proof and everyone's results?")) return;
      try { await rpc("delete_proof", { p_token: session.token, p_id: Number(d.pdel) }); renderProofList(); }
      catch (err) { alert(err.message); }
    }
  };
}

// ---------- solve ----------
async function renderProofSolve(id) {
  $app.innerHTML = `<div class="tool narrow"><button class="text-btn back" id="pBack">← All proofs</button><div id="solve"><p class="loading">Loading…</p></div></div>`;
  $("#pBack").onclick = () => goProof("list");
  let p;
  try { p = await rpc("get_proof", { p_token: session.token, p_id: id }); }
  catch (err) { $("#solve").innerHTML = `<div class="card empty">${esc(err.message)}</div>`; return; }
  const hasReasons = p.steps.some((s) => s.reason);
  $("#solve").innerHTML = `
    <h1 class="solve-title">${esc(p.title)}</h1>
    ${p.prompt ? `<div class="card pad proof-prompt">${esc(p.prompt)}</div>` : ""}
    <p class="solve-hint">Drag the steps (or use ▲ ▼) so each one follows from the ones above it.</p>
    ${hasReasons ? `<div class="step-cols"><span>Statement</span><span>Reason</span></div>` : ""}
    <ol class="chain ${hasReasons ? "with-reasons" : ""}" id="chain">
      ${p.steps.map((s) => `<li class="step" data-key="${esc(s.key)}">
        <span class="grip" aria-hidden="true">⋮⋮</span>
        <span class="num"></span>
        <span class="stext">${esc(s.text)}</span>
        ${hasReasons ? `<span class="sreason">${esc(s.reason)}</span>` : ""}
        <span class="mv"><button type="button" data-up aria-label="Move up">▲</button><button type="button" data-down aria-label="Move down">▼</button></span>
      </li>`).join("")}
    </ol>
    <div class="check-row"><button class="btn" id="checkProof">Check my proof</button><span class="msg" id="checkMsg"></span></div>`;

  const chain = $("#chain");
  const clearMarks = () => {
    chain.classList.remove("checked", "solved");
    chain.querySelectorAll(".step").forEach((li) => li.classList.remove("ok", "bad", "after"));
    $("#checkMsg").textContent = ""; $("#checkMsg").className = "msg";
  };
  makeSortable(chain, clearMarks);

  $("#checkProof").onclick = () => withBusy($("#checkProof"), "Checking…", async () => {
    const keys = [...chain.children].map((li) => li.dataset.key);
    try {
      const r = await rpc("check_proof", { p_token: session.token, p_id: id, p_order: keys });
      clearMarks();
      chain.classList.add("checked");
      [...chain.children].forEach((li, i) => {
        if (r.correct || i < r.first_wrong) li.classList.add("ok");
        else if (i === r.first_wrong) li.classList.add("bad");
        else li.classList.add("after");
      });
      if (r.correct) {
        chain.classList.add("solved");
        say($("#checkMsg"), "Proof complete! Every step follows. ∎", true);
      } else {
        say($("#checkMsg"), r.first_wrong === 0
          ? "The chain breaks at the very first step. What should you start from?"
          : `The chain holds for ${r.first_wrong} step${r.first_wrong === 1 ? "" : "s"}, then breaks at step ${r.first_wrong + 1}.`);
        chain.children[r.first_wrong].scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    } catch (err) { say($("#checkMsg"), err.message); }
  });
}

// Drag to reorder (mouse, pen and touch). Touch drags start from the ⋮⋮ grip so the page can still scroll.
function makeSortable(list, onChange) {
  let drag = null;
  list.addEventListener("pointerdown", (e) => {
    const li = e.target.closest(".step");
    if (!li || e.target.closest("button") || e.button > 0) return;
    if (e.pointerType === "touch" && !e.target.closest(".grip")) return;
    drag = { li, startY: e.clientY, active: false, id: e.pointerId };
  });
  list.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.active) {
      if (Math.abs(e.clientY - drag.startY) < 5) return;
      drag.active = true;
      drag.li.classList.add("dragging");
      list.setPointerCapture(e.pointerId);
      onChange();
    }
    e.preventDefault();
    const others = [...list.children].filter((x) => x !== drag.li);
    const before = others.find((x) => { const r = x.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
    if (before) { if (drag.li.nextElementSibling !== before) list.insertBefore(drag.li, before); }
    else if (list.lastElementChild !== drag.li) list.appendChild(drag.li);
  });
  const end = () => { if (drag) { drag.li.classList.remove("dragging"); drag = null; } };
  list.addEventListener("pointerup", end);
  list.addEventListener("pointercancel", end);
  list.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const li = b.closest(".step");
    if (b.hasAttribute("data-up") && li.previousElementSibling) list.insertBefore(li, li.previousElementSibling);
    else if (b.hasAttribute("data-down") && li.nextElementSibling) list.insertBefore(li.nextElementSibling, li);
    else return;
    onChange();
    b.focus();
  });
}

// ---------- edit (teacher) ----------
async function renderProofEdit(id) {
  let p = { title: "", prompt: "", published: true, steps: [{ text: "", reason: "" }, { text: "", reason: "" }, { text: "", reason: "" }] };
  $app.innerHTML = `<div class="tool narrow"><button class="text-btn back" id="pBack">← All proofs</button><div id="editor"><p class="loading">Loading…</p></div></div>`;
  $("#pBack").onclick = () => goProof("list");
  if (id) {
    try { p = await rpc("admin_get_proof", { p_token: session.token, p_id: id }); }
    catch (err) { $("#editor").innerHTML = `<div class="card empty">${esc(err.message)}</div>`; return; }
  }
  // swap = "can go in any order with the step above"
  let steps = p.steps.map((s, i) => ({ text: s.text, reason: s.reason || "", swap: i > 0 && s.group != null && s.group === p.steps[i - 1].group }));
  const norm = (arr) => JSON.stringify(arr.map((s, i) => ({ text: s.text, reason: s.reason || "", group: s.group ?? i })));
  const original = norm(p.steps);
  let lastInput = null;

  $("#editor").innerHTML = `
    <h1 class="solve-title">${id ? "Edit proof" : "New proof"}</h1>
    <div class="card pad edit-card">
      <div class="field"><label for="ptitle">Title</label><input id="ptitle" maxlength="120" placeholder="e.g. Angles in a triangle add up to 180°"></div>
      <div class="field"><label for="pprompt">Question / what to prove (optional)</label><textarea id="pprompt" maxlength="2000" placeholder="e.g. Given AB ∥ CD, prove that ∠x = ∠y."></textarea></div>
      <div class="symbols" id="symbols">${SYMBOLS.map((s) => `<button type="button" data-sym="${s}">${s}</button>`).join("")}</div>
      <div class="field"><label>Steps, in the correct order</label>
        <div class="hint">Students will see these shuffled. The reason is optional (good for geometry). Tick <b>any order</b> when a step could swap with the one above it, like two "Given" lines.</div></div>
      <div id="stepRows"></div>
      <div class="row-between">
        <button class="text-btn" id="addStep">+ Add step</button>
        <button class="text-btn" id="pasteSteps">Paste many steps</button>
      </div>
      <label class="check"><input type="checkbox" id="ppub"> Show to students</label>
      ${id ? `<p class="hint" id="resetWarn" hidden>You changed the steps, so saving will clear students' results for this proof.</p>` : ""}
      <p class="msg" id="pmsg"></p>
      <div class="row-end"><button class="btn ghost" id="pCancel">Cancel</button><button class="btn" id="pSave">Save</button></div>
    </div>`;
  $("#ptitle").value = p.title; $("#pprompt").value = p.prompt; $("#ppub").checked = p.published !== false;

  const toSteps = () => {
    let g = 0;
    return steps.map((s, i) => { if (i > 0 && !s.swap) g = i; if (i === 0) g = 0; return { text: s.text.trim(), reason: s.reason.trim(), group: g }; });
  };
  const changed = () => { const w = $("#resetWarn"); if (w) w.hidden = norm(toSteps()) === original; };

  function drawRows() {
    $("#stepRows").innerHTML = steps.map((s, i) => `
      <div class="erow" data-i="${i}">
        <span class="enum">${i + 1}</span>
        <input class="etext" data-f="text" value="${esc(s.text)}" maxlength="300" placeholder="Statement or working">
        <input class="ereason" data-f="reason" value="${esc(s.reason)}" maxlength="200" placeholder="Reason (optional)">
        <span class="eopts">
          ${i > 0 ? `<label class="check sm" title="This step can swap with the one above"><input type="checkbox" data-swap ${s.swap ? "checked" : ""}> any order</label>` : `<span></span>`}
          <button type="button" class="icon" data-eup ${i === 0 ? "disabled" : ""} aria-label="Move up">▲</button>
          <button type="button" class="icon" data-edown ${i === steps.length - 1 ? "disabled" : ""} aria-label="Move down">▼</button>
          <button type="button" class="icon" data-edel ${steps.length <= 2 ? "disabled" : ""} aria-label="Delete step">✕</button>
        </span>
      </div>`).join("");
  }
  drawRows();

  $("#stepRows").addEventListener("input", (e) => {
    const row = e.target.closest(".erow"); if (!row) return;
    const s = steps[Number(row.dataset.i)];
    if (e.target.dataset.f) s[e.target.dataset.f] = e.target.value;
    if (e.target.hasAttribute("data-swap")) s.swap = e.target.checked;
    changed();
  });
  $("#stepRows").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const i = Number(b.closest(".erow").dataset.i);
    if (b.hasAttribute("data-eup")) [steps[i - 1], steps[i]] = [steps[i], steps[i - 1]];
    else if (b.hasAttribute("data-edown")) [steps[i + 1], steps[i]] = [steps[i], steps[i + 1]];
    else if (b.hasAttribute("data-edel")) steps.splice(i, 1);
    if (steps[0]) steps[0].swap = false;
    drawRows(); changed();
  });
  $("#editor").addEventListener("focusin", (e) => { if (e.target.matches("input:not([type]), input[type=text], textarea")) lastInput = e.target; });
  $("#symbols").onclick = (e) => {
    const b = e.target.closest("[data-sym]"); if (!b || !lastInput) return;
    const el = lastInput, s = el.selectionStart ?? el.value.length, en = el.selectionEnd ?? s;
    el.value = el.value.slice(0, s) + b.dataset.sym + el.value.slice(en);
    el.focus(); el.setSelectionRange(s + b.dataset.sym.length, s + b.dataset.sym.length);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  $("#addStep").onclick = () => {
    if (steps.length >= 30) return say($("#pmsg"), "30 steps max.");
    steps.push({ text: "", reason: "", swap: false }); drawRows(); changed();
    $$(".etext").at(-1).focus();
  };
  $("#pasteSteps").onclick = () => {
    const text = prompt("Paste your steps, one per line.\nTo add a reason, put a | between them, e.g.\n∠a = ∠b | vertically opposite angles", "");
    if (!text) return;
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 30);
    if (lines.length < 2) return say($("#pmsg"), "Paste at least 2 lines.");
    steps = lines.map((l) => { const [t, ...r] = l.split("|"); return { text: t.trim(), reason: r.join("|").trim(), swap: false }; });
    drawRows(); changed();
  };
  $("#pCancel").onclick = () => goProof("list");
  $("#pSave").onclick = () => {
    const out = toSteps();
    const empty = out.findIndex((s) => !s.text);
    if (empty >= 0) return say($("#pmsg"), `Step ${empty + 1} is empty. Type something or delete it.`);
    withBusy($("#pSave"), "Saving…", async () => {
      try {
        await rpc("save_proof", { p_token: session.token, p_id: id, p_title: $("#ptitle").value, p_prompt: $("#pprompt").value, p_steps: out, p_published: $("#ppub").checked });
        goProof("list");
      } catch (err) { say($("#pmsg"), err.message); }
    });
  };
}

// ---------- results (teacher) ----------
async function renderProofResults(id) {
  $app.innerHTML = `<div class="tool narrow"><button class="text-btn back" id="pBack">← All proofs</button><div id="res"><p class="loading">Loading…</p></div></div>`;
  $("#pBack").onclick = () => goProof("list");
  try {
    const [p, rows] = await Promise.all([rpc("admin_get_proof", { p_token: session.token, p_id: id }), rpc("proof_results", { p_token: session.token, p_id: id })]);
    const solved = rows.filter((r) => r.solved_at).length, tried = rows.filter((r) => r.attempts).length;
    $("#res").innerHTML = `
      <h1 class="solve-title">${esc(p.title)}</h1>
      <div class="chips" style="margin-bottom:16px"><span class="chip good">${solved} solved</span><span class="chip">${tried - solved} still trying</span><span class="chip">${rows.length - tried} not started</span></div>
      <div class="card">${rows.length ? rows.map((r) => `
        <div class="person">${avatar(r.display_name)}
          <div><div class="p-name">${esc(r.display_name)}</div><div class="p-user">@${esc(r.username)}</div></div>
          <div class="actions">${r.solved_at ? `<span class="chip good">✓ Solved ${when(r.solved_at)}</span>` : ""}
            <span class="chip">${r.attempts ? `${r.attempts} tr${r.attempts === 1 ? "y" : "ies"}` : "Not started"}</span></div>
        </div>`).join("") : `<p class="empty">No student accounts yet.</p>`}</div>`;
  } catch (err) { $("#res").innerHTML = `<div class="card empty">${esc(err.message)}</div>`; }
}
