// Sarvam does not follow the redirect that Google Apps Script answers with, so this does it for Sarvam.
// POST /api/<Apps Script deployment ID> with "Authorization: Bearer <script key>". Stores nothing; the script checks the key.
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// Sarvam sends the transcript as a list of turns; the Sheet needs plain text.
export function plainLog(body) {
  if (!Array.isArray(body.transcript)) return body;
  const turns = body.transcript;
  const line = (t) => {
    const text = t?.indic_text || t?.en_text || t?.content || t?.text;
    return typeof text === 'string' ? `${t.role === 'user' ? 'Caller' : 'AI'}: ${text}` : JSON.stringify(t);
  };
  return { ...body, transcript: turns.map(line).join('\n'), callerSpoke: turns.some((t) => t?.role === 'user') };
}

// The AI cannot see the caller's number, so it sends "same" and the number that Sarvam reports is used.
export const realPhone = ({ callerPhone, ...body }) => (/^\W*same\W*$/i.test(body.phone) ? { ...body, phone: callerPhone } : body);

export default {
  async fetch(req) {
    const id = new URL(req.url).pathname.split('/').pop();
    const key = /^Bearer (\S+)$/.exec(req.headers.get('authorization') || '')?.[1];
    if (req.method !== 'POST' || !/^AKfy[\w-]{40,120}$/.test(id)) return reply(404, { ok: false, error: 'Not found' });
    if (!key) return reply(401, { ok: false, error: 'Missing key' });
    try {
      const body = realPhone(plainLog(await req.json()));
      const res = await fetch(`https://script.google.com/macros/s/${id}/exec`, {
        method: 'POST', body: JSON.stringify({ ...body, key }), signal: AbortSignal.timeout(25000),
      });
      const out = JSON.parse(await res.text()); // an HTML error page from Google fails here, as it should
      return reply(200, { ...out, result: JSON.stringify(out) }); // result: one field that Sarvam can hand to the AI, whatever the answer
    } catch (err) {
      console.error(err.message);
      const error = 'The diary cannot be reached. Nothing is confirmed.';
      return reply(200, { ok: false, system: true, error, result: error });
    }
  },
};
