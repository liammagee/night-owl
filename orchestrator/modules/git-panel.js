/**
 * Git Panel Module
 * Full git source control panel with staging, diffs, branches,
 * commit history, stash, blame, and conflict resolution.
 *
 * @module git-panel
 */

(function () {
  'use strict';

  // --- State ---
  let repoRoot = null;
  let refreshVersion = 0;
  let operationPending = false;
  let panelState = null;
  let currentBranch = '';
  let historyLoaded = false;
  let historyExpanded = false;
  let blameActive = false;
  let blameDecorations = [];
  let blameFile = null;

  // --- Helpers ---
  function debounce(fn, ms) {
    let timer;
    return function (...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), ms);
    };
  }

  function basename(filePath) {
    return filePath.split(/[/\\]/).pop();
  }

  function dirname(filePath) {
    const parts = filePath.split(/[/\\]/);
    parts.pop();
    return parts.join('/');
  }

  function statusChar(status) {
    if (status === 'added') return 'A';
    if (status === 'modified') return 'M';
    if (status === 'deleted') return 'D';
    if (status === 'untracked') return 'U';
    if (status === 'renamed') return 'R';
    if (status === 'conflict') return '!';
    return 'M';
  }

  function notify(msg, type) {
    if (typeof showNotification === 'function') {
      showNotification(msg, type || 'info');
    } else {
      console.log(`[GitPanel] ${type}: ${msg}`);
    }
  }

  function confirmGitAction(options) {
    return window.showAppConfirm({
      title: options.title || 'Confirm Git Action',
      message: options.message || 'Continue?',
      detail: options.detail || '',
      paths: options.paths || (repoRoot ? [repoRoot] : []),
      confirmText: options.confirmText || 'Continue',
      variant: options.variant || 'warning'
    });
  }

  async function getRuntimeWorkingDirectory() {
    if (window.electronAPI?.workspace?.getWorkingDirectory) {
      try {
        const workingDirectory = await window.electronAPI.workspace.getWorkingDirectory();
        if (workingDirectory) return workingDirectory;
      } catch (error) {
        console.warn('[GitPanel] Could not resolve runtime working directory:', error);
      }
    }
    return window.appSettings?.workingDirectory;
  }

  // --- Core: Refresh panel ---
  async function refresh() {
    if (!window.electronAPI?.git) return;
    const version = ++refreshVersion;
    try {
      const workingDir = await getRuntimeWorkingDirectory();
      const repoResult = workingDir ? await window.electronAPI.git.findRepo(workingDir) : { success: false };
      if (version !== refreshVersion) return;
      if (!repoResult.success) {
        repoRoot = null;
        renderNoRepo();
        return;
      }
      const root = repoResult.repoRoot;
      const [state, remotes] = await Promise.all([
        window.electronAPI.git.statusDetailed(root), window.electronAPI.git.listRemotes(root)
      ]);
      if (version !== refreshVersion) return;
      if (!state.success) throw new Error(state.error);
      if (repoRoot !== root) {
        clearPullDetails();
        historyLoaded = false;
        tagsLoaded = false;
        remotesLoaded = false;
        for (const id of ['git-history-list', 'git-tags-list', 'git-remotes-list', 'git-stash-list']) {
          document.getElementById(id)?.replaceChildren();
        }
        const message = document.getElementById('git-commit-message');
        if (message) message.value = '';
      }
      repoRoot = root;
      panelState = state;
      currentBranch = state.branch || 'HEAD';
      const branchEl = document.getElementById('git-branch-name');
      if (branchEl) branchEl.textContent = currentBranch === 'HEAD' ? 'Detached HEAD' : currentBranch;
      const repoEl = document.getElementById('git-repository-name');
      if (repoEl) { repoEl.textContent = basename(root); repoEl.title = root; }
      const destination = document.getElementById('git-destination');
      const remoteList = remotes.success ? remotes.remotes : [];
      if (destination) {
        const remote = remoteList.find(item => state.upstream?.startsWith(item.name + '/')) ||
          (remoteList.length === 1 ? remoteList[0] : null);
        destination.textContent = state.upstream || (remote ? `${remote.name}/${currentBranch} · first push` : 'Choose a remote below');
        destination.title = remote?.push || remote?.fetch || 'Configure a remote in the Remotes section';
      }
      const syncEl = document.getElementById('git-sync-indicator');
      if (syncEl) {
        syncEl.textContent = [state.ahead ? `↑${state.ahead}` : '', state.behind ? `↓${state.behind}` : ''].filter(Boolean).join(' ');
        syncEl.title = 'Compared with the last fetched remote state';
      }
      renderFileList('git-staged-list', state.staged, true);
      renderFileList('git-unstaged-list', state.unstaged, false);
      document.getElementById('git-staged-count').textContent = state.staged.length;
      document.getElementById('git-unstaged-count').textContent = state.unstaged.length;
      const statusMap = {};
      for (const file of [...state.staged, ...state.unstaged]) statusMap[file.file] = file.status;
      window.gitFileStatus = { repoRoot, files: statusMap };
      applyFileTreeGitStatus();
      if (!operationPending) {
        setSyncStatus(state.conflicts ? 'Resolve conflicts before committing.' : state.detached ? 'Switch to a branch to publish.' :
          state.upstreamGone ? 'The upstream branch is missing. Check the remote before pushing.' :
          state.behind ? `${state.behind} incoming commit${state.behind === 1 ? '' : 's'} · pull before pushing.` :
          state.ahead ? `${state.ahead} local commit${state.ahead === 1 ? '' : 's'} ready to push.` :
          state.total ? `${state.staged.length} staged · ${state.unstaged.length} to review` :
          state.upstream ? 'Working tree clean · remote status as last fetched' : 'Working tree clean · no upstream yet');
      }
      updateActions();
      await refreshStashes();
      if (version === refreshVersion && historyExpanded && !historyLoaded) await loadGraphLog();
    } catch (error) {
      if (version !== refreshVersion) return;
      repoRoot = null;
      renderNoRepo();
      setSyncStatus(`Could not read Git status: ${error.message}`, 'error');
    }
  }

  function setSyncStatus(text, kind = '') {
    const element = document.getElementById('git-operation-status');
    if (element) { element.textContent = text; element.dataset.kind = kind; }
  }

  function clearPullDetails() {
    const details = document.getElementById('git-pull-details');
    if (!details) return;
    details.hidden = true;
    details.open = false;
    details.querySelector('.git-pull-body').replaceChildren();
  }

  function showPullDetails(label, content) {
    const details = document.getElementById('git-pull-details');
    details.querySelector('summary').textContent = label;
    details.querySelector('.git-pull-body').replaceChildren(content);
    details.hidden = false;
  }

  async function pullChanges(root) {
    let result;
    try {
      result = await window.electronAPI.git.pull(root);
    } catch (error) {
      result = { success: false, error: error.message };
    }
    if (root !== repoRoot) return result;
    if (!result.success) {
      const diagnostic = String(result.error || '').trim();
      if (diagnostic) showPullDetails('Git details', diagnostic);
      const lines = diagnostic.split(/\r?\n/);
      const reason = lines.find(line => /^fatal:|^error:/i.test(line)) || lines[0];
      return { ...result, error: reason && reason.length < 180 ? reason.replace(/^(fatal|error):\s*/i, '') : 'Pull failed. See Git details.' };
    }
    if (result.commits === 0) return { ...result, summary: 'Already up to date.' };
    historyLoaded = false;
    if (!Array.isArray(result.files)) {
      if (result.output) showPullDetails('Git details', result.output);
      return { ...result, summary: 'Pull complete.' };
    }
    if (result.files.length) {
      const list = document.createElement('ul');
      for (const path of result.files) {
        const item = document.createElement('li');
        item.textContent = path;
        list.appendChild(item);
      }
      showPullDetails('Changed files', list);
    }
    return { ...result, summary: `Pulled ${result.commits} commit${result.commits === 1 ? '' : 's'} · ${result.files.length} file${result.files.length === 1 ? '' : 's'} changed.` };
  }

  function updateActions() {
    const hasMessage = !!document.getElementById('git-commit-message')?.value.trim();
    const amend = !!document.getElementById('git-amend-checkbox')?.checked;
    for (const id of ['git-commit-btn', 'git-publish-btn', 'git-push-btn', 'git-pull-btn', 'git-stage-all-btn', 'git-unstage-all-btn']) {
      const button = document.getElementById(id);
      if (!button) continue;
      button.disabled = operationPending || !repoRoot;
      if (id === 'git-commit-btn' || id === 'git-publish-btn') {
        button.disabled ||= !hasMessage || !!panelState?.conflicts || (!panelState?.staged?.length && !amend);
      }
      if (id === 'git-publish-btn') button.disabled ||= amend || !!panelState?.detached;
      if (id === 'git-push-btn') button.disabled ||= !!panelState?.detached;
    }
    document.getElementById('git-pane')?.setAttribute('aria-busy', String(operationPending));
  }

  async function runOperation(label, action, onSuccess) {
    if (operationPending || !repoRoot) return;
    const root = repoRoot;
    clearPullDetails();
    operationPending = true;
    setSyncStatus(label, 'busy');
    updateActions();
    let outcome;
    try {
      const result = await action(root);
      outcome = result.success ? (onSuccess?.(result) || 'Done.') : result.error || 'Git operation failed.';
      if (!result.success) notify(outcome, result.committed ? 'warning' : 'error');
      await refresh();
      if (root === repoRoot) setSyncStatus(outcome, result.success ? 'success' : 'error');
    } catch (error) {
      if (root === repoRoot) setSyncStatus(error.message, 'error');
      notify(error.message, 'error');
    } finally {
      operationPending = false;
      updateActions();
      window.updateGitStatusIndicator?.();
    }
  }

  function renderNoRepo() {
    clearPullDetails();
    panelState = null;
    currentBranch = '';
    window.gitFileStatus = { repoRoot: null, files: {} };
    applyFileTreeGitStatus();
    for (const id of ['git-staged-list', 'git-unstaged-list', 'git-history-list', 'git-tags-list', 'git-remotes-list', 'git-stash-list']) {
      document.getElementById(id)?.replaceChildren();
    }
    for (const id of ['git-staged-count', 'git-unstaged-count']) {
      const element = document.getElementById(id); if (element) element.textContent = '0';
    }
    for (const [id, text] of [['git-branch-name', 'No repository'], ['git-repository-name', 'Source control'], ['git-destination', 'Open a local Git checkout to get started'], ['git-sync-indicator', '']]) {
      const element = document.getElementById(id); if (element) element.textContent = text;
    }
    setSyncStatus('Open your website checkout, edit and save, then stage changes here.');
    updateActions();
  }

  // --- Render file list ---
  function renderFileList(containerId, files, isStaged) {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.innerHTML = '';
    if (!files.length) {
      const empty = document.createElement('div');
      empty.className = 'git-empty-state';
      empty.textContent = isStaged ? 'Stage files with + to prepare your commit.' : 'No changes to review.';
      container.appendChild(empty);
    }

    for (const file of files) {
      const item = document.createElement('div');
      item.className = 'git-file-item';
      item.title = file.originalFile ? `${file.originalFile} → ${file.file}` : file.file;


      const dir = dirname(file.file);
      const name = basename(file.file);

      item.innerHTML = `
        <span class="git-file-status ${file.status}">${statusChar(file.status)}</span>
        <button type="button" class="git-file-name" title="Show diff">${escapeHtml(name)}</button>
        ${dir ? `<span class="git-file-dir">${escapeHtml(dir)}</span>` : ''}
        <span class="git-file-actions">
          ${isStaged
            ? `<button class="git-act-unstage" title="Unstage">−</button>`
            : `<button class="git-act-discard" title="Discard Changes">✕</button><button class="git-act-stage" title="Stage">+</button>`
          }
        </span>
      `;

      // Click to view diff
      item.addEventListener('click', (e) => {
        if (e.target.closest('.git-file-actions')) return;
        showDiff(file.file, isStaged, file.status, file.originalFile);
      });

      // Action buttons
      const unstageBtn = item.querySelector('.git-act-unstage');
      if (unstageBtn) {
        unstageBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          await runOperation('Unstaging…', root => window.electronAPI.git.unstage({ repoRoot: root, paths: file.originalFile ? [file.file, file.originalFile] : [file.file] }));
        });
      }

      const stageBtn = item.querySelector('.git-act-stage');
      if (stageBtn) {
        stageBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          await runOperation('Staging…', root => window.electronAPI.git.stage({ repoRoot: root, paths: file.originalFile ? [file.file, file.originalFile] : [file.file] }));
        });
      }

      const discardBtn = item.querySelector('.git-act-discard');
      if (discardBtn) {
        discardBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (!(await confirmGitAction({
            title: 'Discard File Changes',
            message: `Discard changes to ${name}?`,
            detail: file.status === 'untracked'
              ? 'This permanently removes the untracked file.'
              : 'This permanently discards local changes for this file.',
            paths: [file.file],
            confirmText: 'Discard',
            variant: 'danger'
          }))) return;
          await window.electronAPI.git.discard({
            repoRoot,
            paths: [file.file],
            untracked: file.status === 'untracked'
          });
          refresh();
        });
      }

      container.appendChild(item);
    }
  }

  // --- Phase 2: Diff viewer ---
  async function showDiff(filePath, cached, status, originalFile) {
    if (!repoRoot) return;
    const root = repoRoot;
    if (!cached && status === 'modified') { showDiffWithHunks(filePath); return; }
    let originalContent = '';
    let modifiedContent = '';
    try {
      if (status !== 'untracked' && status !== 'added') {
        const before = await window.electronAPI.git.fileContent({
          repoRoot: root, ref: cached ? 'HEAD' : ':0', filePath: originalFile || filePath
        });
        if (!before.success) throw new Error(before.error);
        originalContent = before.content;
      }
      if (status !== 'deleted') {
        if (cached) {
          const after = await window.electronAPI.git.fileContent({ repoRoot: root, ref: ':0', filePath });
          if (!after.success) throw new Error(after.error);
          modifiedContent = after.content;
        } else {
          const result = await window.electronAPI.files.readFile(root + '/' + filePath);
          if (result?.success === false) throw new Error(result.error);
          modifiedContent = typeof result === 'string' ? result : result?.content || '';
        }
      }
      if (root === repoRoot) openDiffModal(filePath, originalContent, modifiedContent);
    } catch (error) { notify(`Could not read diff: ${error.message}`, 'error'); }
  }

  // --- Phase 9: Hunk staging in diff viewer ---
  async function showDiffWithHunks(filePath) {
    if (!repoRoot) return;

    const hunksResult = await window.electronAPI.git.diffHunks({
      repoRoot, filePath
    });
    if (!hunksResult.success || hunksResult.hunks.length === 0) {
      notify('No diff hunks found', 'info');
      return;
    }

    closeDiffModal();
    const overlay = document.createElement('div');
    overlay.className = 'git-diff-overlay';
    overlay.id = 'git-diff-overlay';

    const hunksHtml = hunksResult.hunks.map((hunk, i) => {
      const linesHtml = hunk.lines.map(line => {
        let cls = 'diff-ctx';
        if (line.startsWith('+')) cls = 'diff-add';
        else if (line.startsWith('-')) cls = 'diff-del';
        else if (line.startsWith('@@')) cls = 'diff-hdr';
        return `<div class="diff-line ${cls}">${escapeHtml(line)}</div>`;
      }).join('');

      return `
        <div class="git-hunk" data-hunk-index="${i}">
          <div class="git-hunk-header">
            <span class="git-hunk-context">${escapeHtml(hunk.context || `Hunk ${i + 1}`)}</span>
            <button class="btn git-hunk-stage-btn" data-hunk-index="${i}" title="Stage this hunk">Stage Hunk</button>
          </div>
          <div class="git-hunk-diff">${linesHtml}</div>
        </div>
      `;
    }).join('');

    overlay.innerHTML = `
      <div class="git-diff-modal">
        <div class="git-diff-header">
          <span>${escapeHtml(basename(filePath))} <span style="opacity:0.5; font-weight:normal; font-size:11px;">${escapeHtml(dirname(filePath))}</span></span>
          <div style="display:flex;gap:8px;align-items:center;">
            <button id="git-stage-all-hunks" class="btn btn-primary" style="font-size:11px;padding:3px 10px;">Stage All</button>
            <button id="git-diff-close" style="background:none;border:none;font-size:18px;cursor:pointer;color:inherit;">✕</button>
          </div>
        </div>
        <div class="git-diff-body" style="overflow-y:auto;padding:0;">
          ${hunksHtml}
        </div>
      </div>
    `;

    document.body.appendChild(overlay);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeDiffModal(); });
    document.getElementById('git-diff-close').addEventListener('click', closeDiffModal);
    const escHandler = (e) => {
      if (e.key === 'Escape') closeDiffModal();
    };
    document.addEventListener('keydown', escHandler);

    // Stage individual hunks
    overlay.querySelectorAll('.git-hunk-stage-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const idx = parseInt(btn.dataset.hunkIndex);
        const hunk = hunksResult.hunks[idx];
        // Build a minimal patch: file header + single hunk
        const patch = hunksResult.fileHeader + '\n' + hunk.lines.join('\n') + '\n';
        const result = await window.electronAPI.git.stageHunk({ repoRoot, patch });
        if (result.success) {
          btn.textContent = 'Staged';
          btn.disabled = true;
          btn.closest('.git-hunk').style.opacity = '0.5';
          notify(`Hunk ${idx + 1} staged`, 'success');
        } else {
          notify('Stage failed: ' + result.error, 'error');
        }
      });
    });

    // Stage all hunks at once (just stage the whole file)
    document.getElementById('git-stage-all-hunks').addEventListener('click', async () => {
      await window.electronAPI.git.stage({ repoRoot, paths: [filePath] });
      closeDiffModal();
      notify('All changes staged', 'success');
      refresh();
    });
  }

  function openDiffModal(filePath, original, modified, leftPath = null, applyMerge = null) {
    // Remove any existing overlay
    closeDiffModal();

    const overlay = document.createElement('div');
    overlay.className = 'git-diff-overlay';
    overlay.id = 'git-diff-overlay';

    overlay.innerHTML = `
      <div class="git-diff-modal">
        <div class="git-diff-header">
          <span>${leftPath ? escapeHtml(leftPath) + ' → ' + escapeHtml(filePath) :
            escapeHtml(basename(filePath)) + ' <small>' + escapeHtml(dirname(filePath)) + '</small>'}</span>
          <div style="display:flex;gap:8px;align-items:center;">
            <label style="font-size:11px;font-weight:normal;display:flex;align-items:center;gap:4px;">
              <input type="checkbox" id="git-diff-inline-toggle"> Inline
            </label>
            <button id="git-diff-close" style="background:none;border:none;font-size:18px;cursor:pointer;color:inherit;">✕</button>
          </div>
        </div>
        ${applyMerge && window.monaco?.editor ? `
          <div class="git-diff-header" aria-label="File merge controls">
            <select aria-label="Difference to merge"></select>
            <button type="button" data-take-left disabled>Take left change →</button>
            <button type="button" data-apply-merge disabled>Apply to ${escapeHtml(basename(filePath))}</button>
            <span role="status"></span>
          </div>` : ''}
        <div class="git-diff-body" id="git-diff-editor-container"></div>
      </div>
    `;

    document.body.appendChild(overlay);

    // Close handlers
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeDiffModal();
    });
    document.getElementById('git-diff-close').addEventListener('click', closeDiffModal);

    const escHandler = (e) => {
      if (e.key === 'Escape') { closeDiffModal(); document.removeEventListener('keydown', escHandler); }
    };
    document.addEventListener('keydown', escHandler);
    overlay._escHandler = escHandler;

    // Create diff editor using Monaco
    const container = document.getElementById('git-diff-editor-container');
    if (window.monaco && window.monaco.editor) {
      const lang = filePath.endsWith('.js') ? 'javascript'
        : filePath.endsWith('.ts') ? 'typescript'
        : filePath.endsWith('.json') ? 'json'
        : filePath.endsWith('.html') ? 'html'
        : filePath.endsWith('.css') ? 'css'
        : filePath.endsWith('.md') ? 'markdown'
        : filePath.endsWith('.py') ? 'python'
        : 'plaintext';

      const originalModel = window.monaco.editor.createModel(original, lang);
      const modifiedModel = window.monaco.editor.createModel(modified, lang);

      const diffEditor = window.monaco.editor.createDiffEditor(container, {
        readOnly: true,
        ...(applyMerge ? { ignoreTrimWhitespace: false } : {}),
        renderSideBySide: true,
        automaticLayout: true,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        theme: typeof window.getMonacoTheme === 'function'
          ? window.getMonacoTheme('markdown')
          : (document.body.classList.contains('dark-mode') ? 'vs-dark' : 'vs')
      });

      diffEditor.setModel({ original: originalModel, modified: modifiedModel });

      if (applyMerge) {
        setupFileMerge(overlay, diffEditor, originalModel, modifiedModel, applyMerge);
      }

      // Inline toggle
      const inlineToggle = document.getElementById('git-diff-inline-toggle');
      if (inlineToggle) {
        inlineToggle.addEventListener('change', () => {
          diffEditor.updateOptions({ renderSideBySide: !inlineToggle.checked });
        });
      }

      // Store for cleanup
      overlay._diffEditor = diffEditor;
      overlay._models = [originalModel, modifiedModel];
    } else {
      // Fallback: show raw text diff
      container.innerHTML = `<pre style="padding:16px;overflow:auto;height:100%;margin:0;font-size:12px;">${escapeHtml(modified || original || '(empty)')}</pre>`;
    }
  }

  function setupFileMerge(overlay, diff, left, draft, applyMerge) {
    const select = overlay.querySelector('select');
    const take = overlay.querySelector('[data-take-left]');
    const apply = overlay.querySelector('[data-apply-merge]');
    const status = overlay.querySelector('[role="status"]');
    const baseline = draft.getValue();
    let changes = [];
    let applying = false;

    function refresh() {
      const previous = select.selectedIndex;
      changes = diff.getLineChanges() || [];
      select.replaceChildren(...changes.map((change, index) => new Option(
        `Change ${index + 1} · right line ${Math.max(1, change.modifiedStartLineNumber)}`, String(index)
      )));
      if (changes.length) select.selectedIndex = Math.max(0, Math.min(previous, changes.length - 1));
      else select.add(new Option('No differences'));
      select.disabled = take.disabled = applying || !changes.length;
      apply.disabled = applying || draft.getValue() === baseline;
    }
    diff.onDidUpdateDiff(refresh);
    refresh();
    select.addEventListener('change', () => {
      const change = changes[select.selectedIndex];
      if (change) diff.getModifiedEditor().revealLineInCenter(Math.max(1, change.modifiedStartLineNumber));
    });
    take.addEventListener('click', () => {
      const change = changes[select.selectedIndex];
      if (!change || applying) return;
      // Monaco represents an empty side with endLineNumber 0 and the preceding line as its start.
      const { originalStartLineNumber: a, originalEndLineNumber: b,
        modifiedStartLineNumber: c, modifiedEndLineNumber: d } = change;
      const lines = draft.getLinesContent();
      const start = d ? c - 1 : c;
      const incoming = b ? left.getLinesContent().slice(a - 1, b) : [];
      const merged = lines.slice(0, start).concat(incoming, lines.slice(d || start)).join(draft.getEOL());
      take.disabled = select.disabled = true;
      draft.pushEditOperations(null, [{ range: draft.getFullModelRange(), text: merged }], () => null);
      status.textContent = 'Change ready to apply.';
      apply.disabled = merged === baseline;
    });
    apply.addEventListener('click', async () => {
      if (applying || draft.getValue() === baseline) return;
      applying = true;
      select.disabled = take.disabled = apply.disabled = true;
      try {
        await applyMerge(baseline, draft.getValue());
        if (overlay.isConnected) closeDiffModal();
      } catch (error) {
        status.textContent = error.message;
        applying = false;
        refresh();
      }
    });
  }

  function closeDiffModal() {
    const overlay = document.getElementById('git-diff-overlay');
    if (overlay) {
      document.removeEventListener('keydown', overlay._escHandler);
      if (overlay._diffEditor) overlay._diffEditor.dispose();
      if (overlay._models) overlay._models.forEach(m => m.dispose());
      overlay.remove();
    }
  }

  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // --- Phase 3: Branch switching ---
  function showBranchDialog() {
    if (!repoRoot) return;

    const dialog = document.createElement('div');
    dialog.className = 'git-branch-dialog';
    dialog.id = 'git-branch-dialog';

    dialog.innerHTML = `
      <div class="git-branch-picker">
        <input type="text" id="git-branch-search" placeholder="Switch to branch... (type to filter or create)" autofocus>
        <div class="git-branch-list" id="git-branch-list"></div>
      </div>
    `;

    document.body.appendChild(dialog);

    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) closeBranchDialog();
    });

    const escHandler = (e) => {
      if (e.key === 'Escape') { closeBranchDialog(); document.removeEventListener('keydown', escHandler); }
    };
    document.addEventListener('keydown', escHandler);

    loadBranches();
  }

  async function loadBranches(filter) {
    const listEl = document.getElementById('git-branch-list');
    if (!listEl) return;

    const result = await window.electronAPI.git.listBranches(repoRoot);
    if (!result.success) {
      listEl.innerHTML = '<div style="padding:12px;font-size:12px;color:#888;">Failed to load branches</div>';
      return;
    }

    const searchInput = document.getElementById('git-branch-search');
    const filterText = (filter || searchInput?.value || '').toLowerCase();

    // Merge local and remote, deduplicate
    const allBranches = new Set([...result.local]);
    result.remote.forEach(b => allBranches.add(b));

    const filtered = [...allBranches].filter(b => !filterText || b.toLowerCase().includes(filterText));
    listEl.innerHTML = '';

    // "Create new" option if typed something that doesn't match
    if (filterText && !allBranches.has(filterText)) {
      const createItem = document.createElement('div');
      createItem.className = 'git-branch-item';
      createItem.innerHTML = `<span class="branch-icon">+</span> Create branch "${escapeHtml(filterText)}"`;
      createItem.addEventListener('click', async () => {
        await switchBranch(filterText, true);
      });
      listEl.appendChild(createItem);
    }

    for (const branch of filtered) {
      const item = document.createElement('div');
      item.className = 'git-branch-item' + (branch === result.current ? ' current' : '');
      const isRemote = !result.local.includes(branch);
      item.innerHTML = `
        <span class="branch-icon">${branch === result.current ? '●' : (isRemote ? '☁' : '⎇')}</span>
        ${escapeHtml(branch)}
      `;
      if (branch !== result.current) {
        item.addEventListener('click', () => switchBranch(branch, false));
      }
      listEl.appendChild(item);
    }

    // Wire up search filtering
    if (searchInput && !searchInput._wired) {
      searchInput._wired = true;
      searchInput.addEventListener('input', () => loadBranches());
      searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          const firstItem = listEl.querySelector('.git-branch-item:not(.current)');
          if (firstItem) firstItem.click();
        }
      });
    }
  }

  async function switchBranch(branch, create) {
    closeBranchDialog();

    // Check for dirty tree
    const statusResult = await window.electronAPI.git.statusDetailed(repoRoot);
    if (statusResult.success && (statusResult.staged.length > 0 || statusResult.unstaged.length > 0)) {
      const choice = await confirmGitAction({
        title: 'Stash Before Switching',
        message: 'You have uncommitted changes. Stash them before switching branches?',
        detail: 'Choosing Cancel switches branches without creating an automatic stash.',
        confirmText: 'Stash Changes',
        variant: 'warning'
      });
      if (choice) {
        const stashResult = await window.electronAPI.git.stashSave({
          repoRoot, message: `Auto-stash before switching to ${branch}`
        });
        if (!stashResult.success) {
          notify('Failed to stash changes: ' + stashResult.error, 'error');
          return;
        }
        notify('Changes stashed', 'info');
      }
    }

    const result = await window.electronAPI.git.switchBranch({ repoRoot, branch, create });
    if (result.success) {
      notify(`Switched to ${branch}`, 'success');
      refresh();
    } else {
      notify('Failed to switch: ' + result.error, 'error');
    }
  }

  function closeBranchDialog() {
    const dialog = document.getElementById('git-branch-dialog');
    if (dialog) dialog.remove();
  }

  // --- Phase 4: Commit history ---
  async function loadHistory() {
    const listEl = document.getElementById('git-history-list');
    if (!listEl || !repoRoot) return;

    listEl.innerHTML = '<div style="padding:8px 12px;font-size:11px;color:#888;">Loading...</div>';

    const result = await window.electronAPI.git.log({ repoRoot, limit: 50 });
    if (!result.success) {
      listEl.innerHTML = '<div style="padding:8px 12px;font-size:11px;color:#888;">Failed to load history</div>';
      return;
    }

    listEl.innerHTML = '';
    for (const commit of result.commits) {
      const item = document.createElement('div');
      item.className = 'git-commit-item';
      item.innerHTML = `
        <div class="git-commit-msg">
          <span class="git-commit-hash">${commit.shortHash}</span>${escapeHtml(commit.message)}
        </div>
        <div class="git-commit-meta">${escapeHtml(commit.author)} · ${escapeHtml(commit.relativeTime)}</div>
      `;
      item.addEventListener('click', () => showCommitDetail(commit.hash));
      listEl.appendChild(item);
    }

    historyLoaded = true;
  }

  async function showCommitDetail(hash) {
    const result = await window.electronAPI.git.show({ repoRoot, hash });
    if (!result.success) {
      notify('Failed to load commit detail', 'error');
      return;
    }
    const commit = result.commit;

    // Show in a diff overlay with file list
    closeDiffModal();
    const overlay = document.createElement('div');
    overlay.className = 'git-diff-overlay';
    overlay.id = 'git-diff-overlay';

    const filesHtml = commit.files.map(f =>
      `<div class="git-file-item" data-file="${escapeHtml(f.file)}" style="cursor:pointer;">
        <span class="git-file-name">${escapeHtml(basename(f.file))}</span>
        <span class="git-file-dir">${escapeHtml(f.changes)}</span>
      </div>`
    ).join('');

    overlay.innerHTML = `
      <div class="git-diff-modal" style="width:60vw;">
        <div class="git-diff-header">
          <div>
            <span style="font-family:monospace;color:var(--primary-500,#ef4444);">${commit.hash.substring(0, 8)}</span>
            <span style="margin-left:8px;">${escapeHtml(commit.message)}</span>
          </div>
          <button id="git-diff-close" style="background:none;border:none;font-size:18px;cursor:pointer;color:inherit;">✕</button>
        </div>
        <div style="padding:8px 16px;font-size:11px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--neutral-200,#eee);">
          <span style="opacity:0.6;">
            ${escapeHtml(commit.author)} · ${escapeHtml(commit.relativeTime)}
            ${commit.body ? '<br>' + escapeHtml(commit.body) : ''}
          </span>
          <button id="git-cherry-pick-btn" class="btn" style="font-size:11px;padding:3px 10px;flex-shrink:0;" title="Cherry-pick this commit onto current branch">Cherry-pick</button>
        </div>
        <div style="flex:1;overflow-y:auto;">
          ${filesHtml}
        </div>
      </div>
    `;

    document.body.appendChild(overlay);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeDiffModal(); });
    document.getElementById('git-diff-close').addEventListener('click', closeDiffModal);

    const escHandler = (e) => {
      if (e.key === 'Escape') { closeDiffModal(); document.removeEventListener('keydown', escHandler); }
    };
    document.addEventListener('keydown', escHandler);

    // Cherry-pick button
    document.getElementById('git-cherry-pick-btn').addEventListener('click', async () => {
      if (!(await confirmGitAction({
        title: 'Cherry-pick Commit',
        message: `Cherry-pick commit ${hash.substring(0, 8)} onto ${currentBranch}?`,
        detail: 'This applies the selected commit to the current branch.',
        confirmText: 'Cherry-pick',
        variant: 'warning'
      }))) return;
      const cpResult = await window.electronAPI.git.cherryPick({ repoRoot, hash });
      if (cpResult.success) {
        closeDiffModal();
        notify(`Cherry-picked ${hash.substring(0, 8)}`, 'success');
        refresh();
      } else {
        notify('Cherry-pick failed: ' + cpResult.error, 'error');
      }
    });

    // Wire up file clicks to show commit diff
    overlay.querySelectorAll('.git-file-item[data-file]').forEach(el => {
      el.addEventListener('click', async () => {
        const filePath = el.dataset.file;
        const diffResult = await window.electronAPI.git.diffCommit({ repoRoot, hash, filePath });
        if (diffResult.success) {
          // Parse diff to get before/after — fallback: just show raw diff
          closeDiffModal();
          // Show content at parent and at commit
          const parentContent = await window.electronAPI.git.fileContent({
            repoRoot, ref: hash + '^', filePath
          });
          const commitContent = await window.electronAPI.git.fileContent({
            repoRoot, ref: hash, filePath
          });
          openDiffModal(filePath,
            parentContent.success ? parentContent.content : '',
            commitContent.success ? commitContent.content : ''
          );
        }
      });
    });
  }

  // --- Phase 5: Stash ---
  async function refreshStashes() {
    if (!repoRoot) return;
    const section = document.getElementById('git-stash-section');
    const listEl = document.getElementById('git-stash-list');
    const countEl = document.getElementById('git-stash-count');
    if (!section || !listEl) return;

    const root = repoRoot;
    const result = await window.electronAPI.git.stashList(root);
    if (root !== repoRoot) return;
    if (!result.success || result.stashes.length === 0) {
      section.style.display = 'none';
      return;
    }

    section.style.display = '';
    if (countEl) countEl.textContent = result.stashes.length;
    listEl.innerHTML = '';

    for (const stash of result.stashes) {
      const item = document.createElement('div');
      item.className = 'git-stash-item';
      item.innerHTML = `
        <span class="git-stash-msg" title="${escapeHtml(stash.message)}">${escapeHtml(stash.message)}</span>
        <span style="font-size:10px;opacity:0.5;flex-shrink:0;">${escapeHtml(stash.relativeTime)}</span>
        <span class="git-stash-actions">
          <button title="Apply" class="git-stash-apply">↩</button>
          <button title="Pop (apply + delete)" class="git-stash-pop">⬆</button>
          <button title="Drop" class="git-stash-drop">✕</button>
        </span>
      `;

      item.querySelector('.git-stash-apply').addEventListener('click', async () => {
        const r = await window.electronAPI.git.stashApply({ repoRoot, ref: stash.ref, drop: false });
        r.success ? notify('Stash applied', 'success') : notify('Apply failed: ' + r.error, 'error');
        refresh();
      });

      item.querySelector('.git-stash-pop').addEventListener('click', async () => {
        const r = await window.electronAPI.git.stashApply({ repoRoot, ref: stash.ref, drop: true });
        r.success ? notify('Stash popped', 'success') : notify('Pop failed: ' + r.error, 'error');
        refresh();
      });

      item.querySelector('.git-stash-drop').addEventListener('click', async () => {
        if (!(await confirmGitAction({
          title: 'Drop Stash',
          message: 'Drop this stash?',
          detail: 'This permanently removes the stash entry.',
          confirmText: 'Drop Stash',
          variant: 'danger'
        }))) return;
        const r = await window.electronAPI.git.stashDrop({ repoRoot, ref: stash.ref });
        r.success ? notify('Stash dropped', 'success') : notify('Drop failed: ' + r.error, 'error');
        refresh();
      });

      listEl.appendChild(item);
    }
  }

  // --- Phase 6: Blame ---
  async function toggleBlame() {
    if (!window.editor || !repoRoot) return;

    if (blameActive) {
      clearBlame();
      return;
    }

    const filePath = window.currentFilePath;
    if (!filePath) {
      notify('No file open', 'error');
      return;
    }

    // Get relative path from repo root
    let relativePath = filePath;
    if (filePath.startsWith(repoRoot)) {
      relativePath = filePath.substring(repoRoot.length + 1);
    }

    const result = await window.electronAPI.git.blame({ repoRoot, filePath: relativePath });
    if (!result.success) {
      notify('Blame failed: ' + result.error, 'error');
      return;
    }

    blameActive = true;
    blameFile = filePath;

    // Create decorations
    const decorations = result.lines.map(line => {
      const age = line.authorTime ? timeAgo(line.authorTime * 1000) : '';
      return {
        range: new window.monaco.Range(line.line, 1, line.line, 1),
        options: {
          after: {
            content: `  ${line.author.substring(0, 12).padEnd(12)} ${age.padEnd(10)} ${line.summary.substring(0, 40)}`,
            inlineClassName: 'git-blame-decoration'
          },
          isWholeLine: false
        }
      };
    });

    blameDecorations = window.editor.deltaDecorations([], decorations);
  }

  function clearBlame() {
    if (blameDecorations.length > 0 && window.editor) {
      window.editor.deltaDecorations(blameDecorations, []);
    }
    blameDecorations = [];
    blameActive = false;
    blameFile = null;
  }

  function timeAgo(timestamp) {
    const seconds = Math.floor((Date.now() - timestamp) / 1000);
    if (seconds < 60) return 'just now';
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return minutes + 'm ago';
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return hours + 'h ago';
    const days = Math.floor(hours / 24);
    if (days < 30) return days + 'd ago';
    const months = Math.floor(days / 30);
    if (months < 12) return months + 'mo ago';
    return Math.floor(months / 12) + 'y ago';
  }

  // --- Phase 7: Merge conflicts ---
  async function checkConflicts() {
    if (!repoRoot) return;
    const result = await window.electronAPI.git.mergeConflicts(repoRoot);
    if (result.success && result.files.length > 0) {
      showConflictUI(result.files);
    }
  }

  function showConflictUI(files) {
    closeDiffModal();
    const overlay = document.createElement('div');
    overlay.className = 'git-diff-overlay';
    overlay.id = 'git-diff-overlay';

    const fileList = files.map(f =>
      `<div class="git-file-item" data-conflict-file="${escapeHtml(f)}" style="cursor:pointer;">
        <span class="git-file-status deleted">!</span>
        <span class="git-file-name">${escapeHtml(basename(f))}</span>
        <span class="git-file-dir">${escapeHtml(dirname(f))}</span>
      </div>`
    ).join('');

    overlay.innerHTML = `
      <div class="git-diff-modal" style="width:50vw;height:auto;max-height:60vh;">
        <div class="git-diff-header">
          <span>⚠ Merge Conflicts (${files.length} file${files.length > 1 ? 's' : ''})</span>
          <button id="git-diff-close" style="background:none;border:none;font-size:18px;cursor:pointer;color:inherit;">✕</button>
        </div>
        <div style="flex:1;overflow-y:auto;">${fileList}</div>
      </div>
    `;

    document.body.appendChild(overlay);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeDiffModal(); });
    document.getElementById('git-diff-close').addEventListener('click', closeDiffModal);

    // Click to resolve
    overlay.querySelectorAll('[data-conflict-file]').forEach(el => {
      el.addEventListener('click', () => openConflictResolver(el.dataset.conflictFile));
    });
  }

  async function openConflictResolver(filePath) {
    closeDiffModal();

    // Read current file content (with conflict markers)
    let content = '';
    try {
      const result = await window.electronAPI.files.readFile(repoRoot + '/' + filePath);
      content = typeof result === 'string' ? result : (result?.content || '');
    } catch (e) {
      notify('Failed to read file', 'error');
      return;
    }

    // Extract ours and theirs
    const oursLines = [];
    const theirsLines = [];
    let inOurs = false, inTheirs = false;

    for (const line of content.split('\n')) {
      if (line.startsWith('<<<<<<<')) { inOurs = true; continue; }
      if (line.startsWith('=======')) { inOurs = false; inTheirs = true; continue; }
      if (line.startsWith('>>>>>>>')) { inTheirs = false; continue; }
      if (inOurs) oursLines.push(line);
      else if (inTheirs) theirsLines.push(line);
      else { oursLines.push(line); theirsLines.push(line); }
    }

    // Show diff with conflict resolution buttons
    const overlay = document.createElement('div');
    overlay.className = 'git-diff-overlay';
    overlay.id = 'git-diff-overlay';

    overlay.innerHTML = `
      <div class="git-diff-modal">
        <div class="git-diff-header">
          <span>Resolve: ${escapeHtml(basename(filePath))}</span>
          <button id="git-diff-close" style="background:none;border:none;font-size:18px;cursor:pointer;color:inherit;">✕</button>
        </div>
        <div class="git-diff-body" id="git-diff-editor-container"></div>
        <div class="git-conflict-actions">
          <button id="git-accept-ours" class="btn">Accept Ours</button>
          <button id="git-accept-theirs" class="btn">Accept Theirs</button>
          <button id="git-accept-both" class="btn">Accept Both</button>
          <button id="git-mark-resolved" class="btn btn-primary" style="margin-left:auto;">Mark Resolved</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeDiffModal(); });
    document.getElementById('git-diff-close').addEventListener('click', closeDiffModal);

    // Create diff editor
    const container = document.getElementById('git-diff-editor-container');
    if (window.monaco && window.monaco.editor) {
      const originalModel = window.monaco.editor.createModel(oursLines.join('\n'), 'plaintext');
      const modifiedModel = window.monaco.editor.createModel(theirsLines.join('\n'), 'plaintext');

      const diffEditor = window.monaco.editor.createDiffEditor(container, {
        readOnly: true,
        renderSideBySide: true,
        automaticLayout: true,
        minimap: { enabled: false },
        theme: typeof window.getMonacoTheme === 'function'
          ? window.getMonacoTheme('markdown')
          : (document.body.classList.contains('dark-mode') ? 'vs-dark' : 'vs')
      });
      diffEditor.setModel({ original: originalModel, modified: modifiedModel });
      overlay._diffEditor = diffEditor;
      overlay._models = [originalModel, modifiedModel];
    }

    // Conflict action handlers
    const writeAndResolve = async (newContent) => {
      try {
        await window.electronAPI.files.saveFile({
          filePath: repoRoot + '/' + filePath,
          content: newContent
        });
        await window.electronAPI.git.markResolved({ repoRoot, filePath });
        closeDiffModal();
        notify(`Resolved: ${escapeHtml(basename(filePath))}`, 'success');
        refresh();
      } catch (e) {
        notify('Failed to resolve: ' + e.message, 'error');
      }
    };

    document.getElementById('git-accept-ours').addEventListener('click', () => {
      writeAndResolve(oursLines.join('\n'));
    });
    document.getElementById('git-accept-theirs').addEventListener('click', () => {
      writeAndResolve(theirsLines.join('\n'));
    });
    document.getElementById('git-accept-both').addEventListener('click', () => {
      writeAndResolve([...oursLines, ...theirsLines].join('\n'));
    });
    document.getElementById('git-mark-resolved').addEventListener('click', async () => {
      await window.electronAPI.git.markResolved({ repoRoot, filePath });
      closeDiffModal();
      notify(`Marked resolved: ${escapeHtml(basename(filePath))}`, 'success');
      refresh();
    });
  }

  // --- Phase 8: Gutter change indicators ---
  let gutterDecorations = [];
  let gutterFile = null;

  async function updateGutterIndicators() {
    if (!window.editor || !window.monaco || !repoRoot) return;

    const filePath = window.currentFilePath;
    if (!filePath) {
      clearGutterIndicators();
      return;
    }

    // Get relative path from repo root
    let relativePath = filePath;
    if (filePath.startsWith(repoRoot + '/')) {
      relativePath = filePath.substring(repoRoot.length + 1);
    }

    const result = await window.electronAPI.git.diffLines({
      repoRoot, filePath: relativePath
    });

    if (!result.success) return;

    clearGutterIndicators();
    gutterFile = filePath;

    const decorations = [];

    for (const range of result.added) {
      for (let i = 0; i < range.count; i++) {
        decorations.push({
          range: new window.monaco.Range(range.start + i, 1, range.start + i, 1),
          options: { linesDecorationsClassName: 'git-gutter-added' }
        });
      }
    }

    for (const range of result.modified) {
      for (let i = 0; i < range.count; i++) {
        decorations.push({
          range: new window.monaco.Range(range.start + i, 1, range.start + i, 1),
          options: { linesDecorationsClassName: 'git-gutter-modified' }
        });
      }
    }

    for (const del of result.deleted) {
      decorations.push({
        range: new window.monaco.Range(del.line, 1, del.line, 1),
        options: { linesDecorationsClassName: 'git-gutter-deleted' }
      });
    }

    gutterDecorations = window.editor.deltaDecorations([], decorations);
  }

  function clearGutterIndicators() {
    if (gutterDecorations.length > 0 && window.editor) {
      window.editor.deltaDecorations(gutterDecorations, []);
    }
    gutterDecorations = [];
    gutterFile = null;
  }

  // --- File tree git status decorations ---
  const gitStatusColors = {
    modified: '#f59e0b',
    added: '#22c55e',
    deleted: '#ef4444',
    untracked: '#6366f1',
    renamed: '#06b6d4'
  };

  function applyFileTreeGitStatus() {
    const info = window.gitFileStatus;
    // Clear previous decorations
    document.querySelectorAll('.file-tree-item .file-name[data-git-status]').forEach(el => {
      el.style.color = '';
      el.removeAttribute('data-git-status');
    });
    document.querySelectorAll('.file-tree-item .git-status-badge').forEach(el => el.remove());

    if (!info || !info.repoRoot) return;

    // Apply to each file item
    document.querySelectorAll('.file-tree-item[data-path]').forEach(el => {
      const fullPath = el.dataset.path;
      if (!fullPath) return;

      // Get relative path from repo root
      let relPath = fullPath;
      if (fullPath.startsWith(info.repoRoot + '/')) {
        relPath = fullPath.substring(info.repoRoot.length + 1);
      }

      const isFolder = el.classList.contains('folder');

      if (!isFolder) {
        // Direct file match
        const status = info.files[relPath];
        if (status) {
          const nameEl = el.querySelector('.file-name');
          if (nameEl) {
            nameEl.style.color = gitStatusColors[status] || '';
            nameEl.setAttribute('data-git-status', status);
          }
        }
      } else {
        // Folder: check if any child files have status
        let folderHasChanges = false;
        let folderStatus = null;
        for (const [file, status] of Object.entries(info.files)) {
          if (file.startsWith(relPath + '/')) {
            folderHasChanges = true;
            folderStatus = folderStatus || status;
            break;
          }
        }
        if (folderHasChanges) {
          const nameEl = el.querySelector('.file-name');
          if (nameEl) {
            nameEl.style.color = gitStatusColors[folderStatus] || '';
            nameEl.setAttribute('data-git-status', folderStatus);
          }
        }
      }
    });
  }

  // --- Phase 10: Tags ---
  let tagsLoaded = false;
  let tagsExpanded = false;

  async function loadTags() {
    const listEl = document.getElementById('git-tags-list');
    if (!listEl || !repoRoot) return;

    listEl.innerHTML = '<div style="padding:8px 12px;font-size:11px;color:#888;">Loading...</div>';

    const result = await window.electronAPI.git.listTags(repoRoot);
    if (!result.success) {
      listEl.innerHTML = '<div style="padding:8px 12px;font-size:11px;color:#888;">Failed to load tags</div>';
      return;
    }

    listEl.innerHTML = '';
    if (result.tags.length === 0) {
      listEl.innerHTML = '<div style="padding:8px 12px;font-size:11px;color:#888;">No tags</div>';
      tagsLoaded = true;
      return;
    }

    for (const tag of result.tags) {
      const item = document.createElement('div');
      item.className = 'git-tag-item';
      item.title = tag.message || tag.name;
      item.innerHTML = `
        <span class="git-tag-icon">${tag.type === 'annotated' ? '🏷' : '○'}</span>
        <span class="git-tag-name">${escapeHtml(tag.name)}</span>
        <span class="git-tag-meta">${escapeHtml(tag.date)}</span>
        <span class="git-tag-actions">
          <button class="git-tag-delete" title="Delete tag" style="background:transparent;border:none;cursor:pointer;font-size:12px;padding:0 3px;color:var(--neutral-500,#888);">✕</button>
        </span>
      `;

      item.querySelector('.git-tag-delete').addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!(await confirmGitAction({
          title: 'Delete Git Tag',
          message: `Delete tag "${tag.name}"?`,
          detail: 'This removes the local tag.',
          confirmText: 'Delete Tag',
          variant: 'danger'
        }))) return;
        const r = await window.electronAPI.git.deleteTag({ repoRoot, name: tag.name });
        r.success ? notify(`Tag "${tag.name}" deleted`, 'success') : notify('Delete failed: ' + r.error, 'error');
        loadTags();
      });

      listEl.appendChild(item);
    }

    tagsLoaded = true;
  }

  function showCreateTagDialog() {
    closeDiffModal();
    const overlay = document.createElement('div');
    overlay.className = 'git-branch-dialog';
    overlay.id = 'git-tag-dialog';

    overlay.innerHTML = `
      <div class="git-branch-picker" style="width:320px;">
        <div style="padding:12px 14px;font-size:13px;font-weight:600;border-bottom:1px solid var(--neutral-200,#eee);">Create Tag</div>
        <div style="padding:10px 14px;display:flex;flex-direction:column;gap:8px;">
          <input type="text" id="git-tag-name-input" placeholder="Tag name (e.g. v1.0.0)" style="padding:6px 10px;border:1px solid var(--neutral-300,#ccc);border-radius:4px;font-size:13px;outline:none;background:transparent;color:inherit;">
          <textarea id="git-tag-message-input" placeholder="Message (optional, makes it annotated)" rows="2" style="padding:6px 10px;border:1px solid var(--neutral-300,#ccc);border-radius:4px;font-size:12px;font-family:inherit;resize:vertical;outline:none;background:transparent;color:inherit;"></textarea>
          <div style="display:flex;gap:6px;justify-content:flex-end;">
            <button id="git-tag-cancel" class="btn" style="font-size:12px;padding:4px 12px;">Cancel</button>
            <button id="git-tag-create" class="btn btn-primary" style="font-size:12px;padding:4px 12px;">Create</button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    document.getElementById('git-tag-cancel').addEventListener('click', () => overlay.remove());

    const nameInput = document.getElementById('git-tag-name-input');
    nameInput.focus();

    document.getElementById('git-tag-create').addEventListener('click', async () => {
      const name = nameInput.value.trim();
      const message = document.getElementById('git-tag-message-input').value.trim();
      if (!name) { notify('Enter a tag name', 'error'); return; }

      const result = await window.electronAPI.git.createTag({
        repoRoot, name, message, annotated: !!message
      });
      if (result.success) {
        overlay.remove();
        notify(`Tag "${name}" created`, 'success');
        loadTags();
      } else {
        notify('Tag creation failed: ' + result.error, 'error');
      }
    });

    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') document.getElementById('git-tag-create').click();
      if (e.key === 'Escape') overlay.remove();
    });
  }

  // --- Phase 10: Remotes ---
  let remotesLoaded = false;
  let remotesExpanded = false;

  async function loadRemotes() {
    const listEl = document.getElementById('git-remotes-list');
    if (!listEl || !repoRoot) return;

    listEl.innerHTML = '<div style="padding:8px 12px;font-size:11px;color:#888;">Loading...</div>';

    const result = await window.electronAPI.git.listRemotes(repoRoot);
    if (!result.success) {
      listEl.innerHTML = '<div style="padding:8px 12px;font-size:11px;color:#888;">Failed to load remotes</div>';
      return;
    }

    listEl.innerHTML = '';
    if (result.remotes.length === 0) {
      listEl.innerHTML = '<div style="padding:8px 12px;font-size:11px;color:#888;">No remotes</div>';
      remotesLoaded = true;
      return;
    }

    for (const remote of result.remotes) {
      const item = document.createElement('div');
      item.className = 'git-remote-item';
      item.title = remote.fetch || remote.push || '';
      item.innerHTML = `
        <span class="git-remote-name">${escapeHtml(remote.name)}</span>
        <span class="git-remote-url">${escapeHtml(remote.fetch || remote.push || '')}</span>
        <span class="git-remote-actions">
          <button class="git-remote-push-to" title="Push to this remote" style="background:transparent;border:none;cursor:pointer;font-size:12px;padding:0 3px;color:var(--neutral-500,#888);">↑</button>
          <button class="git-remote-remove" title="Remove remote" style="background:transparent;border:none;cursor:pointer;font-size:12px;padding:0 3px;color:var(--neutral-500,#888);">✕</button>
        </span>
      `;

      item.querySelector('.git-remote-push-to').addEventListener('click', async (e) => {
        e.stopPropagation();
        notify(`Pushing to ${remote.name}...`, 'info');
        const r = await window.electronAPI.git.pushToRemote({
          repoRoot, remote: remote.name, branch: currentBranch, setUpstream: true
        });
        r.success ? notify(`Pushed to ${remote.name}`, 'success') : notify('Push failed: ' + r.error, 'error');
        refresh();
      });

      item.querySelector('.git-remote-remove').addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!(await confirmGitAction({
          title: 'Remove Git Remote',
          message: `Remove remote "${remote.name}"?`,
          detail: 'This removes the remote from local git configuration.',
          confirmText: 'Remove Remote',
          variant: 'danger'
        }))) return;
        const r = await window.electronAPI.git.removeRemote({ repoRoot, name: remote.name });
        r.success ? notify(`Remote "${remote.name}" removed`, 'success') : notify('Remove failed: ' + r.error, 'error');
        loadRemotes();
      });

      listEl.appendChild(item);
    }

    remotesLoaded = true;
  }

  function showAddRemoteDialog() {
    closeDiffModal();
    const overlay = document.createElement('div');
    overlay.className = 'git-branch-dialog';
    overlay.id = 'git-remote-dialog';

    overlay.innerHTML = `
      <div class="git-branch-picker" style="width:360px;">
        <div style="padding:12px 14px;font-size:13px;font-weight:600;border-bottom:1px solid var(--neutral-200,#eee);">Add Remote</div>
        <div style="padding:10px 14px;display:flex;flex-direction:column;gap:8px;">
          <input type="text" id="git-remote-name-input" placeholder="Remote name (e.g. upstream)" style="padding:6px 10px;border:1px solid var(--neutral-300,#ccc);border-radius:4px;font-size:13px;outline:none;background:transparent;color:inherit;">
          <input type="text" id="git-remote-url-input" placeholder="URL (e.g. https://github.com/...)" style="padding:6px 10px;border:1px solid var(--neutral-300,#ccc);border-radius:4px;font-size:13px;outline:none;background:transparent;color:inherit;">
          <div style="display:flex;gap:6px;justify-content:flex-end;">
            <button id="git-remote-cancel" class="btn" style="font-size:12px;padding:4px 12px;">Cancel</button>
            <button id="git-remote-add" class="btn btn-primary" style="font-size:12px;padding:4px 12px;">Add</button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    document.getElementById('git-remote-cancel').addEventListener('click', () => overlay.remove());

    const nameInput = document.getElementById('git-remote-name-input');
    nameInput.focus();

    document.getElementById('git-remote-add').addEventListener('click', async () => {
      const name = nameInput.value.trim();
      const url = document.getElementById('git-remote-url-input').value.trim();
      if (!name || !url) { notify('Enter name and URL', 'error'); return; }

      const result = await window.electronAPI.git.addRemote({ repoRoot, name, url });
      if (result.success) {
        overlay.remove();
        notify(`Remote "${name}" added`, 'success');
        loadRemotes();
      } else {
        notify('Add failed: ' + result.error, 'error');
      }
    });

    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') overlay.remove();
    });
  }

  // --- Phase 11: Graph log ---

  async function loadGraphLog() {
    const listEl = document.getElementById('git-history-list');
    if (!listEl || !repoRoot) return;

    listEl.innerHTML = '<div style="padding:8px 12px;font-size:11px;color:#888;">Loading graph...</div>';

    const result = await window.electronAPI.git.logGraph({ repoRoot, limit: 60 });
    if (!result.success || result.entries.length === 0) {
      // Fall back to simple log
      loadHistory();
      return;
    }

    listEl.innerHTML = '';

    // Assign colors to graph columns
    const columnColors = ['#ef4444', '#22c55e', '#3b82f6', '#f59e0b', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16'];

    for (const entry of result.entries) {
      const item = document.createElement('div');
      item.className = 'git-commit-item';
      item.style.display = 'flex';
      item.style.alignItems = 'flex-start';
      item.style.gap = '8px';

      // Parse graph chars for this entry to draw mini graph
      const graphStr = entry.graph || '';
      let graphHtml = '';
      if (graphStr) {
        // Simple colored text representation
        let colored = '';
        for (let i = 0; i < graphStr.length; i++) {
          const ch = graphStr[i];
          const colIdx = Math.floor(i / 2) % columnColors.length;
          if (ch === '*') {
            colored += `<span style="color:${columnColors[colIdx]};font-weight:bold;">●</span>`;
          } else if (ch === '|') {
            colored += `<span style="color:${columnColors[colIdx]};">│</span>`;
          } else if (ch === '/' || ch === '\\') {
            colored += `<span style="color:${columnColors[colIdx]};">${ch === '/' ? '╱' : '╲'}</span>`;
          } else if (ch === '_') {
            colored += `<span style="color:${columnColors[colIdx]};">─</span>`;
          } else {
            colored += ' ';
          }
        }
        graphHtml = `<span class="git-graph-col" style="font-family:monospace;font-size:11px;white-space:pre;flex-shrink:0;line-height:1.4;">${colored}</span>`;
      }

      // Refs badges
      let refsHtml = '';
      if (entry.refs) {
        const refs = entry.refs.split(',').map(r => r.trim()).filter(r => r);
        refsHtml = refs.map(ref => {
          let color = '#6366f1';
          if (ref.startsWith('HEAD')) color = '#ef4444';
          else if (ref.startsWith('tag:')) color = '#f59e0b';
          else if (ref.includes('/')) color = '#22c55e';
          return `<span style="background:${color};color:#fff;padding:0 4px;border-radius:2px;font-size:9px;font-weight:600;margin-right:3px;">${escapeHtml(ref)}</span>`;
        }).join('');
      }

      item.innerHTML = `
        ${graphHtml}
        <div style="flex:1;min-width:0;">
          <div class="git-commit-msg">
            <span class="git-commit-hash">${entry.shortHash}</span>${refsHtml}${escapeHtml(entry.message)}
          </div>
          <div class="git-commit-meta">${escapeHtml(entry.author)} · ${escapeHtml(entry.relativeTime)}</div>
        </div>
      `;

      item.addEventListener('click', () => showCommitDetail(entry.hash));
      listEl.appendChild(item);
    }

    historyLoaded = true;
  }

  // --- Initialize ---
  function init() {
    updateActions();
    // Button listeners
    const commitBtn = document.getElementById('git-commit-btn');
    async function commitChanges(push) {
      const msgEl = document.getElementById('git-commit-message');
      const amendCheck = document.getElementById('git-amend-checkbox');
      const message = msgEl?.value.trim();
      const amend = !!amendCheck?.checked;
      if (!message || !repoRoot || operationPending || (push && amend)) return;
      // Staged snapshots must not silently omit unsaved edits from open editors.
      if (window.NightOwlWindowClose?.unsavedNames(window).length || window.hasUnsavedChanges) {
        notify('Save your open edits, then stage them before committing.', 'warning');
        return;
      }
      if (amend && !await confirmGitAction({ title: 'Amend Last Commit', message: 'Replace the last commit?', detail: 'This rewrites the last commit. Avoid amending commits already shared with others.', confirmText: 'Amend' })) return;
      const root = repoRoot;
      await runOperation(push ? 'Committing and pushing…' : 'Committing…', async target => {
        const result = push
          ? await window.electronAPI.git.publish({ repoRoot: target, message, stagedOnly: true })
          : await window.electronAPI.git.commit({ repoRoot: target, message, amend });
        if ((result.success || result.committed) && root === repoRoot) {
          if (msgEl.value.trim() === message) msgEl.value = '';
          if (amendCheck) amendCheck.checked = false;
          historyLoaded = false;
        }
        return result;
      }, result => push ? `Published ${result.commitHash}.` : `Committed ${result.commitHash} locally. Push when ready.`);
    }
    commitBtn?.addEventListener('click', () => commitChanges(false));
    document.getElementById('git-publish-btn')?.addEventListener('click', () => commitChanges(true));
    document.getElementById('git-commit-message')?.addEventListener('input', updateActions);
    document.getElementById('git-amend-checkbox')?.addEventListener('change', updateActions);

    // Amend checkbox: pre-fill last commit message when checked
    const amendCheck = document.getElementById('git-amend-checkbox');
    if (amendCheck) {
      amendCheck.addEventListener('change', async () => {
        const msgEl = document.getElementById('git-commit-message');
        if (!msgEl || !repoRoot) return;
        if (amendCheck.checked && !msgEl.value.trim()) {
          const logResult = await window.electronAPI.git.log({ repoRoot, limit: 1 });
          if (logResult.success && logResult.commits.length > 0) {
            msgEl.value = logResult.commits[0].message;
            msgEl.focus();
          }
        }
      });
    }

    // Ctrl+Enter to commit
    const msgEl = document.getElementById('git-commit-message');
    if (msgEl) {
      msgEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          commitBtn?.click();
        }
      });
    }

    document.getElementById('git-push-btn')?.addEventListener('click', () =>
      runOperation('Pushing local commits…', root => window.electronAPI.git.push(root), () => 'Push complete.'));
    document.getElementById('git-pull-btn')?.addEventListener('click', () => {
      if (window.NightOwlWindowClose?.unsavedNames(window).length || window.hasUnsavedChanges) {
        notify('Save and commit or stash your edits before pulling.', 'warning');
        return;
      }
      return runOperation('Pulling updates…', pullChanges, result => result.summary);
    });

    // Refresh button
    const refreshBtn = document.getElementById('git-refresh-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => refresh());
    }

    // Branch name click → branch switcher
    const branchEl = document.getElementById('git-branch-name');
    if (branchEl) {
      branchEl.addEventListener('click', () => showBranchDialog());
    }

    // Stage all / Unstage all
    const stageAllBtn = document.getElementById('git-stage-all-btn');
    if (stageAllBtn) {
      stageAllBtn.addEventListener('click', async () => {
        if (!repoRoot) return;
        await runOperation('Staging all changes…', root => window.electronAPI.git.stage({ repoRoot: root, paths: ['.'] }), () => 'Changes staged. Add a message, then commit and push.');
      });
    }

    const unstageAllBtn = document.getElementById('git-unstage-all-btn');
    if (unstageAllBtn) {
      unstageAllBtn.addEventListener('click', async () => {
        if (!repoRoot) return;
        await runOperation('Unstaging all changes…', root => window.electronAPI.git.unstage({ repoRoot: root, paths: ['.'] }), () => 'Changes unstaged. Your edits are still on disk.');
      });
    }

    const discardAllBtn = document.getElementById('git-discard-all-btn');
    if (discardAllBtn) {
      discardAllBtn.addEventListener('click', async () => {
        if (!repoRoot || !(await confirmGitAction({
          title: 'Discard All Changes',
          message: 'Discard ALL changes?',
          detail: 'This permanently discards tracked changes and removes untracked files.',
          paths: [repoRoot],
          confirmText: 'Discard All',
          variant: 'danger'
        }))) return;
        // Discard tracked changes
        try {
          await window.electronAPI.git.discard({ repoRoot, paths: ['.'], untracked: false });
        } catch (e) { /* may fail if no tracked changes */ }
        // Clean untracked
        try {
          await window.electronAPI.git.discard({ repoRoot, paths: ['.'], untracked: true });
        } catch (e) { /* may fail if no untracked files */ }
        refresh();
      });
    }

    // Stash save
    const stashSaveBtn = document.getElementById('git-stash-save-btn');
    if (stashSaveBtn) {
      stashSaveBtn.addEventListener('click', async () => {
        if (!repoRoot) return;
        const msg = prompt('Stash message (optional):');
        if (msg === null) return; // cancelled
        const result = await window.electronAPI.git.stashSave({ repoRoot, message: msg || '' });
        result.success ? notify('Changes stashed', 'success') : notify('Stash failed: ' + result.error, 'error');
        refresh();
      });
    }

    // History toggle (lazy load) — now uses graph log
    const historyToggle = document.getElementById('git-history-toggle');
    if (historyToggle) {
      historyToggle.addEventListener('click', () => {
        historyExpanded = !historyExpanded;
        const listEl = document.getElementById('git-history-list');
        const headerSpan = historyToggle.querySelector('span');
        if (listEl) {
          listEl.style.display = historyExpanded ? 'block' : 'none';
          if (headerSpan) headerSpan.textContent = (historyExpanded ? '▼' : '▶') + ' Recent Commits';
        }
        if (historyExpanded && !historyLoaded) {
          loadGraphLog();
        }
      });
    }

    // Tags toggle (lazy load)
    const tagsToggle = document.getElementById('git-tags-toggle');
    if (tagsToggle) {
      tagsToggle.addEventListener('click', (e) => {
        if (e.target.closest('#git-create-tag-btn')) return;
        tagsExpanded = !tagsExpanded;
        const listEl = document.getElementById('git-tags-list');
        const headerSpan = tagsToggle.querySelector('span');
        if (listEl) {
          listEl.style.display = tagsExpanded ? 'block' : 'none';
          if (headerSpan) headerSpan.textContent = (tagsExpanded ? '▼' : '▶') + ' Tags';
        }
        if (tagsExpanded && !tagsLoaded) {
          loadTags();
        }
      });
    }

    const createTagBtn = document.getElementById('git-create-tag-btn');
    if (createTagBtn) {
      createTagBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        showCreateTagDialog();
      });
    }

    // Push tags action
    if (typeof window.registerCommand === 'function') {
      window.registerCommand(
        'git.pushTags',
        'Git: Push Tags',
        async () => {
          if (!repoRoot) return;
          const r = await window.electronAPI.git.pushTags(repoRoot);
          r.success ? notify('Tags pushed', 'success') : notify('Push tags failed: ' + r.error, 'error');
        }
      );
    }

    // Remotes toggle (lazy load)
    const remotesToggle = document.getElementById('git-remotes-toggle');
    if (remotesToggle) {
      remotesToggle.addEventListener('click', (e) => {
        if (e.target.closest('#git-add-remote-btn')) return;
        remotesExpanded = !remotesExpanded;
        const listEl = document.getElementById('git-remotes-list');
        const headerSpan = remotesToggle.querySelector('span');
        if (listEl) {
          listEl.style.display = remotesExpanded ? 'block' : 'none';
          if (headerSpan) headerSpan.textContent = (remotesExpanded ? '▼' : '▶') + ' Remotes';
        }
        if (remotesExpanded && !remotesLoaded) {
          loadRemotes();
        }
      });
    }

    const addRemoteBtn = document.getElementById('git-add-remote-btn');
    if (addRemoteBtn) {
      addRemoteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        showAddRemoteDialog();
      });
    }

    if (typeof window.registerCommand === 'function') {
      window.registerCommand('git.toggleBlame', 'Git: Toggle Blame', () => toggleBlame());
      window.registerCommand(
        'git.toggleGutterIndicators',
        'Git: Toggle Gutter Indicators',
        () => {
          if (gutterDecorations.length > 0) {
            clearGutterIndicators();
          } else {
            updateGutterIndicators();
          }
        }
      );
    }

    // Clear blame and update gutter when file changes
    if (window.editor) {
      const origSetModel = window.editor.setModel?.bind(window.editor);
      if (origSetModel) {
        window.editor.setModel = function (...args) {
          clearBlame();
          clearGutterIndicators();
          const result = origSetModel(...args);
          // Refresh gutter for new file after a short delay
          setTimeout(() => updateGutterIndicators(), 200);
          return result;
        };
      }

      // Update gutter indicators on content save
      window.editor.onDidChangeModelContent(debounce(() => {
        if (repoRoot) updateGutterIndicators();
      }, 1500));
    }

    // Initial gutter update
    if (repoRoot) {
      setTimeout(() => updateGutterIndicators(), 500);
    }
  }

  // Expose public API
  window.gitPanel = {
    openDiffModal,
    refresh,
    onFileSaved: debounce(() => {
      if (!operationPending && document.getElementById('git-pane')?.style.display !== 'none') refresh();
    }, 200),
    toggleBlame,
    clearBlame,
    showBranchDialog,
    checkConflicts,
    applyFileTreeGitStatus,
    updateGutterIndicators,
    clearGutterIndicators
  };

  // Initialize when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    // Defer to ensure other modules are loaded
    setTimeout(init, 100);
  }
})();
