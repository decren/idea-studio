import { createAppServer } from '../server.mjs';

process.env.RATE_HOURLY_LIMIT = '200';
createAppServer({ audit: true, allowDemos: true }).listen(4319, '127.0.0.1', () => {
  console.log('Local acceptance audit · http://127.0.0.1:4319/audit');
});
