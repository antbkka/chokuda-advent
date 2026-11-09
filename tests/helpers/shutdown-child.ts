import { once } from 'node:events';

process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH ??= `./data/shutdown-child-${process.pid}.sqlite`;
process.env.API_PORT = '0';
process.env.DISABLE_TELEGRAM_BOTS = '1';
const { server } = await import('../../server/index.ts');
await once(server, 'listening');
console.log('SHUTDOWN_TEST_READY');
