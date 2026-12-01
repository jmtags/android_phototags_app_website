const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, writeFileSync, mkdtempSync, mkdirSync, existsSync, rmSync } = require('node:fs');
const { join, dirname, basename, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { spawnSync } = require('node:child_process');

const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/bash';
test('Mac launcher preserves spaced paths, shares printer profile and enables silent mode only when selected', { skip: !existsSync(bash) }, () => {
  const directory = mkdtempSync(join(tmpdir(), 'phototags-mac-launcher-'));
  const source = readFileSync('public/downloads/PhotoTags-Silent-Print.command', 'utf8');
  const script = join(directory, 'launcher.command');
  const capture = join(directory, 'arguments.txt');
  const stub = join(directory, 'capture-open.sh');
  const home = join(directory, 'Home With Spaces').replace(/\\/g, '/');
  try {
    assert.equal(source.includes('\r'), false, 'Mac download must use LF line endings');
    assert.match(readFileSync('.gitattributes', 'utf8'), /public\/downloads\/\*\.command text eol=lf/);
    assert.equal(spawnSync(bash, ['-n', 'public/downloads/PhotoTags-Silent-Print.command']).status, 0);
    mkdirSync(join(home, 'Applications', 'Google Chrome.app'), { recursive: true });
    writeFileSync(stub, '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$PHOTOTAGS_TEST_CAPTURE"\n');
    // Replace OS boundaries only: no real browser, home directory or printer is used.
    writeFileSync(script, source.replace("phototagsApp='/Applications/Google Chrome.app'", 'phototagsApp="$HOME/SystemApplications/Google Chrome.app"')
      .replaceAll('$HOME', '$PHOTOTAGS_TEST_HOME').replaceAll('/usr/bin/open', 'bash "$PHOTOTAGS_TEST_OPEN"'));
    const run = choice => spawnSync(bash, [script], { input: `${choice}\n`, encoding: 'utf8', timeout: 5000,
      env: { ...process.env, PHOTOTAGS_TEST_HOME: home, PHOTOTAGS_TEST_OPEN: stub.replace(/\\/g, '/'), PHOTOTAGS_TEST_CAPTURE: capture.replace(/\\/g, '/') } });
    assert.equal(run('1').status, 0);
    const setup = readFileSync(capture, 'utf8').trim().split('\n');
    assert.deepEqual(setup.slice(0, 4), ['-n', '-a', `${home}/Applications/Google Chrome.app`, '--args']);
    assert.ok(setup.includes(`--user-data-dir=${home}/Library/Application Support/PhotoTags/PrintBrowser`));
    assert.equal(setup.includes('--kiosk-printing'), false);
    assert.equal(run('2').status, 0);
    const silent = readFileSync(capture, 'utf8').trim().split('\n');
    assert.deepEqual(silent.filter(value => value !== '--kiosk-printing'), setup);
    assert.ok(silent.includes('--kiosk-printing'));
    assert.equal(silent.at(-1), 'https://www.phototags.app/business');
    assert.equal(run('3').status, 0);
    assert.equal(run('invalid').status, 1);
  } finally {
    if (dirname(resolve(directory)) !== resolve(tmpdir()) || !basename(directory).startsWith('phototags-mac-launcher-')) throw new Error('Unexpected test directory');
    rmSync(directory, { recursive: true, force: true });
  }
});
