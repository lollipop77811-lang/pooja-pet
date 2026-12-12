import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname, homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';

export interface PrintAgentConfig {
  apiUrl: string;
  deviceId: string;
  outletId: string;
  name: string;
  token: string;
}

export function getDefaultConfigPath(): string {
  return (
    process.env.PRINT_AGENT_CONFIG ||
    join(homedir(), '.pooja-print-agent', 'config.json')
  );
}

export function getDefaultLogPath(): string {
  return (
    process.env.PRINT_AGENT_LOG ||
    join(homedir(), '.pooja-print-agent', 'agent.log')
  );
}

export function loadConfig(configPath = getDefaultConfigPath()): PrintAgentConfig | null {
  if (!existsSync(configPath)) {
    return null;
  }
  const raw = readFileSync(configPath, 'utf8');
  return JSON.parse(raw) as PrintAgentConfig;
}

export function saveConfig(
  config: PrintAgentConfig,
  configPath = getDefaultConfigPath(),
): void {
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
}

export async function pairWithCode(params: {
  apiUrl: string;
  code: string;
  name: string;
}): Promise<PrintAgentConfig> {
  const cleanUrl = params.apiUrl.trim().replace(/\/+$/, '');
  const res = await fetch(`${cleanUrl}/print-devices/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: params.code.trim(), name: params.name.trim() }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Pairing failed (${res.status}): ${body}`);
  }

  const data = (await res.json()) as {
    deviceId: string;
    outletId: string;
    name: string;
    token: string;
  };

  return {
    apiUrl: cleanUrl,
    deviceId: data.deviceId,
    outletId: data.outletId,
    name: data.name,
    token: data.token,
  };
}

export async function loadOrPairConfig(
  configPath = getDefaultConfigPath(),
): Promise<PrintAgentConfig> {
  const existing = loadConfig(configPath);
  if (existing) {
    return existing;
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const apiUrl = await rl.question('API URL (e.g. http://localhost:3000): ');
    const code = await rl.question('6-digit pairing code: ');
    const defaultName = `POS-Agent-${hostname()}`;
    const enteredName = await rl.question(`Device name [${defaultName}]: `);
    const name = enteredName.trim() || defaultName;

    const paired = await pairWithCode({ apiUrl, code, name });
    saveConfig(paired, configPath);
    return paired;
  } finally {
    rl.close();
  }
}
