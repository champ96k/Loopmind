function tokenTotal(tokenUsage) {
  if (!tokenUsage) return null;
  return tokenUsage.input + tokenUsage.output + tokenUsage.reasoning + tokenUsage.cacheRead + tokenUsage.cacheWrite;
}

function formatTokens(n) {
  if (n === null) return "—";
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function relativeTime(iso) {
  const diffMs = Date.now() - new Date(iso).getTime();
  const sec = Math.round(diffMs / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.round(hr / 24)}d ago`;
}

function basename(path) {
  const parts = path.split("/");
  return parts[parts.length - 1] || path;
}

async function fetchJson(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

function renderRunsList(runs) {
  const list = document.getElementById("runs-list");
  list.innerHTML = "";
  for (const run of runs) {
    const li = document.createElement("li");
    li.className = "list-item";
    li.dataset.id = run.id;
    li.innerHTML = `
      <div class="title">${escapeHtml(run.intent)}</div>
      <div class="meta">
        <span class="status-${run.verificationStatus}">${run.verificationStatus.replace("_", " ")}</span>
        <span>${run.toolCallCount} tool calls</span>
        <span>${formatTokens(tokenTotal(run.tokenUsage))} tokens</span>
        <span>${relativeTime(run.createdAt)}</span>
      </div>
    `;
    li.addEventListener("click", () => selectRun(run.id));
    list.appendChild(li);
  }
}

function renderProceduresList(procedures) {
  const list = document.getElementById("procedures-list");
  list.innerHTML = "";
  for (const procedure of procedures) {
    const li = document.createElement("li");
    li.className = "list-item";
    li.dataset.id = procedure.id;
    li.innerHTML = `
      <div class="title">${escapeHtml(procedure.intent)}</div>
      <div class="meta">
        <span class="status-${procedure.lifecycleState === "verified" ? "verified" : "partially_verified"}">${procedure.lifecycleState}</span>
        <span>${procedure.steps.length} step(s)</span>
        <span>trust ${procedure.trust.confidence}</span>
      </div>
    `;
    li.addEventListener("click", () => selectProcedure(procedure.id));
    list.appendChild(li);
  }
}

function escapeHtml(s) {
  const div = document.createElement("div");
  div.textContent = s;
  return div.innerHTML;
}

function markSelected(listId, id) {
  for (const el of document.querySelectorAll(`#${listId} .list-item`)) {
    el.classList.toggle("selected", el.dataset.id === id);
  }
}

async function selectRun(id) {
  markSelected("runs-list", id);
  const run = await fetchJson(`/api/runs/${id}`);
  const pane = document.getElementById("run-detail");
  const total = tokenTotal(run.tokenUsage);

  let procedureLine = "";
  if (run.promotedProcedureId) {
    procedureLine = `<p><strong>Stored as a new memory.</strong> <a href="#" data-procedure="${run.promotedProcedureId}">View it</a></p>`;
  } else {
    procedureLine = `<p class="empty">No memory promoted from this run (status: ${run.verificationStatus}).</p>`;
  }
  if (run.recalledProcedureId) {
    procedureLine += `<p>Used a recalled memory: <a href="#" data-procedure="${run.recalledProcedureId}">view it</a></p>`;
  }

  pane.innerHTML = `
    <h3>${escapeHtml(run.intent)}</h3>
    <span class="badge status-${run.verificationStatus}">${run.verificationStatus.replace("_", " ")}</span>
    <div class="metrics">
      <div class="metric"><div class="label">Tool calls</div><div class="value">${run.toolCallCount}</div></div>
      <div class="metric"><div class="label">Events</div><div class="value">${run.eventCount}</div></div>
      <div class="metric"><div class="label">Tokens</div><div class="value">${formatTokens(total)}</div></div>
    </div>
    ${procedureLine}
    <p class="files">Session: ${run.sessionId}</p>
    <p class="files">Trace: ${run.sourceTraceRef.traceFilePath} (${run.sourceTraceRef.eventIds.length} event(s))</p>
  `;

  pane.querySelectorAll("[data-procedure]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      switchTab("memories");
      selectProcedure(el.dataset.procedure);
    });
  });
}

async function selectProcedure(id) {
  switchTab("memories");
  markSelected("procedures-list", id);
  const procedure = await fetchJson(`/api/procedures/${id}`);
  const pane = document.getElementById("procedure-detail");

  const steps = procedure.steps.map((s) => `<li>${escapeHtml(s)}</li>`).join("");
  const files = procedure.filesTouched.map(basename).join(", ");

  pane.innerHTML = `
    <h3>${escapeHtml(procedure.intent)}</h3>
    <span class="badge status-${procedure.lifecycleState === "verified" ? "verified" : "partially_verified"}">${procedure.lifecycleState}</span>
    <span class="badge">v${procedure.version}</span>
    <h4>Steps</h4>
    <ol class="steps">${steps}</ol>
    <h4>Verification</h4>
    <p class="files">${escapeHtml(procedure.verification.command)} (exit ${procedure.verification.exitCode})</p>
    <h4>Files touched</h4>
    <p class="files">${escapeHtml(files)}</p>
    <h4>Trust</h4>
    <p class="files">confidence ${procedure.trust.confidence}, ${procedure.trust.verifiedReuseSuccesses} successful reuse(s), ${procedure.trust.verifiedReuseFailures} failed reuse(s)</p>
  `;
}

function switchTab(tab) {
  document.querySelectorAll(".tab").forEach((el) => el.classList.toggle("active", el.dataset.tab === tab));
  document.querySelectorAll(".view").forEach((el) => el.classList.toggle("active", el.id === `${tab}-view`));
}

document.querySelectorAll(".tab").forEach((el) => {
  el.addEventListener("click", () => switchTab(el.dataset.tab));
});

async function init() {
  try {
    const [runs, procedures] = await Promise.all([fetchJson("/api/runs"), fetchJson("/api/procedures")]);
    renderRunsList(runs);
    renderProceduresList(procedures);
  } catch (error) {
    document.body.innerHTML = `<p style="padding: 24px; color: #f87171;">Failed to load: ${error.message}</p>`;
  }
}

init();
