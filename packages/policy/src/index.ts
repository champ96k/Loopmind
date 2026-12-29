// Project capture policy parsing and secret redaction.
import { readFile } from "node:fs/promises";
import { load } from "js-yaml";

export type ToolArgumentsCapture = "allowlisted" | "none";
export type ToolOutputsCapture = "local_only" | "none";
export type SharingMode = "opt_in" | "never" | "local_only";

export interface CapturePolicy {
  version: number;
  capture: {
    prompts: boolean;
    toolArguments: ToolArgumentsCapture;
    toolOutputs: ToolOutputsCapture;
    environmentVariables: boolean;
  };
  exclude: string[];
  sharing: {
    procedures: SharingMode;
    rawTraces: SharingMode;
    filePaths: SharingMode;
  };
}

/**
 * The default policy if none is configured. Deliberately the most
 * conservative legal configuration: no raw tool outputs beyond local
 * storage, no environment variables, never share anything.
 */
export const DEFAULT_POLICY: CapturePolicy = {
  version: 1,
  capture: {
    prompts: true,
    toolArguments: "allowlisted",
    toolOutputs: "local_only",
    environmentVariables: false,
  },
  exclude: [".env", ".env.*", "secrets/**", "credentials/**", "*.pem", "*.key"],
  sharing: {
    procedures: "opt_in",
    rawTraces: "never",
    filePaths: "local_only",
  },
};

/**
 * Loads a project capture policy from a YAML file. Fails safe: a missing
 * file returns the default (conservative) policy, and an invalid or
 * unreadable file also returns the default policy rather than throwing or
 * silently broadening capture.
 */
export async function loadPolicy(filePath: string): Promise<CapturePolicy> {
  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch {
    return DEFAULT_POLICY;
  }

  try {
    const parsed = load(raw);
    return parsePolicy(parsed) ?? DEFAULT_POLICY;
  } catch {
    return DEFAULT_POLICY;
  }
}

function parsePolicy(value: unknown): CapturePolicy | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;

  const capture = v.capture as Record<string, unknown> | undefined;
  const sharing = v.sharing as Record<string, unknown> | undefined;
  if (!capture || !sharing) return null;

  const toolArguments = capture.tool_arguments;
  const toolOutputs = capture.tool_outputs;
  if (toolArguments !== "allowlisted" && toolArguments !== "none") return null;
  if (toolOutputs !== "local_only" && toolOutputs !== "none") return null;

  const procedures = sharing.procedures;
  const rawTraces = sharing.raw_traces;
  const filePaths = sharing.file_paths;
  if (!isSharingMode(procedures) || !isSharingMode(rawTraces) || !isSharingMode(filePaths)) {
    return null;
  }

  return {
    version: typeof v.version === "number" ? v.version : 1,
    capture: {
      prompts: capture.prompts !== false,
      toolArguments,
      toolOutputs,
      environmentVariables: capture.environment_variables === true,
    },
    exclude: Array.isArray(v.exclude) ? v.exclude.filter((e): e is string => typeof e === "string") : [],
    sharing: { procedures, rawTraces, filePaths },
  };
}

function isSharingMode(value: unknown): value is SharingMode {
  return value === "opt_in" || value === "never" || value === "local_only";
}

// Patterns with no capture groups: the entire match is replaced outright.
const WHOLE_MATCH_SECRET_PATTERNS: RegExp[] = [
  // AWS access key IDs.
  /\bAKIA[0-9A-Z]{16}\b/g,
  // Generic bearer tokens.
  /\bBearer\s+[A-Za-z0-9._-]{10,}\b/g,
  // PEM private key blocks.
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];

// key=value secret assignments (api_key=..., token: "...", password=...) — the
// key/operator prefix (capture group 1, including env-style names such as
// OPENAI_API_KEY) is preserved, only the value is redacted.
const KEY_VALUE_SECRET_PATTERN =
  /\b((?:\w*[_-])?(?:api[_-]?key|secret|secret[_-]access[_-]key|token|password|passwd)\s*[:=]\s*)(['"]?)([^\s'",}]{4,})\2/gi;

const REDACTED = "[REDACTED]";

/** Redacts common secret shapes from a string before persistence. */
export function redactSecrets(input: string): string {
  let output = input;
  for (const pattern of WHOLE_MATCH_SECRET_PATTERNS) {
    output = output.replace(pattern, REDACTED);
  }
  output = output.replace(KEY_VALUE_SECRET_PATTERN, (_match, prefix: string) => `${prefix}${REDACTED}`);
  return output;
}

const SECRET_KEY_PATTERN = /^(?:\w*[_-])?(?:api[_-]?key|secret|secret[_-]access[_-]key|token|password|passwd)$/i;

/** Recursively redacts secret-shaped string values within an object, preserving structure. */
export function redactSecretsDeep<T>(value: T): T {
  if (typeof value === "string") {
    return redactSecrets(value) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSecretsDeep(item)) as unknown as T;
  }
  if (typeof value === "object" && value !== null) {
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      result[key] = typeof val === "string" && SECRET_KEY_PATTERN.test(key) ? REDACTED : redactSecretsDeep(val);
    }
    return result as T;
  }
  return value;
}

/**
 * Matches a repo-relative path against the policy's exclude glob patterns.
 * A pattern without a slash matches the file name at any depth, as in .gitignore.
 */
export function isExcluded(relativePath: string, policy: CapturePolicy): boolean {
  const name = relativePath.slice(relativePath.lastIndexOf("/") + 1);
  return policy.exclude.some((pattern) => globMatch(pattern, pattern.includes("/") ? relativePath : name));
}

function globMatch(pattern: string, path: string): boolean {
  const regex = new RegExp(
    "^" +
      pattern
        .split("**")
        .map((segment) =>
          segment
            .split("*")
            .map((literal) => literal.replace(/[.+^${}()|[\]\\]/g, "\\$&"))
            .join("[^/]*"),
        )
        .join(".*") +
      "$",
  );
  return regex.test(path);
}
