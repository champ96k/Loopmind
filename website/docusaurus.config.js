// @ts-check
// Loopmind documentation site. Set SITE_URL in the build environment once the site has an address.
import { themes as prismThemes } from "prism-react-renderer";

const url = process.env.SITE_URL || "https://loopmind.netlify.app";

/** @type {import('@docusaurus/types').Config} */
const config = {
  title: "Loopmind",
  tagline: "Every run makes your coding agents better.",
  favicon: "img/logo.svg",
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
        blog: false,
        theme: { customCss: "./src/css/custom.css" },
      }),
    ],
  ],
  themeConfig:
    /** @type {import('@docusaurus/preset-classic').ThemeConfig} */
    ({
      colorMode: { defaultMode: "dark", respectPrefersColorScheme: false },
      navbar: {
        title: "Loopmind",
        logo: { alt: "Loopmind", src: "img/logo.svg" },
        items: [
          { type: "docSidebar", sidebarId: "docs", position: "left", label: "Docs" },
          { to: "/docs/agents/overview", label: "Agents", position: "left" },
          { to: "/docs/results", label: "Results", position: "left" },
          { href: "https://www.npmjs.com/package/loopmind", label: "npm", position: "right" },
        ],
      },
      footer: {
        style: "light",
        links: [
          { title: "Docs", items: [{ label: "Introduction", to: "/docs/intro" }, { label: "Installation", to: "/docs/installation" }, { label: "Command reference", to: "/docs/reference/cli" }] },
          { title: "More", items: [{ label: "npm package", href: "https://www.npmjs.com/package/loopmind" }, { label: "Troubleshooting", to: "/docs/troubleshooting" }] },
        ],
        copyright: `Copyright © ${new Date().getFullYear()} Loopmind. Released under the MIT license.`,
      },
      prism: { theme: prismThemes.github, darkTheme: prismThemes.dracula, additionalLanguages: ["bash", "yaml", "json", "toml"] },
    }),
};

export default config;
