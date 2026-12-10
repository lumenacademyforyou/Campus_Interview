import { createApp } from './app.ts';
import { config } from './config.ts';
import { startJobs } from './jobs.ts';
import { asSystem } from './db.ts';
import { loadTenants } from './http.ts';

const app = await createApp();
const empty = (await asSystem((t) => t.q('SELECT count(*)::int AS n FROM tenants')))[0].n === 0;
if (empty && process.env.DEMO_SEED !== 'off') {
  // First start: create the demo organisation so the apps work straight away.
  const { seedDemo, printDemo } = await import('../seed/seed.ts');
  printDemo(await seedDemo());
  await loadTenants();
}
if (config.jobs) startJobs();
app.listen(config.port, () => console.log(`Campus API on http://localhost:${config.port}`));
