import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readlinkSync, writeSync } from 'node:fs';

const args = process.argv.slice(2);
if (args[0] === '--container') {
  args.shift();
  const hostNet = args.shift();
  const status = readFileSync('/proc/self/status', 'utf8');
  const mounts = readFileSync('/proc/self/mounts', 'utf8');
  // Run before any project code. PID 1 exiting tears down every container descendant.
  if (process.pid !== 1 || readlinkSync('/proc/self/ns/net') === hostNet ||
      !/^NoNewPrivs:\s+1$/m.test(status) || !/^CapBnd:\s+0+$/m.test(status) ||
      !/^CapEff:\s+0+$/m.test(status) || !/^Seccomp:\s+2$/m.test(status) ||
      !/^\S+ \/ \S+ ro,/m.test(mounts) || !/^\S+ \/tmp tmpfs rw,/m.test(mounts)) process.exit(125);
  mkdirSync(process.env.HOME, { mode: 0o700 });
  cpSync('/input', '/tmp/work', { recursive: true });
  process.chdir('/tmp/work');
  if (args[0] === 'npm-ci' || args[0] === 'npm-install') {
    const operation = args.shift() === 'npm-ci' ? 'ci' : 'install';
    // The requested check alone receives any private stdin and evidence fd.
    const prep = spawnSync('/usr/bin/node', ['/npm/bin/npm-cli.js', '--offline', '--ignore-scripts',
      '--no-audit', '--no-fund', operation], { stdio: 'ignore' });
    if (prep.status !== 0) {
      writeSync(2, 'pit-stop preparation failed\n');
      process.exit(125);
    }
  }
  writeSync(2, 'pit-stop ready\n');
}
const observe = args[0] === '--observe';
if (observe) args.shift();
const exe = args.shift();
const stdio = observe ? ['inherit', 'inherit', 'inherit', 3] : 'inherit';
const child = spawn(exe, args, { shell: false, windowsHide: true, stdio });
child.on('error', () => { process.exitCode = 125; });
child.on('exit', code => { process.exitCode = code ?? 125; });
