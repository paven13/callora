const $ = (id) => document.getElementById(id);
const post = async (url, body, opts) => (await fetch(url, { method: 'POST', body: JSON.stringify(body ?? {}), ...opts })).json();
const WS = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=';
const ACTIONS = { check_slots: 'check', book_appointment: 'book', take_message: 'message' };
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const clock = (m) => `${(Math.floor(m / 60) + 11) % 12 + 1}:${String(m % 60).padStart(2, '0')}${m < 720 ? ' am' : ' pm'}`;
const isoDay = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

let salon;
let shown = isoDay(0);
let call = null;

// ---------- Diary ----------

function drawDays() {
  $('days').replaceChildren(...Array.from({ length: 8 }, (_, n) => {
    const iso = isoDay(n);
    const b = document.createElement('button');
    const d = new Date(iso + 'T00:00:00');
    b.append(Object.assign(document.createElement('span'), { textContent: n === 0 ? 'Today' : d.toLocaleDateString('en-IN', { weekday: 'short' }) }),
      Object.assign(document.createElement('strong'), { textContent: d.getDate() }));
    b.setAttribute('aria-pressed', iso === shown);
    b.onclick = () => showDay(iso);
    return b;
  }));
}

async function showDay(iso, isNew) {
  shown = iso;
  drawDays();
  const out = await post('/tool', { action: 'day', date: iso }).catch(() => ({ ok: false }));
  if (shown !== iso) return; // the user has moved on to another day
  const open = toMin(salon.open);
  const total = toMin(salon.close) - open;
  const grid = $('grid');
  grid.replaceChildren();
  $('note').textContent = !out.ok ? 'The diary could not be loaded. Pick the day again to retry.' : out.closed ? 'Closed today. The AI will not book on this day.' : '';
  grid.classList.toggle('closed', !!out.closed);
  for (let m = 0; m <= total; m += 60) {
    const line = document.createElement('div');
    line.className = 'hour';
    line.style.top = `${m / total * 100}%`;
    line.textContent = clock(open + m).replace(':00', '');
    grid.append(line);
  }
  if (!out.ok) return;
  for (const ev of out.events.filter((e) => e.callback)) {
    const time = `${String(Math.floor(ev.start / 60)).padStart(2, '0')}:${String(ev.start % 60).padStart(2, '0')}`;
    addTask({ date: iso, time, name: ev.title.replace('Call back: ', '') });
  }
  const lanes = Array(salon.stylists).fill(0);
  for (const ev of out.events.filter((e) => !e.callback).sort((a, b) => a.start - b.start)) {
    let lane = lanes.findIndex((end) => end <= ev.start);
    if (lane < 0) lane = 0;
    lanes[lane] = ev.end;
    const [service, name] = ev.title.split(': ');
    const top = Math.max(ev.start - open, 0);
    const card = document.createElement('div');
    card.className = 'appt' + (isNew?.(ev) ? ' new' : '');
    card.style.cssText = `top:${top / total * 100}%;height:${(Math.min(ev.end - open, total) - top) / total * 100}%;` +
      (ev.allDay ? '--lane:0;--span:' + salon.stylists : `--lane:${lane};--span:1`);
    card.append(Object.assign(document.createElement('strong'), { textContent: name || ev.title }),
      Object.assign(document.createElement('span'), { textContent: ev.allDay ? 'All day' : `${name ? service + ', ' : ''}${clock(ev.start)}` }));
    grid.append(card);
  }
}

// Callbacks read back from the calendar have no phone or reason, only the event does.
function addTask(cb) {
  const key = `${cb.date} ${cb.time} ${cb.name}`;
  if ([...$('tasks').children].some((x) => x.dataset.key === key)) return;
  const li = document.createElement('li');
  const when = new Date(`${cb.date}T${cb.time}:00`).toLocaleString('en-IN', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  li.dataset.key = key;
  li.append(Object.assign(document.createElement('strong'), { textContent: cb.phone ? `${cb.name}, ${cb.phone}` : cb.name }),
    Object.assign(document.createElement('span'), { textContent: `${cb.reason ?? 'Phone and reason are in Google Calendar.'} Call ${when}.` }));
  $('tasks').prepend(li);
  $('noTasks').hidden = true;
}

// ---------- Call ----------

function status(text, state) {
  $('status').textContent = text;
  if (state) document.body.dataset.call = state;
}

function say(role, text) {
  const lines = $('lines');
  let last = lines.lastElementChild;
  if (last?.dataset.role !== role) {
    last = document.createElement('p');
    last.dataset.role = role;
    lines.append(last);
  }
  // The AI speaks again after a diary check without a space in between.
  const gap = /[.?!]$/.test(last.textContent) && /^\p{L}/u.test(text) ? ' ' : '';
  last.textContent += gap + text;
  lines.scrollTop = lines.scrollHeight;
}

const b64 = (int16) => btoa(String.fromCharCode(...new Uint8Array(int16.buffer)));

function play(c, data) {
  const pcm = new Int16Array(Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0)).buffer);
  const buf = c.out.createBuffer(1, pcm.length, 24000);
  buf.getChannelData(0).set(Float32Array.from(pcm, (v) => v / 32768));
  const src = c.out.createBufferSource();
  src.buffer = buf;
  src.connect(c.out.destination);
  c.playUntil = Math.max(c.playUntil, c.out.currentTime + 0.05);
  src.start(c.playUntil);
  c.playUntil += buf.duration;
  c.playing.add(src);
  src.onended = () => c.playing.delete(src);
}

async function runTools(c, calls) {
  const functionResponses = [];
  for (const { id, name, args } of calls) {
    if (name === 'end_call') {
      // The goodbye may still be arriving, so hang up after one quiet second.
      const t = setInterval(() => {
        if (!c.ended && c.out.currentTime < c.playUntil + 1) return;
        clearInterval(t);
        hangUp(c);
      }, 200);
      continue;
    }
    status(name === 'check_slots' ? 'Checking the diary' : 'Writing it down');
    const out = ACTIONS[name]
      ? await post('/tool', { ...args, action: ACTIONS[name], callId: c.id }).catch(() => ({ ok: false, error: 'The diary cannot be reached. Nothing is confirmed.' }))
      : { ok: false, error: 'Unknown tool' };
    if (out.booked) {
      const { date, time, name: who } = out.booked;
      showDay(date, (ev) => ev.start === toMin(time) && ev.title.endsWith(`: ${who}`));
    }
    if (out.callback) addTask(out.callback);
    functionResponses.push({ id, name, response: out });
  }
  if (functionResponses.length && c.ws.readyState === WebSocket.OPEN) {
    c.ws.send(JSON.stringify({ toolResponse: { functionResponses } }));
    status('On the call');
  }
}

async function onMessage(c, event) {
  const msg = JSON.parse(typeof event.data === 'string' ? event.data : await event.data.text());
  if (msg.setupComplete) {
    c.started = Date.now();
    c.timer = setInterval(() => {
      const s = Math.floor((Date.now() - c.started) / 1000);
      $('time').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    }, 500);
    status('On the call', 'live');
    c.ws.send(JSON.stringify({ realtimeInput: { text: 'The call has just connected. Greet the caller.' } }));
    c.ready = true;
  }
  const s = msg.serverContent;
  if (s?.interrupted) {
    c.playing.forEach((src) => src.stop());
    c.playUntil = 0;
  }
  for (const part of s?.modelTurn?.parts ?? []) if (part.inlineData) play(c, part.inlineData.data);
  if (s?.inputTranscription?.text) say('caller', s.inputTranscription.text);
  if (s?.outputTranscription?.text) say('ai', s.outputTranscription.text);
  if (msg.toolCall) runTools(c, msg.toolCall.functionCalls);
}

async function startCall() {
  const c = call = { playing: new Set(), playUntil: 0 };
  $('lines').replaceChildren();
  $('time').textContent = '0:00';
  status('Connecting', 'connecting');
  try {
    c.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      .catch(() => { throw new Error('The microphone is blocked. Allow it in the address bar, then call again.'); });
    c.out = new AudioContext({ sampleRate: 24000 });
    c.in = new AudioContext({ sampleRate: 16000 });
    await c.in.audioWorklet.addModule('/mic.js');
    const s = await post('/session');
    if (!s.ok) throw new Error(s.error);
    if (c.ended) return release(c);
    c.id = s.callId;
    c.ws = new WebSocket(WS + encodeURIComponent(s.token));
    c.ws.onopen = () => c.ws.send(JSON.stringify(s.setup));
    // Handle messages strictly in order: Blob.text() is async and could reorder the audio.
    let queue = Promise.resolve();
    c.ws.onmessage = (e) => { queue = queue.then(() => onMessage(c, e)).catch(console.error); };
    c.ws.onclose = (e) => {
      if (c.ended) return;
      console.error('Voice closed', e.code, e.reason);
      hangUp(c, /quota|exhausted/i.test(e.reason) ? "Today's free calls are used up. They reset in the early afternoon." : 'The call dropped. Call again.');
    };
    const mic = new AudioWorkletNode(c.in, 'mic');
    mic.port.onmessage = ({ data }) => {
      let sum = 0;
      for (const v of data) sum += v * v;
      $('call').style.setProperty('--level', Math.min(1, Math.sqrt(sum / data.length) / 4000));
      if (c.ready && c.ws.readyState === WebSocket.OPEN) {
        c.ws.send(JSON.stringify({ realtimeInput: { audio: { data: b64(data), mimeType: 'audio/pcm;rate=16000' } } }));
      }
    };
    c.in.createMediaStreamSource(c.stream).connect(mic);
  } catch (err) {
    hangUp(c, err.message);
  }
}

function release(c) {
  clearInterval(c.timer);
  c.stream?.getTracks().forEach((t) => t.stop());
  c.in?.close();
  c.out?.close();
}

function hangUp(c, problem) {
  if (!c || c.ended) return;
  c.ended = true;
  c.ws?.close(1000);
  release(c);
  if (call === c) call = null;
  status(problem || 'Call ended', problem ? 'problem' : 'idle');
  if (!c.started) return;
  const lines = [...$('lines').children];
  const body = {
    action: 'log', callId: c.id, seconds: (Date.now() - c.started) / 1000,
    callerSpoke: lines.some((p) => p.dataset.role === 'caller'),
    transcript: lines.map((p) => `${p.dataset.role === 'ai' ? 'AI' : 'Caller'}: ${p.textContent.trim()}`).join('\n').slice(0, 15000),
  };
  post('/tool', body, { keepalive: true }).catch(console.error); // keepalive so closing the tab still logs the call
}

$('call').onclick = () => (call ? hangUp(call) : startCall());
addEventListener('pagehide', () => hangUp(call));

const info = await (await fetch('/info')).json();
salon = info.salon;
document.title = salon.name;
$('name').textContent = salon.name;
$('tamil').textContent = salon.tamilName;
$('sheet').href = info.sheet;
$('services').textContent = salon.services.map((s) => `${s.name} ₹${s.price}`).join(', ');
document.documentElement.style.setProperty('--lanes', salon.stylists);
showDay(shown);
