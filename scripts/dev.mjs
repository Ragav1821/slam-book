import { spawn } from 'node:child_process';
import path from 'node:path';

const server = spawn(process.execPath, ['--watch', 'server.mjs'], {
  stdio: 'inherit',
});

const client = spawn(
  process.execPath,
  [path.join('node_modules', 'vite', 'bin', 'vite.js')],
  {
    stdio: 'inherit',
  }
);

function shutdown() {
  server.kill();
  client.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
