// ---------- Qué explica la variación semanal del precio ----------
// Descompone el cambio del precio ponderado entre una semana y la anterior con embarques:
// efecto precio = cambio del precio de cada elemento, con la mezcla de la semana actual;
// efecto mezcla = cambio de participación de cada elemento (incluye los que entran o salen).
dash.calc('var_base', {
  inputs: ['liq_f'],
  title: 'Embarques para el análisis de variación',
  description: 'Filas con los filtros de finca, mercado, cliente y código de la página, y la clase de fruta elegida en la sección de variación.',
  fn: (liq) => {
    const p = dash.params();
    const clase = p.var_clase === '__todas' ? '' : (p.var_clase || 'PREMIUM');
    return liq.filter((r) => r.cajas_precio > 0 &&
      (!clase || r.clase === clase) && (!p.finca || r.finca === p.finca) &&
      (!p.mercado || r.mercado === p.mercado) && (!p.cliente || r.cliente === p.cliente) &&
      (!p.codigo || r.codigo === p.codigo));
  },
});

const VAR_MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

dash.calc('var_semanas', {
  inputs: ['var_base'],
  title: 'Semanas disponibles para comparar',
  description: 'Semanas con embarques y la semana anterior con embarques contra la que se comparan.',
  fn: (var_base) => {
    const s = [...new Set(var_base.map((r) => r.sem))].sort((a, b) => a - b);
    return s.slice(1).map((sem, i) => ({ sem, sem_ant: s[i] }));
  },
});

dash.calc('var_meses', {
  inputs: ['var_base'],
  title: 'Meses disponibles para comparar',
  description: 'Meses con embarques y el mes anterior con embarques contra el que se comparan.',
  fn: (var_base) => {
    const m = VAR_MESES.filter((x) => var_base.some((r) => r.mes === x));
    return m.slice(1).map((mes, i) => ({ mes, mes_ant: m[i] }));
  },
});

// Los dos periodos que se comparan, según el modo elegido.
dash.calc('var_periodos', {
  inputs: ['var_semanas', 'var_meses', 'var_base'],
  title: 'Periodos comparados',
  description: 'Semana contra la anterior, mes contra el anterior, o dos rangos de semanas elegidos.',
  fn: (var_semanas, var_meses, var_base) => {
    const p = dash.params();
    const modo = ['semana', 'mes', 'periodo'].includes(p.var_modo) ? p.var_modo : 'semana';
    if (modo === 'mes') {
      if (!var_meses.length) return [];
      const e = var_meses.find((w) => w.mes === p.var_mes) || var_meses[var_meses.length - 1];
      return [{ modo, tipo: 'mes', a: [e.mes_ant], b: [e.mes], lab0: e.mes_ant, lab1: e.mes, en0: e.mes_ant, en1: e.mes, clave: e.mes }];
    }
    if (modo === 'periodo') {
      const s = [...new Set(var_base.map((r) => r.sem))].sort((a, b) => a - b);
      if (s.length < 2) return [];
      const last = s[s.length - 1];
      const n = (v, d) => (Number(v) > 0 ? Number(v) : d);
      let b2 = n(p.var_b2, last), b1 = n(p.var_b1, Math.max(s[0], b2 - 3));
      let a2 = n(p.var_a2, b1 - 1), a1 = n(p.var_a1, Math.max(s[0], a2 - 3));
      if (a1 > a2) [a1, a2] = [a2, a1];
      if (b1 > b2) [b1, b2] = [b2, b1];
      const rng = (x, y) => s.filter((w) => w >= x && w <= y);
      const lab = (x, y) => (x === y ? 'Sem ' + x : 'Sem ' + x + '–' + y);
      const en = (x, y) => (x === y ? 'la semana ' + x : 'las semanas ' + x + ' a ' + y);
      return [{ modo, tipo: 'sem', a: rng(a1, a2), b: rng(b1, b2), lab0: lab(a1, a2), lab1: lab(b1, b2), en0: en(a1, a2), en1: en(b1, b2),
        a1, a2, b1, b2, clave: [a1, a2, b1, b2].join('-') }];
    }
    if (!var_semanas.length) return [];
    const e = var_semanas.find((w) => String(w.sem) === String(p.var_sem)) || var_semanas[var_semanas.length - 1];
    return [{ modo, tipo: 'sem', a: [e.sem_ant], b: [e.sem], lab0: 'Semana ' + e.sem_ant, lab1: 'Semana ' + e.sem,
      en0: 'la semana ' + e.sem_ant, en1: 'la semana ' + e.sem, clave: String(e.sem) }];
  },
});

dash.calc('variacion', {
  inputs: ['var_base', 'var_periodos'],
  title: 'Aporte de cada elemento a la variación del precio',
  description: 'Por código, cliente o finca: cajas y precio en los dos periodos, efecto precio, efecto mezcla y aporte total al cambio del precio ponderado.',
  fn: (var_base, var_periodos) => {
    const per = var_periodos[0];
    if (!per || !per.a.length || !per.b.length) return [];
    const p = dash.params();
    const dim = ['codigo', 'cliente', 'finca'].includes(p.var_dim) ? p.var_dim : 'codigo';
    const en = (set) => { const k = new Set(set); return (r) => k.has(per.tipo === 'mes' ? r.mes : r.sem); };
    const agg = (f) => d3.rollup(var_base.filter(f),
      (v) => ({ cp: d3.sum(v, (r) => r.cajas_precio), v: d3.sum(v, (r) => r.valor_usd) }), (r) => r[dim]);
    const a = agg(en(per.a)), b = agg(en(per.b));
    const T0 = d3.sum([...a.values()], (x) => x.cp), T1 = d3.sum([...b.values()], (x) => x.cp);
    if (!T0 || !T1) return [];
    const P0 = d3.sum([...a.values()], (x) => x.v) / T0;
    const out = [];
    for (const k of new Set([...a.keys(), ...b.keys()])) {
      const x = a.get(k), y = b.get(k);
      const s0w = x ? x.cp / T0 : 0, s1w = y ? y.cp / T1 : 0;
      const p0 = x ? x.v / x.cp : null, p1 = y ? y.v / y.cp : null;
      const precio = x && y ? s1w * (p1 - p0) : 0;
      const mezcla = s1w * (p1 ?? 0) - s0w * (p0 ?? 0) - precio - (s1w - s0w) * P0;
      out.push({ elemento: k, periodo_ant: per.lab0, periodo: per.lab1, cajas_ant: x ? x.cp : 0, cajas: y ? y.cp : 0,
        part_ant: s0w, part: s1w, precio_ant: p0, precio_act: p1,
        efecto_precio: precio, efecto_mezcla: mezcla, aporte: precio + mezcla });
    }
    return out.sort((m, n) => Math.abs(n.aporte) - Math.abs(m.aporte));
  },
});

dash.calc('variacion_resumen', {
  inputs: ['var_base', 'var_periodos', 'variacion'],
  title: 'Resumen de la variación',
  description: 'Precio ponderado de los dos periodos, su diferencia y cuánto se debe a precio y a mezcla.',
  fn: (var_base, var_periodos, variacion) => {
    const per = var_periodos[0];
    if (!per || !variacion.length) return [];
    const pond = (set) => { const k = new Set(set); const v = var_base.filter((r) => k.has(per.tipo === 'mes' ? r.mes : r.sem)); return d3.sum(v, (r) => r.valor_usd) / d3.sum(v, (r) => r.cajas_precio); };
    const p0 = pond(per.a), p1 = pond(per.b);
    return [{ periodo_ant: per.lab0, periodo: per.lab1, en_ant: per.en0, en_act: per.en1, precio_ant: p0, precio_act: p1, variacion: p1 - p0,
      efecto_precio: d3.sum(variacion, (r) => r.efecto_precio), efecto_mezcla: d3.sum(variacion, (r) => r.efecto_mezcla),
      principal: variacion[0].elemento, principal_aporte: variacion[0].aporte }];
  },
});

(function () {
  const L = d3.formatLocale({ decimal: ',', thousands: '.', grouping: [3], currency: ['US$', ''] });
  const f2 = L.format(',.2f'), f3 = L.format(',.3f'), f0 = L.format(',.0f'), fp = L.format('.1%');
  const sg = (v, f) => { if (v == null) return '—'; const t = f(Math.abs(v)); return (/^[0,.]+$/.test(t) ? '±' : v > 0 ? '+' : '−') + t; };
  const corto = (s, n) => { s = String(s); const h = Math.floor(s.length / 2); if (s.length > 10 && s.slice(0, h).trim() === s.slice(h).trim()) s = s.slice(0, h).trim(); return s.length > n ? s.slice(0, n - 1).trim() + '…' : s; };
  const NOMBRE = { codigo: 'Código', cliente: 'Cliente', finca: 'Finca' };
  const dimActual = () => (['codigo', 'cliente', 'finca'].includes(dash.params().var_dim) ? dash.params().var_dim : 'codigo');
  const st = (...ids) => { const s = ids.map((i) => dash.data(i).status); return s.includes('loading') ? 'loading' : s.find((x) => x !== 'ok') || 'ok'; };
  const resumen = () => { const d = dash.data('variacion_resumen'); return d.status === 'ok' && d.data && d.data[0] ? d.data[0] : null; };

  dash.draw('f-var-clase', (sel) => {
    const d = dash.data('liq');
    const cl = d.status === 'ok' ? [...new Set(d.data.map((r) => r.clase))].sort() : [];
    sel.replaceChildren(new Option('Todas las clases', '__todas'), ...cl.map((c) => new Option(c.charAt(0) + c.slice(1).toLowerCase(), c)));
    sel.value = dash.params().var_clase || 'PREMIUM';
    sel.onchange = () => dash.setParams({ var_clase: sel.value });
  });
  const modoActual = () => (['semana', 'mes', 'periodo'].includes(dash.params().var_modo) ? dash.params().var_modo : 'semana');
  dash.onData(() => {
    const m = modoActual();
    document.querySelectorAll('[data-var-modo]').forEach((e) => { e.hidden = e.getAttribute('data-var-modo') !== m; });
  });
  dash.draw('f-var-modo', (sel) => {
    sel.replaceChildren(new Option('Semana vs semana anterior', 'semana'), new Option('Mes vs mes anterior', 'mes'), new Option('Dos periodos de semanas', 'periodo'));
    sel.value = modoActual();
    sel.onchange = () => dash.setParams({ var_modo: sel.value });
  });
  dash.draw('f-var-sem', (sel) => {
    const d = dash.data('var_semanas');
    const w = d.status === 'ok' && d.data ? [...d.data].reverse() : [];
    sel.replaceChildren(...w.map((x) => new Option('Semana ' + x.sem + ' vs ' + x.sem_ant, String(x.sem))));
    const pr = dash.data('var_periodos'); const per = pr.status === 'ok' && pr.data && pr.data[0];
    if (per && per.modo === 'semana') sel.value = per.clave; else if (w.length) sel.value = String(w[0].sem);
    sel.onchange = () => dash.setParams({ var_sem: sel.value });
  });
  dash.draw('f-var-mes', (sel) => {
    const d = dash.data('var_meses');
    const m = d.status === 'ok' && d.data ? [...d.data].reverse() : [];
    sel.replaceChildren(...m.map((x) => new Option(x.mes + ' vs ' + x.mes_ant, x.mes)));
    const pr = dash.data('var_periodos'); const per = pr.status === 'ok' && pr.data && pr.data[0];
    if (per && per.modo === 'mes') sel.value = per.clave; else if (m.length) sel.value = m[0].mes;
    sel.onchange = () => dash.setParams({ var_mes: sel.value });
  });
  const semSel = (name, key) => dash.draw(name, (sel) => {
    const d = dash.data('var_base');
    const s = d.status === 'ok' && d.data ? [...new Set(d.data.map((r) => r.sem))].sort((a, b) => a - b) : [];
    sel.replaceChildren(...s.map((w) => new Option('Semana ' + w, String(w))));
    const pr = dash.data('var_periodos'); const per = pr.status === 'ok' && pr.data && pr.data[0];
    if (per && per.modo === 'periodo') sel.value = String(per[key]);
    sel.onchange = () => {
      const cur = per && per.modo === 'periodo' ? per : {};
      dash.setParams({ var_a1: cur.a1, var_a2: cur.a2, var_b1: cur.b1, var_b2: cur.b2, ['var_' + key]: sel.value });
    };
  });
  semSel('f-var-a1', 'a1'); semSel('f-var-a2', 'a2'); semSel('f-var-b1', 'b1'); semSel('f-var-b2', 'b2');
  dash.draw('f-var-dim', (sel) => {
    sel.replaceChildren(...Object.entries(NOMBRE).map(([k, v]) => new Option(v, k)));
    sel.value = dimActual();
    sel.onchange = () => dash.setParams({ var_dim: sel.value });
  });

  const txt = (name, fn) => dash.draw(name, (el) => { const r = resumen(); el.classList.toggle('pv-up', false); el.classList.toggle('pv-down', false); if (!r) { el.textContent = '—'; return; } fn(el, r); });
  txt('v-clase', (el) => { const c = dash.params().var_clase || 'PREMIUM'; el.textContent = c === '__todas' ? 'todas las clases' : 'la fruta ' + c.charAt(0) + c.slice(1).toLowerCase(); });
  txt('v-ant', (el, r) => { el.textContent = r.en_ant; });
  txt('v-act', (el, r) => { el.textContent = r.en_act; });
  txt('v-p0', (el, r) => { el.textContent = f2(r.precio_ant); });
  txt('v-p1', (el, r) => { el.textContent = f2(r.precio_act); });
  const col = (el, v) => { el.classList.toggle('pv-up', v >= 0.005); el.classList.toggle('pv-down', v <= -0.005); };
  txt('v-dif', (el, r) => { el.textContent = sg(r.variacion, f2); col(el, r.variacion); });
  txt('v-ep', (el, r) => { el.textContent = sg(r.efecto_precio, f2); col(el, r.efecto_precio); });
  txt('v-em', (el, r) => { el.textContent = sg(r.efecto_mezcla, f2); col(el, r.efecto_mezcla); });
  txt('v-top', (el, r) => { el.textContent = corto(r.principal, 40); });
  txt('v-top-a', (el, r) => { el.textContent = sg(r.principal_aporte, f3); col(el, r.principal_aporte); });
  dash.draw('v-dimname', (el) => { el.textContent = NOMBRE[dimActual()].toLowerCase(); });

  // Cascada horizontal: precio de la semana anterior → aportes → precio de la semana
  dash.draw('variacion-cascada', (el) => {
    el.replaceChildren();
    const s = st('variacion', 'variacion_resumen');
    if (s === 'loading') { el.classList.add('dash-skeleton'); return; }
    el.classList.remove('dash-skeleton');
    const r = resumen(), rows = dash.data('variacion').data || [];
    if (s !== 'ok' || !r || !rows.length) { const m = document.createElement('div'); m.className = 'pv-msg'; m.textContent = s !== 'ok' ? 'No se pudo cargar este gráfico.' : 'Se necesitan embarques en los dos periodos para comparar.'; el.append(m); return; }
    const N = 8, top = rows.slice(0, N), resto = rows.slice(N);
    const items = top.map((x) => ({ k: x.elemento, d: x.aporte, x }));
    if (resto.length) items.push({ k: 'Resto (' + resto.length + ')', d: d3.sum(resto, (x) => x.aporte), resto: true });
    let run = r.precio_ant; const bars = [{ tipo: 'total', k: r.periodo_ant, v: r.precio_ant }];
    for (const it of items) { bars.push({ tipo: 'delta', k: it.k, a: run, b: run + it.d, d: it.d, x: it.x, resto: it.resto }); run += it.d; }
    bars.push({ tipo: 'total', k: r.periodo, v: r.precio_act });
    bars.forEach((b, i) => { b.i = i; });

    const W = Math.max(300, el.clientWidth), rh = 30, topM = 8, H = topM + bars.length * rh + 30;
    const svg = d3.select(el).append('svg').attr('width', '100%').attr('height', H).attr('viewBox', `0 0 ${W} ${H}`)
      .attr('role', 'img').attr('aria-label', `Variación del precio ponderado entre ${r.periodo_ant} y ${r.periodo}, por ${NOMBRE[dimActual()].toLowerCase()}`);
    const tw = (t) => { const n = svg.append('text').text(t); const w = n.node().getComputedTextLength(); n.remove(); return w; };
    const lab = (b) => (b.tipo === 'total' ? b.k : corto(b.k, W < 560 ? 22 : 38));
    const vtxt = (b) => (b.tipo === 'total' ? f2(b.v) : sg(b.d, f3));
    const lw = Math.ceil(d3.max(bars, (b) => tw(lab(b)))) + 12, rw = Math.ceil(d3.max(bars, (b) => tw(vtxt(b)))) + 14;
    const vals = bars.flatMap((b) => (b.tipo === 'total' ? [b.v] : [b.a, b.b]));
    let [lo, hi] = d3.extent(vals); const pad = Math.max(0.02, (hi - lo) * 0.08);
    const x = d3.scaleLinear([lo - pad, hi + pad], [lw, W - rw]).nice(4);
    const y = (i) => topM + i * rh;
    svg.append('g').attr('transform', `translate(0,${topM + bars.length * rh})`)
      .call(d3.axisBottom(x).ticks(Math.max(2, Math.floor((W - lw - rw) / 80))).tickSize(-(bars.length * rh)).tickFormat(f2).tickPadding(8))
      .call((g) => g.select('.domain').remove());
    const tip = document.createElement('div'); tip.className = 'pv-tip'; el.append(tip);
    const show = (ev, lines) => {
      tip.replaceChildren(); lines.forEach((ln, i) => { const d = document.createElement('div'); if (i === 0) d.className = 't'; if (Array.isArray(ln)) { const a = document.createElement('span'); a.className = 'm'; a.textContent = ln[0] + ': '; const b = document.createElement('span'); b.textContent = ln[1]; d.append(a, b); } else d.textContent = ln; tip.append(d); });
      tip.style.opacity = 1; const box = el.getBoundingClientRect(); let l = ev.clientX - box.left + 14; if (l + tip.offsetWidth > el.clientWidth) l = ev.clientX - box.left - tip.offsetWidth - 14; tip.style.left = Math.max(0, l) + 'px'; tip.style.top = Math.max(0, ev.clientY - box.top - tip.offsetHeight - 10) + 'px';
    };
    const g = svg.append('g').selectAll('g').data(bars).join('g');
    g.append('rect').attr('x', 0).attr('y', (b) => y(b.i)).attr('width', W).attr('height', rh).attr('fill', 'transparent');
    g.append('text').attr('x', lw - 8).attr('y', (b) => y(b.i) + rh / 2).attr('dy', '0.35em').attr('text-anchor', 'end')
      .attr('class', (b) => (b.tipo === 'total' ? 'pv-strong' : null)).text(lab);
    g.filter((b) => b.tipo === 'total').append('rect').attr('x', (b) => x(b.v) - 2).attr('y', (b) => y(b.i) + 5).attr('width', 4).attr('height', rh - 10).attr('rx', 2).style('fill', 'var(--color-fg)');
    g.filter((b) => b.tipo === 'delta').append('rect')
      .attr('x', (b) => x(Math.min(b.a, b.b))).attr('y', (b) => y(b.i) + 7).attr('height', rh - 14).attr('rx', 3)
      .attr('width', (b) => Math.max(2, Math.abs(x(b.b) - x(b.a))))
      .style('fill', (b) => (b.d >= 0 ? 'var(--color-ok)' : 'var(--color-bad)')).style('opacity', (b) => (b.resto ? 0.55 : 0.9));
    // conectores entre barras
    bars.slice(0, -1).forEach((b, i) => { const end = b.tipo === 'total' ? b.v : b.b; svg.append('line').attr('x1', x(end)).attr('x2', x(end)).attr('y1', y(i) + rh - 7).attr('y2', y(i + 1) + 7).style('stroke', 'var(--cds-chart-axis)').attr('stroke-dasharray', '2 2'); });
    g.append('text').attr('x', W - rw + 8).attr('y', (b) => y(b.i) + rh / 2).attr('dy', '0.35em')
      .attr('class', (b) => (b.tipo === 'total' ? 'pv-strong' : null)).text(vtxt);
    g.on('pointermove', (ev, b) => {
      if (b.tipo === 'total') return show(ev, [b.k, ['Precio ponderado', f2(b.v) + ' US$']]);
      if (b.resto) return show(ev, [b.k, ['Aporte', sg(b.d, f3) + ' US$']]);
      const o = b.x;
      show(ev, [corto(o.elemento, 50), ['Aporte total', sg(o.aporte, f3) + ' US$'], ['Efecto precio', sg(o.efecto_precio, f3)], ['Efecto mezcla', sg(o.efecto_mezcla, f3)],
        ['Precio ' + o.periodo_ant, o.precio_ant == null ? 'sin embarques' : f2(o.precio_ant)], ['Precio ' + o.periodo, o.precio_act == null ? 'sin embarques' : f2(o.precio_act)],
        ['Participación', fp(o.part_ant) + ' → ' + fp(o.part)], ['Cajas', f0(o.cajas_ant) + ' → ' + f0(o.cajas)]]);
    }).on('pointerleave', () => { tip.style.opacity = 0; });
  });

  dash.draw('variacion-tabla', (tb) => {
    tb.replaceChildren();
    const d = dash.data('variacion'); if (d.status !== 'ok' || !d.data) return;
    for (const o of d.data.slice(0, 15)) {
      const tr = document.createElement('tr'); tr.setAttribute('data-key', encodeURIComponent(o.elemento));
      const td = (t, cls) => { const c = document.createElement('td'); c.className = cls || ''; c.textContent = t; tr.append(c); return c; };
      const n = td(corto(o.elemento, 44)); n.title = o.elemento;
      td(f0(o.cajas_ant), 'n'); td(f0(o.cajas), 'n');
      td(o.precio_ant == null ? '—' : f2(o.precio_ant), 'n'); td(o.precio_act == null ? '—' : f2(o.precio_act), 'n');
      const c = (v) => 'n ' + (v > 0.0005 ? 'pv-pos' : v < -0.0005 ? 'pv-neg' : '');
      td(sg(o.efecto_precio, f3), c(o.efecto_precio)); td(sg(o.efecto_mezcla, f3), c(o.efecto_mezcla)); td(sg(o.aporte, f3), c(o.aporte) + ' pv-b');
      tb.append(tr);
    }
  });
})();
