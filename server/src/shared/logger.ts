import { pino } from 'pino';
import { env } from '../config/env';
export const logger = pino({
  level: env.NODE_ENV === 'test' ? (process.env.TEST_LOG ?? 'silent') : env.LOG_LEVEL, base: { app: env.APP_NAME },
  redact: { paths: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-api-key"]', '*.password', '*.pin', '*.token', '*.secrets'], censor: '[redacted]' },
});
