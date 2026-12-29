// Labeled retrieval cases. Each memory is a task that was done before; each query is a later request.
//   same:      the same task in other words, sharing most keywords        -> must find the memory
//   paraphrase: the same task with few shared words                         -> should find it; a keyword search cannot
//   different: another task, sometimes sharing a word or two                -> must find nothing
export const MEMORIES: Array<{ id: string; intent: string; files: string[] }> = [
  { id: "cache-locale", intent: "Fix the cache keys in core.js that ignore the locale", files: ["core.js"] },
  { id: "popup-version", intent: "Show the extension version from manifest.json in the popup", files: ["popup.html", "popup.js"] },
  { id: "auth-refresh", intent: "Fix the auth token refresh so expired tokens are renewed before the request", files: ["src/auth/refresh.ts"] },
  { id: "lint-ci", intent: "Make the CI lint step fail on warnings", files: [".github/workflows/ci.yml"] },
  { id: "retry-upload", intent: "Add retry with backoff to the file upload client", files: ["src/upload/client.ts"] },
  { id: "dark-mode", intent: "Add a dark mode toggle to the settings page", files: ["src/settings/theme.ts"] },
  { id: "date-format", intent: "Fix the date formatting that shows the wrong timezone in reports", files: ["src/report/format.ts"] },
  { id: "pagination", intent: "Fix pagination so the last page is not skipped", files: ["src/list/paginate.ts"] },
  { id: "rename-env", intent: "Rename the DATABASE_URL environment variable to DB_URL everywhere", files: ["src/config.ts"] },
  { id: "flaky-test", intent: "Stabilize the flaky checkout test by waiting for the network to be idle", files: ["tests/checkout.spec.ts"] },
];

export const QUERIES: Array<{ kind: "same" | "paraphrase" | "different"; query: string; expect?: string }> = [
  { kind: "same", query: "the cache keys in core.js seem to ignore the locale", expect: "cache-locale" },
  { kind: "same", query: "popup should show the extension version from manifest", expect: "popup-version" },
  { kind: "same", query: "auth token refresh does not renew expired tokens before requests", expect: "auth-refresh" },
  { kind: "same", query: "make the lint step in CI fail when there are warnings", expect: "lint-ci" },
  { kind: "same", query: "file upload client needs retry with backoff", expect: "retry-upload" },
  { kind: "same", query: "settings page needs a dark mode toggle", expect: "dark-mode" },
  { kind: "same", query: "reports show the wrong timezone in date formatting", expect: "date-format" },
  { kind: "same", query: "pagination skips the last page", expect: "pagination" },
  { kind: "paraphrase", query: "stored entries are not invalidated when the language changes", expect: "cache-locale" },
  { kind: "paraphrase", query: "display which release the add-on is on in its small window", expect: "popup-version" },
  { kind: "paraphrase", query: "sessions stop working once the credential lifetime ends", expect: "auth-refresh" },
  { kind: "paraphrase", query: "build pipeline should be strict about style complaints", expect: "lint-ci" },
  { kind: "paraphrase", query: "uploads should try again after a failure with increasing delays", expect: "retry-upload" },
  { kind: "paraphrase", query: "users want a night theme option in preferences", expect: "dark-mode" },
  { kind: "paraphrase", query: "tests for the purchase flow fail randomly", expect: "flaky-test" },
  { kind: "different", query: "add a unit test for the cache eviction policy" },
  { kind: "different", query: "update the readme with install instructions" },
  { kind: "different", query: "upgrade typescript to the latest version" },
  { kind: "different", query: "why is the login page slow on mobile" },
  { kind: "different", query: "write a script that exports users to csv" },
  { kind: "different", query: "add a new endpoint for deleting comments" },
  { kind: "different", query: "refactor the settings reducer into smaller functions" },
  { kind: "different", query: "check progress and what is left before release" },
  { kind: "different", query: "add a version command to the cli" },
  { kind: "different", query: "remove the unused date picker dependency" },
];
