'use strict';
(() => {
  const api = acquireVsCodeApi();
  const $ = id => document.getElementById(id);

  const defs = {
    pin: {
      title: '引脚位置 · IO_LOC',
      addLabel: '+ 添加引脚',
      cols: [
        ['port', '顶层端口', 'sys_clk'],
        ['pin', '封装引脚', 'T7'],
      ],
    },
    attr: {
      title: '电气属性 · IO_PORT',
      addLabel: '+ 添加电气属性',
      cols: [
        ['port', '顶层端口', 'uart_tx_o'],
        ['ioType', 'I/O 标准', 'LVCMOS33', 'dl-ioType'],
        ['pull', '上下拉', 'UP', 'dl-pull'],
        ['drive', '驱动强度', '8', 'dl-drive'],
      ],
    },
    clock: {
      title: '输入主时钟 · create_clock',
      addLabel: '+ 添加主时钟',
      cols: [
        ['port', '顶层端口', 'sys_clk'],
        ['name', '时钟名（可空）', 'sys_clk'],
        ['period', '周期 (ns)', '20.000'],
      ],
    },
  };

  let format;
  let rows = [];
  let seq = 0;
  let pending;
  let token;
  let stale = false;
  let profile;
  let selected;
  let updateWave = () => {};

  const make = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  const on = (id, fn) => $(id).addEventListener('click', fn);

  const setStatus = (msg, kind = '') => {
    const el = $('status');
    el.textContent = msg || '';
    el.className = 'status-banner' + (kind ? ' ' + kind : '');
  };

  const setDiffBadge = (changed, warn) => {
    const b = $('diffBadge');
    if (warn) {
      b.className = 'pill pill-warn pill-mono';
      b.textContent = '需关注';
    } else if (changed) {
      b.className = 'pill pill-accent pill-mono';
      b.textContent = '有待应用更改';
    } else {
      b.className = 'pill pill-ok pill-mono';
      b.textContent = '与源码同步';
    }
  };

  const rowsFor = kind => rows.filter(row => row.kind === kind);
  const trialEdges = new WeakMap();
  const freq = period =>
    Number(period) > 0 && Number.isFinite(Number(period))
      ? (1000 / Number(period)).toLocaleString(undefined, { maximumFractionDigits: 4 }) + ' MHz'
      : '—';

  function preview() {
    token = undefined;
    $('apply').disabled = true;
    clearTimeout(pending);
    const num = ++seq;
    if (!stale) pending = setTimeout(() => api.postMessage({ type: 'preview', seq: num, rows, profile }), 100);
  }

  function add(kind) {
    const row = { id: null, kind };
    for (const [field] of defs[kind].cols) row[field] = '';
    if (kind === 'clock') {
      row.period = '20';
      row.waveform = false;
      row.rise = '';
      row.fall = '';
      selected = row;
    }
    rows.push(row);
    draw(row);
    preview();
  }

  function draw(focus) {
    if (format === 'sdc' && !rows.includes(selected)) selected = rows[0];
    const types = format === 'sdc' ? ['clock'] : ['pin', 'attr'];
    $('tables').replaceChildren();

    for (const kind of types) {
      const def = defs[kind];
      const data = rowsFor(kind);
      const section = make('section', undefined, 'card');
      const head = make('div', undefined, 'card-head');
      const titleWrap = make('div', undefined, 'actions');
      titleWrap.append(make('h2', def.title), make('span', `${data.length} 条`, 'pill pill-mono'));
      const addBtn = make('button', def.addLabel, 'sm');
      addBtn.type = 'button';
      addBtn.addEventListener('click', () => add(kind));
      head.append(titleWrap, addBtn);
      section.append(head);
      $('tables').append(section);

      if (!data.length) {
        section.append(make('p', '暂无可编辑约束，点击右上角按钮添加。', 'hint'));
        continue;
      }

      const wrap = make('div', undefined, 'table-scroll');
      const table = make('table', undefined, 'cst-table');
      const thead = make('thead');
      const hr = make('tr');
      const tbody = make('tbody');
      for (const [, label] of def.cols) hr.append(make('th', label));
      if (kind === 'clock') hr.append(make('th', '频率'));
      if (kind === 'attr') hr.append(make('th', '保留属性'));
      hr.append(make('th', '操作'));
      thead.append(hr);
      table.append(thead, tbody);
      wrap.append(table);
      section.append(wrap);

      for (const row of data) {
        const tr = make('tr');
        if (kind === 'clock' && selected === row) tr.className = 'selected-row';
        const frequency = make('span', freq(row.period), 'freq-pill');
        tbody.append(tr);
        let first;

        for (const [field, label, placeholder, datalist] of def.cols) {
          const td = make('td');
          const input = make('input');
          input.type = 'text';
          input.value = row[field];
          input.placeholder = placeholder;
          input.autocomplete = 'off';
          input.spellcheck = false;
          input.maxLength = 160;
          if (datalist) input.setAttribute('list', datalist);
          input.setAttribute('aria-label', label + (row.line ? '，第 ' + row.line + ' 行' : '，新约束'));
          if (field === 'period') input.inputMode = 'decimal';
          input.addEventListener('input', () => {
            row[field] = input.value;
            if (field === 'period') {
              frequency.textContent = freq(input.value);
              if (selected === row) updateWave();
            }
            preview();
          });
          td.append(input);
          tr.append(td);
          first ??= input;
        }

        if (kind === 'clock') {
          const td = make('td');
          td.append(frequency);
          tr.append(td);
        }
        if (kind === 'attr') {
          const td = make('td', row.extra || '—', 'muted mono');
          tr.append(td);
        }

        const td = make('td');
        const box = make('div', undefined, 'row-actions');
        if (kind === 'clock') {
          const edit = make('button', selected === row ? '查看中' : '波形', selected === row ? 'primary sm' : 'ghost sm');
          edit.type = 'button';
          edit.onclick = () => { selected = row; draw(); };
          box.append(edit);
        }
        const remove = make('button', '删除', 'danger sm');
        remove.type = 'button';
        remove.addEventListener('click', () => {
          rows = rows.filter(candidate => candidate !== row);
          draw();
          preview();
        });
        box.append(remove);
        td.append(box);
        tr.append(td);

        if (focus === row) first?.focus();
      }
    }
    drawWave();
  }

  function drawWave() {
    const host = $('waveform');
    host.replaceChildren();
    updateWave = () => {};
    if (format !== 'sdc') return;

    const card = make('section', undefined, 'card');
    host.append(card);

    const head = make('div', undefined, 'card-head');
    const title = make('h2', '交互式时钟波形');
    const seg = make('div', undefined, 'seg-group');
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', '约束工具模式');
    for (const [value, label] of [['nextpnr', 'Apio / nextpnr'], ['gowin', 'Gowin EDA']]) {
      const b = make('button', label, 'seg-btn' + (profile === value ? ' active' : ''));
      b.type = 'button';
      b.onclick = () => {
        profile = value;
        for (const el of seg.children) el.classList.toggle('active', el === b);
        updateWave();
        preview();
      };
      seg.append(b);
    }
    head.append(title, seg);
    card.append(head);

    const row = selected;
    if (!row) {
      card.append(make('p', '添加一条主时钟约束，即可在此预览和拖动时钟边沿。', 'hint'));
      return;
    }

    const controls = make('div', undefined, 'wave-controls');
    const checkLabel = make('label');
    const check = make('input');
    check.type = 'checkbox';
    checkLabel.append(check, document.createTextNode('自定义边沿（写入 -waveform）'));
    controls.append(checkLabel);

    const field = (name, step, handler) => {
      const label = make('label', name);
      const input = make('input');
      input.type = 'number';
      input.min = '0';
      input.step = step;
      input.addEventListener('input', () => handler(input.value));
      label.append(input);
      controls.append(label);
      return input;
    };

    const mhz = field('频率 (MHz)', 'any', () => {});
    mhz.addEventListener('change', () => {
      const value = 1000 / Number(mhz.value);
      if (value > 0 && Number.isFinite(value)) {
        row.period = String(Number(value.toPrecision(12)));
        draw();
        preview();
      }
    });

    function writesEdges() {
      return profile === 'gowin' && row.waveform;
    }
    function visibleEdges() {
      if (writesEdges()) return { rise: row.rise, fall: row.fall };
      const trial = trialEdges.get(row);
      if (trial) return trial;
      if (row.waveform) return { rise: row.rise, fall: row.fall };
      const base = HdlClockWave.clock(row.period, false);
      return { rise: '0', fall: base ? String(base.f) : '' };
    }
    function changeEdge(which, value) {
      if (writesEdges()) {
        row[which] = value;
        preview();
      } else {
        trialEdges.set(row, { ...visibleEdges(), [which]: value });
      }
      updateWave();
    }

    const rise = field('上升沿 (ns)', 'any', v => changeEdge('rise', v));
    const fall = field('下降沿 (ns)', 'any', v => changeEdge('fall', v));

    check.addEventListener('change', () => {
      const edges = visibleEdges();
      row.waveform = check.checked;
      if (row.waveform) {
        const valid = HdlClockWave.clock(row.period, true, edges.rise, edges.fall);
        row.rise = valid ? edges.rise : '0';
        row.fall = valid ? edges.fall : String(Number(row.period) / 2);
      } else {
        trialEdges.set(row, edges);
      }
      updateWave();
      preview();
    });
    card.append(controls);

    const svgTag = (tag, attrs = {}) => {
      const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
      return el;
    };
    const chart = svgTag('svg', { viewBox: '0 0 720 168', 'aria-label': '主时钟波形（纳秒）' });
    chart.classList.add('clock-chart');
    card.append(chart);
    const grid = svgTag('g');
    const trace = svgTag('path', { class: 'clock-line' });
    chart.append(grid, trace);
    const markers = {};
    for (const [k, label] of [['rise', '上升沿'], ['fall', '下降沿']]) {
      const dragEl = svgTag('g', { class: 'wave-handle ' + k, tabindex: '0', role: 'slider', 'aria-label': label });
      dragEl.dataset.edge = k;
      const top = k === 'rise';
      dragEl.append(
        svgTag('rect', { x: -12, y: 10, width: 24, height: 126, class: 'wave-grip' }),
        svgTag('line', { y1: 27, y2: 122 }),
        svgTag('circle', { cy: top ? 19 : 124, r: 8.5 })
      );
      markers[k] = dragEl;
      chart.append(dragEl);
    }

    const metaBox = make('div', undefined, 'wave-meta');
    const statRow = make('div', undefined, 'pill-row');
    const captionEl = make('p', '', 'hint');
    metaBox.append(statRow, captionEl);
    card.append(metaBox);

    const text = (x, y, value, anchor = 'middle') => {
      const t = svgTag('text', { x, y, 'text-anchor': anchor });
      t.textContent = value;
      grid.append(t);
    };
    const fmt = n => Number(n.toPrecision(7)).toString();
    let drag = null;
    let info;
    const left = 44;
    const width = 650;

    function paint() {
      const edges = visibleEdges();
      info = HdlClockWave.clock(row.period, true, edges.rise, edges.fall);
      const max = drag?.max ?? info?.max;
      const origin = drag?.origin ?? info?.origin;
      grid.replaceChildren();
      const enabled = Boolean(info);
      chart.classList.toggle('interactive', enabled);
      for (const [, node] of Object.entries(markers)) {
        node.setAttribute('visibility', info ? 'visible' : 'hidden');
        node.setAttribute('tabindex', enabled && info ? '0' : '-1');
        node.setAttribute('aria-disabled', enabled ? 'false' : 'true');
      }
      if (!info) {
        trace.setAttribute('d', '');
        text(359, 87, '请输入有效周期和边沿。');
        return;
      }
      const x = t => left + ((t - origin) / (max - origin)) * width;
      const y = v => (v ? 47 : 105);
      for (const v of [0, 1]) {
        grid.append(svgTag('line', { x1: left, x2: left + width, y1: y(v), y2: y(v), class: 'wave-grid' }));
        text(25, y(v) + 4, String(v));
      }
      for (const t of [origin, (origin + max) / 2, max]) {
        const px = x(t);
        grid.append(svgTag('line', { x1: px, x2: px, y1: 35, y2: 126, class: 'wave-grid' }));
        text(px, 146, fmt(t) + ' ns', t === origin ? 'start' : px > 664 ? 'end' : 'middle');
      }
      let d = '';
      for (const [i, s] of HdlClockWave.segments(info, max, origin).entries()) {
        d += i ? ' H ' + x(s.t) + ' V ' + y(s.v) : 'M ' + x(s.t) + ' ' + y(s.v);
      }
      trace.setAttribute('d', d + ' H ' + (left + width));
      for (const [k, when] of [['rise', info.r], ['fall', info.f]]) {
        const node = markers[k];
        const px = x(when);
        node.setAttribute('transform', 'translate(' + px + ',0)');
        node.setAttribute('aria-valuemin', '0');
        node.setAttribute('aria-valuemax', fmt(max));
        node.setAttribute('aria-valuenow', fmt(when));
        node.setAttribute('aria-valuetext', fmt(when) + ' 纳秒');
      }
    }

    updateWave = () => {
      const defaults = HdlClockWave.clock(row.period, false);
      if (document.activeElement !== mhz) mhz.value = defaults ? fmt(defaults.mhz) : '';
      const notAllowed = profile === 'nextpnr';
      check.checked = row.waveform === true;
      check.disabled = notAllowed && !check.checked;
      const edges = visibleEdges();
      if (document.activeElement !== rise) rise.value = edges.rise;
      if (document.activeElement !== fall) fall.value = edges.fall;
      paint();

      statRow.replaceChildren();
      if (info) {
        for (const t of [
          `周期 ${fmt(info.p)} ns`,
          `频率 ${fmt(info.mhz)} MHz`,
          `高电平 ${fmt(info.high)} ns`,
          `占空比 ${fmt(info.duty)}%`,
        ]) {
          statRow.append(make('span', t, 'pill pill-mono'));
        }
      }
      captionEl.textContent = notAllowed
        ? (check.checked
          ? '现在可拖动预览，但 nextpnr 不支持 -waveform。取消勾选自定义边沿后才可应用。'
          : '拖动圆点可试看波形；nextpnr 只保存周期，不写入这些边沿。')
        : check.checked
          ? '可拖动两条边沿，或聚焦圆点后按 ← / → 方向键微调。'
          : '拖动圆点可试看。勾选「自定义边沿」才会把当前边沿写入源码。';
    };

    function setEdge(which, value) {
      if (!info) return;
      changeEdge(which, HdlClockWave.moveEdge(info, which, value));
    }

    chart.addEventListener('pointerdown', e => {
      const handle = e.target.closest('[data-edge]');
      if (!handle || !info || e.button !== 0) return;
      drag = { which: handle.dataset.edge, max: info.max, origin: info.origin, pointer: e.pointerId };
      handle.focus();
      chart.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    chart.addEventListener('pointermove', e => {
      if (drag?.pointer !== e.pointerId) return;
      const matrix = chart.getScreenCTM();
      if (!matrix) return;
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
      setEdge(drag.which, Math.max(drag.origin, Math.min(drag.max, drag.origin + ((p.x - left) / width) * (drag.max - drag.origin))));
    });
    function end(e) {
      if (drag?.pointer === e.pointerId) {
        drag = null;
        updateWave();
      }
    }
    chart.addEventListener('pointerup', end);
    chart.addEventListener('pointercancel', end);
    chart.addEventListener('lostpointercapture', end);
    for (const [k, node] of Object.entries(markers)) {
      node.addEventListener('keydown', e => {
        if (!info || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
        e.preventDefault();
        const amount = info.p / (e.shiftKey ? 1000 : 100);
        setEdge(k, (k === 'rise' ? info.r : info.f) + (e.key === 'ArrowRight' ? amount : -amount));
      });
    }
    updateWave();
  }

  window.addEventListener('message', e => {
    const m = e.data;
    if (!m || typeof m !== 'object') return;
    if (m.type === 'load') {
      seq++;
      clearTimeout(pending);
      token = undefined;
      stale = false;
      rows = m.rows;
      format = m.format;
      selected = rows[0];
      if (!profile) profile = rows.some(row => row.waveform) ? 'gowin' : 'nextpnr';
      $('formatBadge').textContent = format.toUpperCase();
      $('heading').textContent = format.toUpperCase() + ' 约束可视化编辑';
      $('filename').textContent = m.filename;
      const note = format === 'cst'
        ? '填写封装引脚（例如 T7），不是排针编号。实际引脚和 I/O 电压请核对板卡手册。'
        : '从表格选一个主时钟，就能看周期、频率和边沿波形。用 Apio 构建时请选择 nextpnr 模式。';
      $('notes').textContent = note + (m.skipped ? ` 检测到 ${m.skipped} 行复杂约束或续行，它们将原样保留。` : '');
      $('preview').textContent = m.text;
      $('apply').disabled = true;
      setDiffBadge(false, false);
      setStatus('修改表格后会实时预览；点击右上角「应用到文件」才会写入编辑器。');
      draw();
      return;
    }
    if (m.type === 'preview' && m.seq === seq && !stale) {
      $('preview').textContent = m.text;
      token = m.token;
      $('apply').disabled = !token;
      const hasWarn = m.warnings.length > 0;
      setDiffBadge(m.changed, hasWarn);
      setStatus(
        hasWarn ? m.warnings.join(' ') : m.changed ? '预览已更新。确认无误后点击右上角「应用到文件」。' : '约束未更改。',
        hasWarn ? 'warning' : m.changed ? '' : 'ok'
      );
    }
    if (m.type === 'stale') {
      stale = true;
      token = undefined;
      $('apply').disabled = true;
      setDiffBadge(false, true);
      setStatus(m.message, 'warning');
    }
    if (m.type === 'error' && (m.seq === seq || m.seq === undefined)) {
      token = undefined;
      $('apply').disabled = true;
      setDiffBadge(false, true);
      setStatus(m.message, 'error');
    }
    if (m.type === 'status') {
      setStatus(m.message, 'ok');
    }
  });

  on('apply', () => {
    if (token) {
      api.postMessage({ type: 'apply', token });
      token = undefined;
      $('apply').disabled = true;
    }
  });
  on('source', () => api.postMessage({ type: 'source' }));
  on('reload', () => api.postMessage({ type: 'reload' }));
  api.postMessage({ type: 'ready' });
})();
