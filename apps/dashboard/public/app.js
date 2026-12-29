const TOO_LONG_STEP_THRESHOLD = 10;

// "New" tokens are what this task actually generated (input + output +
// reasoning). cacheRead/cacheWrite are excluded from the headline number:
// cacheRead is re-read prior conversation context (heavily discounted,
// not new work), and including it made a 3-tool-call task look like it
// cost 850k tokens when the real new-token cost was a few hundred.
function tokenTotal(tokenUsage) {
  if (!tokenUsage) return null;
  return tokenUsage.input + tokenUsage.output + tokenUsage.reasoning;
}

/** Everything sent to the model across the task's requests, mostly re-read conversation. Grows with session length. */
function contextTotal(tokenUsage) {
  if (!tokenUsage) return null;
  return tokenUsage.input + tokenUsage.cacheRead + tokenUsage.cacheWrite;
}

function formatTokens(n) {
  if (n === null) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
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

const STATUS_LABELS = { verified: "check passed", partially_verified: "not confirmed", unverified: "no passing check" };

function statusBadge(status) {
  return `<span class="badge status-${status}">${STATUS_LABELS[status]}</span>`;
}

const NOT_STORED_REASONS = {
  verified: "The check passed, but there was nothing to save from this task.",
  partially_verified: "Not saved: a check ran, but not after a file edit, or its result could not be confirmed.",
  unverified: "Not saved: no test, build, lint or typecheck passed after the last file edit.",
};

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
          ${statusBadge(run.verificationStatus)}
          <span class="badge">${run.toolCallCount} tool call${run.toolCallCount === 1 ? "" : "s"}</span>
        </div>
      </div>
      <span class="time">${formatTokens(tokenTotal(run.tokenUsage))}</span>
      <span class="compare ${compare.cls}">${compare.text}</span>
      <span class="when">${relativeTime(run.createdAt)}</span>
    `;
    li.addEventListener("click", () => selectRun(run.id));
    list.appendChild(li);
  }
}

function procedureStatusBadge(procedure) {
  if (procedure.steps.length > TOO_LONG_STEP_THRESHOLD) return `<span class="badge too-long">too long</span>`;
  if (procedure.usageCount === 0) return "";
  if (procedure.usageCount === 1) return `<span class="badge">used 1 time</span>`;
  return `<span class="badge">used ${procedure.usageCount} times</span>`;
}

function renderProceduresList(procedures) {
  const list = document.getElementById("procedures-list");
  document.getElementById("memories-count").textContent = `${procedures.length} memor${procedures.length === 1 ? "y" : "ies"}`;
  list.innerHTML = "";
  if (allProcedures.length === 0) {
    list.innerHTML = `<p class="not-tracked" style="margin:16px;">No memories yet. A task is saved when it edits files and a test, build, lint or typecheck then passes.</p>`;
  }
  for (const procedure of procedures) {
    const li = document.createElement("li");
    li.className = "list-item memory-item";
    li.dataset.id = procedure.id;
    li.innerHTML = `
      <div>
        <div class="title">${escapeHtml(procedure.intent)}</div>
      </div>
      <span class="step-count">${procedure.steps.length} step${procedure.steps.length === 1 ? "" : "s"}</span>
      ${procedureStatusBadge(procedure)}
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

function stepStatusBadge(step) {
  if (step.status === "ok") return `<span class="step-status ok">ok</span>`;
  if (step.status === "failed") return `<span class="step-status failed">failed</span>`;
  return "";
}

function renderStepList(steps) {
  if (!steps || steps.length === 0) return `<p class="not-tracked">No tool calls recorded for this run.</p>`;
  return `
    <ol class="step-list">
      ${steps
        .map(
          (step) => `
        <li class="step-row">
          <span class="step-index">${String(step.index).padStart(2, "0")}</span>
          <span class="step-body">
            ${step.tool ? `<span class="step-tool">${escapeHtml(step.tool)}</span>` : ""}
            <span class="step-target">${escapeHtml(step.label)}</span>
          </span>
          ${stepStatusBadge(step)}
        </li>
      `,
        )
        .join("")}
    </ol>
  `;
}

function renderPlainStepList(stepTexts) {
  if (!stepTexts || stepTexts.length === 0) return `<p class="not-tracked">No steps recorded.</p>`;
  return renderStepList(stepTexts.map((text, i) => ({ index: i + 1, tool: "", label: text })));
}

async function selectRun(id) {
  markSelected("runs-list", id);
  const run = await fetchJson(`/api/runs/${id}`);
  const pane = document.getElementById("run-detail");
  const total = tokenTotal(run.tokenUsage);
  const compare = compareLabel(run.comparison);

  let memoryBlock;
  if (run.recall) {
    const { why, usage } = run.recall;
    const whyLine =
      why.length > 0
        ? `Same task, asked in other words.<br>Shares the words: ${why.join(", ")}`
        : `Recalled by exact match on a prior task's wording.`;
    memoryBlock = `
      <h4>Memory</h4>
      <p class="files">Used ${usage.usedSteps} of the memory's ${usage.totalSteps} step${usage.totalSteps === 1 ? "" : "s"}.</p>
      <h4>Why this memory</h4>
      <p class="files">${whyLine}</p>
      <p class="files"><a href="#" data-procedure="${run.recalledProcedureId}">View the memory</a></p>
    `;
  } else if (run.recalledProcedureId === "overview") {
    memoryBlock = `<h4>Memory</h4><p class="files">Reused the saved project report, because the code had not changed.</p>`;
  } else {
    memoryBlock = `<h4>Memory</h4><p class="not-tracked">No memory used.</p>`;
  }

  const storedBlock = run.promotedProcedureId
    ? `<h4>Stored</h4><p class="files">Yes, as a memory. <a href="#" data-procedure="${run.promotedProcedureId}">View it</a></p>`
    : `<h4>Stored</h4><p class="not-tracked">${NOT_STORED_REASONS[run.verificationStatus]}</p>`;

  const comparisonBlock =
    run.comparison && run.comparison.firstRunId
      ? `<h4>Against the first run</h4><p class="files ${compare.cls}">${compare.text}, vs. a similarly-worded earlier run.</p>`
      : "";

  pane.innerHTML = `
    <h3>${escapeHtml(run.intent)}</h3>
    ${statusBadge(run.verificationStatus)}
    <div class="metrics">
      <div class="metric"><div class="label">Tool calls</div><div class="value">${run.toolCallCount}</div></div>
      <div class="metric"><div class="label">New tokens</div><div class="value">${formatTokens(total)}</div></div>
      <div class="metric"><div class="label">Context sent</div><div class="value">${formatTokens(contextTotal(run.tokenUsage))}</div></div>
    </div>
    ${comparisonBlock}
    ${memoryBlock}
    <h4>Steps</h4>
    ${renderStepList(run.steps)}
    ${storedBlock}
  `;

  pane.querySelectorAll("[data-procedure]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      switchTab("memories");
      selectProcedure(el.dataset.procedure);
    });
  });
}

function formatDate(iso) {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

async function selectProcedure(id) {
  switchTab("memories");
  markSelected("procedures-list", id);
  const procedure = await fetchJson(`/api/procedures/${id}`);
  const pane = document.getElementById("procedure-detail");

  const usageLine =
    procedure.usageCount > 0
      ? `Used ${procedure.usageCount} time${procedure.usageCount === 1 ? "" : "s"}.`
      : `Not used yet. Your agent gets it the next time it does a task like this.`;

  const savedLine = `Saved ${formatDate(procedure.createdAt)}${procedure.lastUsedAt ? ` · last used ${relativeTime(procedure.lastUsedAt)}` : ""}`;

  pane.innerHTML = `
    <h3>${escapeHtml(procedure.intent)}</h3>
    <p class="${procedure.usageCount > 0 ? "files" : "not-tracked"}">${usageLine}</p>
    <hr class="divider" />
    <h4>What your agent is told</h4>
    <p class="files note">${escapeHtml(procedure.note)}</p>
    <h4>Commands saved</h4>
    ${renderPlainStepList(procedure.steps)}
    <p class="files" style="margin-top:16px;">${savedLine}</p>
    <div style="text-align:right; margin-top:16px;">
      <button class="forget-btn" data-forget="${procedure.id}">Forget</button>
    </div>
  `;

  pane.querySelector("[data-forget]").addEventListener("click", async () => {
    await fetch(`/api/procedures/${procedure.id}`, { method: "DELETE" });
    allProcedures = allProcedures.filter((p) => p.id !== procedure.id);
    renderProceduresList(allProcedures);
    pane.innerHTML = `<p class="empty">Select a memory to see its steps.</p>`;
  });
}

function switchTab(tab) {
  document.querySelectorAll(".tab").forEach((el) => el.classList.toggle("active", el.dataset.tab === tab));
  document.querySelectorAll(".view").forEach((el) => el.classList.toggle("active", el.id === `${tab}-view`));
}

document.querySelectorAll(".tab").forEach((el) => {
  el.addEventListener("click", () => switchTab(el.dataset.tab));
});

function renderFilteredRuns() {
  const query = document.getElementById("runs-search").value;
  renderRunsList(allRuns.filter((r) => matchesSearch(r.intent, query)));
}

function renderFilteredProcedures() {
  const query = document.getElementById("memories-search").value;
  renderProceduresList(allProcedures.filter((p) => matchesSearch(p.intent, query)));
}

document.getElementById("runs-search").addEventListener("input", renderFilteredRuns);
document.getElementById("memories-search").addEventListener("input", renderFilteredProcedures);

function renderHome(stats, runs) {
  const saved = runs.filter((run) => run.promotedProcedureId).length;
  document.getElementById("home-tasks").textContent = String(runs.length);
  document.getElementById("home-tasks-sub").textContent = `${saved} saved as a memory`;
  document.getElementById("home-context").textContent = formatTokens(
    runs.reduce((sum, run) => sum + (contextTotal(run.tokenUsage) ?? 0), 0),
  );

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
          ${statusBadge(run.verificationStatus)}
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
        <p class="files">Matched by wording to ${stats.mostSimilarIntentGroup.runCount} runs.</p>
      </div>
    `;
  } else {
    mostRepeated.innerHTML = `<p class="not-tracked" style="margin:16px;">No two runs share similar enough wording yet.</p>`;
  }
}

const REFRESH_MS = 5000;
let lastSnapshot = "";

async function refresh() {
  const [runs, procedures, homeStats] = await Promise.all([
    fetchJson("/api/runs"),
    fetchJson("/api/procedures"),
    fetchJson("/api/home-stats"),
  ]);
  const snapshot = JSON.stringify([runs, procedures, homeStats]);
  if (snapshot === lastSnapshot) return;
  lastSnapshot = snapshot;

  const selected = ["runs-list", "procedures-list"].map((id) => [
    id,
    document.querySelector(`#${id} .selected`)?.dataset.id,
  ]);
  allRuns = runs;
  allProcedures = procedures;
  renderFilteredRuns();
  renderFilteredProcedures();
  renderHome(homeStats, runs);
  for (const [listId, id] of selected) markSelected(listId, id);
}

async function init() {
  try {
    const { path } = await fetchJson("/api/project");
    document.getElementById("project-path").textContent = path;
    document.title = `${path.split("/").pop()} · Loopmind`;
    await refresh();
  } catch (error) {
    document.body.innerHTML = `<p style="padding: 24px; color: #f87171;">Failed to load: ${escapeHtml(error.message)}</p>`;
    return;
  }
  // A failed refresh keeps the last data on screen; the next one may succeed.
  setInterval(() => {
    if (!document.hidden) refresh().catch(() => {});
  }, REFRESH_MS);
}

init();
