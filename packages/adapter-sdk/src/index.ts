// AgentAdapter interface, capability model, and contract test helpers.
import type { AgentEvent } from "@loopmind/event-protocol";

export interface AdapterCapabilities {
  promptCapture: boolean;
  toolCallCapture: boolean;
  toolResultCapture: boolean;
  promptInjection: boolean;
  mcpSupport: boolean;
  sessionLifecycle: boolean;
}

export interface AdapterHealth {
  installed: boolean;
  compatible: boolean;
  version?: string;
  warnings: string[];
}

export interface AgentAdapter {
  readonly id: string;

  detect(): Promise<boolean>;
  install(): Promise<void>;
  uninstall(): Promise<void>;

  getCapabilities(): AdapterCapabilities;

  normalizeEvent(input: unknown): AgentEvent | null;

  validateInstallation(): Promise<AdapterHealth>;
}
