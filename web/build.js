'use strict';
(() => {
  const api = acquireVsCodeApi();
  const $ = id => document.getElementById(id);

  let state = null;
  let cable = 'FT2CH';
  let operation = 'sram';
  let operations = [];
  let running = false;
  let lastRaoPath = '';
  let timer = null;
  let startedAt = 0;

  const setStatus = (msg, type = '') => {
    const el = $('status');
    el.textContent = msg || '';
    el.className = 'status-banner' + (type ? ' ' + type : '');
  };

  function startTimer(label) {
    clearInterval(timer);
    startedAt = Date.now();
    const tick = () => {
      const s = Math.floor((Date.now() - startedAt) / 1000);
      setStatus(`${label}（已运行 ${s}s）`);
    };
    tick();
    timer = setInterval(tick, 1000);
  }

  function stopTimer() {
    clearInterval(timer);
    timer = null;
  }

  function formatTime(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    return d.toLocaleTimeString([], { hour12: false });
  }

  function syncUi() {
    const hasProj = Boolean(state?.project);
    const hasFs = Boolean($('fsFile').value.trim());
    const hasDev = Boolean($('device').value);
    const opObj = operations.find(o => o.id === operation);
    const canProgram = !running && hasDev && (!opObj?.needsFs || hasFs);

    $('stop').disabled = !running;
    $('runAll').disabled = running || !hasProj;
    $('runSyn').disabled = running || !hasProj;
    $('runPnr').disabled = running || !hasProj;
    $('addFiles').disabled = running || !hasProj;
    $('exportTcl').disabled = running || !hasProj;
    $('createProject').disabled = running;
    $('pickProject').disabled = running;
    $('pickFs').disabled = running;
    $('scanBtn').disabled = running;
    $('programBtn').disabled = !canProgram;
    $('quickSram').disabled = running || !hasDev || !hasFs;

    for (const el of $('cablePills').children) {
      el.classList.toggle('active', el.dataset.cable === cable);
      el.disabled = running;
    }
    for (const el of $('opPills').children) {
      el.classList.toggle('active', el.dataset.op === operation);
      el.disabled = running;
    }
  }

  function requestPreview() {
    syncUi();
    api.postMessage({
      type: 'preview',
      buildAction: 'all',
      device: $('device').value,
      operation,
      fsFile: $('fsFile').value.trim(),
      cable,
      location: $('location').value.trim(),
    });
  }

  function renderProject(st) {
    state = st;
    lastRaoPath = '';
    if (!st) {
      $('project').value = '';
      $('devPill').textContent = '未选工程';
      $('fsBanner').hidden = true;
      $('fileList').replaceChildren();
      const p = document.createElement('p');
      p.className = 'hint';
      p.textContent = '请选择一个 .gprj 工程，或点击右上角「+ 新建工程」。';
      $('fileList').append(p);
      requestPreview();
      return;
    }

    $('project').value = st.project;
    $('devPill').textContent = `${st.device.name || st.device.id || '未知器件'} · ${st.files.filter(f => f.enable).length} 个启用文件`;
    if (st.device.name && [...$('device').options].some(o => o.value === st.device.name)) {
      $('device').value = st.device.name;
    }
    if (st.fs?.path) $('fsFile').value = st.fs.path;

    // Bitstream banner
    $('fsBanner').hidden = false;
    const pill = $('fsFreshPill');
    if (st.status === 'fresh') {
      pill.className = 'pill pill-ok';
      pill.textContent = '✓ .fs 已最新';
    } else if (st.status === 'stale_rao' || st.status === 'stale_src') {
      pill.className = 'pill pill-warn';
      pill.textContent = '⚠ 需重新构建';
    } else {
      pill.className = 'pill pill-err';
      pill.textContent = '未生成 .fs';
    }
    $('fsName').textContent = st.fs ? `${st.fs.name} · ${(st.fs.size / 1024).toFixed(1)} KB · 更新于 ${formatTime(st.fs.mtimeMs)}` : '尚未在 impl/pnr/ 找到 .fs 码流文件';
    $('fsReason').textContent = st.reason || '';

    const metrics = $('metricPills');
    metrics.replaceChildren();
    for (const m of st.metrics || []) {
      const sp = document.createElement('span');
      sp.className = 'pill pill-mono';
      sp.textContent = `${m.label}: ${m.value}`;
      metrics.append(sp);
    }

    // File list
    const list = $('fileList');
    list.replaceChildren();
    if (!st.files.length) {
      const p = document.createElement('p');
      p.className = 'hint';
      p.textContent = '工程中暂无文件，点击上方「+ 添加」按钮加入。';
      list.append(p);
    } else {
      const projDir = st.project.replace(/\/[^/]+$/, '');
      for (const f of st.files) {
        if (f.enable && /\.(rao|gao)$/i.test(f.path)) {
          lastRaoPath = projDir + '/' + f.path;
        }
        const row = document.createElement('div');
        row.className = 'file-row' + (f.enable ? '' : ' disabled');

        const left = document.createElement('div');
        left.className = 'file-left';
        const chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.checked = f.enable;
        chk.title = f.enable ? '点击停用' : '点击启用';
        chk.onchange = () => api.postMessage({ type: 'toggleFile', path: f.path, enable: chk.checked });

        const tag = document.createElement('span');
        const ext = f.path.split('.').pop().toUpperCase();
        tag.className = 'pill pill-mono ' + (/^(RAO|GAO)$/i.test(ext) ? 'pill-accent' : '');
        tag.textContent = ext;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'file-path-btn';
        btn.textContent = f.path;
        btn.title = '打开 ' + f.path;
        btn.onclick = () => api.postMessage({ type: 'openFile', path: f.path });

        left.append(chk, tag, btn);

        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'danger sm';
        rm.textContent = '移除';
        rm.onclick = () => api.postMessage({ type: 'removeFile', path: f.path });

        row.append(left, rm);
        list.append(row);
      }
    }
    requestPreview();
  }

  $('pickProject').onclick = () => api.postMessage({ type: 'pickProject' });
  $('pickFs').onclick = () => api.postMessage({ type: 'pickFs' });
  $('createProject').onclick = () => api.postMessage({ type: 'createProject' });
  $('exportTcl').onclick = () => api.postMessage({ type: 'exportTcl' });
  $('refresh').onclick = () => api.postMessage({ type: 'refresh' });
  $('addFiles').onclick = () => api.postMessage({ type: 'addFiles' });
  $('clearLog').onclick = () => { $('log').textContent = ''; };
  $('stop').onclick = () => api.postMessage({ type: 'stop' });
  $('goGao').onclick = () => api.postMessage({ type: 'openGaoConsole', raoFile: lastRaoPath });

  $('runAll').onclick = () => api.postMessage({ type: 'build', action: 'all' });
  $('runSyn').onclick = () => api.postMessage({ type: 'build', action: 'syn' });
  $('runPnr').onclick = () => api.postMessage({ type: 'build', action: 'pnr' });

  $('quickSram').onclick = () => api.postMessage({
    type: 'program',
    device: $('device').value,
    operation: 'sram',
    fsFile: $('fsFile').value.trim(),
    cable,
    location: $('location').value.trim(),
  });
  $('programBtn').onclick = () => api.postMessage({
    type: 'program',
    device: $('device').value,
    operation,
    fsFile: $('fsFile').value.trim(),
    cable,
    location: $('location').value.trim(),
  });
  $('scanBtn').onclick = () => api.postMessage({
    type: 'scan',
    cable,
    location: $('location').value.trim(),
  });

  $('copyTcl').onclick = () => api.postMessage({ type: 'copyText', target: 'tcl', text: $('tclPreview').textContent });
  $('copyProg').onclick = () => api.postMessage({ type: 'copyText', target: 'prog', text: $('progPreview').textContent });

  $('device').onchange = requestPreview;
  $('location').oninput = requestPreview;

  window.addEventListener('message', ({ data: m }) => {
    if (!m || typeof m !== 'object') return;
    if (m.type === 'init') {
      operations = m.operations || [];
      const uniqueDevs = [...new Set(m.parts.map(p => p.device))];
      $('device').replaceChildren(...uniqueDevs.map(d => new Option(d, d)));

      $('cablePills').replaceChildren();
      for (const c of m.cables) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'seg-btn';
        b.dataset.cable = c;
        b.textContent = c;
        b.onclick = () => { if (!running) { cable = c; requestPreview(); } };
        $('cablePills').append(b);
      }

      $('opPills').replaceChildren();
      for (const op of operations) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'seg-btn';
        b.dataset.op = op.id;
        b.textContent = op.label;
        b.onclick = () => { if (!running) { operation = op.id; requestPreview(); } };
        $('opPills').append(b);
      }

      cable = m.saved?.cable || 'FT2CH';
      operation = m.saved?.operation || 'sram';
      $('location').value = m.saved?.location || '';
      requestPreview();
      return;
    }
    if (m.type === 'selectProject') {
      api.postMessage({ type: 'refresh' });
      return;
    }
    if (m.type === 'projectState') {
      if (m.error) setStatus(m.error, 'error');
      renderProject(m.state);
      return;
    }
    if (m.type === 'setFs') {
      $('fsFile').value = m.fsFile;
      requestPreview();
      return;
    }
    if (m.type === 'adapter') {
      const p = $('usbPill');
      if (m.adapter) {
        p.className = 'pill pill-warn pill-mono';
        p.textContent = `FT2232 /dev/${m.adapter.tty}`;
      } else {
        p.className = 'pill pill-ok pill-mono';
        p.textContent = 'USB 就绪';
      }
      return;
    }
    if (m.type === 'preview') {
      $('tclPreview').textContent = m.tcl || '选择工程后显示 Tcl 脚本';
      $('progPreview').textContent = m.progCmd || '';
      return;
    }
    if (m.type === 'copied') {
      const id = m.target === 'tcl' ? 'copyTcl' : 'copyProg';
      const orig = m.target === 'tcl' ? '复制 Tcl' : '复制烧录命令';
      $(id).textContent = '✓ 已复制';
      setTimeout(() => { $(id).textContent = orig; }, 1600);
      return;
    }
    if (m.type === 'busy') {
      running = true;
      $('log').textContent = '';
      startTimer(m.label || '正在执行…');
      syncUi();
      return;
    }
    if (m.type === 'log') {
      $('log').textContent += m.chunk;
      $('log').scrollTop = $('log').scrollHeight;
      return;
    }
    if (m.type === 'done') {
      stopTimer();
      running = false;
      setStatus(m.message, 'ok');
      syncUi();
      return;
    }
    if (m.type === 'stopped') {
      stopTimer();
      running = false;
      setStatus('已停止操作。', 'warning');
      syncUi();
      return;
    }
    if (m.type === 'status') {
      setStatus(m.message, 'ok');
      return;
    }
    if (m.type === 'error') {
      stopTimer();
      running = false;
      setStatus(m.message, 'error');
      syncUi();
    }
  });

  api.postMessage({ type: 'ready' });
})();
