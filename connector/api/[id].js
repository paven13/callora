// Vercel entry point. On Cloudflare, worker.js runs by itself.
import worker from '../worker.js';
export const POST = worker.fetch;
