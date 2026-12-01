const assert = require('node:assert/strict');
const {readFile} = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const test = require('node:test');
const {chromium} = require('playwright');

async function serveExplorer(t) {
    const root = path.resolve(__dirname, '..');
    const files = new Map([
        ['/', ['index.html', 'text/html']],
        ['/mandelbrot-explorer.js', ['mandelbrot-explorer.js', 'text/javascript']],
        ['/mandelbrot-worker.js', ['mandelbrot-worker.js', 'text/javascript']]
    ]);
    const server = http.createServer(async (request, response) => {
        const file = files.get(request.url);
        if (!file) return response.writeHead(404).end();
        try {
            const body = await readFile(path.join(root, file[0]));
            response.writeHead(200, {'Content-Type': file[1]});
            response.end(body);
        } catch {
            response.writeHead(500).end();
        }
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    t.after(() => new Promise(resolve => server.close(resolve)));
    return 'http://127.0.0.1:' + server.address().port;
}

for (const mode of ['WebGL', 'CPU']) {
    test(mode + ' renders, switches palettes, exports PNG and handles viewport changes', {timeout: 45_000}, async t => {
        const url = await serveExplorer(t);
        const args = mode === 'CPU'
            ? ['--disable-webgl']
            : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
        const browser = await chromium.launch({args, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
        t.after(() => browser.close());
        const page = await browser.newPage({viewport: {width: 800, height: 520}});
        await page.addInitScript(() => Object.defineProperty(navigator, 'hardwareConcurrency', {value: 4}));
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));

        // Expose the existing instance to the test without adding a production debug API.
        await page.route('**/mandelbrot-explorer.js', async route => {
            const response = await route.fetch();
            const body = (await response.text()).replace('new MandelbrotExplorer();',
                'window.testExplorer = new MandelbrotExplorer();');
            await route.fulfill({response, body});
        });
        await page.goto(url);
        await page.waitForFunction(() => window.testExplorer && !testExplorer.isRendering);
        assert.equal(await page.evaluate(() => testExplorer.useWebGL), mode === 'WebGL');

        const frame = () => page.screenshot({clip: {x: 70, y: 140, width: 470, height: 270}});
        const original = await frame();
        await page.keyboard.press('2');
        await page.waitForFunction(() => testExplorer.colorScheme === 1 && !testExplorer.isRendering);
        assert.ok(!original.equals(await frame()), 'palette changes the visible canvas');
        const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('d')]);
        assert.match(download.suggestedFilename(), /\.png$/);
        const png = await readFile(await download.path());
        assert.equal(png.subarray(1, 4).toString(), 'PNG');
        assert.ok(png.length > 8_000, 'export contains a rendered image');

        if (mode === 'WebGL') {
            await page.evaluate(() => { testExplorer.zoom = 1e15; testExplorer.render(); });
            await page.waitForFunction(() => !testExplorer.cpuCanvas.hidden && !testExplorer.isRendering);
            assert.equal(await page.evaluate(() => testExplorer.ctx.getImageData(400, 260, 1, 1).data[3]), 255);
            await page.keyboard.press('r');
            assert.ok(await page.evaluate(() => testExplorer.cpuCanvas.hidden && testExplorer.shouldUseGPU()));
        } else {
            assert.ok(await page.evaluate(() => {
                testExplorer.zoom = 0.7;
                testExplorer.render();
                testExplorer.zoom = 0.85;
                window.dispatchEvent(new Event('resize'));
                return testExplorer.pendingCPURender;
            }));
            await page.setViewportSize({width: 720, height: 460});
            await page.waitForFunction(() => {
                const explorer = testExplorer;
                return !explorer.isRendering && !explorer.pendingCPURender &&
                    explorer.canvas.width === 720 && explorer.canvas.height === 460 &&
                    explorer.ctx.getImageData(360, 230, 1, 1).data[3] === 255;
            });
            assert.equal(await page.evaluate(() => testExplorer.zoom), 0.85);
        }
        const gesture = await page.evaluate(() => {
            const explorer = testExplorer;
            explorer.reset();
            const rect = explorer.canvas.getBoundingClientRect();
            const point = (x, y) => [
                explorer.centerX + (x - rect.left - rect.width / 2) / (explorer.zoom * rect.height / 2),
                explorer.centerY - (y - rect.top - rect.height / 2) / (explorer.zoom * rect.height / 2)
            ];
            function touch(type, coordinates) {
                const event = new Event(type, {cancelable: true});
                Object.defineProperty(event, 'touches', {
                    value: coordinates.map(([clientX, clientY]) => ({clientX, clientY}))
                });
                explorer.canvas.dispatchEvent(event);
                return event.defaultPrevented;
            }
            const beforeWheel = point(350, 180);
            explorer.canvas.dispatchEvent(new WheelEvent('wheel', {clientX: 350, clientY: 180, deltaY: -10, cancelable: true}));
            const afterWheel = point(350, 180);
            const beforePinch = point(220, 160);
            const zoomBeforePinch = explorer.zoom;
            const stoppedScrolling = touch('touchstart', [[180, 160], [260, 160]]) &&
                touch('touchmove', [[160, 170], [280, 170]]);
            const afterPinch = point(220, 170);
            return {beforeWheel, afterWheel, beforePinch, afterPinch, ratio: explorer.zoom / zoomBeforePinch, stoppedScrolling};
        });
        for (const [before, after] of [[gesture.beforeWheel, gesture.afterWheel], [gesture.beforePinch, gesture.afterPinch]]) {
            assert.ok(before.every((coordinate, axis) => Math.abs(coordinate - after[axis]) < 1e-10));
        }
        assert.equal(gesture.ratio, 1.5);
        assert.equal(gesture.stoppedScrolling, true);
        await page.keyboard.press('a');
        assert.equal(await page.locator('#antialiasing-btn').getAttribute('aria-pressed'), 'true');
        await page.waitForFunction(() => !testExplorer.isRendering && !testExplorer.pendingCPURender);
        assert.deepEqual(errors, []);
    });
}
