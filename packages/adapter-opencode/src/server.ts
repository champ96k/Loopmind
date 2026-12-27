// OpenCode 2 plugin loader looks for a literal `server` entrypoint file at
// the package root when a plugin is referenced by local directory path
// (package.json `exports` conditions are not consulted for that case).
export { default } from "./plugin.js";
