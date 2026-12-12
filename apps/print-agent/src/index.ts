import {
  getDefaultLogPath,
  loadOrPairConfig,
  PrintAgent,
  RotatingLogger,
} from '@restaurant-saas/print-core';

async function main(): Promise<void> {
  const logger = new RotatingLogger(getDefaultLogPath());
  const config = await loadOrPairConfig();
  const agent = new PrintAgent(config, logger);

  const shutdown = () => {
    agent.stop('Process signal received');
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  agent.start();
}

main().catch((err: unknown) => {
  console.error('Fatal print-agent error:', err);
  process.exit(1);
});
