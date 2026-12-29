import React from "react";
import Layout from "@theme/Layout";
import Landing from "../components/landing/Landing";

export default function Home() {
  return (
    <Layout title="Procedural memory for coding agents" description="Loopmind remembers the fixes that already passed a check and hands them to your next agent session. Works with Claude Code, OpenCode, Codex and Cursor.">
      <Landing />
    </Layout>
  );
}
