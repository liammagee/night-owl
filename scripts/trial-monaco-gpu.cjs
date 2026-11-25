'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { launchIsolatedElectronApp } = require(path.join(process.argv[2], 'tests/e2e/fixtures/electron-app.js'));
const mode = process.argv[3];
const output = process.argv[4];
const text = Array.from({ length: 1500 }, (_, i) => [
    '## Section ' + (i + 1), '',
    ('A long paragraph with **emphasis**, an [editor link](https://example.org), and inline `code` exercises wrapped writing. ').repeat(4),
    '', '- A compact list item.', '- A second list item.', ''
].join('\n')).join('\n');
function summary(samples) {
    const sorted = samples.slice().sort((a, b) => a - b);
    const percentile = p => sorted[Math.ceil(p * sorted.length) - 1];
    return { count: sorted.length, p50: percentile(.50), p95: percentile(.95), max: sorted.at(-1) };
}
async function run() {
    const session = await launchIsolatedElectronApp();
    try {
        const page = await session.app.firstWindow();
        const errors = [];
        const traces = new Map();
        page.on('pageerror', e => { const msg = e.message.split('\n')[0]; errors.push(msg); if (!traces.has(msg)) traces.set(msg, e.stack?.slice(0,2000)); });
        await page.addInitScript(mode => {
            window.nightowlTrialMode = mode === 'on' ? 'on' : 'off';
            window.trialTextDraws = 0;
            if (window.GPURenderPassEncoder) {
                const draw = GPURenderPassEncoder.prototype.draw;
                GPURenderPassEncoder.prototype.draw = function (...args) {
                    if (this.label === 'Monaco render pass' && args[1] > 0) window.trialTextDraws++;
                    return draw.apply(this, args);
                };
            }
        }, mode);
        await page.reload();
        await page.waitForFunction(() => window.editor?.getModel?.()?.getVersionId());
        await page.evaluate(async text => {
            await window.openFileInEditor('/virtual-workspace/gpu-trial.md', text);
        }, text);
        await page.waitForFunction(() => document.querySelector('#preview-content')?.textContent.includes('Section 1500'));
        await page.waitForTimeout(1000);
        await page.evaluate(() => {
            const e = window.editor;
            e.updateOptions({ wordWrap: 'on' });
            e.setPosition({ lineNumber: 4903, column: 15 });
            e.revealPositionInCenter(e.getPosition());
            e.focus();
        });
        await page.waitForTimeout(400);
        const environment = await page.evaluate(async () => {
            const e = window.editor, m = e.getModel(), o = monaco.editor.EditorOption;
            const a = await navigator.gpu?.requestAdapter(), info = a?.info;
            return { lines: m.getLineCount(), chars: m.getValueLength(), language: m.getLanguageId(),
                wrap: e.getOption(o.wordWrap), mode: o.experimentalGpuAcceleration === undefined ? 'unavailable' : e.getOption(o.experimentalGpuAcceleration),
                width: e.getLayoutInfo().contentWidth, height: e.getLayoutInfo().height, dpr: devicePixelRatio,
                adapter: info && {vendor: info.vendor,architecture: info.architecture,description: info.description,isFallbackAdapter:info.isFallbackAdapter},
                canvas: !!e.getDomNode().querySelector('.editorCanvas'), decorations: m.getAllDecorations().length };
        });
        if (environment.chars !== text.length || environment.wrap !== 'on' || (mode === 'on' && !environment.canvas)) throw Error(JSON.stringify(environment));
        if (process.env.NIGHTOWL_TRIAL_THEME) {
            await page.evaluate(() => {
                monaco.editor.setTheme('vs-dark');
                window.syncEditorThemeWithAppTheme();
                window.editor.render(true);
            });
            await page.waitForTimeout(250);
            await page.locator('#editor-container').screenshot({path: output.replace('.json', '.png')});
        }
        if (output.includes('01-') || output.includes('02-') || output.includes('03-')) {
            await page.locator('#editor-container').screenshot({path: output.replace('.json', '.png')});
        }
        await page.evaluate(() => {
            window.keyTimes = []; window.editTimes = [];
            let keyStart = null;
            addEventListener('keydown', e => {
                if (e.key !== 'x') return;
                const start = performance.now(); keyStart = start;
                requestAnimationFrame(() => requestAnimationFrame(() => window.keyTimes.push(performance.now() - start)));
            }, true);
            window.editor.onDidChangeModelContent(() => {
                if (keyStart !== null) { window.editTimes.push(performance.now() - keyStart); keyStart = null; }
            });
        });
        let cdp, traceDone;
        const latencyEvents = [];
        if (process.env.NIGHTOWL_TRIAL_TRACE) {
            cdp = await page.context().newCDPSession(page);
            cdp.on('Tracing.dataCollected', ({value}) => {
                for (const event of value) {
                    if (/EventLatency|InputLatency|LatencyInfo.Flow|EventTiming/.test(event.name)) latencyEvents.push(event);
                }
            });
            traceDone = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve));
            await cdp.send('Tracing.start', {categories: 'input,latencyInfo,benchmark,devtools.timeline',transferMode:'ReportEvents'});
        }
        for (let i = 0; i < 50; i++) {
            await page.keyboard.press('x');
            await page.waitForTimeout(60);
        }
        await page.waitForFunction(() => window.keyTimes.length === 50 && window.editTimes.length === 50);
        const typing = await page.evaluate(() => ({ keys: window.keyTimes.slice(5), edits: window.editTimes.slice(5),
            length: window.editor.getModel().getValueLength(), draws: window.trialTextDraws }));
        if (typing.length !== text.length + 50) throw Error('Typing failed to update the full fixture');
        await page.waitForTimeout(1000);
        const scroll = await page.evaluate(async () => {
            const e = window.editor, root = e.getDomNode();
            const gaps = [], rows = [], idle = [], reasons = new Set();
            let prev, start;
            const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
            for (let i=0;i<21;i++) { const t=await frame(); if(i) idle.push(t-prev); prev=t; }
            e.setScrollTop(16000, monaco.editor.ScrollType.Immediate);
            const before = window.trialTextDraws;
            prev = start = await frame();
            while (prev-start < 4000) {
                const t = await frame(); gaps.push(t-prev);
                e.setScrollTop(16000 + Math.round((t-start)*4), monaco.editor.ScrollType.Immediate);
                if (gaps.length % 12 === 0) {
                    const n = root.querySelectorAll('.margin-view-overlays > div').length;
                    const marks = root.querySelectorAll('.gpu-mark');
                    rows.push([n,marks.length,root.querySelectorAll('.view-lines .view-line').length]);
                    marks.forEach(mark => reasons.add(mark.title));
                }
                prev=t;
            }
            return {gaps, idle, rows, reasons:[...reasons], distance:e.getScrollTop()-16000, draws:window.trialTextDraws-before};
        });
        if (scroll.distance < 15000 || !scroll.rows.length || (mode === 'on' && scroll.draws === 0)) throw Error('Missing scroll or GPU data: '+JSON.stringify({distance:scroll.distance,draws:scroll.draws,rows:scroll.rows.slice(0,3),environment,errors}));
        const result = { mode, environment, errors:[...new Set(errors)], errorCounts:Object.fromEntries([...traces.keys()].map(k=>[k,errors.filter(v=>v===k).length])), traces:Object.fromEntries(traces), typing:summary(typing.keys), edit:summary(typing.edits),
            scroll:summary(scroll.gaps), idle:summary(scroll.idle), slowFrames:scroll.gaps.filter(x=>x>25).length,
            distance:scroll.distance, draws:scroll.draws, rows:scroll.rows, reasons:scroll.reasons, keys:typing.keys, edits:typing.edits, frames:scroll.gaps };
        if (cdp) {
            await page.evaluate(() => {
                window.wheelTrial = { samples: [], start: window.editor.getScrollTop(), active:true };
                function tick(t) {
                    window.wheelTrial.samples.push(t);
                    if (window.wheelTrial.active) requestAnimationFrame(tick);
                }
                requestAnimationFrame(tick);
            });
            const box = await page.locator('#editor-container').boundingBox();
            await cdp.send('Input.synthesizeScrollGesture', {x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2),
                yDistance:-12000,speed:4000,gestureSourceType:'mouse',preventFling:true});
            const wheel = await page.evaluate(() => {
                window.wheelTrial.active = false;
                return { samples:window.wheelTrial.samples, distance:window.editor.getScrollTop()-window.wheelTrial.start };
            });
            if (wheel.distance < 500 || wheel.samples.length < 20) throw Error('Wheel gesture did not scroll: '+wheel.distance);
            result.wheel = {distance:wheel.distance,frame:summary(wheel.samples.slice(1).map((t,i)=>t-wheel.samples[i]))};
            await cdp.send('Tracing.end');
            await traceDone;
            fs.writeFileSync(output.replace('.json','.events.json'),JSON.stringify(latencyEvents));
        }
        fs.writeFileSync(output,JSON.stringify(result,null,2));
        console.log(JSON.stringify({mode,keys:result.typing,scroll:result.scroll,draws:scroll.draws,coverage:scroll.rows[0],errors:result.errors}));
    } finally {
        await session.app.evaluate(({app}) => app.exit(0)).catch(()=>{});
        await session.close();
    }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
