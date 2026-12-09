import { test } from 'node:test';
import assert from 'node:assert';
import http from 'http';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Use dedicated test ports so the tests never collide with a real running
// Wallpaper Studio instance on 4747.
const TEST_PORT = 4999;

// NOTE: node:test runs top-level tests CONCURRENTLY by default. These tests
// share the module-level server singleton (app/server.js exports one http
// server), so they must run sequentially - hence `await test(...)`.

const isPortFree = (port = TEST_PORT) => new Promise((resolve) => {
    const server = http.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => {
        server.close(() => resolve(true));
    });
    server.listen(port);
});

const closeServer = (server) => new Promise((resolve) => server.close(resolve));

await test('require("server.js") does not start the server', async () => {
    // Spawn a child process to require the server
    const child = spawn(process.execPath, ['-e', 'require("./app/server.js")'], {
        cwd: path.join(__dirname, '..', '..'), // Project root
        env: { ...process.env, WPSTUDIO_PORT: String(TEST_PORT) },
    });

    // Give it a moment to potentially start
    await new Promise(resolve => setTimeout(resolve, 1000));

    const portFree = await isPortFree();

    // Clean up
    child.kill();

    assert.strictEqual(portFree, true, `Port ${TEST_PORT} should be free after requiring server.js`);
});

await test('startServer() starts the server', async () => {
    const { startServer } = require('../server.js');
    const { server } = await startServer({ port: TEST_PORT, HIDDEN: true });

    const portFree = await isPortFree();
    assert.strictEqual(portFree, false, `Port ${TEST_PORT} should be taken after startServer()`);

    await closeServer(server);
});

await test('library mode: startServer() rejects with EADDRINUSE when the port is taken', async () => {
    const { startServer } = require('../server.js');
    const PORT2 = 4899;

    // Blocker occupies the port (stands in for another running instance).
    const blocker = http.createServer((req, res) => res.end('blocker-ok'));
    await new Promise((resolve) => blocker.listen(PORT2, resolve));

    // Must reject with EADDRINUSE - not crash the process, not open a window.
    // (No window can open here: the library-mode error path never calls openWindow.)
    await assert.rejects(
        () => startServer({ port: PORT2, HIDDEN: true }),
        (err) => {
            assert.strictEqual(err.code, 'EADDRINUSE');
            return true;
        }
    );

    // Process did not crash: the event loop still works and the blocker
    // (real listener on that port) still answers requests.
    const ping = await fetch(`http://localhost:${PORT2}/ping`);
    assert.strictEqual(await ping.text(), 'blocker-ok');

    await new Promise((resolve) => blocker.close(resolve));
});

await test('saveSettings (POST /api/settings) triggers onSettingsChange with the saved settings', async () => {
    const { startServer } = require('../server.js');
    const PORT3 = 4898;

    let received = null;
    const { server, port } = await startServer({
        port: PORT3,
        HIDDEN: true,
        onSettingsChange: (s) => { received = s; },
    });

    // POST the current settings back unchanged: exercises saveSettings +
    // onSettingsChange without perturbing the user's real settings file.
    const getRes = await fetch(`http://localhost:${port}/api/settings`);
    assert.strictEqual(getRes.status, 200);
    const current = await getRes.json();

    const postRes = await fetch(`http://localhost:${port}/api/settings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(current),
    });
    assert.strictEqual(postRes.status, 200);
    const body = await postRes.json();
    assert.strictEqual(body.ok, true);

    assert.ok(received, 'onSettingsChange should have fired');
    assert.deepStrictEqual(received, body.settings, 'onSettingsChange should receive the saved settings');

    await closeServer(server);
});

await test('POST /api/shutdown in library mode calls onShutdown and the process stays alive', async () => {
    const { startServer } = require('../server.js');
    const PORT4 = 4897;

    let shutdownCalled = false;
    const { server, port } = await startServer({
        port: PORT4,
        HIDDEN: true,
        onShutdown: () => { shutdownCalled = true; },
    });

    const res = await fetch(`http://localhost:${port}/api/shutdown`, { method: 'POST' });
    assert.strictEqual(res.status, 200);

    // The handler defers via setTimeout(300ms).
    await new Promise((resolve) => setTimeout(resolve, 500));

    assert.strictEqual(shutdownCalled, true, 'onShutdown should have been called');

    // Process still alive and server still serving after the library-mode
    // shutdown (the host decides when to actually close/exit).
    const alive = await fetch(`http://localhost:${port}/api/settings`);
    assert.strictEqual(alive.status, 200, 'server should still serve after onShutdown in library mode');

    await closeServer(server);
});
