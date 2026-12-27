// Turns microphone audio into 16-bit chunks of 100 ms at 16 kHz.
class Mic extends AudioWorkletProcessor {
  buf = new Int16Array(1600);
  n = 0;
  process([input]) {
    for (const s of input[0] ?? []) {
      this.buf[this.n++] = Math.max(-1, Math.min(1, s)) * 32767;
      if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice()); this.n = 0; }
    }
    return true;
  }
}
registerProcessor('mic', Mic);
