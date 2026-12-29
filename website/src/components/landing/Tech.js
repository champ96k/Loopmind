import React, { useEffect, useRef, useState } from "react";
import Link from "@docusaurus/Link";
import { useInView } from "./hooks";
import { AUTHOR, ICONS } from "./social";
import s from "./landing.module.css";
import t from "./tech.module.css";

function Reveal({ children, delay = 0, className = "" }) {
  const [ref, seen] = useInView(0.12);
  return (
    <div ref={ref} className={`${s.reveal} ${seen ? s.revealed : ""} ${className}`} style={{ transitionDelay: `${delay}ms` }}>
      {children}
    </div>
  );
}

/** Advances an index on a timer; pauses while `paused`, and for a while after the user picks one. */
function useCycle(length, ms, active) {
  const [i, setI] = useState(0);
  const [hold, setHold] = useState(false);
  const holdTimer = useRef(null);
  useEffect(() => {
    if (!active || hold) return undefined;
    const id = setInterval(() => setI((x) => (x + 1) % length), ms);
    return () => clearInterval(id);
  }, [length, ms, active, hold, i]);
  const pick = (n) => {
    setI(n);
    setHold(true);
    clearTimeout(holdTimer.current);
    holdTimer.current = setTimeout(() => setHold(false), 14000);
  };
  useEffect(() => () => clearTimeout(holdTimer.current), []);
  return [i, pick, hold];
}

/* ---------- under the hood: the pipeline ---------- */

const STAGES = [
  {
    name: "Capture",
    short: "hooks · plugin",
    what: "Each agent reports its events to Loopmind. Claude Code, Codex and Cursor run a hook command per event and send JSON on stdin; OpenCode loads an in-process plugin.",
    points: ["Every agent's events are converted to one schema (AgentEvent v3), so the rest of the pipeline does not care who produced them.", "Hooks always exit 0 and catch every error, so Loopmind can never block the agent.", "Token usage comes from the OpenCode plugin, the Claude Code transcript, or Codex's per-request hook."],
    code: `{ "eventType": "tool_result",\n  "provider": "claude",\n  "toolName": "shell",\n  "exitCode": 0,\n  "sessionId": "9ee9cbfe…" }`,
    tech: ["hooks", "plugin API", "JSON schema v3"],
  },
  {
    name: "Redact",
    short: "policy · secrets",
    what: "Before anything is written, secrets are scrubbed and excluded files are skipped. A YAML policy sets the limits, and a broken policy falls back to the strict defaults.",
    points: ["Patterns catch AWS keys, bearer tokens, PEM private keys and key=value secrets.", "Tool calls on .env, secrets/**, *.pem and *.key are never recorded.", "The trace is an append-only JSONL file, the source of truth the database can always be rebuilt from."],
    code: `exclude:\n  - ".env"\n  - "secrets/**"\n  - "*.pem"\ncapture:\n  tool_arguments: allowlisted`,
    tech: ["loopmind.policy.yaml", "append-only JSONL", "regex redaction"],
  },
  {
    name: "Segment",
    short: "episodes",
    what: "The trace is split into episodes, one per task, at session boundaries and at prompts that follow earlier work.",
    points: ["Very short prompts such as “continue” count as follow-ups, not new tasks.", "When unsure, it splits rather than merges, so two tasks are never fused into one memory."],
    code: `session_start\nprompt  "add a due field"      ← episode 1\n… tool calls …\nprompt  "now fix the auth test" ← episode 2`,
    tech: ["deterministic", "no model call"],
  },
  {
    name: "Verify",
    short: "exit 0 + relevant",
    what: "Each episode is classified. Only an episode that edited files and then ran a relevant test, build, lint or typecheck that exited 0 is promoted.",
    points: ["Relevance: the check command must reference a file the task touched.", "A piped check hides the real exit status. The OpenCode plugin runs it under pipefail and records that, so it can count.", "An unknown exit status never counts as verified."],
    code: `verified           edit + check exit 0 on those files\npartially verified check passed, coverage unproven\nunverified         no edit, or no passing check`,
    tech: ["3-class verifier", "pipefail", "relevance check"],
  },
  {
    name: "Abstract",
    short: "facts only",
    what: "A verified episode becomes a small procedure built from trace facts only: the intent, the files, the exact before and after text, and the check command.",
    points: ["It never contains a path, command or exit status that is not in the trace.", "Preconditions are recorded now so they can be re-checked later: path_exists, pattern_present, dependency_version, file_hash."],
    code: `{ "intent": "add the due field",\n  "changes": [{ "file": "model.js",\n    "from": "['title']", "to": "['title', 'due']" }],\n  "verification": { "command": "node verify.js" } }`,
    tech: ["no inference", "preconditions"],
  },
  {
    name: "Store",
    short: "SQLite · FTS5",
    what: "Procedures live in a local SQLite database using Node's built-in node:sqlite, with forward-only migrations, versions and a lifecycle log.",
    points: ["A full-text (FTS5) index and a vector per memory.", "Default vectors are a 256-dimension hashing embedder. Opt in to Xenova/all-MiniLM-L6-v2 (ONNX, about 25 MB, local) for reworded tasks.", "Backup, restore and rebuild-from-trace are built in."],
    code: `.loopmind/\n  traces/current.jsonl   ← source of truth\n  procedures.db          ← SQLite (derived)`,
    tech: ["node:sqlite", "FTS5", "MiniLM-L6-v2 (opt-in)"],
  },
  {
    name: "Recall",
    short: "RRF · ~3 ms",
    what: "A new task is matched three ways at once and the rankings are merged with reciprocal rank fusion, then filtered by safety gates.",
    points: ["score = Σ 1 / (60 + rank) across exact, FTS5 and vector lists.", "Vector-only matches must clear a calibrated cosine threshold and beat the runner-up by 0.15, so unrelated tasks stay silent.", "A memory is offered only if its source task took at least 6 tool calls and its preconditions still hold."],
    code: `exact   ──┐\nFTS5    ──┼─ RRF(k=60) ─ trust · recency ─ gates ─▶ memory\nvector  ──┘`,
    tech: ["RRF k=60", "cosine gate", "≈3 ms"],
  },
  {
    name: "Deliver",
    short: "notes · mid-run",
    what: "The memory reaches the agent two ways: as notes in a file it reads first, and as a short note mid-run if it is still searching.",
    points: ["loopmind notes writes up to 6 entries (1,500 characters) between markers in AGENTS.md or CLAUDE.md. Your own text is untouched.", "Mid-run: after 3 tool calls with no edit, a note of at most 480 characters is added as extra context.", "If the agent starts editing first, it found its place and gets nothing."],
    code: `<!-- loopmind:start -->\n- model.js: FIELDS = ['title'] -> ['title','due'].\n  Check: node verify.js\n<!-- loopmind:end -->`,
    tech: ["AGENTS.md", "CLAUDE.md", "additionalContext"],
  },
];

export function UnderTheHood() {
  const [ref, seen] = useInView(0.2);
  const [i, pick, hold] = useCycle(STAGES.length, 6500, seen);
  const stage = STAGES[i];
  return (
    <section className={s.section}>
      <Reveal>
        <p className={s.eyebrow}>Under the hood</p>
        <h2 className={s.h2}>From a raw session to a remembered fix.</h2>
        <p className={s.sub}>Eight deterministic stages, all on your machine, no model in the loop. It plays on its own. Pick a stage to stop and read it.</p>
      </Reveal>
      <div ref={ref} className={t.pipe}>
        <div className={t.flow} role="tablist" aria-label="Pipeline stages">
          <div className={t.flowLine}>
            <div className={t.flowFill} style={{ width: `${(i / (STAGES.length - 1)) * 100}%` }} />
            <div className={t.packet} style={{ left: `${(i / (STAGES.length - 1)) * 100}%` }} />
          </div>
          {STAGES.map((st, n) => (
            <button key={st.name} role="tab" aria-selected={n === i} className={`${t.node} ${n === i ? t.nodeOn : ""} ${n < i ? t.nodeDone : ""}`} onClick={() => pick(n)}>
              <span className={t.nodeDot}>{n + 1}</span>
              <span className={t.nodeName}>{st.name}</span>
              <span className={t.nodeShort}>{st.short}</span>
            </button>
          ))}
        </div>
        <div className={t.panel} key={stage.name}>
          <div className={t.panelText}>
            <h3>{i + 1}. {stage.name}</h3>
            <p className={t.what}>{stage.what}</p>
            <ul>
              {stage.points.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
            <div className={t.chips}>
              {stage.tech.map((c) => (
                <span key={c} className={s.chip}>{c}</span>
              ))}
            </div>
          </div>
          <pre className={t.code}>{stage.code}</pre>
        </div>
        {!hold && seen ? <div className={t.timer} key={`timer-${i}`} /> : null}
      </div>
    </section>
  );
}

/* ---------- verification demo ---------- */

const SCENARIOS = [
  {
    name: "Passed a relevant check",
    events: [["prompt", "add a due field to tasks"], ["read", "model.js"], ["grep", "FIELDS"], ["edit", "model.js"], ["shell", "node verify.js  → exit 0"]],
    verdict: "verified",
    tone: "ok",
    why: "It edited model.js, then a check ran that mentions model.js and exited 0. This becomes a memory.",
  },
  {
    name: "Edited, never checked",
    events: [["prompt", "rename the helper"], ["read", "utils.ts"], ["edit", "utils.ts"]],
    verdict: "unverified",
    tone: "bad",
    why: "Nothing ran to prove the edit worked, so there is nothing safe to remember.",
  },
  {
    name: "Check hidden behind a pipe",
    events: [["prompt", "fix the failing test"], ["edit", "auth.ts"], ["shell", "npm test | tail -20  → exit 0"]],
    verdict: "unverified",
    tone: "bad",
    why: "The exit status belongs to tail, not to the tests. On OpenCode the plugin runs it under pipefail and records that, so it can count. Claude Code can't, so it stays unverified.",
  },
];

export function VerifyDemo() {
  const [ref, seen] = useInView(0.25);
  const [i, pick] = useCycle(SCENARIOS.length, 7000, seen);
  const sc = SCENARIOS[i];
  return (
    <section className={s.section}>
      <Reveal>
        <p className={s.eyebrow}>What we do</p>
        <h2 className={s.h2}>We only remember what was proven.</h2>
        <p className={s.sub}>Most agent memory stores everything, mistakes included. Loopmind runs every task through a verifier first. Watch three real cases.</p>
      </Reveal>
      <div ref={ref} className={`${s.card} ${t.verify}`}>
        <div className={t.scTabs}>
          {SCENARIOS.map((x, n) => (
            <button key={x.name} className={`${s.tab} ${n === i ? s.tabOn : ""} ${t.scTab}`} onClick={() => pick(n)}>{x.name}</button>
          ))}
        </div>
        <div className={t.verifyBody} key={sc.name}>
          <ol className={t.events}>
            {sc.events.map(([k, v], n) => (
              <li key={n} style={{ animationDelay: `${n * 0.45}s` }}>
                <span className={t.evKind}>{k}</span>
                <span className={t.evVal}>{v}</span>
              </li>
            ))}
          </ol>
          <div className={t.verdict} style={{ animationDelay: `${sc.events.length * 0.45 + 0.2}s` }}>
            <span className={`${t.badge} ${sc.tone === "ok" ? t.badgeOk : t.badgeBad}`}>{sc.verdict}</span>
            <p>{sc.why}</p>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ---------- retrieval fusion demo ---------- */

// Ranks are illustrative; the scores are computed with the same formula Loopmind uses.
const LANES = [
  { name: "Exact", note: "task text, normalised", items: [] },
  { name: "Full-text (FTS5)", note: "word match", items: ["add due field", "fix auth test"] },
  { name: "Vector", note: "hashing-256 or MiniLM", items: ["add due field", "rename helper", "fix auth test"] },
];
const K = 60;
function fuse() {
  const score = {};
  LANES.forEach((lane) => lane.items.forEach((x, r) => { score[x] = (score[x] ?? 0) + 1 / (K + r + 1); }));
  return Object.entries(score).sort((a, b) => b[1] - a[1]);
}

export function RetrievalDemo() {
  const [ref, seen] = useInView(0.3);
  const fused = fuse();
  const top = fused[0][1];
  const gates = ["source task took 6+ tool calls", "preconditions still hold", "not already given this session", "has not proven unhelpful"];
  return (
    <section className={s.section}>
      <Reveal>
        <p className={s.eyebrow}>Recall</p>
        <h2 className={s.h2}>Three matchers, one ranking, four safety gates.</h2>
        <p className={s.sub}>The task "make the update keep the due field" is matched exact, by words, and by meaning. The lists are merged with reciprocal rank fusion, then filtered. A query takes about 3 ms.</p>
      </Reveal>
      <div ref={ref} className={`${s.card} ${t.retrieval}`}>
        <div className={t.lanes}>
          {LANES.map((lane, n) => (
            <div className={t.lane} key={lane.name}>
              <div className={t.laneHead}><strong>{lane.name}</strong><span>{lane.note}</span></div>
              {lane.items.length === 0 ? <div className={t.empty}>no exact match</div> : null}
              {lane.items.map((x, r) => (
                <div key={x} className={`${t.laneItem} ${seen ? t.laneIn : ""}`} style={{ transitionDelay: `${n * 220 + r * 160}ms` }}>
                  <span>{r + 1}</span>{x}
                </div>
              ))}
            </div>
          ))}
        </div>
        <div className={`${t.merge} ${seen ? t.mergeOn : ""}`}>
          <div className={t.mergeArrow}>▼ 1 / (60 + rank), summed</div>
          {fused.map(([name, sc], n) => (
            <div key={name} className={t.fusedRow}>
              <span className={t.fusedName}>{n + 1}. {name}</span>
              <span className={t.fusedBar}><i style={{ width: seen ? `${(sc / top) * 100}%` : 0, transitionDelay: `${1100 + n * 150}ms` }} /></span>
              <span className={t.fusedScore}>{sc.toFixed(4)}</span>
            </div>
          ))}
        </div>
        <div className={t.gates}>
          {gates.map((g, n) => (
            <span key={g} className={`${t.gate} ${seen ? t.gateOn : ""}`} style={{ transitionDelay: `${1900 + n * 260}ms` }}>✓ {g}</span>
          ))}
        </div>
        <p className={s.fine}>Illustrative example. Vector-only matches must also clear a calibrated cosine threshold and beat the runner-up by 0.15, so unrelated tasks stay silent.</p>
      </div>
    </section>
  );
}

/* ---------- lifecycle ---------- */

const STATES = [
  { id: "verified", label: "verified", event: "A verified task creates the memory." },
  { id: "active", label: "active", event: "Reused successfully: trust goes up." },
  { id: "stale", label: "stale", event: "The file it points to moved: the memory is suppressed." },
  { id: "degraded", label: "degraded", event: "It failed more than it worked on the same code: it stops being offered." },
  { id: "superseded", label: "superseded", event: "A new verified run replaces it with a new version. The old one stays for audit." },
];

export function Lifecycle() {
  const [ref, seen] = useInView(0.3);
  const [i, pick] = useCycle(STATES.length, 3200, seen);
  return (
    <section className={s.section}>
      <Reveal>
        <p className={s.eyebrow}>Trust</p>
        <h2 className={s.h2}>A remembered fix is a claim about your code.</h2>
        <p className={s.sub}>When the code changes, the claim is re-checked. Memories carry preconditions and a logged lifecycle, so a refactor can't leave a stale note in front of your agent.</p>
      </Reveal>
      <div ref={ref} className={t.life}>
        <div className={t.states}>
          {STATES.map((st, n) => (
            <React.Fragment key={st.id}>
              <button className={`${t.state} ${n === i ? t.stateOn : ""} ${t[`st_${st.id}`]}`} onClick={() => pick(n)}>{st.label}</button>
              {n < STATES.length - 1 ? <span className={`${t.arrow} ${n < i ? t.arrowOn : ""}`} aria-hidden="true">→</span> : null}
            </React.Fragment>
          ))}
        </div>
        <p className={t.lifeEvent} key={i}>{STATES[i].event}</p>
        <p className={s.fine}>You can also <code>pin</code> a memory to keep it, or <code>reject</code> it to never see it again. <Link to="/docs/reference/lifecycle">Read the lifecycle docs →</Link></p>
      </div>
    </section>
  );
}

/* ---------- stack ---------- */

export function Stack() {
  const items = ["TypeScript", "Node.js 22+", "node:sqlite", "SQLite FTS5", "JSONL traces", "Reciprocal rank fusion", "ONNX · MiniLM-L6-v2 (opt-in)", "MCP over stdio", "YAML policy", "249 automated tests"];
  return (
    <section className={s.section}>
      <Reveal>
        <p className={s.eyebrow}>Built with</p>
        <h2 className={s.h2}>Boring, local, inspectable.</h2>
        <p className={s.sub}>No server, no database to run, no model required. The trace is a plain text file and the memory is one SQLite file you can open yourself.</p>
      </Reveal>
      <div className={t.stack}>
        {items.map((x, n) => (
          <Reveal key={x} delay={n * 40}><span className={t.stackChip}>{x}</span></Reveal>
        ))}
      </div>
    </section>
  );
}

/* ---------- blog preview ---------- */

const POSTS = [
  { slug: "why-agents-relearn-your-codebase", title: "Why coding agents keep re-learning your codebase", text: "What the search costs, in tool calls and context." },
  { slug: "notes-beat-injection", title: "We measured it: notes in AGENTS.md beat injecting memories", text: "Four ways to hand an agent a remembered fix, compared." },
  { slug: "what-counts-as-verified", title: "What counts as “verified”?", text: "The rules that keep failed work out, including the pipe that hides an exit code." },
];

export function BlogPreview() {
  return (
    <section className={s.section}>
      <Reveal>
        <p className={s.eyebrow}>From the blog</p>
        <h2 className={s.h2}>What we built, measured, and got wrong.</h2>
      </Reveal>
      <div className={s.featGrid}>
        {POSTS.map((p, n) => (
          <Reveal key={p.slug} delay={n * 90} className={s.feat}>
            <h3><Link to={`/blog/${p.slug}`}>{p.title}</Link></h3>
            <p>{p.text}</p>
          </Reveal>
        ))}
      </div>
      <Reveal className={t.moreRow}><Link className={s.btnGhost} to="/blog">All posts →</Link></Reveal>
    </section>
  );
}

/* ---------- maker ---------- */

function Social({ href, label, name }) {
  return (
    <a className={t.social} href={href} target="_blank" rel="noopener noreferrer" aria-label={label}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d={ICONS[name]} /></svg>
      <span>{label}</span>
    </a>
  );
}

export function Maker() {
  return (
    <section className={s.section}>
      <Reveal>
        <div className={`${s.card} ${t.maker}`}>
          <div className={t.avatar} aria-hidden="true">TN</div>
          <div>
            <p className={s.eyebrow}>Built by</p>
            <h2 className={t.makerName}>{AUTHOR.name} <span>aka {AUTHOR.alias}</span></h2>
            <p className={s.sub}>Loopmind is built and maintained by Tushar. It started as a way to stop paying for the same codebase search twice. It is open source and MIT licensed.</p>
            <div className={t.socials}>
              <Social href={AUTHOR.site} label="champ96k.com" name="globe" />
              <Social href={AUTHOR.github} label="GitHub" name="github" />
              <Social href={AUTHOR.x} label="X" name="x" />
              <Social href={AUTHOR.linkedin} label="LinkedIn" name="linkedin" />
            </div>
          </div>
        </div>
      </Reveal>
    </section>
  );
}
