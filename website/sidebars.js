// @ts-check
/** @type {import('@docusaurus/plugin-content-docs').SidebarsConfig} */
const sidebars = {
  docs: [
    "intro",
    "installation",
    "quick-start",
    "how-it-works",
    {
      type: "category",
      label: "Agents",
      link: { type: "doc", id: "agents/overview" },
      items: ["agents/claude-code", "agents/opencode", "agents/codex", "agents/cursor", "agents/mcp"],
    },
    {
      type: "category",
      label: "Guides",
      items: ["guides/notes", "guides/injection", "guides/semantic-recall", "guides/memories", "guides/reports", "guides/dashboard", "guides/backup"],
    },
    {
      type: "category",
      label: "Reference",
      items: ["reference/cli", "reference/configuration", "reference/files", "reference/lifecycle"],
    },
    "privacy",
    "results",
    "troubleshooting",
    "faq",
    "contributing",
  ],
};
export default sidebars;
