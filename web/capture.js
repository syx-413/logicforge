'use strict';
(() => {
  const api = acquireVsCodeApi();
  const $ = id => document.getElementById(id);

  let cable = 'FT2CH';
  let mode = 'single';
  let formats = new Set(['gwd', 'vcd', 'csv']);
  let running = false;
  let validCmd = '';
  let lastDir = '';
  let fsInfo = null;
  let copyTimer = null;
  let elapsedTimer = null;
  let startedAt = 0;

  function stopTicker() {
    clearInterval(elapsedTimer);
    elapsedTimer = null;
  }

  function startTicker(limitSec, customLabel) {
    stopTicker();
    startedAt = Date.now();
    const tick = () => {
      const s = Math.floor((Date.now() - startedAt) / 1000);
      if (customLabel) setStatus(`${customLabel}（已运行 ${s}s）`);
      else setStatus(`正在等待硬件触发并采集… 已等待 ${s}s / 超时上限 ${limitSec}s（可随时点「停止采集」）`);
    };
    tick();
    elapsedTimer = setInterval(tick, 1000);
  }

  const setStatus = (msg, type = '') => {
    const el = $('status');
    el.textContent = msg || '';
    el.className = 'status-banner' + (type ? ' ' + type : '');
  };

  function collectCfg() {
    return {
      file: $('file').value.trim(),
      outDir: $('outDir').value.trim(),
      deviceId: $('device').value,
      cable,
      location: $('location').value.trim(),
      mode,
      stopTimeout: Number(mode === 'single' ? $('stopTimeout').value : $('autoStopTimeout').value),
      useForce: $('useForce').checked,
      forceTimeout: Number($('forceTimeout').value),
      autoCount: Number($('autoCount').value),
      formats: [...formats],
      overwrite: $('overwrite').checked,
    };
  }

  function syncUi() {
    $('singleBox').hidden = mode !== 'single';
    $('autoBox').hidden = mode !== 'auto';
    $('forceTimeout').disabled = running || !$('useForce').checked;
    for (const el of $('modePills').children) el.classList.toggle('active', el.dataset.mode === mode);
    for (const el of $('cablePills').children) el.classList.toggle('active', el.dataset.cable === cable);
    for (const el of $('formatPills').children) el.classList.toggle('active', formats.has(el.dataset.fmt));
    $('start').disabled = running || !validCmd;
    $('stop').disabled = !running;
    $('copyCmd').disabled = !validCmd;
    $('buildFsBtn').disabled = running || !fsInfo?.project;
    $('downloadSramBtn').disabled = running || !fsInfo?.fs?.path;
    $('openBuildBtn').disabled = running;
    for (const id of ['pickFile', 'pickOutDir', 'device', 'location', 'stopTimeout', 'useForce', 'autoCount', 'autoStopTimeout', 'overwrite']) {
      $(id).disabled = running;
    }
    for (const host of ['modePills', 'cablePills', 'formatPills']) {
      for (const el of $(host).children) el.disabled = running;
    }
  }

  function requestPreview() {
    validCmd = '';
    syncUi();
    api.postMessage({ type: 'preview', cfg: collectCfg() });
  }

  function renderResults(files, source, dir) {
    lastDir = dir || '';
    $('revealDir').hidden = !lastDir;
    const host = $('results');
    host.replaceChildren();
    if (!files.length) {
      const p = document.createElement('p');
      p.className = 'hint';
      p.textContent = '暂无导出文件。';
      host.append(p);
      return;
    }
    for (const f of files) {
      const row = document.createElement('div');
      row.className = 'result-row';
      const left = document.createElement('div');
      left.className = 'actions';
      const badge = document.createElement('span');
      badge.className = 'pill pill-mono ' + (f.ext === '.gwd' ? 'pill-accent' : '');
      badge.textContent = f.ext.slice(1).toUpperCase();
      const name = document.createElement('span');
      name.className = 'result-name';
      name.textContent = f.name;
      left.append(badge, name);

      const btns = document.createElement('div');
      btns.className = 'actions';
      if (f.ext === '.gwd') {
        const b1 = document.createElement('button');
        b1.type = 'button';
        b1.className = 'primary sm';
        b1.textContent = '内嵌回放';
        b1.onclick = () => api.postMessage({ type: 'openReplay', file: f.path });

        const b2 = document.createElement('button');
        b2.type = 'button';
        b2.className = 'ghost sm';
        b2.textContent = 'VaporView';
        b2.onclick = () => api.postMessage({ type: 'openVapor', file: f.path, source });

        const b3 = document.createElement('button');
        b3.type = 'button';
        b3.className = 'ghost sm';
        b3.textContent = '官方波形';
        b3.onclick = () => api.postMessage({ type: 'openAnalyzer', file: f.path });
        btns.append(b1, b2, b3);
      } else {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ghost sm';
        b.textContent = '定位文件';
        b.onclick = () => api.postMessage({ type: 'reveal', file: f.path });
        btns.append(b);
      }
      row.append(left, btns);
      host.append(row);
    }
  }

  $('pickFile').onclick = () => api.postMessage({ type: 'pickFile', current: $('file').value });
  $('pickOutDir').onclick = () => api.postMessage({ type: 'pickOutDir', current: $('outDir').value });
  $('checkUsb').onclick = () => api.postMessage({ type: 'checkUsb', file: $('file').value.trim() });
  $('buildFsBtn').onclick = () => {
    if (fsInfo?.project) api.postMessage({ type: 'buildFs', project: fsInfo.project, file: $('file').value.trim() });
  };
  $('downloadSramBtn').onclick = () => {
    if (fsInfo?.fs?.path) {
      api.postMessage({
        type: 'downloadSram',
        deviceId: $('device').value,
        deviceName: fsInfo.device?.name || '',
        fsFile: fsInfo.fs.path,
        cable,
        location: $('location').value.trim(),
      });
    }
  };
  $('openBuildBtn').onclick = () => api.postMessage({ type: 'openBuildWorkbench', project: fsInfo?.project || '' });
  $('copyCmd').onclick = () => api.postMessage({ type: 'copyCmd', text: validCmd });
  $('clearLog').onclick = () => { $('log').textContent = ''; };
  $('revealDir').onclick = () => { if (lastDir) api.postMessage({ type: 'reveal', file: lastDir }); };
  $('start').onclick = () => {
    setStatus('');
    api.postMessage({ type: 'start', cfg: collectCfg() });
  };
  $('stop').onclick = () => api.postMessage({ type: 'stop' });

  $('modePills').addEventListener('click', e => {
    const btn = e.target.closest('[data-mode]');
    if (!btn || running) return;
    mode = btn.dataset.mode;
    requestPreview();
  });

  for (const id of ['device', 'location', 'stopTimeout', 'useForce', 'forceTimeout', 'autoCount', 'autoStopTimeout', 'overwrite']) {
    $(id).oninput = requestPreview;
    $(id).onchange = requestPreview;
  }

  window.addEventListener('message', ({ data: m }) => {
    if (!m || typeof m !== 'object') return;
    if (m.type === 'init') {
      $('device').replaceChildren(...m.parts.map(p => new Option(`${p.device} · ${p.pkg} (${p.id})`, p.id)));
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
      $('formatPills').replaceChildren();
      const fmtTips = { gwd: 'GWD（回放/分析仪）', vcd: 'VCD（仿真波形）', csv: 'CSV（表格/MATLAB）', prn: 'PRN（Tab 数据/MATLAB）' };
      for (const f of m.allFormats) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'seg-btn';
        b.dataset.fmt = f;
        b.textContent = '.' + f;
        b.title = fmtTips[f] || f;
        b.onclick = () => {
          if (running) return;
          if (formats.has(f)) {
            if (formats.size > 1) formats.delete(f);
          } else {
            formats.add(f);
          }
          requestPreview();
        };
        $('formatPills').append(b);
      }
      const s = m.state;
      $('file').value = s.file || '';
      $('outDir').value = s.outDir || '';
      if (s.deviceId) $('device').value = s.deviceId;
      cable = s.cable || 'FT2CH';
      $('location').value = s.location || '';
      mode = s.mode || 'single';
      $('stopTimeout').value = String(s.stopTimeout ?? 30);
      $('autoStopTimeout').value = String(s.stopTimeout ?? 30);
      $('useForce').checked = Boolean(s.useForce);
      $('forceTimeout').value = String(s.forceTimeout ?? 10);
      $('autoCount').value = String(s.autoCount ?? 3);
      formats = new Set(s.formats || ['gwd', 'vcd', 'csv']);
      $('overwrite').checked = Boolean(s.overwrite);
      requestPreview();
      return;
    }
    if (m.type === 'adapter') {
      const pill = $('usbPill');
      if (m.adapter) {
        pill.className = 'pill pill-warn pill-mono';
        pill.textContent = `FT2232 /dev/${m.adapter.tty}（采集时询问释放 A 通道）`;
      } else {
        pill.className = 'pill pill-ok pill-mono';
        pill.textContent = 'USB 就绪（未见占用 A 通道的 ftdi_sio）';
      }
      return;
    }
    if (m.type === 'setFile') {
      $('file').value = m.file;
      if (m.deviceId && [...$('device').options].some(o => o.value === m.deviceId)) $('device').value = m.deviceId;
      if (!$('outDir').value && m.file) $('outDir').value = m.file.replace(/\/[^/]+$/, '');
      requestPreview();
      return;
    }
    if (m.type === 'setOutDir') {
      $('outDir').value = m.outDir;
      requestPreview();
      return;
    }
    if (m.type === 'preview') {
      if (m.error) {
        validCmd = '';
        $('cmdPreview').textContent = '⚠ ' + m.error;
      } else {
        validCmd = m.command;
        $('cmdPreview').textContent = m.command;
      }
      syncUi();
      return;
    }
    if (m.type === 'copied') {
      clearTimeout(copyTimer);
      $('copyCmd').textContent = '✓ 已复制';
      copyTimer = setTimeout(() => { $('copyCmd').textContent = '复制命令'; }, 1600);
      return;
    }
    if (m.type === 'fsStatus') {
      fsInfo = m.info || null;
      if (!fsInfo) {
        $('fsStrip').hidden = true;
      } else {
        $('fsStrip').hidden = false;
        const badge = $('fsBadge');
        if (!fsInfo.raoInProject) {
          badge.className = 'pill pill-warn';
          badge.textContent = '⚠ 探针未加入工程';
        } else if (fsInfo.status === 'fresh') {
          badge.className = 'pill pill-ok';
          badge.textContent = '✓ .fs 已同步';
        } else if (fsInfo.status === 'stale_rao' || fsInfo.status === 'stale_src') {
          badge.className = 'pill pill-warn';
          badge.textContent = '⚠ 需重新构建 .fs';
        } else {
          badge.className = 'pill pill-err';
          badge.textContent = '未生成 .fs';
        }
        const t = fsInfo.fs ? new Date(fsInfo.fs.mtimeMs).toLocaleTimeString([], { hour12: false }) : '';
        $('fsTitle').textContent = fsInfo.fs
          ? `码流 ${fsInfo.fs.name}（构建于 ${t}）`
          : '当前工程尚未生成 impl/pnr/*.fs';
        $('fsDetail').textContent = !fsInfo.raoInProject
          ? '所选 .rao 尚未启用在对应 .gprj 工程中，请先在「构建工作台」启用并构建。'
          : fsInfo.reason;
      }
      syncUi();
      return;
    }
    if (m.type === 'running') {
      running = true;
      $('log').textContent = `$ ${m.command}\n`;
      const cfg = collectCfg();
      startTicker(cfg.stopTimeout || 30, m.label || '');
      syncUi();
      return;
    }
    if (m.type === 'log') {
      $('log').textContent += m.chunk;
      $('log').scrollTop = $('log').scrollHeight;
      return;
    }
    if (m.type === 'done') {
      stopTicker();
      running = false;
      setStatus(`采集完成！共导出 ${m.files.length} 个文件至 ${m.dir}`, 'ok');
      renderResults(m.files, m.source, m.dir);
      syncUi();
      return;
    }
    if (m.type === 'stopped') {
      stopTicker();
      running = false;
      setStatus('已手动停止操作。', 'warning');
      syncUi();
      return;
    }
    if (m.type === 'status') {
      stopTicker();
      running = false;
      setStatus(m.message, m.ok ? 'ok' : '');
      syncUi();
      return;
    }
    if (m.type === 'error') {
      stopTicker();
      running = false;
      setStatus(m.message, 'error');
      syncUi();
    }
  });

  api.postMessage({ type: 'ready' });
})();
