'use strict';
(() => {
  const api = acquireVsCodeApi();
  const $ = id => document.getElementById(id);

  const EDGE_DESC = {
    R: '上升沿（0 → 1）',
    F: '下降沿（1 → 0）',
    B: '双边沿（任意跳变）',
    '1': '高电平（1）',
    '0': '低电平（0）',
    N: '无跳变（电平保持）',
    X: '任意值（Don\'t Care）',
  };

  let config = null;
  let mod = null;
  let extra = [];
  let checks = [];
  let chosen = new Set();
  let pending = false;
  let currentFile = null;
  let draggingTiming = false;

  let sampleEdge = 'R';
  let expressionType = 'Static';
  let implementation = 0;
  let matchFunc = 0;

  const status = (s, type = '') => {
    const el = $('status');
    el.textContent = s || '';
    el.className = 'status-banner' + (type ? ' ' + type : '');
  };

  const depth = () => Number($('depth').value);
  const segCount = () => Math.max(1, Number($('segments').value) || 1);
  const winSize = () => Math.max(1, Math.floor(depth() / segCount()));

  function setDirty(state) {
    const el = $('dirty');
    if (state === 'dirty') {
      el.hidden = false;
      el.className = 'pill pill-warn';
      el.textContent = '● 未保存';
    } else if (state === 'saved') {
      el.hidden = false;
      el.className = 'pill pill-ok';
      el.textContent = '✓ 已保存';
    } else {
      el.hidden = true;
    }
  }

  function dirty() {
    setDirty('dirty');
    status('');
  }

  function updateFileActions() {
    const show = Boolean(currentFile && config?.isLinux);
    $('capture').hidden = !show;
    $('analyzer').hidden = !show;
  }

  function locationText(file, target) {
    currentFile = file || null;
    $('file').textContent = file || '新建配置' + (target ? ' · 工程引用 ' + target : '');
    if (file && target && file !== target) {
      status('当前工程仍引用 ' + target + '。另存的文件不会自动加入工程。', 'warning');
    }
    updateFileActions();
  }

  function rebuildSegments(preferred) {
    const d = depth();
    const maxSeg = Math.max(1, Math.floor(d / 4));
    const sel = $('segments');
    const prev = preferred ?? (Number(sel.value) || 1);
    sel.replaceChildren();
    let best = 1;
    for (let s = 1; s <= maxSeg; s *= 2) {
      sel.add(new Option(`${s} 段（每段 ${d / s} 点）`, String(s)));
      if (s <= prev) best = s;
    }
    sel.value = String(best);
    const w = Math.floor(d / best);
    if (Number($('pos').value) >= w) $('pos').value = Math.max(0, w - 1);
  }

  function syncPills() {
    const edgeVal = $('edge').value;
    $('edgeDesc').textContent = EDGE_DESC[edgeVal] || '';
    for (const el of $('edgePills').children) el.classList.toggle('active', el.dataset.edge === edgeVal);
    for (const el of $('sampleEdgePills').children) el.classList.toggle('active', el.dataset.sedge === sampleEdge);
    for (const el of $('exprPills').children) el.classList.toggle('active', el.dataset.expr === expressionType);
    for (const el of $('implPills').children) el.classList.toggle('active', Number(el.dataset.impl) === implementation);
    for (const el of $('funcPills').children) el.classList.toggle('active', Number(el.dataset.func) === matchFunc);
    const dStr = String($('depth').value);
    for (const el of $('depthPills').children) el.classList.toggle('active', el.dataset.depth === dStr);
    $('depthBadge').textContent = `${dStr} 点`;
    $('segDetail').textContent = `${segCount()} 段 × ${winSize()}`;
    $('modeBadge').textContent = `Standard · ${expressionType} · ${segCount()} 段`;
  }

  function renderClockChips(scalars) {
    const host = $('clockChips');
    host.replaceChildren();
    const candidates = scalars.filter(s => /clk|clock/i.test(s)).slice(0, 6);
    const list = candidates.length ? candidates : scalars.slice(0, 4);
    for (const name of list) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'seg-btn';
      btn.textContent = name;
      btn.onclick = () => {
        $('clock').value = name;
        dirty();
        chosen.delete(name);
        tree();
        refresh();
      };
      host.append(btn);
    }
  }

  function syncCounterUi() {
    const en = $('counterEnable').checked;
    $('counterFields').hidden = !en;
    $('contRow').hidden = !en;
    const w = Math.max(1, Math.min(16, Number($('counterWidth').value) || 2));
    const maxC = 2 ** w;
    $('counterVal').max = String(maxC);
    if (Number($('counterVal').value) > maxC) $('counterVal').value = String(maxC);
  }

  function selectModule(initial) {
    $('trigger').replaceChildren();
    mod = config.modules[Number($('module').value)];
    chosen = new Set(initial?.signals || []);
    const nets = new Set(mod.nets.flatMap(([, bits]) => bits));
    extra = [...chosen].filter(x => !nets.has(x));
    const scalars = mod.nets.filter(([name, bits]) => name === bits[0]).map(([name]) => name);
    $('clocks').replaceChildren(...scalars.map(s => new Option(s, s)));
    renderClockChips(scalars);
    $('clock').value = initial?.clock || scalars.find(s => s === 'sys_clk') || scalars.find(s => /clk|clock/i.test(s)) || '';
    $('filter').value = '';
    $('manual').value = '';
    $('edge').value = initial?.edge || 'R';
    $('depth').value = initial?.depth || 1024;
    sampleEdge = initial?.sampleEdge || 'R';
    expressionType = initial?.expressionType || 'Static';
    implementation = initial?.implementation ?? 0;
    matchFunc = initial?.matchFunc ?? 0;
    $('captureInit').checked = Boolean(initial?.captureInit);
    $('forceFalling').checked = Boolean(initial?.forceFalling);
    $('counterEnable').checked = Boolean(initial?.counterEnable);
    $('counterWidth').value = String(initial?.counterWidth ?? 2);
    $('counterVal').value = String(initial?.counter ?? 2);
    $('continuous').checked = Boolean(initial?.continuous);
    if (initial?.counterEnable || initial?.captureInit || initial?.forceFalling) $('advBox').open = true;
    rebuildSegments(initial?.segments || 1);
    $('pos').value = initial?.position ?? 0;
    syncCounterUi();
    syncPills();
    tree();
    refresh();
  }

  function mark(bits, on) {
    for (const bit of bits) {
      if (on) chosen.add(bit);
      else chosen.delete(bit);
    }
    dirty();
    refresh();
  }

  function tree() {
    const list = $('tree');
    const q = $('filter').value.trim().toLowerCase();
    const clk = $('clock').value.trim();
    list.replaceChildren();
    checks = [];

    function row(parent, label, bits, badge) {
      const wrap = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.onchange = () => mark(bits, box.checked);
      const nameSpan = document.createElement('span');
      nameSpan.textContent = label;
      wrap.append(box, nameSpan);
      if (badge) {
        const b = document.createElement('span');
        b.className = 'bus-badge';
        b.textContent = badge;
        wrap.append(b);
      }
      parent.append(wrap);
      checks.push({ box, bits });
    }

    for (const [name, bits] of mod.nets.concat(extra.map(s => [s, [s]]))) {
      if (name === clk) continue;
      const shown = bits.filter(b => b.toLowerCase().includes(q));
      if (!shown.length) continue;
      if (name === bits[0]) {
        row(list, name, shown, '1b');
      } else {
        const group = document.createElement('details');
        const head = document.createElement('summary');
        group.append(head);
        list.append(group);
        group.open = Boolean(q);
        row(head, name, shown, `${shown.length} bit`);
        for (const b of shown) row(group, b, [b]);
      }
    }

    if (!checks.length) {
      const empty = document.createElement('div');
      empty.className = 'tree-empty';
      empty.textContent = '无匹配信号，可在下方手动添加。';
      list.append(empty);
    }
    sync();
  }

  function sync() {
    for (const { box, bits } of checks) {
      const n = bits.filter(b => chosen.has(b)).length;
      box.checked = n === bits.length;
      box.indeterminate = n > 0 && n < bits.length;
    }
  }

  function cssVar(name, fallback) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  }

  function drawTiming(w, pos, ok, edge) {
    const canvas = $('timing');
    const cssW = Math.max(240, canvas.clientWidth || 480);
    const cssH = 112;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    if (canvas.width !== Math.floor(cssW * dpr) || canvas.height !== Math.floor(cssH * dpr)) {
      canvas.width = Math.floor(cssW * dpr);
      canvas.height = Math.floor(cssH * dpr);
    }
    const c = canvas.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, cssW, cssH);

    const padX = 16;
    const plotW = cssW - padX * 2;
    const frac = ok && w > 1 ? pos / (w - 1) : 0;
    const x = padX + plotW * frac;

    const okCol = cssVar('--ok', '#34c789');
    const orange = cssVar('--orange', '#ed9340');
    const muted = cssVar('--muted', '#8b949e');
    const mono = cssVar('--mono', 'monospace');

    c.fillStyle = 'rgba(55, 148, 255, 0.14)';
    c.fillRect(padX, 8, Math.max(0, x - padX), cssH - 28);
    c.fillStyle = 'rgba(52, 199, 137, 0.13)';
    c.fillRect(x, 8, Math.max(0, padX + plotW - x), cssH - 28);

    const yHi = 28;
    const yLo = 76;
    const yMid = 52;
    c.strokeStyle = okCol;
    c.lineWidth = 2.5;
    c.beginPath();
    if (edge === '1') {
      c.moveTo(padX, yHi); c.lineTo(padX + plotW, yHi);
    } else if (edge === '0') {
      c.moveTo(padX, yLo); c.lineTo(padX + plotW, yLo);
    } else if (edge === 'X' || edge === 'N') {
      c.setLineDash([6, 4]);
      c.moveTo(padX, yMid); c.lineTo(padX + plotW, yMid);
    } else {
      c.moveTo(padX, edge === 'F' ? yHi : yLo);
      c.lineTo(x, edge === 'F' ? yHi : yLo);
      c.lineTo(x, edge === 'F' ? yLo : yHi);
      c.lineTo(padX + plotW, edge === 'F' ? yLo : yHi);
    }
    c.stroke();
    c.setLineDash([]);

    if (edge === 'B') {
      c.setLineDash([6, 5]);
      c.beginPath();
      c.moveTo(padX, yHi);
      c.lineTo(x, yHi);
      c.lineTo(x, yLo);
      c.lineTo(padX + plotW, yLo);
      c.stroke();
      c.setLineDash([]);
    }

    c.fillStyle = orange;
    c.fillRect(x - 1.5, 4, 3, cssH - 20);
    c.beginPath();
    c.arc(x, 12, 5, 0, Math.PI * 2);
    c.fill();

    c.font = '11px ' + mono;
    c.fillStyle = muted;
    c.textAlign = 'left';
    c.fillText('0', padX, cssH - 4);
    c.textAlign = 'right';
    c.fillText(String(w - 1), padX + plotW, cssH - 4);
    c.fillStyle = orange;
    c.textAlign = x < padX + 42 ? 'left' : x > padX + plotW - 42 ? 'right' : 'center';
    c.fillText('T=' + (ok ? pos : '?'), x, cssH - 4);
  }

  function refresh() {
    if (!mod) return;
    sync();
    syncPills();
    const prev = $('trigger').value;
    $('trigger').replaceChildren(...Array.from(chosen, s => new Option(s, s)));
    if (chosen.has(prev)) $('trigger').value = prev;
    const currentTrig = $('trigger').value;

    $('count').textContent = chosen.size + ' 位';

    // Resource estimate & REG constraint check (SUG114 §3.1.2)
    const d = depth();
    const bitsTotal = d * Math.max(1, chosen.size);
    const regAllowed = d * (chosen.size + 1) <= 512;
    const regBtn = $('implPills').querySelector('[data-impl="2"]');
    if (regBtn) {
      regBtn.disabled = !regAllowed;
      regBtn.title = regAllowed ? '使用寄存器实现' : 'REG 模式要求 深度 × (位数+1) ≤ 512';
    }
    if (implementation === 2 && !regAllowed) {
      implementation = 0;
      syncPills();
    }
    const bsramCount = Math.max(1, Math.ceil(bitsTotal / 18432));
    $('resBadge').textContent = implementation === 0
      ? `≈ ${bsramCount} BSRAM`
      : implementation === 1
        ? `SSRAM · ${bitsTotal} bit`
        : `REG · ${bitsTotal} bit`;

    const clk = $('clock').value.trim();
    for (const el of $('clockChips').children) {
      el.classList.toggle('active', el.textContent === clk);
    }
    const mhz = config.clocks[clk];
    if (Number.isFinite(mhz) && mhz > 0) {
      $('clkFreq').hidden = false;
      $('clkFreq').textContent = mhz + ' MHz';
    } else {
      $('clkFreq').hidden = true;
    }

    const tray = $('selected');
    tray.replaceChildren();
    if (!chosen.size) {
      const hint = document.createElement('span');
      hint.className = 'hint';
      hint.textContent = '请在左侧信号树勾选至少 1 个观测探针。';
      tray.append(hint);
    } else {
      for (const s of chosen) {
        const chip = document.createElement('div');
        const isTrig = s === currentTrig;
        chip.className = 'probe-chip' + (isTrig ? ' active' : '');
        chip.title = isTrig ? '当前触发信号' : '点击设为触发信号';
        chip.onclick = () => {
          $('trigger').value = s;
          dirty();
          refresh();
        };
        const label = document.createElement('span');
        label.textContent = (isTrig ? '⚡ ' : '') + s;
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'chip-rm';
        rm.textContent = '×';
        rm.title = '移除 ' + s;
        rm.onclick = e => {
          e.stopPropagation();
          mark([s], false);
        };
        chip.append(label, rm);
        tray.append(chip);
      }
    }

    const w = winSize();
    const pos = $('pos').valueAsNumber;
    const edge = $('edge').value;
    $('slider').max = $('pos').max = w - 1;
    $('slider').value = Number.isFinite(pos) ? pos : 0;
    const ok = Number.isInteger(pos) && pos >= 0 && pos < w;

    const pills = $('summaryPills');
    pills.replaceChildren();
    if (ok) {
      const items = [
        `触发前 ${pos} 点`,
        `触发后 ${w - pos - 1} 点`,
      ];
      if (segCount() > 1) items.push(`共 ${segCount()} 段`);
      if (Number.isFinite(mhz) && mhz > 0) {
        items.push(`单段 ${Number((w / mhz).toFixed(4))} µs`);
      }
      for (const text of items) {
        const p = document.createElement('span');
        p.className = 'pill pill-mono';
        p.textContent = text;
        pills.append(p);
      }
    } else {
      const p = document.createElement('span');
      p.className = 'pill pill-warn';
      p.textContent = `触发位置应为 0 到 ${w - 1}`;
      pills.append(p);
    }

    drawTiming(w, pos, ok, edge);
    $('commit').disabled = $('as').disabled = pending || !chosen.size || !clk || !ok || chosen.has(clk);
  }

  function save(type) {
    pending = true;
    refresh();
    document.querySelector('main').inert = true;
    $('module').disabled = $('clock').disabled = true;
    api.postMessage({
      type,
      job: {
        moduleName: mod.name,
        clock: $('clock').value.trim(),
        signals: [...chosen],
        depth: depth(),
        position: $('pos').valueAsNumber,
        edge: $('edge').value,
        trigger: $('trigger').value,
        sampleEdge,
        segments: segCount(),
        expressionType,
        implementation,
        captureInit: $('captureInit').checked,
        forceFalling: $('forceFalling').checked,
        counterEnable: $('counterEnable').checked,
        counterWidth: Number($('counterWidth').value) || 2,
        counter: Number($('counterVal').value) || 2,
        continuous: $('continuous').checked,
        matchFunc,
      },
    });
  }

  function setPosition(n) {
    const w = winSize();
    const clamped = Math.max(0, Math.min(w - 1, Math.round(Number(n))));
    $('pos').value = clamped;
    dirty();
    refresh();
  }

  function posFromCanvas(e) {
    const rect = $('timing').getBoundingClientRect();
    const padX = 16;
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left - padX) / Math.max(1, rect.width - padX * 2)));
    setPosition(Math.round(frac * (winSize() - 1)));
  }

  $('timing').addEventListener('pointerdown', e => {
    if (e.button !== 0 || pending) return;
    draggingTiming = true;
    $('timing').setPointerCapture(e.pointerId);
    posFromCanvas(e);
  });
  $('timing').addEventListener('pointermove', e => {
    if (draggingTiming) posFromCanvas(e);
  });
  const endDrag = () => { draggingTiming = false; };
  $('timing').addEventListener('pointerup', endDrag);
  $('timing').addEventListener('pointercancel', endDrag);

  $('edgePills').addEventListener('click', e => {
    const btn = e.target.closest('[data-edge]');
    if (!btn || pending) return;
    $('edge').value = btn.dataset.edge;
    dirty();
    refresh();
  });

  $('sampleEdgePills').addEventListener('click', e => {
    const btn = e.target.closest('[data-sedge]');
    if (!btn || pending) return;
    sampleEdge = btn.dataset.sedge;
    dirty();
    refresh();
  });

  $('exprPills').addEventListener('click', e => {
    const btn = e.target.closest('[data-expr]');
    if (!btn || pending) return;
    expressionType = btn.dataset.expr;
    dirty();
    refresh();
  });

  $('implPills').addEventListener('click', e => {
    const btn = e.target.closest('[data-impl]');
    if (!btn || btn.disabled || pending) return;
    implementation = Number(btn.dataset.impl);
    dirty();
    refresh();
  });

  $('funcPills').addEventListener('click', e => {
    const btn = e.target.closest('[data-func]');
    if (!btn || pending) return;
    matchFunc = Number(btn.dataset.func);
    dirty();
    refresh();
  });

  $('segments').onchange = () => {
    const w = winSize();
    if (Number($('pos').value) >= w) $('pos').value = Math.max(0, w - 1);
    dirty();
    refresh();
  };

  for (const id of ['counterEnable', 'counterWidth', 'counterVal', 'continuous', 'captureInit', 'forceFalling']) {
    $(id).oninput = () => { syncCounterUi(); dirty(); refresh(); };
    $(id).onchange = () => { syncCounterUi(); dirty(); refresh(); };
  }

  $('commit').onclick = () => save('save');
  $('as').onclick = () => save('as');
  $('capture').onclick = () => api.postMessage({ type: 'capture' });
  $('analyzer').onclick = () => api.postMessage({ type: 'analyzer' });
  $('module').onchange = () => { dirty(); selectModule(null); };
  $('clock').oninput = () => { dirty(); chosen.delete($('clock').value.trim()); tree(); refresh(); };
  $('filter').oninput = tree;
  $('all').onclick = () => mark(checks.flatMap(x => x.bits), true);
  $('clear').onclick = () => mark([...chosen], false);
  $('add').onclick = () => api.postMessage({ type: 'add', text: $('manual').value, clock: $('clock').value.trim() });
  $('manual').onkeydown = e => { if (e.key === 'Enter') $('add').click(); };

  for (const id of ['trigger', 'edge', 'pos']) {
    $(id).oninput = () => { dirty(); refresh(); };
  }

  $('slider').oninput = () => setPosition($('slider').value);
  $('first').onclick = () => setPosition(0);
  $('q25').onclick = () => setPosition(Math.floor(winSize() / 4));
  $('mid').onclick = () => setPosition(Math.floor(winSize() / 2));
  $('q75').onclick = () => setPosition(Math.floor((winSize() * 3) / 4));
  $('last').onclick = () => setPosition(winSize() - 1);

  window.addEventListener('resize', () => refresh());

  window.addEventListener('message', ({ data: m }) => {
    pending = false;
    document.querySelector('main').inert = false;
    $('module').disabled = $('clock').disabled = false;
    if (m.type === 'init') {
      config = m;
      $('module').replaceChildren(...m.modules.map((x, i) => new Option(`${x.name} · ${x.file}`, i)));
      $('depth').replaceChildren(...m.depths.map(n => new Option(n, n)));
      $('depthPills').replaceChildren();
      for (const n of m.depths) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'seg-btn';
        btn.dataset.depth = String(n);
        btn.textContent = String(n);
        btn.onclick = () => {
          if (pending) return;
          $('depth').value = String(n);
          rebuildSegments();
          dirty();
          refresh();
        };
        $('depthPills').append(btn);
      }
      $('module').selectedIndex = Math.max(0, m.modules.findIndex(x => x.name === m.initial?.moduleName));
      locationText(m.file, m.target);
      selectModule(m.initial);
      setDirty(m.file ? 'saved' : '');
    } else if (m.type === 'bits') {
      const existing = new Set(mod.nets.flatMap(([, bits]) => bits).concat(extra));
      extra.push(...m.bits.filter(b => !existing.has(b)));
      $('manual').value = '';
      $('filter').value = '';
      tree();
      mark(m.bits, true);
    } else if (m.type === 'saved') {
      setDirty('saved');
      status('已保存。更新硬件探针后请重新构建并下载匹配位流。', 'ok');
      locationText(m.file, m.target);
    } else if (m.type === 'error') {
      status(m.message, 'error');
    }
    refresh();
  });

  api.postMessage({ type: 'ready' });
})();
