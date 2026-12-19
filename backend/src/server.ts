import { createApp } from './app';
import { getEnv } from './config/env';

const env = getEnv();
const app = createApp();

app.listen(env.PORT, '0.0.0.0', () => {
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
