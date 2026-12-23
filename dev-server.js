import { spawn } from 'node:child_process';

const children = [
  spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '0.0.0.0'], {
    stdio: 'inherit',
  }),
  spawn(process.execPath, ['multiplayer-server.js'], { stdio: 'inherit' }),
];

let stopping = false;
const stopChildren = (exitedChild) => {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child !== exitedChild) child.kill();
  }
};

for (const child of children) {
  child.on('exit', (code) => {
    if (!stopping) {
      process.exitCode = code ?? 1;
      stopChildren(child);
    }
  });
}

process.on('SIGINT', () => stopChildren());
process.on('SIGTERM', () => stopChildren());
