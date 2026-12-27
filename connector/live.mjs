// Run: node connector/live.mjs   Checks the published connector. Needs CONNECTOR_URL in .env. Only reads free times.
import { fileURLToPath } from 'node:url';
process.loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url)));
const id = process.env.SCRIPT_URL.split('/s/')[1].split('/')[0];
const url = `${process.env.CONNECTOR_URL}/api/${id}`;
const date = new Date(Date.now() + 4 * 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const go = async (label, key) => {
  const t = Date.now();
  const res = await fetch(url, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json', ...(key && { authorization: `Bearer ${key}` }) }, body: JSON.stringify({ action: 'check', service: 'Haircut', date }) });
  console.log(label, res.status, `${Date.now() - t} ms`, (await res.text()).slice(0, 90));
};
await go('no key   ', '');
await go('wrong key', 'x'.repeat(20));
for (let i = 1; i <= 4; i++) await go(`right key ${i}`, process.env.SCRIPT_KEY);
