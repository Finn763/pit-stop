import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync,
  realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { inside } from './storage.mjs';
import { permitted, readEntry } from './workspace.mjs';
import { capture, environment, observerFile, scriptArgs, supervisor } from './runner-process.mjs';

const runc = '/usr/bin/runc';
const ready = Buffer.from('pit-stop ready\n');
const preparationFailed = Buffer.from('pit-stop preparation failed\n');
const architectures = { x64: 'x86_64-linux-gnu', arm64: 'aarch64-linux-gnu' };

// The project is never a host mount. Import only ordinary, permitted snapshot files.
function stage(cwd, dest, deadline) {
  let bytes = 0, entries = 0;
  function visit(path) {
    mkdirSync(join(dest, path), { mode: 0o700 });
    if (!cwd) return;
    for (const child of readdirSync(join(cwd, path), { withFileTypes: true })) {
      if (++entries > 30_000 || performance.now() >= deadline) throw new Error('Staging limit');
      const name = join(path, child.name);
      if (!permitted(name)) continue;
      if (child.isDirectory()) visit(name);
      else {
        if (!child.isFile()) throw new Error('Unsupported project entry');
        const file = readEntry(cwd, name);
        bytes += file.data.length;
        if (bytes > 128 * 1024 * 1024) throw new Error('Input limit');
        writeFileSync(join(dest, name), file.data, { mode: file.mode, flag: 'wx' });
      }
    }
  }
  visit('');
}

const seccomp = {
  defaultAction: 'SCMP_ACT_ALLOW',
  syscalls: [
    { action: 'SCMP_ACT_ERRNO', errnoRet: 1, names: [
      'socket', 'connect', 'bind', 'listen', 'accept', 'accept4', 'io_uring_setup',
      'mount', 'umount2', 'pivot_root', 'chroot', 'unshare', 'setns', 'open_by_handle_at',
      'ptrace', 'process_vm_readv', 'process_vm_writev', 'bpf', 'perf_event_open',
      'keyctl', 'add_key', 'request_key', 'userfaultfd', 'reboot', 'kexec_load',
    ] },
    // Let libc fall back to clone, then disallow creation of nested user namespaces.
    { action: 'SCMP_ACT_ERRNO', errnoRet: 38, names: ['clone3'] },
    { action: 'SCMP_ACT_ERRNO', errnoRet: 1, names: ['clone'],
      args: [{ index: 0, op: 'SCMP_CMP_MASKED_EQ', value: 0x10000000, valueTwo: 0x10000000 }] },
  ],
};

function spec(roots, [tool, ...args], timeoutMs, { prepare, observe }) {
  const mounts = [
    { destination: '/proc', type: 'proc', source: 'proc', options: ['ro', 'nosuid', 'nodev', 'noexec'] },
    { destination: '/dev', type: 'tmpfs', source: 'tmpfs', options: ['nosuid', 'noexec', 'size=2m', 'mode=755'] },
    { destination: '/tmp', type: 'tmpfs', source: 'tmpfs',
      options: ['nosuid', 'nodev', 'size=256m', 'nr_inodes=50000', 'mode=1777'] },
  ];
  function bind(host, destination) {
    const source = realpathSync(host);
    if (roots.some(root => inside(root, source) || inside(source, root))) throw new Error('Project runtime');
    mounts.push({ source, destination, type: 'bind', options: ['bind', 'ro', 'nosuid', 'nodev'] });
  }
  const lib = '/lib/' + architectures[process.arch];
  bind(lib, lib);
  if (process.arch === 'x64') bind('/lib64', '/lib64');
  bind(process.execPath, '/usr/bin/node');
  let exe = '/usr/bin/node';
  if (tool === 'python' || tool === 'python3') {
    const python = realpathSync('/usr/bin/python3');
    const stdlib = '/usr/lib/' + basename(python);
    bind(python, '/usr/bin/python3');
    bind(stdlib, stdlib);
    exe = '/usr/bin/python3';
  } else if (tool !== 'node' && tool !== 'npm') {
    throw new Error('Unsupported container tool');
  }
  if (tool === 'npm' || prepare) {
    bind(join(dirname(process.execPath), '../lib/node_modules/npm'), '/npm');
    bind('/bin/dash', '/bin/sh');
    bind('/usr/bin/env', '/usr/bin/env');
    if (tool === 'npm') args.unshift('/npm/bin/npm-cli.js');
  }
  const ns = ['pid', 'user', 'mount', 'network', 'ipc', 'uts', 'cgroup'];
  const limits = {
    CPU: Math.ceil(timeoutMs / 1000) + 1, CORE: 0, NOFILE: 256, NPROC: 128,
    FSIZE: 64 * 1024 ** 2, AS: 2 * 1024 ** 3, DATA: 768 * 1024 ** 2,
  };
  return {
    ociVersion: '1.0.2', root: { path: 'rootfs', readonly: true }, mounts,
    process: {
      user: { uid: 0, gid: 0 }, noNewPrivileges: true, cwd: '/',
      capabilities: { bounding: [], effective: [], inheritable: [], permitted: [], ambient: [] },
      rlimits: Object.entries(limits).map(([key, value]) =>
        ({ type: 'RLIMIT_' + key, hard: value, soft: value })),
      env: Object.entries(environment('/tmp/home', '/usr/bin')).map(([key, value]) => key + '=' + value),
      args: ['/usr/bin/node', '/runner.mjs', '--container', readlinkSync('/proc/self/ns/net'),
        ...(prepare ? [prepare] : []), ...(observe ? ['--observe'] : []), exe, ...args],
    },
    linux: {
      namespaces: ns.map(type => ({ type })), seccomp,
      uidMappings: [{ containerID: 0, hostID: process.getuid(), size: 1 }],
      gidMappings: [{ containerID: 0, hostID: process.getgid(), size: 1 }],
      maskedPaths: ['/proc/kcore', '/proc/keys', '/proc/interrupts', '/proc/timer_list', '/proc/sys',
        '/proc/sysrq-trigger', '/proc/acpi', '/proc/scsi', '/proc/asound', '/proc/sched_debug'],
    },
  };
}

export async function sandbox(roots, argv, timeoutMs, input, plan = {}) {
  if (process.platform !== 'linux' || !architectures[process.arch] || !process.getuid() || !process.getgid()) {
    return { blocked: 'Restricted execution requires unprivileged Linux with rootless runc' };
  }
  if (!existsSync(runc) || roots.some(root => inside(root, runc) || inside(root, '/tmp'))) {
    return { blocked: 'No trusted rootless runtime available' };
  }
  const deadline = performance.now() + timeoutMs;
  let dir;
  try {
    const observer = observerFile(argv[0]);
    const command = scriptArgs(argv, plan, '/' + basename(observer));
    const config = spec(roots, command, timeoutMs, plan);
    dir = mkdtempSync('/tmp/pit-stop-');
    const root = join(dir, 'rootfs');
    mkdirSync(root, { mode: 0o700 });
    copyFileSync(supervisor, join(root, 'runner.mjs'));
    if (plan.observe) copyFileSync(observer, join(root, basename(observer)));
    stage(roots[0], join(root, 'input'), deadline);
    writeFileSync(join(dir, 'config.json'), JSON.stringify(config), { mode: 0o600 });
    const options = { cwd: dir, env: environment(dir, '/usr/bin') };
    const prefix = ['--root', join(dir, 'state'), '--rootless', 'true'];
    const remove = () => spawnSync(runc, [...prefix, 'delete', '--force', 'check'],
      { ...options, timeout: 2000, killSignal: 'SIGKILL', stdio: 'ignore' });
    const extra = plan.observe ? ['--preserve-fds', '1'] : [];
    const raw = await capture([runc, ...prefix, 'run', ...extra, 'check'], options,
      Math.max(1, deadline - performance.now()), remove, plan.fixture?.source ?? input, plan.observe);
    if (existsSync(join(dir, 'state', 'check'))) remove();
    if (raw.stderr.subarray(0, ready.length).equals(ready)) {
      raw.stderr = raw.stderr.subarray(ready.length);
      return raw;
    }
    if (plan.prepare && raw.stderr.equals(preparationFailed)) return { ...raw, issue: 'Offline preparation failed' };
    if (raw.issue) return raw;
  } catch {
    if (performance.now() >= deadline) return { issue: 'Time limit exceeded' };
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
  return { blocked: 'Restricted runtime, tool or isolated input unavailable' };
}
