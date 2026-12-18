'use strict';
(() => {
  const api = acquireVsCodeApi();
  const $ = id => document.getElementById(id);
  const fields = ['kind', 'name', 'width', 'depth', 'mhz', 'hex'];
  const actions = ['save', 'import', 'copy'];
  const WIDTHS = [8, 16, 32];
  const DEPTHS = [32, 64, 128, 256, 512, 1024, 2048, 4096];
  const MHZS = [25, 50, 75, 100, 125, 150, 200];

  let portable = false;
  let valid = false;
  let busy = false;
  let copyTimer = null;

  function fillSelect(id, values) {
    const sel = $(id);
    sel.replaceChildren();
    for (const x of values) {
      sel.add(new Option(x.label ?? String(x), x.kind ?? String(x)));
    }
  }

  function buildPills(containerId, selectId, values, formatLabel) {
    const host = $(containerId);
    host.replaceChildren();
    for (const v of values) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'seg-btn';
      btn.dataset.value = String(v);
      btn.textContent = formatLabel(v);
      btn.onclick = () => {
        if (busy) return;
        $(selectId).value = String(v);
        syncPills();
        preview();
      };
      host.append(btn);
    }
  }

  function buildKindCards(list) {
    const host = $('kindPills');
    host.replaceChildren();
    for (const item of list) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'kind-card';
      btn.dataset.value = item.kind;
      const code = document.createElement('span');
      code.className = 'kind-code';
      code.textContent = item.kind.toUpperCase();
      const label = document.createElement('span');
      label.className = 'kind-label';
      label.textContent = item.label;
      btn.append(code, label);
      btn.onclick = () => {
        if (busy) return;
        if ($('name').value.startsWith('ip_')) $('name').value = 'ip_' + item.kind;
        $('kind').value = item.kind;
        syncPills();
        preview();
      };
      host.append(btn);
    }
  }

  function syncPills() {
    const k = $('kind').value;
    const w = $('width').value;
    const d = $('depth').value;
    const m = $('mhz').value;
    $('kindBadge').textContent = k.toUpperCase();
    $('widthVal').textContent = w + ' bit';
    $('depthVal').textContent = d + ' 字';
    $('mhzVal').textContent = m + ' MHz';

    for (const el of $('kindPills').children) el.classList.toggle('active', el.dataset.value === k);
    for (const el of $('widthPills').children) el.classList.toggle('active', el.dataset.value === w);
    for (const el of $('depthPills').children) el.classList.toggle('active', el.dataset.value === d);
    for (const el of $('mhzPills').children) el.classList.toggle('active', el.dataset.value === m);
  }

  fillSelect('width', WIDTHS);
  fillSelect('depth', DEPTHS);
  fillSelect('mhz', MHZS);
  buildPills('widthPills', 'width', WIDTHS, v => `${v} bit`);
  buildPills('depthPills', 'depth', DEPTHS, v => String(v));
  buildPills('mhzPills', 'mhz', MHZS, v => `${v} MHz`);

  function update() {
    for (const id of fields) $(id).disabled = busy;
    for (const host of ['kindPills', 'widthPills', 'depthPills', 'mhzPills']) {
      for (const el of $(host).children) el.disabled = busy;
    }
    for (const id of actions) $(id).disabled = busy || !valid;
  }

  function currentJob() {
    return Object.fromEntries(
      fields.map(id => [id, ['width', 'depth', 'mhz'].includes(id) ? Number($(id).value) : $(id).value])
    );
  }

  function send(type) {
    api.postMessage({ type, job: currentJob() });
  }

  function updateRomCount() {
    const tokens = $('hex').value.trim() ? $('hex').value.trim().split(/\s+/).length : 0;
    const max = Number($('depth').value) || 0;
    $('romCount').textContent = `${tokens} / ${max} 字`;
  }

  function preview() {
    const k = $('kind').value;
    $('memory').hidden = k === 'pll';
    $('clock').hidden = k !== 'pll';
    $('rom').hidden = k !== 'rom';
    syncPills();
    if (k === 'rom') updateRomCount();
    $('hint').textContent = portable
      ? (k === 'pll'
        ? '仅限 GW2A-18C · 例化 rPLL 原语，仿真需要器件原语库。'
        : k === 'fifo_sc'
          ? '纯 RTL · 同步高有效复位，满时忽略写、空时忽略读。'
          : '纯 RTL · 同步读 Verilog-2001，无需厂商器件库或许可证。')
      : (k === 'fifo_sc'
        ? 'BSRAM · 标准读模式 · 输出高云保护 .v 源码与 .vo 仿真模型。'
        : k === 'pll'
          ? '使用高云官方 GowinModGen 生成 rPLL（50 MHz 基准输入）。'
          : 'BSRAM · 同步复位 · Bypass 读模式。');
    valid = false;
    update();
    send('preview');
  }

  function svgEl(tag, attrs = {}, text) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function pinClass(name, isOut) {
    if (isOut) return 'out';
    if (/clk/i.test(name)) return 'clk';
    if (/rst|reset/i.test(name)) return 'rst';
    return '';
  }

  function renderSymbol(inputs, outputs) {
    const svg = $('diagramSvg');
    svg.replaceChildren();
    const count = Math.max(inputs.length, outputs.length, 3);
    const rowH = 30;
    const topPad = 48;
    const botPad = 24;
    const boxH = Math.max(126, count * rowH + 40);
    const totalH = boxH + 36;
    const totalW = 640;
    const boxW = 216;
    const boxX = (totalW - boxW) / 2;
    const boxY = 18;

    svg.setAttribute('viewBox', `0 0 ${totalW} ${totalH}`);

    // Chip body
    svg.append(svgEl('rect', { x: boxX, y: boxY, width: boxW, height: boxH, rx: 12, class: 'sym-body' }));
    svg.append(svgEl('rect', { x: boxX + 1, y: boxY + 1, width: boxW - 2, height: 34, rx: 11, class: 'sym-header' }));

    const kind = $('kind').value.toUpperCase();
    const modName = $('name').value.trim() || 'ip_module';
    svg.append(svgEl('text', { x: totalW / 2, y: boxY + 22, 'text-anchor': 'middle', class: 'sym-title' }, kind));
    svg.append(svgEl('text', { x: totalW / 2, y: boxY + boxH / 2 + 12, 'text-anchor': 'middle', class: 'sym-mod' }, modName));

    const subText = kind === 'PLL'
      ? `50 MHz → ${$('mhz').value} MHz`
      : `${$('depth').value} × ${$('width').value} bit`;
    svg.append(svgEl('text', { x: totalW / 2, y: boxY + boxH / 2 + 31, 'text-anchor': 'middle', class: 'sym-sub' }, subText));

    const drawSide = (list, isOut) => {
      const n = list.length;
      if (!n) return;
      const usable = boxH - 52;
      const step = n === 1 ? 0 : usable / (n - 1);
      const startY = n === 1 ? boxY + 42 + usable / 2 : boxY + 46;

      list.forEach(([name, width], idx) => {
        const y = startY + idx * step;
        const cls = pinClass(name, isOut);
        const wLabel = width > 1 ? `[${width - 1}:0]` : '1b';
        if (!isOut) {
          const x1 = boxX - 42;
          const x2 = boxX - 2;
          svg.append(svgEl('line', { x1, y1: y, x2: x2 - 6, y2: y, class: 'sym-wire ' + cls }));
          svg.append(svgEl('polygon', { points: `${x2},${y} ${x2 - 8},${y - 4} ${x2 - 8},${y + 4}`, class: 'sym-arrow ' + cls }));
          svg.append(svgEl('text', { x: x1 - 8, y: y + 4, 'text-anchor': 'end', class: 'sym-pin-name' }, name));
          if (width > 1) {
            svg.append(svgEl('text', { x: (x1 + x2) / 2 - 4, y: y - 5, 'text-anchor': 'middle', class: 'sym-pin-width' }, wLabel));
          }
        } else {
          const x1 = boxX + boxW + 2;
          const x2 = boxX + boxW + 42;
          svg.append(svgEl('line', { x1, y1: y, x2: x2 - 6, y2: y, class: 'sym-wire ' + cls }));
          svg.append(svgEl('polygon', { points: `${x2},${y} ${x2 - 8},${y - 4} ${x2 - 8},${y + 4}`, class: 'sym-arrow ' + cls }));
          svg.append(svgEl('text', { x: x2 + 8, y: y + 4, 'text-anchor': 'start', class: 'sym-pin-name' }, name));
          if (width > 1) {
            svg.append(svgEl('text', { x: (x1 + x2) / 2 - 2, y: y - 5, 'text-anchor': 'middle', class: 'sym-pin-width' }, wLabel));
          }
        }
      });
    };

    drawSide(inputs, false);
    drawSide(outputs, true);

    const pills = $('specPills');
    pills.replaceChildren();
    const specs = [`${inputs.length} 输入`, `${outputs.length} 输出`];
    if ($('kind').value !== 'pll') {
      const bits = Number($('width').value) * Number($('depth').value);
      specs.unshift(bits >= 1024 ? `${(bits / 1024).toFixed(bits % 1024 ? 1 : 0)} Kb` : `${bits} bit`);
    } else {
      specs.unshift(`${$('mhz').value} MHz`);
    }
    for (const text of specs) {
      const p = document.createElement('span');
      p.className = 'pill pill-mono';
      p.textContent = text;
      pills.append(p);
    }
  }

  function setStatus(text, type = '') {
    const el = $('status');
    el.className = 'status-banner' + (type ? ' ' + type : '');
    el.textContent = text || '';
  }

  window.addEventListener('message', ({ data: m }) => {
    if (!m) return;
    if (m.type === 'init') {
      portable = m.portable;
      if (portable) {
        $('brand').textContent = 'APIO / RTL · IP';
        $('import').hidden = !m.apio;
        $('import').textContent = '添加到 Apio 工程';
      } else {
        $('brand').textContent = 'GOWIN · IP';
        $('import').hidden = false;
        $('import').textContent = '生成并导入 .gprj';
      }
      fillSelect('kind', m.list);
      buildKindCards(m.list);
      $('device').textContent = m.device;
      for (const id of fields) $(id).value = m.initial[id] ?? '';
      preview();
      return;
    }
    if (m.type === 'idle') {
      busy = false;
      update();
      return;
    }
    if (m.type === 'preview') {
      renderSymbol(m.inputs, m.outputs);
      $('summary').textContent = m.summary;
      $('code').textContent = m.template;
      valid = true;
    }
    if (m.error) {
      setStatus(m.error, 'error');
      if (!valid) {
        $('diagramSvg').replaceChildren();
        $('specPills').replaceChildren();
        $('summary').textContent = '';
        $('code').textContent = '';
      }
    } else if (m.status) {
      setStatus(m.status, 'ok');
      if (m.status.includes('已复制')) {
        clearTimeout(copyTimer);
        $('copy').textContent = '✓ 已复制';
        copyTimer = setTimeout(() => { $('copy').textContent = '复制模板'; }, 1800);
      }
    } else {
      setStatus('');
    }
    update();
  });

  $('name').oninput = preview;
  $('hex').oninput = () => { updateRomCount(); preview(); };
  $('kind').onchange = () => {
    if ($('name').value.startsWith('ip_')) $('name').value = 'ip_' + $('kind').value;
    preview();
  };

  for (const id of actions) {
    $(id).onclick = () => {
      busy = id !== 'copy';
      update();
      send(id);
    };
  }

  update();
  api.postMessage({ type: 'ready' });
})();
