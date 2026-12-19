import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { runtimeConfigFile } from '../src/modules/runtime/config.js';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-cli-agent-'));
process.env.CANVAS_USER_HOME = home;
const { runtimeInstallation, prefix } = await import('../src/modules/runtime/install.js');
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

test('runtime commands select .agent state and support an explicit workspace selection', () => {
    assert.equal(runtimeConfigFile(home), path.join(home, '.workspace/runtime.json'));
    fs.mkdirSync(path.join(home, '.agent'));
    fs.writeFileSync(path.join(home, '.agent/runtime.json'), '{}');
    assert.equal(runtimeConfigFile(home), path.join(home, '.agent/runtime.json'));
    assert.equal(runtimeConfigFile(home, 'workspace'), path.join(home, '.workspace/runtime.json'));
    assert.throws(() => runtimeConfigFile(home, 'invalid'), /kind/);
});

test('source installations select independent agent and private workspace executables', async () => {
    const agent = await runtimeInstallation({ kind: 'agent' });
    const workspace = await runtimeInstallation({ kind: 'workspace' });
    assert.match(agent.script, /runtimes\/agent\/bin\/canvas-agent\.js$/);
    assert.match(workspace.script, /runtimes\/workspaced\/bin\/canvas-workspace\.js$/);
    assert.notEqual(agent.pm2, workspace.pm2);
    assert.equal(agent.env.PM2_HOME, workspace.env.PM2_HOME);
});

test('managed installs use separate dependency trees and honor Git package bin paths', async () => {
    const configurations = [
        // A Git spec that differs from the default: the installed spec must stick without a reinstall.
        ['agent', 'canvas-agentd', 'github:canvas-ui/canvas-agentd#main', 'src/local.js'],
        ['workspace', '@augmentd-labs/canvas-workspaced', 'git+https://github.com/canvas-ui/canvas-common.git#main', 'runtimes/workspaced/bin/canvas-workspace.js'],
    ];
    process.env.CANVAS_RUNTIME_NO_DEV = '1';
    process.env.CANVAS_RUNTIME_NODE = process.execPath;
    try {
        for (const [kind, name, spec, script] of configurations) {
            const installPrefix = path.join(prefix, kind);
            const dir = path.join(installPrefix, 'node_modules', name);
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, bin: { [`canvas-${kind}`]: script } }));
            fs.writeFileSync(path.join(installPrefix, 'package.json'), JSON.stringify({ private: true, dependencies: { [name]: spec } }));
            const installed = await runtimeInstallation({ kind });
            assert.equal(installed.script, path.join(dir, script));
        }
        const agentDeps = JSON.parse(fs.readFileSync(path.join(prefix, 'agent/package.json'))).dependencies;
        assert.deepEqual(agentDeps, { 'canvas-agentd': 'github:canvas-ui/canvas-agentd#main' });
        // An explicit --runtime-package that differs from the installed spec triggers a reinstall through npm.
        // The install runs `npm` from the managed node's directory: a fake one there proves no network is touched.
        fs.mkdirSync(path.join(home, 'fakebin'));
        process.env.CANVAS_RUNTIME_NODE = path.join(home, 'fakebin/node');
        fs.writeFileSync(path.join(home, 'fakebin/npm'), '#!/bin/sh\necho "fake npm" >&2; exit 1\n', { mode: 0o755 });
        fs.symlinkSync(process.execPath, process.env.CANVAS_RUNTIME_NODE);
        await assert.rejects(runtimeInstallation({ kind: 'agent', pkg: '^0.4.0' }), /fake npm[^]*--runtime-package/);
    } finally {
        delete process.env.CANVAS_RUNTIME_NO_DEV;
        delete process.env.CANVAS_RUNTIME_NODE;
    }
});

test('runtime token --rotate rewrites a stopped runtime and asks a running one', async (t) => {
    const { default: runtime } = await import('../src/modules/runtime/index.js');
    const token = runtime.actions.find(action => action.name === 'token');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-cli-rotate-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const file = path.join(root, '.workspace/runtime.json');
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, JSON.stringify({ kind: 'workspace', token: 'canvas-local-old' }));
    const outputs = [];
    const io = { output: value => outputs.push(value) };

    await token.run({ args: { path: root }, flags: { rotate: true }, io });
    const offline = JSON.parse(fs.readFileSync(file, 'utf8')).token;
    assert.match(offline, /^canvas-local-[0-9a-f]{64}$/);
    assert.equal(outputs.pop(), offline);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);

    const http = await import('node:http');
    const server = http.createServer((req, res) => {
        assert.equal(req.headers.authorization, `Bearer ${offline}`);
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ payload: req.url === '/rest/v2/runtime/token' ? { token: 'canvas-local-new' } : {} }));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    fs.writeFileSync(path.join(root, '.workspace/endpoint.json'), JSON.stringify({ url: `http://127.0.0.1:${server.address().port}` }));
    await token.run({ args: { path: root }, flags: { rotate: true }, io });
    assert.equal(outputs.pop(), 'canvas-local-new');
});

test('init uses the selected client certificate for pairing and PM2, keeping the pairing token out of PM2', async t => {
    const { initialize } = await import('../src/modules/init/index.js');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-pair-cli-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const pkg = path.join(prefix, 'workspace/node_modules/@augmentd-labs/canvas-workspaced');
    const pm2 = path.join(prefix, 'workspace/node_modules/pm2/bin/pm2');
    fs.mkdirSync(pkg, { recursive: true });
    fs.writeFileSync(path.join(prefix,'workspace/package.json'),JSON.stringify({ dependencies: { '@augmentd-labs/canvas-workspaced': 'git+https://github.com/canvas-ui/canvas-common.git#main' } }));
    fs.mkdirSync(path.dirname(pm2), { recursive: true });
    fs.mkdirSync(path.join(root, '.workspace'));
    fs.writeFileSync(path.join(root, '.workspace/runtime.json'), JSON.stringify({instanceId:'test'}));
    fs.writeFileSync(path.join(pkg,'package.json'), JSON.stringify({ bin: { 'canvas-workspace': 'launch.cjs' } }));
    const record = `require('node:fs').appendFileSync(${JSON.stringify(path.join(root,'log'))},
      JSON.stringify([process.env.CANVAS_TLS_CERT,process.env.CANVAS_TLS_KEY,process.env.CANVAS_PAIRING_TOKEN])+'\\n')`;
    fs.writeFileSync(path.join(pkg,'launch.cjs'), record);
    fs.writeFileSync(pm2, record);
    const remote = { url: 'https://hub.example', auth: { token: 'test-token' }, tls: { certFile: '/cert.pem', keyFile: '/key.pem' } };
    const options = { args: { path: root }, flags: { remote: 'test', yes: true }, client: { getRemote: () => remote }, io: { success() {} } };
    await assert.rejects(initialize('workspace', { ...options, flags: { ...options.flags, 'server-url': 'https://other.example' } }), /either --remote or --server-url/);
    const env = { ...process.env };
    try {
        process.env.CANVAS_RUNTIME_NO_DEV = '1';
        process.env.CANVAS_RUNTIME_NODE = process.execPath;
        delete process.env.CANVAS_TLS_CERT;
        delete process.env.CANVAS_TLS_KEY;
        await initialize('workspace', options);
    } finally {
        for (const key of ['CANVAS_RUNTIME_NO_DEV','CANVAS_RUNTIME_NODE','CANVAS_TLS_CERT','CANVAS_TLS_KEY']) {
            if (env[key] == null) delete process.env[key]; else process.env[key] = env[key];
        }
    }
    const calls = fs.readFileSync(path.join(root,'log'),'utf8').trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(calls, [['/cert.pem','/key.pem','test-token'], ['/cert.pem','/key.pem',null], [null,null,null]]);
});
