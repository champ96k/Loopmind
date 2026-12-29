const TOO_LONG_STEP_THRESHOLD = 10;
const STEPS_SHOWN_AT_FIRST = 12;
const LONG_LABEL_CHARS = 110;

// "New" tokens are what a task generated (input + output + reasoning). Cache reads are re-read
// conversation, so the headline savings use "context sent" instead, which includes them.
function tokenTotal(tokenUsage) {
  if (!tokenUsage) return null;
  return tokenUsage.input + tokenUsage.output + tokenUsage.reasoning;
}

/** Everything sent to the model across the task's requests, mostly re-read conversation. */
function contextTotal(tokenUsage) {
  if (!tokenUsage) return null;
  return tokenUsage.input + tokenUsage.cacheRead + tokenUsage.cacheWrite;
}

function formatTokens(n) {
  if (n === null || n === undefined) return "—";
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (abs >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

/** "+12.3k" / "−4.1k": the sign is the point on a savings number. */
function signed(n, unit = "") {
  if (n === 0) return `0${unit}`;
  return `${n > 0 ? "+" : "−"}${formatTokens(Math.abs(n))}${unit}`;
}

function plural(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

function relativeTime(iso) {
  const sec = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (sec < 5) return "just now";
  if (sec < 60) return `${sec}s ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.round(hr / 24)}d ago`;
}

function formatDate(iso) {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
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

// ---- shared pieces -------------------------------------------------------------------------

/** A long command or path: two lines at first, the whole thing when clicked. */
function longText(text, cls = "") {
  const long = text.length > LONG_LABEL_CHARS;
  return `<span class="long-text ${cls} ${long ? "collapsible" : ""}" ${long ? 'title="Click to expand"' : ""}>${escapeHtml(text)}</span>`;
}

function enableExpanders(root) {
  root.querySelectorAll(".long-text.collapsible").forEach((el) => {
    el.addEventListener("click", () => el.classList.toggle("open"));
  });
}

function copyButton(text) {
  return `<button class="copy-btn" data-copy="${escapeHtml(text).replaceAll('"', "&quot;")}">Copy</button>`;
}

function enableCopy(root) {
  root.querySelectorAll("[data-copy]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(btn.dataset.copy);
        btn.textContent = "Copied";
      } catch {
        btn.textContent = "Select and copy";
      }
      setTimeout(() => (btn.textContent = "Copy"), 1500);
    });
  });
}

function renderTable(headers, rows, cls = "") {
  return `
    <div class="table-wrap"><table class="data-table ${cls}">
      <thead><tr>${headers.map((h) => `<th class="${h.align ?? ""}">${h.label}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((cells) => `<tr>${cells.join("")}</tr>`).join("")}</tbody>
    </table></div>`;
}

// ---- savings (Home) ------------------------------------------------------------------------

const CONFIDENCE_TEXT = {
  none: "Not measurable yet",
  low: "Early signal, few comparisons",
  fair: "Fair, growing evidence",
  good: "Solid sample",
};

function renderHero(report) {
  const el = document.getElementById("savings-hero");
  if (report.measuredWithTokens === 0) {
    const left = report.skipped.length;
    const midSession = report.skipped.filter((s) => s.reason === "mid-session").length;
    let text;
    if (report.recalledRuns === 0) {
      text = "No task has been handed a memory yet. When your agent repeats a task it has already done and passed, the saving shows up here, measured against the run that made the memory.";
    } else if (left > 0) {
      text = `${plural(report.recalledRuns, "task")} used a memory, but ${left === 1 ? "it" : "they"} cannot be compared fairly yet${
        midSession > 0
          ? `: ${midSession === 1 ? "it ran" : `${midSession} ran`} in the middle of a long conversation, where every request re-sends the earlier history and swamps the memory's effect. Start a new session for each task and the saving will be measured.`
          : ": no earlier unaided run of the task started a fresh session to compare against."
      }`;
    } else {
      text = "A memory was used, but the runs have no token data to compare yet.";
    }
    el.innerHTML = `
      <div class="hero hero-empty">
        <div>
          <div class="hero-label">Context saved</div>
          <div class="hero-value muted-value">—</div>
          <p class="hero-sub">${text}</p>
        </div>
      </div>`;
    return;
  }
  const net = report.contextSaved;
  const cls = net > 0 ? "good" : net < 0 ? "bad" : "";
  el.innerHTML = `
    <div class="hero">
      <div>
        <div class="hero-label">Context saved with memories</div>
        <div class="hero-value ${cls}">${signed(net)} <span class="hero-unit">tokens</span></div>
        <p class="hero-sub">Net over ${plural(report.measuredWithTokens, "recalled task")}, each compared with the unaided run that made its memory.
        ${net < 0 ? "Negative means memories cost more than they saved so far." : ""}</p>
      </div>
      <div class="hero-side">
        <span class="pill good">${report.cheaper} cheaper</span>
        <span class="pill bad">${report.costlier} costlier</span>
        ${report.same ? `<span class="pill">${report.same} same</span>` : ""}
        <span class="pill conf-${report.confidence}" title="Based on ${plural(report.measuredWithTokens, "comparison")}">${CONFIDENCE_TEXT[report.confidence]}</span>
      </div>
    </div>`;
}

function renderCards(report, runs) {
  const stored = runs.filter((run) => run.promotedProcedureId).length;
  const winRate = report.measuredWithTokens === 0 ? null : Math.round((report.cheaper / report.measuredWithTokens) * 100);
  const cards = [
    {
      label: "Tool calls saved",
      value: report.measured === 0 ? "—" : signed(report.callsSaved),
      cls: report.callsSaved > 0 ? "good" : report.callsSaved < 0 ? "bad" : "",
      sub: report.measured === 0 ? "No comparable recalled run yet" : `net across ${plural(report.measured, "recalled task")}`,
    },
    {
      label: "Memories that paid off",
      value: winRate === null ? "—" : `${winRate}%`,
      cls: "",
      sub: winRate === null ? "Needs a recalled run with token data" : `${report.cheaper} of ${report.measuredWithTokens} recalls used less context`,
    },
    {
      label: "Cost of the note",
      value: report.measured === 0 ? "—" : `~${report.avgNoteTokens}`,
      cls: "",
      sub: "tokens added per recall; already counted in the savings",
    },
    {
      label: "Tasks recorded",
      value: String(runs.length),
      cls: "",
      sub: `${stored} saved as a memory · ${formatTokens(runs.reduce((s, r) => s + (contextTotal(r.tokenUsage) ?? 0), 0))} context sent in total`,
    },
  ];
  document.getElementById("savings-cards").innerHTML = cards
    .map(
      (c) => `<div class="stat-card"><div class="stat-label">${c.label}</div><div class="stat-value ${c.cls}">${c.value}</div><div class="stat-sub">${c.sub}</div></div>`,
    )
    .join("");
}

/** Cumulative saving after each recalled run: up is saving, below the line is a net loss. */
function renderChart(report) {
  const el = document.getElementById("savings-chart");
  const note = document.getElementById("chart-note");
  const series = report.series;
  if (series.length === 0) {
    note.textContent = "";
    el.innerHTML = `<p class="not-tracked" style="margin:20px;">The chart appears after the first recalled task that can be compared with an unaided run. Comparisons need each task in its own fresh session, because a long conversation re-sends its whole history on every request.</p>`;
    return;
  }
  note.textContent = `${plural(series.length, "recalled task")} · each dot is one task, the line is the running total`;
  const W = 900;
  const H = 240;
  const pad = { l: 64, r: 20, t: 18, b: 30 };
  const values = [0, ...series.map((s) => s.cumulative)];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const x = (i) => pad.l + (series.length === 1 ? (W - pad.l - pad.r) / 2 : (i / (series.length - 1)) * (W - pad.l - pad.r));
  const y = (v) => pad.t + (1 - (v - min) / span) * (H - pad.t - pad.b);
  const points = series.map((s, i) => [x(i), y(s.cumulative)]);
  const line = points.map(([px, py], i) => `${i === 0 ? "M" : "L"}${px.toFixed(1)},${py.toFixed(1)}`).join(" ");
  const zero = y(0);
  const area = `${line} L${points.at(-1)[0].toFixed(1)},${zero.toFixed(1)} L${points[0][0].toFixed(1)},${zero.toFixed(1)} Z`;
  const ticks = [max, (max + min) / 2, min].filter((v, i, a) => a.indexOf(v) === i);
  const finalOk = series.at(-1).cumulative >= 0;
  el.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Cumulative context saved">
      ${ticks
        .map(
          (v) => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${pad.l - 8}" y="${y(v) + 4}" class="axis" text-anchor="end">${signed(Math.round(v))}</text>`,
        )
        .join("")}
      <line x1="${pad.l}" x2="${W - pad.r}" y1="${zero}" y2="${zero}" class="zero"/>
      <path d="${area}" class="area ${finalOk ? "up" : "down"}"/>
      <path d="${line}" class="series ${finalOk ? "up" : "down"}"/>
      ${series
        .map(
          (s, i) =>
            `<circle cx="${points[i][0]}" cy="${points[i][1]}" r="5" class="dot ${s.contextSaved >= 0 ? "up" : "down"}" data-run="${s.runId}"><title>${escapeHtml(
              `${formatDate(s.at)} · this task ${signed(s.contextSaved)} tokens · total ${signed(s.cumulative)}`,
            )}</title></circle>`,
        )
        .join("")}
      <text x="${pad.l}" y="${H - 8}" class="axis">${formatDate(series[0].at)}</text>
      <text x="${W - pad.r}" y="${H - 8}" class="axis" text-anchor="end">${formatDate(series.at(-1).at)}</text>
    </svg>`;
  el.querySelectorAll("circle[data-run]").forEach((dot) => {
    dot.addEventListener("click", () => {
      switchTab("runs");
      selectRun(dot.dataset.run);
    });
  });
}

function renderByMemory(report) {
  const el = document.getElementById("savings-by-memory");
  if (report.byMemory.length === 0) {
    el.innerHTML = `<p class="not-tracked" style="margin:16px;">No memory has been compared yet. ${
      report.skipped.length > 0 ? `${plural(report.skipped.length, "recalled task")} left out as not comparable (see the Runs tab).` : "It fills in after a task that used a memory runs in its own fresh session."
    }</p>`;
    return;
  }
  const maxAbs = Math.max(...report.byMemory.map((m) => Math.abs(m.contextSaved)), 1);
  const rows = report.byMemory.map((m) => {
    const width = Math.round((Math.abs(m.contextSaved) / maxAbs) * 100);
    const cls = m.contextSaved >= 0 ? "good" : "bad";
    return [
      `<td class="task-cell" data-memory="${m.procedureId}">${longText(m.intent, "clamp-1")}</td>`,
      `<td class="num">${m.recalls}</td>`,
      `<td class="num"><span class="good">${m.cheaper}</span> / <span class="bad">${m.costlier}</span></td>`,
      `<td class="bar-cell"><div class="bar ${cls}" style="width:${Math.max(width, 3)}%"></div><span class="${cls}">${signed(m.contextSaved)}</span></td>`,
    ];
  });
  el.innerHTML = renderTable(
    [
      { label: "Task" },
      { label: "Recalls", align: "num" },
      { label: "Cheaper / costlier", align: "num" },
      { label: "Net context" },
    ],
    rows,
  );
  enableExpanders(el);
  el.querySelectorAll("[data-memory]").forEach((cell) => {
    cell.addEventListener("dblclick", () => selectProcedure(cell.dataset.memory));
  });
}

function renderHome(report, runs) {
  renderHero(report);
  renderCards(report, runs);
  renderChart(report);
  renderByMemory(report);

  const recentList = document.getElementById("home-recent-runs");
  recentList.innerHTML = "";
  if (runs.length === 0) recentList.innerHTML = `<p class="not-tracked" style="margin:16px;">No tasks recorded yet.</p>`;
  for (const run of runs.slice(0, 6)) {
    const li = document.createElement("li");
    li.className = "list-item";
    li.style.gridTemplateColumns = "1fr auto";
    li.innerHTML = `
      <div>
        <div class="title">${escapeHtml(run.intent)}</div>
        <div class="meta-row">
          ${statusBadge(run.verificationStatus)}
          <span class="badge">${plural(run.toolCallCount, "tool call")}</span>
          <span class="badge">${relativeTime(run.createdAt)}</span>
        </div>
      </div>
      ${effectCell(run)}
    `;
    li.addEventListener("click", () => {
      switchTab("runs");
      selectRun(run.id);
    });
    recentList.appendChild(li);
  }

  document.getElementById("savings-method").textContent =
    "How this is measured: for every task that was handed a memory, Loopmind takes the average context sent (input + cache) and tool calls of the unaided runs that made that memory, and subtracts the recalled run's own numbers. " +
    "It is one noisy baseline per memory, so read the confidence label before trusting a total; nothing here is estimated or fixed.";
}

// ---- runs ----------------------------------------------------------------------------------

/** What recalling a memory did to this run, in the same numbers as the Savings tab. */
const SKIP_LABELS = {
  "mid-session": ["not comparable", "This task ran after earlier tasks in the same conversation, so every request re-sent that history. Start a new session per task to measure a memory."],
  "no-baseline": ["no baseline", "No earlier unaided run of this task started a fresh session to compare against."],
};

function effectCell(run) {
  const s = run.saving;
  if (!s && run.savingSkipped) {
    const [label, why] = SKIP_LABELS[run.savingSkipped];
    return `<span class="compare muted" title="${escapeHtml(why)}">${label}</span>`;
  }
  if (!s) return `<span class="compare muted">${run.recalledProcedureId ? "memory used" : "no memory"}</span>`;
  if (s.contextSaved === undefined) {
    return `<span class="compare ${s.callsSaved > 0 ? "better" : s.callsSaved < 0 ? "worse" : ""}">${signed(s.callsSaved)} calls</span>`;
  }
  return `<span class="compare ${s.contextSaved > 0 ? "better" : s.contextSaved < 0 ? "worse" : ""}">${signed(s.contextSaved)} context</span>`;
}

function renderRunsList(runs) {
  const list = document.getElementById("runs-list");
  document.getElementById("runs-count").textContent = plural(runs.length, "run");
  list.innerHTML = "";
  if (runs.length === 0) list.innerHTML = `<p class="not-tracked" style="margin:16px;">No runs match.</p>`;
  for (const run of runs) {
    const li = document.createElement("li");
    li.className = "list-item";
    li.dataset.id = run.id;
    li.innerHTML = `
      <div>
        <div class="title">${escapeHtml(run.intent)}</div>
        <div class="meta-row">
          ${statusBadge(run.verificationStatus)}
          <span class="badge">${plural(run.toolCallCount, "tool call")}</span>
          ${run.recalledProcedureId ? `<span class="badge memory-badge">used a memory</span>` : ""}
        </div>
      </div>
      <span class="time">${formatTokens(tokenTotal(run.tokenUsage))}</span>
      ${effectCell(run)}
      <span class="when">${relativeTime(run.createdAt)}</span>
    `;
    li.addEventListener("click", () => selectRun(run.id));
    list.appendChild(li);
  }
}

function stepStatusBadge(step) {
  if (step.status === "ok") return `<span class="step-status ok">ok</span>`;
  if (step.status === "failed") return `<span class="step-status failed">failed</span>`;
  return "";
}

function renderStepList(steps) {
  if (!steps || steps.length === 0) return `<p class="not-tracked">No tool calls recorded for this run.</p>`;
  const failed = steps.filter((s) => s.status === "failed").length;
  const row = (step, hidden) => `
    <li class="step-row ${hidden ? "step-hidden" : ""}">
      <span class="step-index">${String(step.index).padStart(2, "0")}</span>
      <span class="step-body">
        ${step.tool ? `<span class="tool-chip">${escapeHtml(step.tool)}</span>` : ""}
        ${longText(step.label, "step-target")}
      </span>
      ${stepStatusBadge(step)}
    </li>`;
  const hiddenCount = Math.max(0, steps.length - STEPS_SHOWN_AT_FIRST);
  return `
    <p class="step-summary">${plural(steps.length, "step")}${failed ? ` · <span class="bad">${failed} failed</span>` : ""}</p>
    <ol class="step-list">${steps.map((s, i) => row(s, i >= STEPS_SHOWN_AT_FIRST)).join("")}</ol>
    ${hiddenCount > 0 ? `<button class="link-btn" data-show-steps>Show ${hiddenCount} more step${hiddenCount === 1 ? "" : "s"}</button>` : ""}
  `;
}

function enableStepToggle(root) {
  const btn = root.querySelector("[data-show-steps]");
  if (!btn) return;
  btn.addEventListener("click", () => {
    root.querySelectorAll(".step-hidden").forEach((el) => el.classList.remove("step-hidden"));
    btn.remove();
  });
}

function renderPlainStepList(stepTexts) {
  if (!stepTexts || stepTexts.length === 0) return `<p class="not-tracked">No steps recorded.</p>`;
  return renderStepList(stepTexts.map((text, i) => ({ index: i + 1, tool: "", label: text.replace(/^Run `([\s\S]*)`\.$/, "$1") })));
}

function impactBlock(saving, skipped) {
  if (!saving && skipped) {
    return `<h4>Memory effect</h4><p class="files">${escapeHtml(SKIP_LABELS[skipped][1])}</p>`;
  }
  if (!saving) return "";
  const rows = [
    ["Tool calls", `${saving.baselineCalls}`, `${saving.actualCalls}`, saving.callsSaved, ""],
  ];
  if (saving.contextSaved !== undefined) {
    rows.push(["Context sent", formatTokens(saving.baselineContext), formatTokens(saving.actualContext), saving.contextSaved, "tokens"]);
  }
  return `
    <h4>Memory effect</h4>
    ${renderTable(
      [{ label: "" }, { label: "Without memory", align: "num" }, { label: "With memory", align: "num" }, { label: "Saved", align: "num" }],
      rows.map(([label, before, after, saved]) => [
        `<td>${label}</td>`,
        `<td class="num">${before}</td>`,
        `<td class="num">${after}</td>`,
        `<td class="num ${saved > 0 ? "good" : saved < 0 ? "bad" : ""}">${signed(saved)}</td>`,
      ]),
    )}
    <p class="files">Compared with ${plural(saving.baselineRuns, "unaided run")} of this task. The note given to the agent was about ${saving.noteTokens} tokens and is already included.</p>`;
}

async function selectRun(id) {
  markSelected("runs-list", id);
  const run = await fetchJson(`/api/runs/${id}`);
  const listed = allRuns.find((r) => r.id === id) ?? {};
  const saving = listed.saving ?? null;
  const pane = document.getElementById("run-detail");

  let memoryBlock;
  if (run.recall) {
    const { why, usage } = run.recall;
    const whyLine =
      why.length > 0
        ? `Same task, asked in other words. Shares the words: ${why.map((w) => `<span class="chip">${escapeHtml(w)}</span>`).join(" ")}`
        : `Recalled by exact match on a prior task's wording.`;
    memoryBlock = `
      <h4>Memory used</h4>
      <p class="files">Followed ${usage.usedSteps} of the memory's ${plural(usage.totalSteps, "step")}. <a href="#" data-procedure="${run.recalledProcedureId}">View the memory</a></p>
      <p class="files">${whyLine}</p>`;
  } else if (run.recalledProcedureId === "overview") {
    memoryBlock = `<h4>Memory used</h4><p class="files">Reused the saved project report, because the code had not changed.</p>`;
  } else {
    memoryBlock = `<h4>Memory used</h4><p class="not-tracked">None.</p>`;
  }

  const storedBlock = run.promotedProcedureId
    ? `<h4>Stored</h4><p class="files">Yes, as a memory. <a href="#" data-procedure="${run.promotedProcedureId}">View it</a></p>`
    : `<h4>Stored</h4><p class="not-tracked">${NOT_STORED_REASONS[run.verificationStatus]}</p>`;

  pane.innerHTML = `
    <h3>${escapeHtml(run.intent)}</h3>
    ${statusBadge(run.verificationStatus)}
    <div class="metrics">
      <div class="metric"><div class="label">Tool calls</div><div class="value">${run.toolCallCount}</div></div>
      <div class="metric"><div class="label">New tokens</div><div class="value">${formatTokens(tokenTotal(run.tokenUsage))}</div></div>
      <div class="metric"><div class="label">Context sent</div><div class="value">${formatTokens(contextTotal(run.tokenUsage))}</div></div>
    </div>
    ${impactBlock(saving, listed.savingSkipped ?? null)}
    ${memoryBlock}
    <h4>Steps</h4>
    ${renderStepList(run.steps)}
    ${storedBlock}
  `;

  enableExpanders(pane);
  enableStepToggle(pane);
  pane.querySelectorAll("[data-procedure]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      selectProcedure(el.dataset.procedure);
    });
  });
}

// ---- memories ------------------------------------------------------------------------------

function procedureStatusBadge(procedure) {
  if (procedure.steps.length > TOO_LONG_STEP_THRESHOLD) return `<span class="badge too-long">too long</span>`;
  if (procedure.usageCount === 0) return "";
  return `<span class="badge">used ${plural(procedure.usageCount, "time")}</span>`;
}

function renderProceduresList(procedures) {
  const list = document.getElementById("procedures-list");
  document.getElementById("memories-count").textContent = plural(procedures.length, "memory", "memories");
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
      <span class="step-count">${plural(procedure.steps.length, "command")}</span>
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

function fileChips(files) {
  if (!files || files.length === 0) return `<p class="not-tracked">None.</p>`;
  return `<div class="chips">${files.map((f) => `<span class="chip mono" title="${escapeHtml(f)}">${escapeHtml(f.split("/").slice(-2).join("/"))}</span>`).join("")}</div>`;
}

function changesTable(changes) {
  if (!changes || changes.length === 0) return "";
  return `
    <h4>Fix pattern the agent is shown</h4>
    ${renderTable(
      [{ label: "File" }, { label: "Was" }, { label: "Became" }],
      changes.map((c) => [
        `<td class="mono">${escapeHtml(c.file.split("/").slice(-2).join("/"))}</td>`,
        `<td class="mono diff-del">${longText(c.from)}</td>`,
        `<td class="mono diff-add">${longText(c.to)}</td>`,
      ]),
    )}`;
}

async function selectProcedure(id) {
  switchTab("memories");
  markSelected("procedures-list", id);
  const procedure = await fetchJson(`/api/procedures/${id}`);
  const pane = document.getElementById("procedure-detail");
  const reuses = procedure.trust.verifiedReuseSuccesses + procedure.trust.verifiedReuseFailures;

  const usageLine =
    procedure.usageCount > 0
      ? `Used ${plural(procedure.usageCount, "time")}${reuses > 0 ? `: ${procedure.trust.verifiedReuseSuccesses} cheaper, ${procedure.trust.verifiedReuseFailures} not` : ""}. Confidence ${procedure.trust.confidence}.`
      : `Not used yet. Your agent gets it the next time it does a task like this.`;

  pane.innerHTML = `
    <h3>${escapeHtml(procedure.intent)}</h3>
    <p class="${procedure.usageCount > 0 ? "files" : "not-tracked"}">${usageLine}</p>
    <p class="files">Saved ${formatDate(procedure.createdAt)}${procedure.lastUsedAt ? ` · last used ${relativeTime(procedure.lastUsedAt)}` : ""} · verified by <span class="mono">${escapeHtml(procedure.verification.command.slice(0, 80))}</span></p>
    <hr class="divider" />
    <div class="codeblock-head">
      <h4>What your agent is told</h4>
      <span class="panel-note">about ${Math.ceil(procedure.note.length / 4)} tokens</span>
      ${copyButton(procedure.note)}
    </div>
    <pre class="codeblock">${escapeHtml(procedure.note)}</pre>
    ${changesTable(procedure.changes)}
    <h4>Files edited</h4>
    ${fileChips(procedure.filesTouched)}
    ${procedure.filesRead && procedure.filesRead.length ? `<h4>Files read first</h4>${fileChips(procedure.filesRead)}` : ""}
    <h4>Commands saved</h4>
    ${renderPlainStepList(procedure.steps)}
    <div style="text-align:right; margin-top:16px;">
      <button class="forget-btn" data-forget="${procedure.id}">Forget</button>
    </div>
  `;

  enableExpanders(pane);
  enableCopy(pane);
  enableStepToggle(pane);
  pane.querySelector("[data-forget]").addEventListener("click", async () => {
    await fetch(`/api/procedures/${procedure.id}`, { method: "DELETE" });
    allProcedures = allProcedures.filter((p) => p.id !== procedure.id);
    renderProceduresList(allProcedures);
    pane.innerHTML = `<p class="empty">Select a memory to see its steps.</p>`;
  });
}

// ---- shell ---------------------------------------------------------------------------------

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

const REFRESH_MS = 5000;
let lastSnapshot = "";

async function refresh() {
  const [runs, procedures, savings] = await Promise.all([
    fetchJson("/api/runs"),
    fetchJson("/api/procedures"),
    fetchJson("/api/savings"),
  ]);
  const snapshot = JSON.stringify([runs, procedures, savings]);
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
  renderHome(savings, runs);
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
