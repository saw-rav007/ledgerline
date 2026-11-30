import { spawn } from 'node:child_process';
import { once } from 'node:events';

const windows = process.platform === 'win32';

export function start(command, args, options) {
  if (windows && (command === 'npx' || command === 'npm')) {
    // These shell arguments are fixed by the proof runner, never taken from input.
    const quote = (arg) => (/\s/.test(arg) ? `"${arg}"` : arg);
    return spawn([command, ...args].map(quote).join(' '), {
      ...options,
      shell: true,
      windowsHide: true,
    });
  }
  return spawn(command, args, options);
}

export async function run(command, args, { env, capture = false, allowFailure = false } = {}) {
  const child = start(command, args, {
    env,
    stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'],
  });
  let stdout = '';
  child.stdout?.setEncoding('utf8').on('data', (text) => {
    stdout += text;
  });
  const [code, signal] = await once(child, 'close');
  if (signal || (!allowFailure && code !== 0)) {
    throw new Error(`${command} ${args.join(' ')} exited with ${signal ?? `code ${code}`}`);
  }
  return stdout;
}

export async function stopServer(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (windows) {
    await run('taskkill', ['/pid', String(child.pid), '/T', '/F']);
  } else {
    // A detached process group includes Next and the npx wrapper.
    process.kill(-child.pid, 'SIGTERM');
  }
}
