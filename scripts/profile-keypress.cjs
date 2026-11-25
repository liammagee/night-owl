'use strict';
const { _electron } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const [target, output, sampling] = process.argv.slice(2);
const installed = target.endsWith('.app');
const text = Array.from({length:1500},(_,i)=>[
    '## Section '+(i+1),'',
    ('A long paragraph with **emphasis**, an [editor link](https://example.org), and inline `code` exercises wrapped writing. ').repeat(4),
    '', '- A compact list item.', '- A second list item.', ''
].join('\n')).join('\n');
async function run() {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nightowl-keypress-'));
    const profile = path.join(tmp, 'profile'), workspace = path.join(tmp,'workspace');
    fs.mkdirSync(profile); fs.mkdirSync(workspace);
    const file = path.join(workspace,'manuscript.md');
    fs.writeFileSync(file,text);
    fs.writeFileSync(path.join(profile,'settings.json'),JSON.stringify({workingDirectory:workspace,workspaceFolders:[]}));
    const {ELECTRON_RUN_AS_NODE, NODE_OPTIONS,...env}=process.env;
    const app=await _electron.launch({
        executablePath:installed?path.join(target,'Contents/MacOS/NightOwl'):require('electron'),
        args:[...(installed?[]:[target]),'--user-data-dir='+profile],
        env:{...env,NODE_ENV:'test',NIGHTOWL_DISABLE_SINGLE_INSTANCE:'1',NIGHTOWL_WORKSPACE_USER_DATA_DIR:profile}
    });
    try {
        const page=await app.firstWindow();
        await page.waitForFunction(()=>window.editor?.getModel?.()?.getVersionId());
        await page.evaluate(async ({file,text})=>window.openFileInEditor(file,text),{file,text});
        await page.waitForFunction(()=>document.querySelector('#preview-content')?.textContent.includes('Section 1500'));
        await page.waitForTimeout(1000);
        await page.evaluate(()=>{
            const e=window.editor;
            e.updateOptions({wordWrap:'on'});
            e.setPosition({lineNumber:4903,column:15});e.revealPositionInCenter(e.getPosition());e.focus();
        });
        await page.waitForTimeout(400);
        await page.evaluate(() => {
            window.profileKeyTimes = [];
            addEventListener('keydown', e => {
                if (e.key === 'x') window.profileKeyTimes.push(e.timeStamp);
            }, true);
        });
        const cdp=await page.context().newCDPSession(page),events=[];
        cdp.on('Tracing.dataCollected',({value})=>{
            for(const e of value) if(e.name==='EventTiming' && e.ph==='b' && ['keydown','keypress','input','beforeinput'].includes(e.args?.data?.type)) events.push(e.args.data);
        });
        const complete=new Promise(r=>cdp.once('Tracing.tracingComplete',r));
        if(sampling) {
            await cdp.send('Profiler.enable');await cdp.send('Profiler.setSamplingInterval',{interval:250});
            await cdp.send('Profiler.start');
        }
        await cdp.send('Tracing.start',{categories:'devtools.timeline,input,benchmark',transferMode:'ReportEvents'});
        for(let i=0;i<50;i++){await page.keyboard.press('x');await page.waitForTimeout(60);}
        await page.waitForTimeout(100);
        if(sampling) fs.writeFileSync(output+'.cpuprofile',JSON.stringify((await cdp.send('Profiler.stop')).profile));
        await cdp.send('Tracing.end');await complete;
        const check=await page.evaluate(()=>({count:window.editor.getModel().getValueLength(), wrap:window.editor.getOption(monaco.editor.EditorOption.wordWrap),gpu:!!window.editor.getDomNode().querySelector('.editorCanvas'),line:window.editor.getModel().getLineContent(4903)}));
        if(check.count!==text.length+50||!check.line.includes('x'.repeat(50))||check.wrap!=='on'||check.gpu)throw Error('Fixture validation failed: '+JSON.stringify({length:check.count,expected:text.length+50,wrap:check.wrap,gpu:check.gpu,inserted:check.line.includes('x'.repeat(50))}));
        const keyTimes = await page.evaluate(() => window.profileKeyTimes);
        if (keyTimes.length !== 50) throw Error('Expected 50 delivered x keydowns, got ' + keyTimes.length);
        const traced = events.filter(e => e.type === 'keydown');
        const keys = keyTimes.map(time => {
            const matches = traced.filter(e => Math.abs(e.timeStamp - time) < 1 && e.duration > 0 && e.commitFinishTime > 0);
            if (!matches.length) throw Error('Missing presented keydown at ' + time + '; trace starts at ' + traced[0]?.timeStamp);
            return matches.reduce((a, b) => a.duration > b.duration ? a : b);
        });
        const rows=keys.slice(5).map((e,i)=>{
            const inputs=events.filter(v=>v.timeStamp>=e.timeStamp-0.001&&v.timeStamp<(keys[i+6]?.timeStamp??Infinity));
            const end=Math.max(...inputs.map(v=>v.processingEnd));
            return {total:e.duration,queue:e.processingStart-e.timeStamp,dispatch:end-e.processingStart,toCommit:e.commitFinishTime-end,afterCommit:e.duration-(e.commitFinishTime-e.timeStamp)};
        });
        fs.writeFileSync(output,JSON.stringify({target,check,rows,events},null,2));
        console.log(output,Object.fromEntries(Object.keys(rows[0]).map(k=>[k,rows.map(r=>r[k]).sort((a,b)=>a-b)[22]])));
    } finally {
        await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});
        fs.rmSync(tmp,{recursive:true,force:true});
    }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
