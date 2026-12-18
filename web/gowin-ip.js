'use strict';
(() => {
  const api = acquireVsCodeApi();
  const $ = id => document.getElementById(id);

  let approved;
  let seq = 0;
  let running = false;
  let nativeOnly = false;

  const post = data => api.postMessage(data);
  const setStatus = (s, type = '') => {
    const el = $('status');
    el.textContent = s || '';
    el.className = 'status-banner' + (type ? ' ' + type : '');
  };

  function refresh() {
    $('run').disabled = running || !approved;
    for (const id of ['module', 'values', 'inspect', 'write_tcl', 'generate']) {
      $(id).disabled = running || nativeOnly;
    }
    for (const id of ['projectPick', 'ipcPick', 'official', 'create', 'analyzer', 'native', 'ide', 'tools']) {
      $(id).disabled = running;
    }
  }

  function invalidate() {
    seq++;
    approved = undefined;
    $('preview').textContent = '';
    refresh();
  }

  function renderTools(items) {
    const strip = $('toolStrip');
    strip.replaceChildren();
    for (const item of items) {
      const pill = document.createElement('span');
      pill.className = 'pill pill-mono ' + (item.ok ? 'pill-ok' : 'pill-warn');
      pill.textContent = (item.ok ? '✓ ' : '✗ ') + item.name;
      pill.title = item.detail;
      strip.append(pill);
    }
  }

  const click = (id, fn) => $(id).addEventListener('click', fn);
  click('projectPick', () => post({ type: 'pick', kind: 'project' }));
  click('ipcPick', () => post({ type: 'pick', kind: 'ipc' }));
  for (const type of ['official', 'create', 'analyzer', 'native']) {
    click(type, () => post({ type }));
  }
  click('ide', () => post({ type: 'ide' }));
  click('tools', () => post({ type: 'tools' }));

  for (const mode of ['inspect', 'write_tcl', 'generate']) {
    click(mode, () => {
      invalidate();
      post({ type: 'preview', seq, mode, module: $('module').value, values: $('values').value });
    });
  }

  click('run', () => {
    if (!approved) return;
    const id = approved;
    approved = undefined;
    refresh();
    post({ type: 'run', id });
  });

  for (const name of ['module', 'values']) {
    $(name).addEventListener('input', invalidate);
  }

  window.addEventListener('message', event => {
    const m = event.data;
    if (!m || typeof m !== 'object') return;
    if (m.type === 'tools' && Array.isArray(m.items)) {
      renderTools(m.items);
      return;
    }
    if (m.type === 'inputs') {
      nativeOnly = Boolean(m.note);
      $('ipcNote').textContent = m.note || '';
      $('ipcNote').hidden = !nativeOnly;
      const prev = $('ipc').value;
      $('project').value = m.project;
      $('ipc').value = m.ipc;
      if (m.ipc && prev !== m.ipc) {
        $('module').value = m.moduleName || (m.ipc.split('/').at(-1) || '').replace(/\.ipc$/i, '');
      }
      invalidate();
      setStatus(nativeOnly ? '请使用上方「官方 IP 核生成器」窗口。' : '请核对 Module Name，再预览所需 Tcl 操作。');
    }
    if (m.type === 'preview' && m.seq === seq) {
      approved = m.id;
      $('preview').textContent = m.text;
      refresh();
      setStatus(
        m.mode === 'inspect'
          ? '已生成读取参数脚本；运行后在「HDL · Gowin」输出查看属性。'
          : m.mode === 'write_tcl'
            ? '已生成 write_ip_tcl 脚本；运行后会在 .ipc 同目录导出可复现 .tcl。'
            : '已生成 IP 脚本；运行前会弹窗二次确认。',
        'ok'
      );
    }
    if (m.type === 'busy') {
      running = true;
      setStatus('正在执行 Gowin 工具操作…');
      refresh();
    }
    if (m.type === 'idle') {
      running = false;
      refresh();
    }
    if (m.type === 'status') {
      setStatus(m.message, 'ok');
    }
    if (m.type === 'error' && (m.seq === undefined || m.seq === seq)) {
      approved = undefined;
      refresh();
      setStatus(m.message, 'error');
    }
  });

  post({ type: 'ready' });
})();
