const TOO_LONG_STEP_THRESHOLD = 10;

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
  if (sec < 5) return "just now";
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

function escapeHtml(s) {
  const div = document.createElement("div");
  div.textContent = s;
  return div.innerHTML;
}

async function fetchJson(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

let allRuns = [];
let allProcedures = [];

function matchesSearch(text, query) {
  return text.toLowerCase().includes(query.trim().toLowerCase());
}

function compareLabel(comparison) {
  if (!comparison || comparison.toolCallDeltaPercent === undefined) return { text: "No prior run", cls: "" };
  const pct = comparison.toolCallDeltaPercent;
  if (pct < 0) return { text: `${Math.abs(pct)}% fewer tool calls`, cls: "better" };
  if (pct > 0) return { text: `${pct}% more tool calls`, cls: "worse" };
  return { text: "Same as first run", cls: "" };
}

function renderRunsList(runs) {
  const list = document.getElementById("runs-list");
  document.getElementById("runs-count").textContent = `${runs.length} run${runs.length === 1 ? "" : "s"}`;
  list.innerHTML = "";
  for (const run of runs) {
    const compare = compareLabel(run.comparison);
    const li = document.createElement("li");
    li.className = "list-item";
    li.dataset.id = run.id;
    li.innerHTML = `
      <div>
        <div class="title">${escapeHtml(run.intent)}</div>
        <div class="meta-row">
          <span class="badge status-${run.verificationStatus}">${run.verificationStatus.replace("_", " ")}</span>
          <span class="badge">${run.toolCallCount} tool call${run.toolCallCount === 1 ? "" : "s"}</span>
          <span class="badge">${formatTokens(tokenTotal(run.tokenUsage))} tokens</span>
        </div>
      </div>
      <span class="time">${run.toolCallCount}</span>
      <span class="compare ${compare.cls}">${compare.text}</span>
      <span class="when">${relativeTime(run.createdAt)}</span>
    `;
    li.addEventListener("click", () => selectRun(run.id));
    list.appendChild(li);
  }
}

function renderProceduresList(procedures) {
  const list = document.getElementById("procedures-list");
  document.getElementById("memories-count").textContent = `${procedures.length} memor${procedures.length === 1 ? "y" : "ies"}`;
  list.innerHTML = "";
  for (const procedure of procedures) {
    const tooLong = procedure.steps.length > TOO_LONG_STEP_THRESHOLD;
    const li = document.createElement("li");
    li.className = "list-item";
    li.dataset.id = procedure.id;
    li.innerHTML = `
      <div>
        <div class="title">${escapeHtml(procedure.intent)}</div>
        <div class="meta-row">
          <span class="badge status-${procedure.lifecycleState === "verified" ? "verified" : "partially_verified"}">${procedure.lifecycleState}</span>
          <span class="badge${tooLong ? " too-long" : ""}">${procedure.steps.length} step${procedure.steps.length === 1 ? "" : "s"}${tooLong ? " · too long" : ""}</span>
          <span class="badge">trust ${procedure.trust.confidence}</span>
          <span class="badge">${procedure.usageCount > 0 ? `used ${procedure.usageCount}×` : "unused"}</span>
        </div>
      </div>
    `;
    li.addEventListener("click", () => selectProcedure(procedure.id));
    list.appendChild(li);
  }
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
  const compare = compareLabel(run.comparison);

  let procedureLine = "";
  if (run.promotedProcedureId) {
    procedureLine = `<p><strong>Stored as a new memory.</strong> <a href="#" data-procedure="${run.promotedProcedureId}">View it</a></p>`;
  } else {
    procedureLine = `<p class="empty" style="padding:0">No memory promoted from this run (status: ${run.verificationStatus}).</p>`;
  }

  let recallLine;
  if (run.recalledProcedureId) {
    recallLine = `<p>Used a recalled memory: <a href="#" data-procedure="${run.recalledProcedureId}">view it</a></p>`;
  } else {
    recallLine = `<p class="not-tracked">No memory was recalled for this run — either none matched closely enough, or none existed yet at the time.</p>`;
  }

  const comparisonBlock =
    run.comparison && run.comparison.firstRunId
      ? `<h4>Against the first run</h4><p class="files ${compare.cls}">${compare.text}, vs. a similarly-worded earlier run.</p>`
      : `<h4>Against the first run</h4><p class="not-tracked">No earlier similarly-worded run found to compare against.</p>`;

  pane.innerHTML = `
    <h3>${escapeHtml(run.intent)}</h3>
    <span class="badge status-${run.verificationStatus}">${run.verificationStatus.replace("_", " ")}</span>
    <div class="metrics">
      <div class="metric"><div class="label">Tool calls</div><div class="value">${run.toolCallCount}</div></div>
      <div class="metric"><div class="label">Events</div><div class="value">${run.eventCount}</div></div>
      <div class="metric"><div class="label">Tokens</div><div class="value">${formatTokens(total)}</div></div>
    </div>
    ${comparisonBlock}
    <h4>Memory</h4>
    ${procedureLine}
    ${recallLine}
    <h4>Trace</h4>
    <p class="files">Session: ${run.sessionId}</p>
    <p class="files">${run.sourceTraceRef.traceFilePath} (${run.sourceTraceRef.eventIds.length} event(s))</p>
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

  const usageLine =
    procedure.usageCount > 0
      ? `<p class="files">Used ${procedure.usageCount} time${procedure.usageCount === 1 ? "" : "s"} by automatic recall.</p>`
      : `<p class="not-tracked">Not used yet. Your agent gets it automatically the next time it does a similar task.</p>`;

  pane.innerHTML = `
    <h3>${escapeHtml(procedure.intent)}</h3>
    <span class="badge status-${procedure.lifecycleState === "verified" ? "verified" : "partially_verified"}">${procedure.lifecycleState}</span>
    <span class="badge">v${procedure.version}</span>
    <h4>Usage</h4>
    ${usageLine}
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

document.getElementById("runs-search").addEventListener("input", (e) => {
  const filtered = allRuns.filter((r) => matchesSearch(r.intent, e.target.value));
  renderRunsList(filtered);
});

document.getElementById("memories-search").addEventListener("input", (e) => {
  const filtered = allProcedures.filter((p) => matchesSearch(p.intent, e.target.value));
  renderProceduresList(filtered);
});

function renderHome(stats, runs) {
  document.getElementById("home-calls-saved").textContent = String(stats.toolCallsSaved);
  document.getElementById("home-calls-sub").textContent =
    stats.runsWithSavings === 0
      ? "No runs with a comparable earlier run yet"
      : `across ${stats.runsWithSavings} run${stats.runsWithSavings === 1 ? "" : "s"} that beat an earlier similar task`;

  document.getElementById("home-tokens-saved").textContent = formatTokens(stats.tokensSaved) ?? "0";
  document.getElementById("home-tokens-sub").textContent =
    stats.runsWithSavings === 0 ? "" : "compared against the earliest similar run";

  const recentList = document.getElementById("home-recent-runs");
  recentList.innerHTML = "";
  for (const run of runs.slice(0, 5)) {
    const li = document.createElement("li");
    li.className = "list-item";
    li.style.gridTemplateColumns = "1fr";
    li.innerHTML = `
      <div>
        <div class="title">${escapeHtml(run.intent)}</div>
        <div class="meta-row">
          <span class="badge status-${run.verificationStatus}">${run.verificationStatus.replace("_", " ")}</span>
          <span class="badge">${run.toolCallCount} tool call${run.toolCallCount === 1 ? "" : "s"}</span>
          <span class="badge">${relativeTime(run.createdAt)}</span>
        </div>
      </div>
    `;
    li.addEventListener("click", () => {
      switchTab("runs");
      selectRun(run.id);
    });
    recentList.appendChild(li);
  }

  const mostRepeated = document.getElementById("home-most-repeated");
  if (stats.mostSimilarIntentGroup) {
    mostRepeated.innerHTML = `
      <div style="padding: 16px;">
        <div class="title">${escapeHtml(stats.mostSimilarIntentGroup.intent)}</div>
        <p class="files">Matched by wording to ${stats.mostSimilarIntentGroup.runCount} runs — a proxy for "most repeated task," since there's no recall-at-runtime history to count actual reuse yet.</p>
      </div>
    `;
  } else {
    mostRepeated.innerHTML = `<p class="not-tracked" style="margin:16px;">No two runs share similar enough wording yet.</p>`;
  }
}

async function init() {
  try {
    const [runs, procedures, homeStats] = await Promise.all([
      fetchJson("/api/runs"),
      fetchJson("/api/procedures"),
      fetchJson("/api/home-stats"),
    ]);
    allRuns = runs;
    allProcedures = procedures;
    renderRunsList(runs);
    renderProceduresList(procedures);
    renderHome(homeStats, runs);
  } catch (error) {
    document.body.innerHTML = `<p style="padding: 24px; color: #f87171;">Failed to load: ${error.message}</p>`;
  }
}

init();
