'use strict';
(() => {
  const api = acquireVsCodeApi();
  const $ = id => document.getElementById(id);

  const PALETTE = ['#34c789', '#3794ff', '#ed9340', '#f16c6c', '#b180d7', '#2dd4bf', '#a3e635', '#f472b6'];
  const BUS_MODES = ['dig', 'line', 'bar'];
  const MODE_LABEL = { dig: 'DIG', line: 'LINE', bar: 'BAR' };

  let windows = [];
  let data = null;
  let grouped = [];
  let expanded = new Set();
  let busMode = new Map(); // name -> 'dig' | 'line' | 'bar'
  let sigColor = new Map(); // name -> palette index
  let focusedName = null;
  let radix = 'hex';
  let start = 0;
  let span = 128;
  let cursor = 0;
  let cursorB = null;
  let drag = null;

  function groupSignals(signals) {
    const busMap = new Map();
    const order = [];
    for (const sig of signals) {
      const m = /^(.*)\[(\d+)\]$/.exec(sig.name);
      if (m) {
        const base = m[1];
        const bit = Number(m[2]);
        let g = busMap.get(base);
        if (!g) {
          g = { kind: 'bus', base, members: [] };
          busMap.set(base, g);
          order.push(g);
        }
        g.members.push({ bit, sig });
      } else {
        order.push({ kind: 'bit', name: sig.name, sig });
      }
    }
    const result = [];
    for (const item of order) {
      if (item.kind === 'bit') {
        result.push(item);
      } else if (item.members.length === 1) {
        result.push({ kind: 'bit', name: item.members[0].sig.name, sig: item.members[0].sig });
      } else {
        item.members.sort((a, b) => b.bit - a.bit);
        const hi = item.members[0].bit;
        const lo = item.members[item.members.length - 1].bit;
        result.push({
          kind: 'bus',
          name: `${item.base}[${hi}:${lo}]`,
          base: item.base,
          width: item.members.length,
          members: item.members,
        });
      }
    }
    return result;
  }

  function busBitsAt(bus, idx) {
    let s = '';
    for (let k = 0; k < bus.members.length; k++) {
      s += bus.members[k].sig.bits[idx] || 'x';
    }
    return s;
  }

  function busNumericAt(bus, idx, signed) {
    const bin = busBitsAt(bus, idx);
    if (/[xXzZ]/.test(bin)) return NaN;
    const u = BigInt('0b' + bin);
    if (!signed) return Number(u);
    const sign = 1n << BigInt(bin.length - 1);
    return Number(u >= sign ? u - (sign << 1n) : u);
  }

  function formatBus(bin, mode) {
    if (/[xXzZ]/.test(bin)) {
      if (mode === 'bin') return bin;
      return bin.length <= 8 ? bin.toUpperCase() : 'X';
    }
    if (mode === 'bin') return bin;
    const u = BigInt('0b' + bin);
    if (mode === 'oct') return u.toString(8);
    if (mode === 'udec') return u.toString(10);
    if (mode === 'sdec') {
      const sign = 1n << BigInt(bin.length - 1);
      return (u >= sign ? u - (sign << 1n) : u).toString(10);
    }
    if (mode === 'ascii') {
      const padded = bin.padStart(Math.ceil(bin.length / 8) * 8, '0');
      let out = '';
      for (let i = 0; i < padded.length; i += 8) {
        const code = parseInt(padded.slice(i, i + 8), 2);
        out += code <= 0x20 || code >= 0x7f ? '·' : String.fromCharCode(code);
      }
      return `'${out}'`;
    }
    const digits = Math.ceil(bin.length / 4);
    return '0x' + u.toString(16).toUpperCase().padStart(digits, '0');
  }

  function valueAt(item, idx) {
    return item.kind === 'bus' ? busBitsAt(item, idx) : item.sig.bits[idx];
  }

  function colorFor(item) {
    const idx = sigColor.get(item.name);
    if (idx !== undefined) return PALETTE[idx % PALETTE.length];
    return item.kind === 'bus' ? PALETTE[1] : PALETTE[0];
  }

  function hexToRgba(hex, alpha) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  }

  function clampView() {
    if (!data) return;
    span = Math.max(4, Math.min(data.size, Math.round(span)));
    start = Math.max(0, Math.min(data.size - span, Math.round(start)));
    cursor = Math.max(0, Math.min(data.size - 1, Math.round(cursor)));
    if (cursorB !== null) cursorB = Math.max(0, Math.min(data.size - 1, Math.round(cursorB)));
  }

  function centerOn(idx) {
    start = Math.round(idx - span / 2);
    clampView();
  }

  function cssVar(name, fallback) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  }

  function setupCanvas(canvas, cssW, cssH) {
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const w = Math.max(180, Math.floor(cssW));
    const h = Math.floor(cssH);
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }
    const c = canvas.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    return { c, w, h };
  }

  function metaWidth() {
    const first = $('plot').querySelector('.sig-meta');
    return first ? first.getBoundingClientRect().width : (window.innerWidth <= 760 ? 185 : 268);
  }

  function drawRuler() {
    if (!data) return;
    const canvas = $('ruler');
    const totalW = $('rulerWrap').clientWidth || 600;
    const offset = metaWidth();
    const { c, w, h } = setupCanvas(canvas, totalW, 30);
    const plotW = Math.max(120, w - offset);
    const step = plotW / span;
    const xOf = i => offset + (i - start) * step;

    const muted = cssVar('--muted', '#8b949e');
    const border = cssVar('--border', 'rgba(127,127,127,0.3)');
    const orange = cssVar('--orange', '#ed9340');
    const accent = cssVar('--accent', '#3794ff');
    const purple = cssVar('--purple', '#b180d7');
    const mono = cssVar('--mono', 'monospace');

    c.strokeStyle = border;
    c.beginPath();
    c.moveTo(offset - 0.5, 0);
    c.lineTo(offset - 0.5, h);
    c.stroke();

    c.font = '11px ' + mono;
    c.fillStyle = muted;
    c.fillText('信号 · 模式 · 数值', 12, 19);

    const targetTicks = Math.max(4, Math.floor(plotW / 84));
    const rawStep = span / targetTicks;
    const pow = Math.pow(10, Math.floor(Math.log10(Math.max(1, rawStep))));
    const nice = [1, 2, 5, 10].find(k => k * pow >= rawStep) * pow;
    const firstTick = Math.ceil(start / nice) * nice;

    c.strokeStyle = border;
    c.fillStyle = muted;
    for (let t = firstTick; t <= start + span; t += nice) {
      const px = Math.round(xOf(t)) + 0.5;
      if (px < offset || px > w) continue;
      c.beginPath();
      c.moveTo(px, h - 7);
      c.lineTo(px, h);
      c.stroke();
      c.fillText(String(t), px + 3, 18);
    }

    function marker(idx, color, label) {
      if (idx === null || idx < start || idx >= start + span) return;
      const px = xOf(idx) + step / 2;
      c.fillStyle = color;
      c.fillRect(px - 1, 0, 2, h);
      c.beginPath();
      c.roundRect(px - 8, 3, 16, 15, 4);
      c.fill();
      c.fillStyle = '#111';
      c.font = 'bold 10px ' + mono;
      c.textAlign = 'center';
      c.fillText(label, px, 14);
      c.textAlign = 'start';
    }
    marker(data.trigger, orange, 'T');
    marker(cursor, accent, 'A');
    marker(cursorB, purple, 'B');
  }

  function drawMarkers(c, h, xOf, step, orange, accent, purple) {
    for (const [idx, color, lw] of [[data.trigger, orange, 1.5], [cursor, accent, 1.5], [cursorB, purple, 1.5]]) {
      if (idx === null || idx < start || idx >= start + span) continue;
      const px = xOf(idx) + step / 2;
      c.fillStyle = color;
      c.fillRect(px - lw / 2, 0, lw, h);
    }
  }

  function drawBitWave(canvas, bits, colorHex) {
    const cssW = canvas.parentElement.clientWidth || 400;
    const { c, w, h } = setupCanvas(canvas, cssW, 36);
    const step = w / span;
    const xOf = i => (i - start) * step;
    const orange = cssVar('--orange', '#ed9340');
    const accent = cssVar('--accent', '#3794ff');
    const purple = cssVar('--purple', '#b180d7');
    const border = cssVar('--border', 'rgba(127,127,127,0.2)');

    const yHi = 8;
    const yLo = 28;
    const yMid = 18;

    c.strokeStyle = border;
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(0, yLo + 0.5);
    c.lineTo(w, yLo + 0.5);
    c.stroke();

    const fillHigh = hexToRgba(colorHex, 0.12);
    for (let i = start; i < start + span; i++) {
      if (bits[i] === '1') {
        c.fillStyle = fillHigh;
        c.fillRect(xOf(i), yHi, Math.max(1, step), yLo - yHi);
      } else if (bits[i] !== '0') {
        c.fillStyle = 'rgba(241, 76, 76, 0.22)';
        c.fillRect(xOf(i), yHi, Math.max(1, step), yLo - yHi);
      }
    }

    c.strokeStyle = colorHex;
    c.lineWidth = 1.75;
    c.beginPath();
    for (let i = start; i < start + span; i++) {
      const b = bits[i];
      const y = b === '0' ? yLo : b === '1' ? yHi : yMid;
      const x1 = xOf(i);
      const x2 = xOf(i + 1);
      if (i === start) c.moveTo(x1, y);
      else c.lineTo(x1, y);
      c.lineTo(x2, y);
    }
    c.stroke();

    drawMarkers(c, h, xOf, step, orange, accent, purple);
  }

  function drawBusWave(canvas, bus, colorHex) {
    const cssW = canvas.parentElement.clientWidth || 400;
    const { c, w, h } = setupCanvas(canvas, cssW, 36);
    const step = w / span;
    const xOf = i => (i - start) * step;
    const err = cssVar('--err', '#f14c4c');
    const fg = cssVar('--fg', '#e6edf3');
    const orange = cssVar('--orange', '#ed9340');
    const accent = cssVar('--accent', '#3794ff');
    const purple = cssVar('--purple', '#b180d7');
    const mono = cssVar('--mono', 'monospace');

    const yTop = 7;
    const yBot = 29;
    const yMid = 18;
    const end = Math.min(data.size, start + span);

    let i = start;
    c.font = '11px ' + mono;
    c.textAlign = 'center';
    c.textBaseline = 'middle';

    while (i < end) {
      const val = busBitsAt(bus, i);
      let j = i + 1;
      while (j < end && busBitsAt(bus, j) === val) j++;
      const x1 = xOf(i);
      const x2 = xOf(j);
      const segW = x2 - x1;
      const slant = Math.min(4, segW / 3);
      const isX = /[xXzZ]/.test(val);

      c.fillStyle = isX ? 'rgba(241, 76, 76, 0.16)' : hexToRgba(colorHex, 0.13);
      c.strokeStyle = isX ? err : colorHex;
      c.lineWidth = 1.4;
      c.beginPath();
      c.moveTo(x1, yMid);
      c.lineTo(x1 + slant, yTop);
      c.lineTo(x2 - slant, yTop);
      c.lineTo(x2, yMid);
      c.lineTo(x2 - slant, yBot);
      c.lineTo(x1 + slant, yBot);
      c.closePath();
      c.fill();
      c.stroke();

      if (segW >= 26) {
        c.fillStyle = isX ? err : fg;
        c.fillText(formatBus(val, radix), (x1 + x2) / 2, yMid + 0.5, Math.max(10, segW - 10));
      }
      i = j;
    }

    c.textAlign = 'start';
    c.textBaseline = 'alphabetic';
    drawMarkers(c, h, xOf, step, orange, accent, purple);
  }

  function drawAnalogBus(canvas, bus, mode, colorHex) {
    const cssW = canvas.parentElement.clientWidth || 400;
    const { c, w, h } = setupCanvas(canvas, cssW, 68);
    const step = w / span;
    const xOf = i => (i - start) * step;
    const signed = radix === 'sdec';
    const end = Math.min(data.size, start + span);

    const vals = [];
    let minV = Infinity;
    let maxV = -Infinity;
    for (let i = start; i < end; i++) {
      const v = busNumericAt(bus, i, signed);
      vals.push(v);
      if (Number.isFinite(v)) {
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
    }
    if (!Number.isFinite(minV)) { minV = 0; maxV = 1; }
    if (minV === maxV) { maxV = minV + 1; }

    const top = 8;
    const bot = h - 8;
    const yOf = v => bot - ((v - minV) / (maxV - minV)) * (bot - top);

    const border = cssVar('--border', 'rgba(127,127,127,0.25)');
    const muted = cssVar('--muted', '#8b949e');
    const orange = cssVar('--orange', '#ed9340');
    const accent = cssVar('--accent', '#3794ff');
    const purple = cssVar('--purple', '#b180d7');
    const mono = cssVar('--mono', 'monospace');

    // Zero baseline if inside range
    if (minV < 0 && maxV > 0) {
      const y0 = yOf(0);
      c.strokeStyle = border;
      c.setLineDash([4, 4]);
      c.beginPath();
      c.moveTo(0, y0);
      c.lineTo(w, y0);
      c.stroke();
      c.setLineDash([]);
    }

    if (mode === 'bar') {
      const baseV = minV < 0 && maxV > 0 ? 0 : minV;
      const yBase = yOf(baseV);
      c.fillStyle = hexToRgba(colorHex, 0.55);
      c.strokeStyle = colorHex;
      for (let k = 0; k < vals.length; k++) {
        const v = vals[k];
        if (!Number.isFinite(v)) continue;
        const x1 = xOf(start + k);
        const y = yOf(v);
        const barW = Math.max(1, step - (step > 3 ? 1 : 0));
        c.fillRect(x1, Math.min(y, yBase), barW, Math.max(1, Math.abs(yBase - y)));
      }
    } else {
      // Line chart with soft area fill
      c.strokeStyle = colorHex;
      c.lineWidth = 1.8;
      c.beginPath();
      let started = false;
      for (let k = 0; k < vals.length; k++) {
        const v = vals[k];
        if (!Number.isFinite(v)) { started = false; continue; }
        const px = xOf(start + k) + step / 2;
        const py = yOf(v);
        if (!started) { c.moveTo(px, py); started = true; }
        else c.lineTo(px, py);
      }
      c.stroke();
    }

    // Y range corner hint
    c.font = '10px ' + mono;
    c.fillStyle = muted;
    c.fillText(`max ${maxV}`, 6, 13);
    c.fillText(`min ${minV}`, 6, h - 4);

    drawMarkers(c, h, xOf, step, orange, accent, purple);
  }

  function visibleRows() {
    const q = $('filter').value.trim().toLowerCase();
    const out = [];
    for (const item of grouped) {
      if (item.kind === 'bit') {
        if (!q || item.name.toLowerCase().includes(q)) out.push(item);
      } else {
        const matchBus = !q || item.name.toLowerCase().includes(q);
        const matchedChildren = item.members.filter(m => m.sig.name.toLowerCase().includes(q));
        if (matchBus || matchedChildren.length) {
          out.push(item);
          if (expanded.has(item.name) || (q && !matchBus)) {
            const kids = matchBus ? item.members : matchedChildren;
            for (const m of kids) out.push({ kind: 'bit', child: true, name: m.sig.name, sig: m.sig });
          }
        }
      }
    }
    return out;
  }

  function jumpTransition(dir) {
    if (!data) return;
    const rows = visibleRows();
    const target = rows.find(r => r.name === focusedName) || rows[0];
    if (!target) return;
    focusedName = target.name;
    const cur = valueAt(target, cursor);
    let idx = cursor + dir;
    while (idx >= 0 && idx < data.size) {
      if (valueAt(target, idx) !== cur) {
        cursor = idx;
        if (cursor < start || cursor >= start + span) centerOn(cursor);
        render();
        return;
      }
      idx += dir;
    }
  }

  function updateStats() {
    if (!data) return;
    $('pos').value = cursor;
    $('scrubStart').textContent = String(start);
    $('scrubEnd').textContent = String(Math.min(data.size - 1, start + span - 1));
    $('statA').textContent = `A: ${cursor}`;
    const dt = cursor - data.trigger;
    $('statDeltaT').textContent = `ΔT: ${dt >= 0 ? '+' : ''}${dt}`;
    $('statWin').textContent = `窗口 ${start} – ${start + span - 1} (${span} 点)`;
    if (cursorB !== null) {
      const db = cursorB - cursor;
      $('statB').textContent = `B: ${cursorB} · Δ(B−A): ${db >= 0 ? '+' : ''}${db}`;
      $('statB').hidden = false;
      $('clearB').hidden = false;
    } else {
      $('statB').hidden = true;
      $('clearB').hidden = true;
    }
    if (focusedName) {
      $('statFocus').textContent = `当前信号: ${focusedName}`;
      $('statFocus').hidden = false;
    } else {
      $('statFocus').hidden = true;
    }
  }

  function render() {
    if (!data) return;
    clampView();
    updateStats();
    const plot = $('plot');
    const prevScroll = plot.scrollTop;
    const rows = visibleRows();
    plot.replaceChildren();

    if (!rows.length) {
      const empty = document.createElement('div');
      empty.className = 'wave-empty';
      empty.textContent = '没有匹配的信号，试试清空搜索条件。';
      plot.append(empty);
      drawRuler();
      return;
    }

    const toPaint = [];
    for (const item of rows) {
      const mode = item.kind === 'bus' ? (busMode.get(item.name) || 'dig') : 'dig';
      const isAnalog = item.kind === 'bus' && mode !== 'dig';
      const row = document.createElement('div');
      row.className = 'wave-row' + (item.child ? ' child' : '') + (isAnalog ? ' analog-row' : '') + (item.name === focusedName ? ' focused' : '');

      const meta = document.createElement('div');
      meta.className = 'sig-meta';
      meta.onclick = () => {
        focusedName = item.name;
        render();
      };

      const left = document.createElement('div');
      left.className = 'sig-left';

      const colHex = colorFor(item);
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'color-dot';
      dot.style.background = colHex;
      dot.title = '切换信号颜色';
      dot.onclick = e => {
        e.stopPropagation();
        const curIdx = sigColor.get(item.name) ?? (item.kind === 'bus' ? 1 : 0);
        sigColor.set(item.name, (curIdx + 1) % PALETTE.length);
        render();
      };

      const nameBtn = document.createElement('button');
      nameBtn.type = 'button';
      nameBtn.className = 'sig-name-btn';
      nameBtn.title = item.kind === 'bus' ? `${item.name}（点击展开/折叠位）` : item.name;
      if (item.kind === 'bus') {
        const arrow = document.createElement('span');
        arrow.textContent = expanded.has(item.name) ? '▾' : '▸';
        const txt = document.createElement('span');
        txt.className = 'sig-name-text';
        txt.textContent = item.name;
        nameBtn.append(arrow, txt);
        nameBtn.onclick = e => {
          e.stopPropagation();
          focusedName = item.name;
          if (expanded.has(item.name)) expanded.delete(item.name);
          else expanded.add(item.name);
          updateBusToggleLabel();
          render();
        };
      } else {
        const txt = document.createElement('span');
        txt.className = 'sig-name-text';
        txt.textContent = item.name;
        nameBtn.append(txt);
      }
      left.append(dot, nameBtn);

      const right = document.createElement('div');
      right.className = 'sig-right';
      if (item.kind === 'bus') {
        const mBtn = document.createElement('button');
        mBtn.type = 'button';
        mBtn.className = 'mode-btn' + (isAnalog ? ' analog' : '');
        mBtn.textContent = MODE_LABEL[mode];
        mBtn.title = '切换显示模式：数字总线 (DIG) / 模拟折线 (LINE) / 条形图 (BAR)';
        mBtn.onclick = e => {
          e.stopPropagation();
          const next = BUS_MODES[(BUS_MODES.indexOf(mode) + 1) % BUS_MODES.length];
          busMode.set(item.name, next);
          render();
        };
        right.append(mBtn);
      }

      const val = document.createElement('span');
      val.className = 'sig-val';
      if (item.kind === 'bus') {
        const raw = busBitsAt(item, cursor);
        val.textContent = formatBus(raw, radix);
        val.title = `${item.name} @ ${cursor} = ${val.textContent}`;
        if (/[xXzZ]/.test(raw)) val.classList.add('val-x');
      } else {
        const b = item.sig.bits[cursor];
        val.textContent = b;
        val.classList.add(b === '1' ? 'val-one' : b === '0' ? 'val-zero' : 'val-x');
      }
      right.append(val);

      meta.append(left, right);

      const wrap = document.createElement('div');
      wrap.className = 'sig-canvas-wrap';
      const canvas = document.createElement('canvas');
      canvas.title = item.name;
      wrap.append(canvas);

      attachPointer(canvas, item.name);
      row.append(meta, wrap);
      plot.append(row);
      toPaint.push({ item, mode, colHex, canvas });
    }

    plot.scrollTop = prevScroll;
    drawRuler();
    for (const { item, mode, colHex, canvas } of toPaint) {
      if (item.kind === 'bus') {
        if (mode === 'dig') drawBusWave(canvas, item, colHex);
        else drawAnalogBus(canvas, item, mode, colHex);
      } else {
        drawBitWave(canvas, item.sig.bits, colHex);
      }
    }
  }

  function sampleFromEvent(canvas, clientX) {
    const rect = canvas.getBoundingClientRect();
    const frac = Math.max(0, Math.min(0.999999, (clientX - rect.left) / Math.max(1, rect.width)));
    return Math.min(data.size - 1, start + Math.floor(frac * span));
  }

  function attachPointer(canvas, sigName) {
    canvas.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !data) return;
      canvas.setPointerCapture(e.pointerId);
      drag = { pointerId: e.pointerId, startX: e.clientX, startSample: start, moved: false, shift: e.shiftKey, canvas, sigName };
    });
    canvas.addEventListener('pointermove', e => {
      if (!drag || drag.pointerId !== e.pointerId) return;
      const dx = e.clientX - drag.startX;
      if (Math.abs(dx) > 4) {
        drag.moved = true;
        $('plot').classList.add('dragging');
        const rect = canvas.getBoundingClientRect();
        const deltaSamples = Math.round((dx / Math.max(1, rect.width)) * span);
        start = drag.startSample - deltaSamples;
        render();
      }
    });
    const finish = e => {
      if (!drag || drag.pointerId !== e.pointerId) return;
      const wasDrag = drag.moved;
      const wasShift = drag.shift;
      const hitName = drag.sigName;
      drag = null;
      $('plot').classList.remove('dragging');
      if (!wasDrag) {
        focusedName = hitName;
        const hit = sampleFromEvent(canvas, e.clientX);
        if (wasShift) cursorB = hit;
        else cursor = hit;
        render();
      }
    };
    canvas.addEventListener('pointerup', finish);
    canvas.addEventListener('pointercancel', finish);
    canvas.addEventListener('wheel', e => {
      if (!data) return;
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
      const anchor = start + ratio * span;
      const factor = e.deltaY < 0 ? 0.72 : 1.38;
      span = Math.max(4, Math.min(data.size, Math.round(span * factor)));
      start = Math.round(anchor - ratio * span);
      render();
    }, { passive: false });
  }

  function updateBusToggleLabel() {
    const buses = grouped.filter(g => g.kind === 'bus');
    $('toggleBuses').hidden = !buses.length;
    const allOpen = buses.length > 0 && buses.every(b => expanded.has(b.name));
    $('toggleBuses').textContent = allOpen ? '折叠全部总线' : '展开全部总线';
  }

  function selectWindow() {
    data = windows[$('window').selectedIndex];
    if (!data) return;
    grouped = groupSignals(data.signals);
    expanded.clear();
    focusedName = grouped[0]?.name || null;
    cursor = data.trigger;
    cursorB = null;
    span = Math.min(128, data.size);
    centerOn(cursor);
    $('pos').max = data.size - 1;
    $('metaBadge').textContent = `${data.signals.length} 路信号 · ${data.size} 点 · 触发 @ ${data.trigger}`;
    updateBusToggleLabel();
    render();
  }

  $('radixGroup').addEventListener('click', e => {
    const btn = e.target.closest('[data-radix]');
    if (!btn) return;
    radix = btn.dataset.radix;
    for (const el of $('radixGroup').querySelectorAll('[data-radix]')) {
      el.classList.toggle('active', el === btn);
    }
    render();
  });

  $('toggleBuses').onclick = () => {
    const buses = grouped.filter(g => g.kind === 'bus');
    const allOpen = buses.every(b => expanded.has(b.name));
    expanded.clear();
    if (!allOpen) buses.forEach(b => expanded.add(b.name));
    updateBusToggleLabel();
    render();
  };

  $('prevEdge').onclick = () => jumpTransition(-1);
  $('nextEdge').onclick = () => jumpTransition(1);

  $('plus').onclick = () => {
    if (!data) return;
    span = Math.max(4, Math.floor(span / 2));
    centerOn(cursor);
    render();
  };

  $('minus').onclick = () => {
    if (!data) return;
    span = Math.min(data.size, Math.max(span + 4, span * 2));
    centerOn(cursor);
    render();
  };

  $('fit').onclick = () => {
    if (!data) return;
    span = data.size;
    start = 0;
    render();
  };

  $('trigger').onclick = () => {
    if (!data) return;
    cursor = data.trigger;
    centerOn(cursor);
    render();
  };

  $('clearB').onclick = () => {
    cursorB = null;
    render();
  };

  $('pos').oninput = () => {
    if (!data) return;
    cursor = Number($('pos').value);
    if (cursor < start || cursor >= start + span) centerOn(cursor);
    render();
  };

  $('filter').oninput = render;
  $('window').onchange = selectWindow;
  $('vapor').onclick = () => api.postMessage({ type: 'vapor' });
  $('exportCsv').onclick = () => api.postMessage({ type: 'export', format: 'csv', windowIndex: $('window').selectedIndex, radix });
  $('exportPrn').onclick = () => api.postMessage({ type: 'export', format: 'prn', windowIndex: $('window').selectedIndex, radix });

  window.addEventListener('keydown', e => {
    if (!data || document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'SELECT') return;
    const step = e.shiftKey ? 10 : 1;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      cursor = Math.min(data.size - 1, cursor + step);
      if (cursor >= start + span) start = Math.min(data.size - span, cursor - span + 1);
      render();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      cursor = Math.max(0, cursor - step);
      if (cursor < start) start = cursor;
      render();
    } else if (e.key === '[') {
      e.preventDefault();
      jumpTransition(-1);
    } else if (e.key === ']') {
      e.preventDefault();
      jumpTransition(1);
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      $('plus').click();
    } else if (e.key === '-') {
      e.preventDefault();
      $('minus').click();
    } else if (e.key === 't' || e.key === 'T') {
      e.preventDefault();
      $('trigger').click();
    } else if (e.key === 'f' || e.key === 'F') {
      e.preventDefault();
      $('fit').click();
    } else if (e.key === 'Escape' && cursorB !== null) {
      cursorB = null;
      render();
    }
  });

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(render, 60);
  });

  window.addEventListener('message', e => {
    const m = e.data;
    if (!m) return;
    if (Array.isArray(m)) {
      windows = m;
    } else if (m.type === 'init') {
      windows = m.windows;
      $('title').textContent = m.filename || 'GAO 波形回放';
      $('subtitle').textContent = m.fullPath || '';
      $('vapor').hidden = windows.length !== 1;
    } else {
      return;
    }
    $('window').replaceChildren();
    windows.forEach((w, i) => {
      $('window').add(new Option(`Core ${w.core} · 窗口 ${i} · ${w.size} 点 · 触发 ${w.trigger}`, i));
    });
    selectWindow();
  });

  api.postMessage({ type: 'ready' });
})();
