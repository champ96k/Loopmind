import React, { useState } from "react";
import Link from "@docusaurus/Link";
import { useInView, useCountUp, useTyped } from "./hooks";
import s from "./landing.module.css";
import { BlogPreview, Lifecycle, Maker, RetrievalDemo, Stack, UnderTheHood, VerifyDemo } from "./Tech";

/* ---------- small pieces ---------- */

function Reveal({ children, delay = 0, className = "" }) {
  const [ref, seen] = useInView(0.15);
  return (
    <div ref={ref} className={`${s.reveal} ${seen ? s.revealed : ""} ${className}`} style={{ transitionDelay: `${delay}ms` }}>
      {children}
    </div>
  );
}

function Copy({ text }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className={s.copy}
      aria-label="Copy command"
      onClick={() => {
        navigator.clipboard?.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1400);
      }}
    >
      {done ? "Copied" : "Copy"}
    </button>
  );
}

function InstallBar() {
  return (
    <div className={s.install}>
      <span className={s.prompt}>$</span>
      <code>npm install -g loopmind</code>
      <Copy text="npm install -g loopmind" />
    </div>
  );
}

/* ---------- hero ---------- */

function LoopMark() {
  // A run goes round the loop and comes back better: the dot travels the path forever.
  const inf = "M100 100c-24-34-84-34-84 0s60 34 84 0 84-34 84 0-60 34-84 0z";
  return (
    <svg className={s.loop} viewBox="0 0 200 200" aria-hidden="true">
      <defs>
        <linearGradient id="lg" x1="0" x2="1">
          <stop offset="0" stopColor="#2dd4bf" />
          <stop offset="1" stopColor="#38bdf8" />
        </linearGradient>
      </defs>
      <path d={inf} className={s.loopTrack} />
      <path d={inf} className={s.loopDraw} stroke="url(#lg)" />
      <circle r="5" fill="#fff" className={s.loopDot}>
        <animateMotion dur="5s" repeatCount="indefinite" path={inf} />
      </circle>
    </svg>
  );
}

function Hero() {
  return (
    <section className={s.hero}>
      <div className={s.grid} aria-hidden="true" />
      <div className={s.glow} aria-hidden="true" />
      <div className={s.heroInner}>
        <Reveal>
          <span className={s.pill}>
            <span className={s.dot} /> Open source · MIT · runs on your machine
          </span>
        </Reveal>
        <Reveal delay={80}>
          <h1 className={s.h1}>
            Agents that get better
            <br />
            <span className={s.grad}>with every run.</span>
          </h1>
        </Reveal>
        <Reveal delay={160}>
          <p className={s.lead}>
            Loopmind remembers the fixes that already passed a check and hands them to the next session, so your coding agent stops
            re-searching your codebase. Works with Claude Code, OpenCode, Codex and Cursor.
          </p>
        </Reveal>
        <Reveal delay={240}>
          <InstallBar />
          <div className={s.ctas}>
            <Link className={s.btnPrimary} to="/docs/quick-start">Get started</Link>
            <Link className={s.btnGhost} to="/docs/how-it-works">How it works</Link>
          </div>
        </Reveal>
      </div>
      <Reveal delay={320} className={s.heroArt}>
        <LoopMark />
        <div className={s.heroTags}>
          <span>record</span>
          <span>verify</span>
          <span>remember</span>
          <span>recall</span>
        </div>
      </Reveal>
    </section>
  );
}

function Strip() {
  const items = ["Claude Code", "OpenCode", "Codex", "Cursor", "MCP"];
  return (
    <div className={s.strip}>
      <span className={s.stripLabel}>Connects to</span>
      {items.map((x) => (
        <span key={x} className={s.stripItem}>{x}</span>
      ))}
    </div>
  );
}

/* ---------- the problem, with data ---------- */

function Bar({ label, value, max, unit, tone, start, delay }) {
  const shown = useCountUp(value, start, 1100, Number.isInteger(value) ? 0 : 1);
  return (
    <div className={s.barRow}>
      <div className={s.barLabel}>{label}</div>
      <div className={s.barTrack}>
        <div className={`${s.barFill} ${s[tone]}`} style={{ width: start ? `${(value / max) * 100}%` : "0%", transitionDelay: `${delay}ms` }} />
      </div>
      <div className={s.barValue}>{shown}{unit}</div>
    </div>
  );
}

function Problem() {
  const [ref, seen] = useInView(0.3);
  const cut = useCountUp(44, seen, 1400);
  return (
    <section className={s.section}>
      <Reveal>
        <p className={s.eyebrow}>The problem</p>
        <h2 className={s.h2}>Every session starts from zero.</h2>
        <p className={s.sub}>
          Your agent searches for the same files, runs the same commands and re-learns the same things it learned last week. You pay for it
          in tokens, time and tool calls. Nothing carries over.
        </p>
      </Reveal>
      <div ref={ref} className={s.problemGrid}>
        <Reveal className={s.card}>
          <h3 className={s.cardTitle}>Tool calls to finish the same task</h3>
          <p className={s.cardNote}>Same task class, same model, same tasks in every arm.</p>
          <Bar label="No memory" value={11.1} max={12} unit="" tone="bad" start={seen} delay={0} />
          <Bar label="Loopmind notes" value={3.8} max={12} unit="" tone="good" start={seen} delay={250} />
          <Bar label="Hand-written notes" value={3.7} max={12} unit="" tone="muted" start={seen} delay={450} />
        </Reveal>
        <Reveal className={s.card} delay={120}>
          <h3 className={s.cardTitle}>Context sent to the model</h3>
          <p className={s.cardNote}>Median change against the no-memory run.</p>
          <div className={s.big}>−{cut}<span>%</span></div>
          <div className={s.bigNote}>with Loopmind-generated notes</div>
          <div className={s.pairs}>
            {Array.from({ length: 18 }).map((_, i) => (
              <span key={i} className={`${s.pair} ${seen ? s.pairOn : ""}`} style={{ transitionDelay: `${300 + i * 45}ms` }} />
            ))}
          </div>
          <div className={s.bigNote}>18 of 18 task pairs were cheaper. 100% passed.</div>
        </Reveal>
      </div>
      <Reveal>
        <p className={s.fine}>
          Measured on one task class (locating and changing a field in a small project) with Claude Sonnet. It shows the mechanism works; it is not a promise for every task.{" "}
          <Link to="/docs/results">See every result, including what did not help →</Link>
        </p>
      </Reveal>
    </section>
  );
}

/* ---------- how it works ---------- */

const LAYERS = [
  { n: "01", name: "Record", text: "Hooks or a plugin capture each session: prompts, tool calls, results and token counts. Secrets are redacted before anything is written.", tag: "trace.jsonl" },
  { n: "02", name: "Verify", text: "A task counts only if it edited files and a test, build, lint or typecheck then passed, and that check covered the changed files.", tag: "exit 0" },
  { n: "03", name: "Remember", text: "A verified task becomes a small memory: the file and change that worked, and the command that proved it. Built from trace facts only, with no model call.", tag: "procedure" },
  { n: "04", name: "Recall", text: "Notes go into AGENTS.md or CLAUDE.md, and a matching memory is handed over mid-run if the agent is still searching. Stale memories are suppressed.", tag: "3 ms" },
];

function How() {
  const [ref, seen] = useInView(0.2);
  return (
    <section className={s.section}>
      <Reveal>
        <p className={s.eyebrow}>How it works</p>
        <h2 className={s.h2}>Four steps, all local.</h2>
      </Reveal>
      <div ref={ref} className={s.layers}>
        <div className={s.rail} aria-hidden="true">
          <div className={`${s.railFill} ${seen ? s.railOn : ""}`} />
        </div>
        {LAYERS.map((l, i) => (
          <Reveal key={l.n} delay={i * 110} className={s.layer}>
            <div className={s.layerNum}>{l.n}</div>
            <div className={s.layerBody}>
              <div className={s.layerHead}>
                <h3>{l.name}</h3>
                <span className={s.chip}>{l.tag}</span>
              </div>
              <p>{l.text}</p>
            </div>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

/* ---------- setup terminal ---------- */

const TABS = {
  Install: [
    { text: "$ npm install -g loopmind", wait: 500 },
    { text: "added 1 package", instant: true, wait: 200 },
    { text: "$ cd my-project && loopmind setup --all", wait: 500 },
    { text: "✓ opencode connected", instant: true, wait: 90 },
    { text: "✓ claude-code connected", instant: true, wait: 90 },
    { text: "✓ codex connected", instant: true, wait: 90 },
    { text: "✓ cursor connected", instant: true, wait: 200 },
    { text: "$ loopmind doctor", wait: 400 },
    { text: "✓ No problems found.", instant: true },
  ],
  Learn: [
    { text: "# work with your agent as usual, then:", instant: true, wait: 300 },
    { text: "$ loopmind synthesize", wait: 500 },
    { text: "2 episode(s) segmented: 2 verified, 0 unverified.", instant: true, wait: 150 },
    { text: "✓ 2 procedure(s) promoted to the store.", instant: true, wait: 300 },
    { text: "$ loopmind procedure list", wait: 400 },
    { text: "a91f…  verified  Add the due field to update()", instant: true, wait: 150 },
    { text: "7c20…  verified  Fix the failing auth test", instant: true },
  ],
  Reuse: [
    { text: "$ loopmind notes --file CLAUDE.md", wait: 500 },
    { text: "✓ 2 rule(s) written to CLAUDE.md.", instant: true, wait: 300 },
    { text: "$ loopmind recall --explain \"add a due field\"", wait: 500 },
    { text: "model.js: FIELDS = ['title']; -> ['title', 'due'];", instant: true, wait: 120 },
    { text: "Check: node verify.js", instant: true, wait: 300 },
    { text: "$ loopmind report --days 7", wait: 400 },
    { text: "Passed a check: 12/12. Memories saved: 3.", instant: true },
  ],
};

function Terminal() {
  const [ref, seen] = useInView(0.3);
  const [tab, setTab] = useState("Install");
  const lines = React.useMemo(() => TABS[tab], [tab]);
  const typed = useTyped(lines, seen);
  return (
    <section className={s.section}>
      <Reveal>
        <p className={s.eyebrow}>Set up in minutes</p>
        <h2 className={s.h2}>One command per project.</h2>
        <p className={s.sub}>No account, no server. Run it, work as normal, and the memory builds itself.</p>
      </Reveal>
      <Reveal delay={100}>
        <div ref={ref} className={s.term}>
          <div className={s.termBar}>
            <span /><span /><span />
            <div className={s.tabs}>
              {Object.keys(TABS).map((t) => (
                <button key={t} className={`${s.tab} ${t === tab ? s.tabOn : ""}`} onClick={() => setTab(t)}>{t}</button>
              ))}
            </div>
          </div>
          <pre className={s.termBody}>
            {typed.map((line, i) => (
              <div key={`${tab}-${i}`} className={line.startsWith("$") ? s.cmd : line.startsWith("✓") ? s.ok : line.startsWith("#") ? s.cmt : ""}>
                {line}
                {i === typed.length - 1 ? <span className={s.caret} /> : null}
              </div>
            ))}
          </pre>
        </div>
      </Reveal>
    </section>
  );
}

/* ---------- features ---------- */

const FEATURES = [
  { k: "3 ms", t: "Recall that stays out of the way", d: "Exact, full-text and vector matching fused together. An optional local model catches reworded tasks." },
  { k: "exit 0", t: "Learns only from passed checks", d: "Failed or unchecked work is never remembered. Loopmind never invents a command or an exit status." },
  { k: "stale?", t: "Memories that expire on purpose", d: "Each memory records what it depends on. If a file moves or the code changes, it stops being used." },
  { k: "local", t: "Nothing leaves your machine", d: "No account, no server, no telemetry. Secrets are redacted first, and .env and key files are never recorded." },
  { k: "6+", t: "Only when it pays off", d: "A memory is offered only if the original task took at least six tool calls. Cheap tasks get nothing." },
  { k: "safe", t: "Never blocks the agent", d: "Every hook fails safe. Loopmind can't approve or block an action, and your permission prompts are untouched." },
];

function Features() {
  return (
    <section className={s.section}>
      <Reveal>
        <p className={s.eyebrow}>What you get</p>
        <h2 className={s.h2}>Small, honest, and out of the way.</h2>
      </Reveal>
      <div className={s.featGrid}>
        {FEATURES.map((f, i) => (
          <Reveal key={f.t} delay={(i % 3) * 90} className={s.feat}>
            <div className={s.featKey}>{f.k}</div>
            <h3>{f.t}</h3>
            <p>{f.d}</p>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

/* ---------- agents ---------- */

const AGENTS = [
  { n: "Claude Code", how: "hooks", tokens: "token counts from the transcript", live: true, to: "/docs/agents/claude-code" },
  { n: "OpenCode", how: "plugin", tokens: "token counts per request", live: true, to: "/docs/agents/opencode" },
  { n: "Codex", how: "hooks", tokens: "token counts, if Codex reports them", live: false, to: "/docs/agents/codex" },
  { n: "Cursor", how: "hooks", tokens: "no token counts reported", live: false, to: "/docs/agents/cursor" },
];

function Agents() {
  return (
    <section className={s.section}>
      <Reveal>
        <p className={s.eyebrow}>One memory, every agent</p>
        <h2 className={s.h2}>A fix learned in one is reused in another.</h2>
        <p className={s.sub}>All four write the same trace into one project store. We say plainly which have been run live.</p>
      </Reveal>
      <div className={s.agentGrid}>
        {AGENTS.map((a, i) => (
          <Reveal key={a.n} delay={i * 80}>
            <Link to={a.to} className={s.agent}>
              <div className={s.agentTop}>
                <h3>{a.n}</h3>
                <span className={`${s.badge} ${a.live ? s.badgeOk : s.badgeNew}`}>{a.live ? "tested live" : "docs-tested"}</span>
              </div>
              <p>Connects through {a.how}</p>
              <p className={s.agentSub}>{a.tokens}</p>
            </Link>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

/* ---------- results ---------- */

function Results() {
  const rows = [
    { l: "Notes in AGENTS.md (hand-written)", v: 55, tone: "muted" },
    { l: "Notes in AGENTS.md (Loopmind-generated)", v: 44, tone: "good" },
    { l: "Mid-run injection", v: 18, tone: "good" },
    { l: "Injection at the prompt", v: 3, tone: "bad" },
  ];
  const [ref, seen] = useInView(0.3);
  return (
    <section className={s.section}>
      <Reveal>
        <p className={s.eyebrow}>Results</p>
        <h2 className={s.h2}>What was measured, including what barely helped.</h2>
        <p className={s.sub}>Median context reduction against a run with no memory. The same task class throughout.</p>
      </Reveal>
      <Reveal delay={80}>
        <div ref={ref} className={s.card}>
          {rows.map((r, i) => (
            <Bar key={r.l} label={r.l} value={r.v} max={60} unit="%" tone={r.tone} start={seen} delay={i * 160} />
          ))}
        </div>
      </Reveal>
      <div className={s.honest}>
        <Reveal className={s.honestItem}><strong>No benefit</strong><span>when the task names the files. The agent finds them alone.</span></Reveal>
        <Reveal className={s.honestItem} delay={80}><strong>Reworded tasks</strong><span>0 of 7 matched by words alone, 4 of 7 with the optional model.</span></Reveal>
        <Reveal className={s.honestItem} delay={160}><strong>Not yet measured</strong><span>other task classes, Codex and Cursor sessions, and the stale-note risk test.</span></Reveal>
      </div>
      <Reveal>
        <Link className={s.btnGhost} to="/docs/results">Read the full results</Link>
      </Reveal>
    </section>
  );
}

/* ---------- faq ---------- */

const FAQ = [
  ["Does it send my code anywhere?", "No. Loopmind has no account, server or telemetry. Traces and memories are files in .loopmind/ in your project. The notes it writes become part of the prompt your agent sends to its own model provider, like any other context."],
  ["Does it change how my agent behaves?", "It adds short notes to context. It cannot block or approve actions, every hook fails safe, and if Loopmind errors the agent carries on."],
  ["Do I need a model or API key?", "No. Synthesis is deterministic and uses no model. The optional semantic recall runs a small local model, downloaded once."],
  ["How much will it save?", "It depends on your tasks. On the one task class measured, generated notes cut median context by 44%. Tasks where the agent already knows where to look gain nothing. Run loopmind report to measure your own."],
  ["Which agents work?", "Claude Code and OpenCode are tested live. Codex and Cursor are built from their hook documentation and tested with sample payloads, so treat them as new."],
  ["Is it free?", "Yes. Loopmind is MIT licensed."],
];

function Faq() {
  const [open, setOpen] = useState(0);
  return (
    <section className={s.section}>
      <Reveal>
        <p className={s.eyebrow}>FAQ</p>
        <h2 className={s.h2}>Questions people ask first.</h2>
      </Reveal>
      <div className={s.faq}>
        {FAQ.map(([q, a], i) => (
          <Reveal key={q} delay={i * 50}>
            <div className={`${s.faqItem} ${open === i ? s.faqOpen : ""}`}>
              <button className={s.faqQ} onClick={() => setOpen(open === i ? -1 : i)} aria-expanded={open === i}>
                <span>{q}</span>
                <span className={s.plus}>{open === i ? "−" : "+"}</span>
              </button>
              <div className={s.faqA}><div>{a}</div></div>
            </div>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

function Cta() {
  return (
    <section className={s.cta}>
      <Reveal>
        <h2 className={s.h2}>Make the next run cheaper than the last.</h2>
        <InstallBar />
        <div className={s.ctas}>
          <Link className={s.btnPrimary} to="/docs/quick-start">Read the quick start</Link>
          <Link className={s.btnGhost} to="/docs/intro">Browse the docs</Link>
        </div>
      </Reveal>
    </section>
  );
}

export default function Landing() {
  return (
    <div className={`${s.page} landingRoot`}>
      <Hero />
      <Strip />
      <Problem />
      <How />
      <UnderTheHood />
      <VerifyDemo />
      <RetrievalDemo />
      <Lifecycle />
      <Terminal />
      <Features />
      <Agents />
      <Results />
      <Stack />
      <BlogPreview />
      <Faq />
      <Maker />
      <Cta />
    </div>
  );
}
