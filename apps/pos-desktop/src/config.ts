import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface PosDesktopConfig {
  posUrl: string;
  updateFeedUrl: string;
  sentryDsn: string;
  autoStart: boolean;
}

const DEFAULT_POS_URL = 'https://pos.poojapos.in';
const DEFAULT_UPDATE_FEED_URL = 'https://releases.poojapos.in/pos-desktop/win64';

export function loadDesktopConfig(userDataDir: string): PosDesktopConfig {
  const fileConfigPath = join(userDataDir, 'pos-desktop.config.json');
  let fileCfg: Partial<PosDesktopConfig> = {};

  if (existsSync(fileConfigPath)) {
    try {
      fileCfg = JSON.parse(readFileSync(fileConfigPath, 'utf8')) as Partial<PosDesktopConfig>;
    } catch {
      fileCfg = {};
    }
  }

  return {
    posUrl: (
      process.env.POS_DESKTOP_URL ||
      process.env.POS_URL ||
      fileCfg.posUrl ||
      DEFAULT_POS_URL
    ).trim(),
    updateFeedUrl: (
      process.env.POS_DESKTOP_UPDATE_URL ||
      fileCfg.updateFeedUrl ||
      DEFAULT_UPDATE_FEED_URL
    ).trim(),
    sentryDsn: (process.env.SENTRY_DSN || fileCfg.sentryDsn || '').trim(),
    autoStart: fileCfg.autoStart !== false,
  };
}
