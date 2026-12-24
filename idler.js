const idlerCalculator = (() => {
  const get = id => document.getElementById(id);
  const panel = get('idlerWell');
  const output = get('idlerResults');
  const beltTeeth = get('idlerBeltTeeth');
  const diameter = get('idlerDiameter');
  const travel = get('idlerTravel');
  const fields = ['idlerBeltTeeth', 'idlerType', 'idlerDiameter', 'idlerPosition', 'idlerTravel'];
  const query = new URLSearchParams(location.search);
  const tau = 2 * Math.PI;
  const dot = (a, b) => a.x * b.x + a.y * b.y;
  const add = (a, b, scale = 1) => ({x: a.x + b.x * scale, y: a.y + b.y * scale});
  const length = a => Math.hypot(a.x, a.y);
  let drive;
  let units = query.get('unit') === 'in' ? 'in' : 'mm';
  if (units === 'in') {
    diameter.value = +(Number(diameter.defaultValue) / 25.4).toFixed(8);
    travel.value = +(Number(travel.defaultValue) / 25.4).toFixed(8);
  }
  for (const id of fields) {
    if (query.has(id)) get(id).value = query.get(id);
  }
  panel.open = fields.some(id => query.has(id));

  // Positive radii put the pulley on the inside of the clockwise belt path.
  // A negative radius selects the opposite contact surface of a backside idler.
  function tangent(a, b) {
    const delta = add(b, a, -1);
    const distance = length(delta);
    const u = {x: delta.x / distance, y: delta.y / distance};
    const sine = Math.max(-1, Math.min(1, (a.radius - b.radius) / distance));
    const cosine = Math.sqrt(1 - sine * sine);
    const normal = {x: u.x * sine - u.y * cosine, y: u.y * sine + u.x * cosine};
    return {
      from: add(a, normal, a.radius),
      to: add(b, normal, b.radius),
      angle: Math.atan2(normal.y, normal.x),
      distance: distance * cosine,
      normal
    };
  }

  function beltPath(pulleys) {
    const spans = pulleys.map((pulley, i) => tangent(pulley, pulleys[(i + 1) % pulleys.length]));
    const wraps = pulleys.map((pulley, i) => {
      const incoming = spans[(i + spans.length - 1) % spans.length];
      const turn = Math.sign(pulley.radius) * (incoming.angle - spans[i].angle);
      return Math.abs(turn) < 1e-12 ? 0 : (turn + tau) % tau;
    });
    const total = spans.reduce((sum, span, i) => sum + span.distance + wraps[i] * Math.abs(pulleys[i].radius), 0);
    return {pulleys, spans, wraps, total};
  }

  function solveIdler(model, teeth, radius, fraction, available) {
    const left = {x: 0, y: 0, radius: model.r};
    const right = {x: model.c, y: 0, radius: model.s};
    const span = tangent(left, right);
    const opposite = tangent(right, left);
    const contact = add(span.from, add(span.to, span.from, -1), fraction);
    const start = add(contact, span.normal, -radius);
    const direction = add({x: 0, y: 0}, span.normal, Math.sign(radius));
    const target = teeth * model.p;
    const extra = target - model.l;
    if (extra < -1e-8) return {error: 'This belt is shorter than the two-pulley path. An idler cannot take up negative slack.'};

    let limit = Infinity;
    for (const pulley of [left, right]) {
      const offset = add(start, pulley, -1);
      const clearance = length(offset) - (pulley.radius + Math.abs(radius));
      if (clearance <= 0) return {error: 'The idler overlaps a pulley at first contact. Move it along the span or choose a smaller idler.'};
      const projection = dot(offset, direction);
      const discriminant = projection ** 2 - (length(offset) ** 2 - (pulley.radius + Math.abs(radius)) ** 2);
      if (projection < 0 && discriminant >= 0) limit = Math.min(limit, -projection - Math.sqrt(discriminant));
    }
    // Keep the roller on the original side of the opposite span's tangent line.
    const oppositeGap = -dot(add(start, opposite.from, -1), opposite.normal) - Math.abs(radius);
    const closingRate = dot(direction, opposite.normal);
    if (oppositeGap <= 0) return {error: 'The idler reaches the opposite belt span at first contact. Try a smaller idler or a different position.'};
    if (closingRate > 0) limit = Math.min(limit, oppositeGap / closingRate);

    const at = displacement => beltPath([left, {...add(start, direction, displacement), radius}, right]);
    const high = Math.min(target + span.distance, limit);
    if (at(high).total + 1e-8 < target) {
      return {error: 'The idler reaches a pulley or the opposite belt span before taking up this belt’s excess length.'};
    }

    let low = 0;
    let upper = high;
    if (extra > 1e-8) {
      for (let i = 0; i < 60; i++) {
        const mid = (low + upper) / 2;
        if (at(mid).total < target) low = mid;
        else upper = mid;
      }
    }
    const required = extra > 1e-8 ? (low + upper) / 2 : 0;
    // Physical flanges, bracket and belt thickness need separate clearance checks.
    const usable = Math.min(available, limit);
    return {required, usable, limit, extra: Math.max(0, extra), start, contact, path: at(required)};
  }

  function diagram(solution) {
    const {path, start, contact} = solution;
    const {pulleys, spans, wraps} = path;
    const padding = 18;
    const minX = Math.min(...pulleys.map(p => p.x - Math.abs(p.radius)));
    const maxX = Math.max(...pulleys.map(p => p.x + Math.abs(p.radius)));
    const minY = Math.min(...pulleys.map(p => p.y - Math.abs(p.radius)), start.y);
    const maxY = Math.max(...pulleys.map(p => p.y + Math.abs(p.radius)), start.y);
    const scale = Math.min(430 / (maxX - minX), 175 / (maxY - minY));
    const x = p => padding + (p.x - minX) * scale;
    const y = p => padding + (maxY - p.y) * scale;
    const point = p => `${x(p)} ${y(p)}`;
    const width = (maxX - minX) * scale + 2 * padding;
    const height = (maxY - minY) * scale + 2 * padding;
    let outline = `M ${point(spans[0].from)}`;
    for (const [i, span] of spans.entries()) {
      const next = (i + 1) % spans.length;
      const radius = Math.abs(pulleys[next].radius) * scale;
      outline += ` L ${point(span.to)}`;
      if (wraps[next] > 1e-12) {
        outline += ` A ${radius} ${radius} 0 ${Number(wraps[next] > Math.PI)} ${Number(pulleys[next].radius > 0)} ${point(spans[next].from)}`;
      }
    }
    const circles = pulleys.map(p => `<circle cx="${x(p)}" cy="${y(p)}" r="${Math.abs(p.radius) * scale}"/>`).join('');
    return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Belt path at the required idler position. Dashed line shows idler travel from first contact.">
      <g fill="none" stroke="currentColor" opacity=".45">${circles}</g>
      <path d="M ${point(start)} L ${point(pulleys[1])}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="4 3"/>
      <circle cx="${x(start)}" cy="${y(start)}" r="2.5" fill="currentColor"/>
      <circle cx="${x(contact)}" cy="${y(contact)}" r="1.5" fill="currentColor" opacity=".45"/>
      <path d="${outline} Z" fill="none" stroke="var(--accent)" stroke-width="2.5"/>
    </svg>`;
  }

  function render() {
    if (!drive) {
      output.textContent = 'Enter a valid two-pulley configuration above.';
      return;
    }
    beltTeeth.placeholder = String(drive.nearest);
    const teeth = beltTeeth.value === '' ? drive.nearest : beltTeeth.valueAsNumber;
    const factor = units === 'in' ? 25.4 : 1;
    const radius = diameter.valueAsNumber * factor / 2;
    const fraction = get('idlerPosition').valueAsNumber / 100;
    const available = travel.valueAsNumber * factor;
    if (!get('idlerType').value || !Number.isSafeInteger(teeth) || teeth < 1 || teeth > 1e9 ||
        !(radius > 0 && radius <= 1e9) || !(fraction >= .01 && fraction <= .99) ||
        !(available >= 0 && available <= 1e9)) {
      output.textContent = 'Enter whole belt teeth, a positive diameter, a position from 1% to 99%, and nonnegative travel.';
      return;
    }
    const signedRadius = get('idlerType').value === 'backside' ? -radius : radius;
    const solution = solveIdler(drive, teeth, signedRadius, fraction, available);
    if (solution.error) {
      output.textContent = solution.error;
      return;
    }

    const {required, usable, limit, extra, path} = solution;
    const remaining = Math.max(0, usable - required);
    const shortfall = usable + 1e-8 < required;
    const dim = value => `${(value / factor).toFixed(units === 'in' ? 3 : 2)} ${units}`;
    const engagement = (index, count) => {
      const wrap = path.wraps[index];
      return `<td>${(wrap * 360 / tau).toFixed(2)}°</td><td>${(count * wrap / tau).toFixed(2)}</td>`;
    };
    output.innerHTML = `${diagram(solution)}
      <div class="grid">
        <div><small>Required travel</small><div class="result" id="idlerRequired">${dim(required)}</div></div>
        <div><small>Remaining travel</small><div class="result" id="idlerRemaining">${dim(remaining)}</div></div>
      </div>
      <p class="geometry-note">${teeth} teeth · ${dim(extra)} extra pitch length</p>
      ${available > limit ? `<p class="error">Nominal clearance caps usable travel at ${dim(limit)}.</p>` : ''}
      ${shortfall ? `<p class="error">Travel is short by ${dim(required - usable)}. The drawing shows the position this belt would require.</p>` : ''}
      <table><thead><tr><th>Pulley</th><th>Wrap</th><th>Teeth engaged</th></tr></thead>
        <tbody><tr><td>Pulley 1</td>${engagement(0, drive.n1)}</tr>
        <tr><td>Pulley 2</td>${engagement(2, drive.n2)}</tr></tbody></table>
      <p><small>Nominal geometry only. Check manufacturer limits for idler diameter, engagement and installation tension, and verify physical clearances.</small></p>`;
  }

  panel.addEventListener('input', render);

  return {
    selectBelt(teeth) {
      beltTeeth.value = teeth;
      panel.open = true;
      render();
      panel.scrollIntoView();
      beltTeeth.focus({preventScroll: true});
    },
    appendConfiguration(params) {
      if (panel.open) {
        for (const id of fields) params.set(id, get(id).value);
      }
    },
    update(model, unit) {
      drive = model;
      if (unit !== units) {
        const conversion = unit === 'in' ? 1 / 25.4 : 25.4;
        for (const field of [diameter, travel]) {
          if (Number.isFinite(field.valueAsNumber)) field.value = +(field.valueAsNumber * conversion).toFixed(8);
        }
        units = unit;
      }
      for (const label of panel.querySelectorAll('[data-idler-unit]')) label.textContent = units;
      render();
    },
    reset() {
      beltTeeth.value = '';
      get('idlerType').selectedIndex = 0;
      get('idlerPosition').value = get('idlerPosition').defaultValue;
      diameter.value = diameter.defaultValue;
      travel.value = travel.defaultValue;
      units = 'mm';
    }
  };
})();
