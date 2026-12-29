import React from "react";
import Link from "@docusaurus/Link";
import Layout from "@theme/Layout";
import CodeBlock from "@theme/CodeBlock";

const cards = [
  { title: "Works with your agent", body: "Claude Code, OpenCode, Codex and Cursor connect with one command. They all write the same trace, so a fix learned in one is reused in another.", to: "/docs/agents/overview" },
  { title: "Learns only from passed checks", body: "A task becomes a memory only when it changed files and a test, build, lint or typecheck then passed. Failed work is never remembered.", to: "/docs/how-it-works" },
  { title: "Saves context, measured", body: "On one task class, notes written into AGENTS.md cut median context by 44% with the same pass rate. Every result is published, including the ones that did not help.", to: "/docs/results" },
  { title: "Stays on your machine", body: "No account, no server, no upload. Secrets are redacted before anything is written, and a plain-text policy file decides what is captured.", to: "/docs/privacy" },
];

export default function Home() {
  return (
    <Layout title="Loopmind" description="Procedural memory for coding agents">
      <header className="hero-home">
        <h1>Loopmind</h1>
        <p>Your coding agent keeps re-learning your codebase. Loopmind remembers the fixes that already passed a check, and hands them to the next session.</p>
        <div className="hero-actions">
          <Link className="button button--primary button--lg" to="/docs/quick-start">Get started</Link>
          <Link className="button button--secondary button--lg" to="/docs/intro">Read the docs</Link>
        </div>
        <div className="install-box">
          <CodeBlock language="bash">{"npm install -g loopmind\ncd your-project\nloopmind setup"}</CodeBlock>
        </div>
      </header>
      <main>
        <div className="cards">
          {cards.map((card) => (
            <div className="card-box" key={card.title}>
              <h3><Link to={card.to}>{card.title}</Link></h3>
              <p>{card.body}</p>
            </div>
          ))}
        </div>
      </main>
    </Layout>
  );
}
