import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { platform, release, arch } from 'node:os';

const [ui, output, phase, mode, bash] = process.argv.slice(2);
const directory = resolve(output, 'playwright');
mkdirSync(directory, { recursive: true });
const env = { ...process.env, NODE_OPTIONS: '--max-old-space-size=768' };
if (mode === 'posix' && bash) {
  env.npm_config_script_shell = bash;
}
const windows = mode === 'windows';
const npm = windows ? 'npm.cmd' : 'npm';
const shell = windows ? process.env.ComSpec : bash || '/bin/sh';
const run = (command) =>
  spawnSync(command, { cwd: ui, env, shell, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
const names = [
  'test:e2e',
  'test:e2e:relationship',
  'test:e2e:ci:local',
  'test:e2e:ci:full',
  'test:e2e:chromium',
];
const commandOf = (name, flags) => npm + ' run ' + name + ' -- ' + flags;
const checks = names.map(name => [name, commandOf(name, '--list --reporter=list')]);
checks.push(['quoted', commandOf('test:e2e:chromium',
  '--list --reporter=list --no-deps --grep "Verify that UI components are displayed"')]);
const basename = (name) => phase + '-' + mode + '-' + name.replaceAll(':', '-') + '.txt';
const outputs = {};
const expected = phase === 'before' && windows ? 1 : 0;
const metadata = [
  'Captured ' + new Date().toISOString(),
  'OS ' + platform() + ' ' + release() + ' ' + arch(),
  'Shell ' + shell,
  'Node ' + process.version,
  'npm ' + run(npm + ' --version').stdout.trim(),
  'npm script-shell ' + run(npm + ' config get script-shell').stdout.trim(),
  'HEAD ' + run('git rev-parse HEAD').stdout.trim(),
  'Physical machine unchanged across modes: ' + platform(),
];
writeFileSync(resolve(directory, phase + '-' + mode + '-environment.txt'), metadata.join('\n') + '\n');
for (const [name, command] of checks) {
  const result = run(command);
  const log = ['Command: ' + command, 'Exit code: ' + result.status,
    '--- stdout ---', result.stdout, '--- stderr ---', result.stderr,
    result.error?.message || ''].join('\n');
  writeFileSync(resolve(directory, basename(name)), log);
  const listed = result.stdout?.split(/\r?\n/).filter(line => /^  \[.+?\]/.test(line)) || [];
  const projects = [...new Set(listed.map(line => line.match(/^  \[(.*?)\]/)[1]))].sort();
  outputs[name] = { status: result.status, listed, projects };
  console.log(name + ': ' + result.status + ', ' + listed.length + ' listed, ' + projects.join(', '));
}
writeFileSync(resolve(directory, phase + '-' + mode + '-discovery.json'), JSON.stringify(outputs, null, 2) + '\n');
for (const [name, result] of Object.entries(outputs)) {
  assert.equal(result.status, expected, name);
  if (expected !== 0) {
    assert.match(readFileSync(resolve(directory, basename(name)), 'utf8'),
      /'ALLURE_LABEL_project' is not recognized/);
  } else {
    assert.ok(result.listed.length > 0, name + ' should list tests');
  }
}
if (expected === 0) {
  const local = ['chromium-local-provider', 'local-setup'];
  const full = [...local, 'chromium-meshery-provider', 'remote-setup'].sort();
  for (const name of ['test:e2e:ci:local', 'test:e2e:chromium', 'test:e2e:relationship']) {
    assert.deepEqual(outputs[name].projects, local, name + ' project selection');
  }
  for (const name of ['test:e2e', 'test:e2e:ci:full']) {
    assert.deepEqual(outputs[name].projects, full, name + ' project selection');
  }
  assert.ok(outputs['test:e2e:relationship'].listed.length < outputs['test:e2e:ci:local'].listed.length);
  assert.deepEqual(outputs.quoted.projects, ['chromium-local-provider']);
  assert.equal(outputs.quoted.listed.length, 1);
  assert.match(outputs.quoted.listed[0], /Verify that UI components are displayed/);
}
