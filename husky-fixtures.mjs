import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { arch, platform, release } from 'node:os';

const [sourceUi, deps, objectSource, logs, phase, mode, bash] = process.argv.slice(2);
const output = resolve(logs, 'husky');
mkdirSync(output, { recursive: true });
const scratch = process.env.MESHERY_HUSKY_SCRATCH || resolve(logs, '..', 'work', 'research');
const root = mkdtempSync(join(scratch, 'husky-fixtures-'));
const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(root, 'empty-config') };
for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_CONFIG_COUNT',
  'HUSKY', 'npm_config_script_shell']) {
  delete env[key];
}
writeFileSync(env.GIT_CONFIG_GLOBAL, '');
const windows = mode === 'windows';
const shell = windows ? process.env.ComSpec : bash || '/bin/sh';
if (!windows && bash) env.npm_config_script_shell = bash;
const npm = windows ? 'npm.cmd' : 'npm';
const spawn = (command, args, options) =>
  spawnSync(command, args, { env, encoding: 'utf8', maxBuffer: 1024 * 1024, ...options });

function git(cwd, args) {
  const result = spawn('git', args, { cwd });
  assert.equal(result.status, 0, result.stderr || args.join(' '));
  return result.stdout.trim();
}

function copyUi(checkout, withDeps = true) {
  const ui = join(checkout, 'ui');
  mkdirSync(join(ui, '.husky'), { recursive: true });
  copyFileSync(join(sourceUi, 'package.json'), join(ui, 'package.json'));
  for (const name of ['pre-commit', 'commit-msg', 'install.mjs']) {
    const from = join(sourceUi, '.husky', name);
    if (existsSync(from)) copyFileSync(from, join(ui, '.husky', name));
  }
  if (withDeps) symlinkSync(resolve(deps), join(ui, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  return ui;
}

function init(name) {
  const checkout = join(root, name);
  mkdirSync(checkout, { recursive: true });
  git(checkout, ['init', '--quiet']);
  git(checkout, ['config', 'core.hooksPath', 'original-hooks']);
  return checkout;
}

function capture(name, command, result) {
  writeFileSync(join(output, phase + '-' + mode + '-' + name + '.txt'), [
    'Command: ' + command, 'Exit code: ' + result.status,
    '--- stdout ---', result.stdout, '--- stderr ---', result.stderr,
    result.error?.message || '',
  ].join('\n'));
}

const runNpm = (dir, name, extra = {}) => {
  const command = npm + ' run prepare';
  const result = spawn(command, [], { cwd: dir, env: { ...env, ...extra }, shell });
  capture(name, command, result);
  console.log(name + ': ' + result.status);
  return result;
};
const version = spawn(npm + ' --version', [], { cwd: root, shell }).stdout.trim();
const scriptShell = spawn(npm + ' config get script-shell', [], { cwd: root, shell }).stdout.trim();
writeFileSync(join(output, phase + '-' + mode + '-environment.txt'), [
  'Captured ' + new Date().toISOString(),
  'OS ' + platform() + ' ' + release() + ' ' + arch(),
  'Shell ' + shell,
  'Node ' + process.version,
  'npm ' + version,
  'npm script-shell ' + scriptShell,
  git(root, ['--version']),
  'Installed Husky ' + JSON.parse(readFileSync(join(deps, 'husky', 'package.json'), 'utf8')).version,
  'Contribution checkout HEAD ' + git(sourceUi, ['rev-parse', 'HEAD']),
  'Disposable fixtures ' + root,
].join('\n') + '\n');

const cases = [];
const regular = init('regular checkout');
assert.ok(lstatSync(join(regular, '.git')).isDirectory());
cases.push(['regular', regular, copyUi(regular), {}, true, regular]);

const linkedOwner = init('fixture worktree parent');
const objectDir = git(objectSource, ['rev-parse', '--path-format=absolute', '--git-path', 'objects']);
writeFileSync(join(linkedOwner, '.git', 'objects', 'info', 'alternates'), objectDir + '\n');
const sourceHead = git(sourceUi, ['rev-parse', 'HEAD']);
const linked = join(root, 'linked worktree');
git(linkedOwner, ['worktree', 'add', '--quiet', '--detach', '--no-checkout', linked, sourceHead]);
assert.ok(lstatSync(join(linked, '.git')).isFile());
cases.push(['worktree', linked, copyUi(linked), {}, true, linkedOwner]);

const archive = join(root, 'source archive');
cases.push(['source-archive', archive, copyUi(archive, false), {}, false, undefined]);
const unrelated = init('unrelated git parent');
const nested = join(unrelated, 'source archive');
cases.push(['nested-archive', nested, copyUi(nested, false), {}, false, unrelated]);
const disabled = init('Husky opted out');
cases.push(['husky-zero', disabled, copyUi(disabled), { HUSKY: '0' }, false, disabled]);
const production = init('without dev dependencies');
cases.push(['omitted-husky', production, copyUi(production, false), { npm_config_omit: 'dev' }, false, production]);
const locked = init('locked Git config');
writeFileSync(join(locked, '.git', 'config.lock'), '');
cases.push(['locked-config', locked, copyUi(locked), {}, false, locked]);

const stockFailure = phase === 'before' && windows;
const details = [];
for (const [name, checkout, ui, variables, expectedInstall, gitConfigOwner] of cases) {
  const result = runNpm(ui, name, variables);
  assert.equal(result.status, stockFailure ? 1 : 0, name);
  if (stockFailure) assert.match(result.stderr, /'\{' is not recognized/);
  const installed = expectedInstall && !stockFailure;
  const hooksPath = gitConfigOwner ? git(gitConfigOwner, ['config', '--local', '--get', 'core.hooksPath']) : null;
  assert.equal(hooksPath, installed ? 'ui/.husky/_' : gitConfigOwner ? 'original-hooks' : null, name);
  const wrappers = ['pre-commit', 'commit-msg'].map(hook => existsSync(join(ui, '.husky', '_', hook)));
  assert.deepEqual(wrappers, [installed, installed], name);
  for (const hook of ['pre-commit', 'commit-msg']) {
    assert.deepEqual(readFileSync(join(ui, '.husky', hook)), readFileSync(join(sourceUi, '.husky', hook)), name);
  }
  if (name === 'source-archive' || name === 'nested-archive') {
    assert.equal(existsSync(join(checkout, '.git')), false);
    if (!stockFailure) assert.equal(result.stderr.trim(), '', name);
  }
  details.push([name, result.status, hooksPath, wrappers]);
}
if (phase === 'after') {
  const msg = join(regular, 'unsigned-message.txt');
  writeFileSync(msg, 'Synthetic unsigned test message\n');
  const check = spawn('git', ['hook', 'run', 'commit-msg', '--', msg], {
    cwd: regular,
    env: { ...env, GIT_AUTHOR_NAME: 'Hook Fixture', GIT_AUTHOR_EMAIL: 'hook-fixture@example.invalid',
      GIT_COMMITTER_NAME: 'Hook Fixture', GIT_COMMITTER_EMAIL: 'hook-fixture@example.invalid' },
  });
  capture('unsigned-message-check', 'git hook run commit-msg -- unsigned-message.txt', check);
  assert.equal(check.status, 1);
  assert.match(check.stderr, /this commit is not signed off/);
  console.log('commit-msg hook rejected the unsigned fixture message without creating a commit');
}
writeFileSync(join(output, phase + '-' + mode + '-fixture-results.json'), JSON.stringify(details, null, 2) + '\n');
