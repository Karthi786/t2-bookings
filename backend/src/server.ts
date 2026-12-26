import { createApp } from './app';
import { getEnv } from './config/env';
import { closeRedisClient } from './lib/redis';
import { flushSentry } from './lib/sentry';

const env = getEnv();
const app = createApp();

const server = app.listen(env.PORT, '0.0.0.0', () => {
  console.log(
    JSON.stringify({
      level: 'info',
      event: 'server_started',
      service: 't2-adventures-api',
      port: env.PORT,
      env: env.NODE_ENV,
      timestamp: new Date().toISOString(),
    })
  );
});

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;

  console.log(
    JSON.stringify({
      level: 'info',
      event: 'server_shutdown_started',
      signal,
      timestamp: new Date().toISOString(),
    })
  );

  const forceTimer = setTimeout(() => {
    console.error(
      JSON.stringify({
        level: 'error',
        event: 'server_shutdown_timeout',
        signal,
      })
    );
    process.exit(1);
  }, 10_000);
  forceTimer.unref();

  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });

  await Promise.allSettled([closeRedisClient(), flushSentry(2_000)]);
  clearTimeout(forceTimer);
  process.exit(0);
}

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
