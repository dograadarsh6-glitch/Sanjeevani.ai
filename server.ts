import 'dotenv/config';
import { createApp } from './server/app.ts';
import { logger } from './server/utils/logger.ts';

async function startServer(): Promise<void> {
  const PORT = Number(process.env.PORT || 3000);
  const app = await createApp({ enableVite: true, enableRateLimit: true });

  app.listen(PORT, '0.0.0.0', () => {
    logger.info('Sanjeevani.ai server started', {
      port: PORT,
      env: process.env.NODE_ENV || 'development',
      url: `http://localhost:${PORT}`,
    });
  });
}

startServer().catch((err: unknown) => {
  logger.error('Failed to start Sanjeevani.ai server', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
