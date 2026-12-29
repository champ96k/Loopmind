// @ts-check
// Loopmind documentation site. Override with SITE_URL in the build environment if the address changes.
import { themes as prismThemes } from "prism-react-renderer";
import { icon } from "./src/components/landing/social.js";

const url = process.env.SITE_URL || "https://loopmind-io.netlify.app";

/** @type {import('@docusaurus/types').Config} */
const config = {
  title: "Loopmind",
  tagline: "Every run makes your coding agents better.",
  favicon: "img/favicon.svg",
  url,
  baseUrl: "/",
  onBrokenLinks: "throw",
  onBrokenMarkdownLinks: "warn",
  i18n: { defaultLocale: "en", locales: ["en"] },
  presets: [
    [
      "classic",
      /** @type {import('@docusaurus/preset-classic').Options} */
      ({
        docs: { routeBasePath: "docs", sidebarPath: "./sidebars.js" },
        blog: {
          routeBasePath: "blog",
          blogTitle: "Loopmind blog",
          blogDescription: "Notes on procedural memory for coding agents: what we built, what we measured, and what did not work.",
          blogSidebarTitle: "All posts",
          blogSidebarCount: "ALL",
          showReadingTime: true,
          authorsMapPath: "authors.yml",
          onUntruncatedBlogPosts: "ignore",
        },
        theme: { customCss: "./src/css/custom.css" },
      }),
    ],
  ],
  themeConfig:
    /** @type {import('@docusaurus/preset-classic').ThemeConfig} */
    ({
      colorMode: { defaultMode: "dark", respectPrefersColorScheme: false },
      image: "img/social-card.png",
      navbar: {
        title: "Loopmind",
        hideOnScroll: false,
        logo: { alt: "Loopmind logo", src: "img/logo.svg" },
        items: [
          { type: "docSidebar", sidebarId: "docs", position: "left", label: "Docs" },
          { to: "/blog", label: "Blog", position: "left" },
          { to: "/docs/agents/overview", label: "Agents", position: "left" },
          { to: "/docs/results", label: "Results", position: "left" },
          { type: "html", position: "right", value: `<a class="nav-social" href="https://github.com/champ96k/Loopmind" target="_blank" rel="noopener noreferrer" aria-label="GitHub">${icon("github")}</a>` },
          { type: "html", position: "right", value: `<a class="nav-social" href="https://x.com/champ_96k" target="_blank" rel="noopener noreferrer" aria-label="X">${icon("x", 16)}</a>` },
          { type: "html", position: "right", value: `<a class="nav-social" href="https://www.linkedin.com/in/tushar-nikam-dev/" target="_blank" rel="noopener noreferrer" aria-label="LinkedIn">${icon("linkedin", 17)}</a>` },
          { to: "/docs/quick-start", label: "Get started", position: "right", className: "nav-cta" },
        ],
      },
      footer: {
        style: "dark",
        logo: { alt: "Loopmind", src: "img/logo.svg", href: "/", width: 40, height: 40 },
        links: [
          { title: "Product", items: [{ label: "Introduction", to: "/docs/intro" }, { label: "Installation", to: "/docs/installation" }, { label: "How it works", to: "/docs/how-it-works" }, { label: "Results", to: "/docs/results" }] },
          { title: "Learn", items: [{ label: "Blog", to: "/blog" }, { label: "Command reference", to: "/docs/reference/cli" }, { label: "Troubleshooting", to: "/docs/troubleshooting" }, { label: "FAQ", to: "/docs/faq" }] },
          { title: "Built by Tushar Nikam (champ96k)", items: [{ label: "champ96k.com", href: "https://champ96k.com/" }, { label: "GitHub profile", href: "https://github.com/champ96k" }, { label: "X (@champ_96k)", href: "https://x.com/champ_96k" }, { label: "LinkedIn", href: "https://www.linkedin.com/in/tushar-nikam-dev/" }] },
          { title: "Package", items: [{ label: "npm: loopmind", href: "https://www.npmjs.com/package/loopmind" }] },
        ],
        copyright: `Built by <a href="https://champ96k.com/" target="_blank" rel="noopener noreferrer">Tushar Nikam aka champ96k</a>. Released under the MIT license. © ${new Date().getFullYear()} Loopmind.`,
      },
      prism: { theme: prismThemes.github, darkTheme: prismThemes.dracula, additionalLanguages: ["bash", "yaml", "json", "toml"] },
    }),
};

export default config;
