// Run: node connector/test.mjs   Uses the real script in .env, only reads free times. The first run locks the script to SCRIPT_KEY.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import worker, { plainLog, realPhone } from './worker.js';
process.loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url)));
const id = process.env.SCRIPT_URL.split('/s/')[1].split('/')[0];
const date = new Date(Date.now() + 4 * 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const call = async (path, auth, body, method = 'POST') => {
  const res = await worker.fetch(new Request(`https://x.test/${path}`, { method, body: method === 'POST' ? body : undefined, headers: auth ? { authorization: auth } : {} }));
  return [res.status, await res.json()];
};
assert.deepEqual(plainLog({ callerSpoke: 'yes', transcript: [{ role: 'agent', en_text: 'Hello', indic_text: 'வணக்கம்' }, { role: 'user', en_text: 'Hi', indic_text: null }] }),
  { callerSpoke: true, transcript: 'AI: வணக்கம்\nCaller: Hi' });
assert.deepEqual(plainLog({ callerSpoke: 'yes', transcript: [{ role: 'agent', other: 1 }] }), { callerSpoke: false, transcript: '{"role":"agent","other":1}' });
assert.deepEqual(plainLog({ action: 'check' }), { action: 'check' });
assert.deepEqual(realPhone({ phone: 'Same.', callerPhone: '+919000000001' }), { phone: '+919000000001' });
assert.deepEqual(realPhone({ phone: '9000000002', callerPhone: '+919000000001' }), { phone: '9000000002' });
assert.deepEqual(realPhone({ action: 'check' }), { action: 'check' });
const good = JSON.stringify({ action: 'check', service: 'Haircut', date });
assert.equal((await call(id, '', good))[0], 401);
assert.equal((await call('../evil', 'Bearer x', good))[0], 404);
assert.equal((await call(id, 'Bearer x', '', 'GET'))[0], 404);
// The wrong key is under 32 characters, so it can never lock a new script.
const [bad, wrong, ok] = await Promise.all([call(id, `Bearer ${process.env.SCRIPT_KEY}`, 'not json'), call(id, `Bearer ${'x'.repeat(20)}`, good), call(id, `Bearer ${process.env.SCRIPT_KEY}`, good)]);
assert.equal(bad[1].system, true);
assert.equal(wrong[1].error, 'Wrong key');
assert(ok[1].ok ? ok[1].free.length : ok[1].error, JSON.stringify(ok));
console.log('Connector checks passed.', date, JSON.stringify(ok[1]).slice(0, 120));
