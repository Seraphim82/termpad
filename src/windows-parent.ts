/** --import also runs in node-pty worker threads. Only the IPC-connected main thread participates. */
import { isMainThread } from 'node:worker_threads';
if (isMainThread && process.channel) {
  process.on('disconnect', () => {
    process.emit('SIGTERM', 'SIGTERM');
    setTimeout(() => process.exit(1), 1000).unref();
  });
  process.channel.unref();
}
