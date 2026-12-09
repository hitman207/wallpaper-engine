import { test } from 'node:test';
import assert from 'node:assert';
import http from 'http';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Use a dedicated test port so the tests never collide with a real running
// Wallpaper Studio instance on 4747.
const TEST_PORT = 4999;

const isPortFree = (port = TEST_PORT) => new Promise((resolve) => {
    const server = http.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => {
        server.close(() => resolve(true));
    });
    server.listen(port);
});

test('require("server.js") does not start the server', async () => {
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

test('startServer() starts the server', async () => {
    const { startServer } = require('../server.js');
    const { server } = await startServer({ port: TEST_PORT, HIDDEN: true });

    const portFree = await isPortFree();
    assert.strictEqual(portFree, false, `Port ${TEST_PORT} should be taken after startServer()`);

    await new Promise((resolve) => server.close(resolve));
});
