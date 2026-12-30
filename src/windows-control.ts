import { createConnection, type Socket } from 'node:net';
import { timingSafeEqual } from 'node:crypto';
export const MAX_CONTROL_BYTES = 4096;
export function validRequest(value: unknown, secret: string): value is { secret: string; command: 'status' | 'stop' } {
  const r = value as {secret?: unknown; command?: unknown} | null;
  if (!r || typeof r.secret !== 'string' || !['status', 'stop'].includes(String(r.command))) return false;
  const a = Buffer.from(r.secret); const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}
export function readFrame(socket: Socket, receive: (value: unknown) => void): void {
  let buffer = Buffer.alloc(0); let done = false;
  const deadline = setTimeout(() => socket.destroy(), 1200); deadline.unref();
  socket.once('close', () => clearTimeout(deadline));
  socket.on('error', () => {});
  socket.on('data', chunk => {
    if (done) return;
    buffer = Buffer.concat([buffer, chunk]);
    if (buffer.length > MAX_CONTROL_BYTES) { socket.destroy(); return; }
    const end = buffer.indexOf(10);
    if (end < 0) return;
    done = true;
    try { receive(JSON.parse(buffer.subarray(0, end).toString('utf8'))); } catch { socket.destroy(); }
  });
}
export function controlRequest<T>(path: string, secret: string, command: 'status' | 'stop'): Promise<T> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(path);
    let answered = false;
    socket.on('connect', () => socket.write(JSON.stringify({secret, command}) + '\n'));
    readFrame(socket, value => { answered = true; resolve(value as T); socket.destroy(); });
    socket.on('error', reject);
    socket.on('close', () => { if (!answered) reject(new Error('Control unavailable')); });
  });
}
export function portAccepts(host: string, port: number): Promise<boolean> {
  return new Promise(resolve => {
    const socket = createConnection({host: host === '0.0.0.0' ? '127.0.0.1' : host === '::' ? '::1' : host, port});
    const finish = (ok: boolean) => { socket.destroy(); resolve(ok); };
    socket.setTimeout(250, () => finish(false));
    socket.on('connect', () => finish(true)); socket.on('error', () => finish(false));
  });
}
