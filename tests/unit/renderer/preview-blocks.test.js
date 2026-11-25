require('../../../orchestrator/modules/preview-blocks');

function render(target, html, state, enrich = () => {}) {
    const staging = document.createElement('div');
    staging.innerHTML = html;
    const patch = window.NightOwlPreviewBlocks.prepare(target, staging, state);
    enrich(staging);
    return patch.commit();
}

test('only the changed paragraph reaches typesetting and diagram rendering', () => {
    const target = document.createElement('div');
    const source = '<p>$x$</p><p>draft</p><pre>diagram</pre>';
    const state = render(target, source, null, staging => {
        staging.firstChild.innerHTML = '<span>typeset x</span>';
        staging.lastChild.replaceWith(document.createElement('figure'));
    });
    const equation = target.firstChild;
    const diagram = target.lastChild;
    render(target, source.replace('draft', 'revision'), state, staging => {
        expect(staging.innerHTML).toBe('<p>revision</p>');
    });
    expect(target.firstChild).toBe(equation);
    expect(target.lastChild).toBe(diagram);
    expect(target.children[1].textContent).toBe('revision');
});

test('handles insertion, deletion, and a replaced live view', () => {
    const target = document.createElement('div');
    let state = render(target, '<p>A</p><p>C</p>', null);
    const last = target.lastChild;
    state = render(target, '<p>A</p><p>B</p><p>C</p>', state);
    state = render(target, '<p>C</p>', state);
    expect(target.firstChild).toBe(last);
    const staging = document.createElement('div');
    staging.innerHTML = '<p>C</p><p>D</p>';
    const pending = window.NightOwlPreviewBlocks.prepare(target, staging, state);
    target.replaceChildren();
    expect(pending.canCommit()).toBe(false);
    render(target, '<p>C</p><p>D</p>', state);
    expect(target.textContent).toBe('CD');
});
