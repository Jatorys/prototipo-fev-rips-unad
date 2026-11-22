// @ts-nocheck
document.addEventListener('DOMContentLoaded', function () {
  setTimeout(function () {
    document.querySelectorAll('#flash-container .alert').forEach(function (el) {
      try { bootstrap.Alert.getOrCreateInstance(el).close(); } catch (e) { el.remove(); }
    });
  }, 10000);

  const form = document.getElementById('frmValidador');
  const btn  = document.getElementById('btnProcesar');
  if (form && btn) {
    form.addEventListener('submit', function (event) {
      if (event.defaultPrevented) return;
      btn.classList.add('disabled');
      btn.querySelector('.label')?.classList.add('d-none');
      btn.querySelector('.spinner-border')?.classList.remove('d-none');
    });
  }

  [].slice.call(document.querySelectorAll('[data-bs-toggle="tooltip"]'))
    .forEach(function (el) { new bootstrap.Tooltip(el); });

  // Limpia mojibake en toda la vista (CÃ³digo -> Código, MÃ©dico -> Médico, etc.)
  fixMojibakeInNode(document.body);

  document.querySelectorAll('.modal-cuv').forEach(function (modalEl) {
    fixMojibakeInNode(modalEl);
    modalEl.addEventListener('show.bs.modal', function () {
      fixMojibakeInNode(modalEl);
    });
  });

  const rows = Array.from(document.querySelectorAll('tbody tr.data-row'));
  if (rows.length === 0) return;

  // Datos crudos por fila (inyectados por backend)
  const ROWS_DATA = JSON.parse(document.getElementById('rows-json')?.textContent || '[]');

  function maskDocumentForDisplay(value){
    const raw = cleanMojibake(String(value || '').trim());
    if (!raw || raw === '-') return '-';
    const digits = raw.replace(/\D+/g, '');
    if (!digits) return '***';
    const visible = digits.length <= 4 ? 0 : Math.min(4, digits.length - 1);
    return '*'.repeat(digits.length - visible) + (visible ? digits.slice(-visible) : '');
  }

  function maskNameForDisplay(value){
    const words = cleanMojibake(String(value || '').trim()).match(/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+/g) || [];
    if (!words.length) return '-';
    return words.map(word => `${word.charAt(0).toUpperCase()}***`).join(' ');
  }

  function maskDateForDisplay(value){
    const raw = cleanMojibake(String(value || '').trim());
    let match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(raw);
    if (match) return `**/${String(match[2]).padStart(2, '0')}/${match[1]}`;
    match = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(raw);
    if (match) return `**/${String(match[2]).padStart(2, '0')}/${match[3]}`;
    return raw ? 'FECHA PROTEGIDA' : '-';
  }

  function isDocumentField(value){
    const key = cleanMojibake(String(value || ''))
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]/g, '');
    if (key.includes('tipo')) return false;
    return key.includes('documento') || key.includes('identificacion') || key === 'doc' || key === 'cedula';
  }

  function isBirthDateField(value){
    const key = cleanMojibake(String(value || ''))
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]/g, '');
    return key.includes('fechanacimiento') || key === 'nacimiento';
  }
  const MUNI_MAP = buildMunicipioMap(JSON.parse(document.getElementById("municipio-catalog")?.textContent || "{}"));
  function buildMunicipioMap(raw){
    const map = {};
    if (Array.isArray(raw)){
      raw.forEach((row) => {
        const code = String(row?.codigo || row?.code || row?.id || '').replace(/\D+/g, '');
        const name = cleanMojibake(String(row?.descripcion || row?.nombre || row?.name || '')).trim();
        if (!code || !name) return;
        const k5 = code.length <= 5 ? code.padStart(5, '0') : code.slice(-5);
        map[k5] = name;
        map[code] = name;
        map[code.replace(/^0+/, '') || '0'] = name;
      });
      return map;
    }
    Object.entries(raw || {}).forEach(([k, name]) => {
      const code = String(k || '').replace(/\D+/g, '');
      const nm = cleanMojibake(String(name || '')).trim();
      if (!code || !nm) return;
      const k5 = code.length <= 5 ? code.padStart(5, '0') : code.slice(-5);
      map[k5] = nm;
      map[code] = nm;
      map[code.replace(/^0+/, '') || '0'] = nm;
    });
    return map;
  }
  function cleanMojibake(s){
    const t = String(s ?? '');
    let out = t;
    if (/[ÃÂâ]/.test(t)){
      try{
        const bytes = new Uint8Array(Array.from(t, ch => ch.charCodeAt(0) & 0xFF));
        out = new TextDecoder('utf-8').decode(bytes);
      }catch(_){
        out = t;
      }
    }
    if (out.includes('\uFFFD')){
      out = out
        .replace(/C\uFFFDdigo/gi, 'Codigo')
        .replace(/M\uFFFDdico/gi, 'Medico')
        .replace(/Notificaci\uFFFDn/gi, 'Notificacion')
        .replace(/Emisi\uFFFDn/gi, 'Emision')
        .replace(/Explicaci\uFFFDn/gi, 'Explicacion')
        .replace(/Descripci\uFFFDn/gi, 'Descripcion')
        .replace(/Diagn\uFFFDstico/gi, 'Diagnostico')
        .replace(/P\uFFFDgina/gi, 'Pagina')
        .replace(/Sem\uFFFDforo/gi, 'Semaforo')
        .replace(/G\uFFFDnero/gi, 'Genero')
        .replace(/Radicaci\uFFFDn/gi, 'Radicacion')
        .replace(/\uFFFD(\d+)/g, 'x$1')
        .replace(/\uFFFD/g, '');
    }
    return out;
  }
  function fixMojibakeInNode(root){
    if (!root) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n = walker.nextNode();
    while (n){
      const raw = String(n.nodeValue || '');
      const fixed = cleanMojibake(raw);
      if (fixed !== raw) n.nodeValue = fixed;
      n = walker.nextNode();
    }
  }

  function clearNode(el){
    if (!el) return;
    while (el.firstChild) el.removeChild(el.firstChild);
  }

  function tdWithText(text){
    const td = document.createElement('td');
    td.textContent = cleanMojibake((text == null) ? '' : String(text));
    return td;
  }


  let page = 1;
  const size = document.getElementById('pg_size');
  const prev = document.getElementById('pg_prev');
  const next = document.getElementById('pg_next');
  function renderRows() {
    const limit = Number(size.value) || rows.length;
    const pages = Math.max(1, Math.ceil(rows.length / limit));
    page = Math.max(1, Math.min(page, pages));
    rows.forEach((row, i) => { row.hidden = i < (page - 1) * limit || i >= page * limit; });
    document.getElementById('pg_cur').textContent = page;
    document.getElementById('pg_total').textContent = pages;
    prev.disabled = page === 1;
    next.disabled = page === pages;
  }
  size.addEventListener('change', () => { page = 1; renderRows(); });
  prev.addEventListener('click', () => { page--; renderRows(); });
  next.addEventListener('click', () => { page++; renderRows(); });
  renderRows();
  function escapeHtml(s){ return (s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

  function getRowFromRipsModal(modalEl){
    const m = /^ripsModal(\d+)$/.exec((modalEl && modalEl.id) ? modalEl.id : '');
    if (!m) return null;
    const idx = (parseInt(m[1], 10) || 1) - 1;
    return (Array.isArray(ROWS_DATA) && idx >= 0) ? (ROWS_DATA[idx] || null) : null;
  }

  function buildDoctorsFromRow(row){
    const src = Array.isArray(row?.MEDICOS_DET) ? row.MEDICOS_DET : [];
    const seen = new Set();
    const out = [];
    src.forEach((it) => {
      const doc = cleanMojibake(String(it?.doc || it?.doc_num || '').trim());
      const docNum = String(it?.doc_num || '').replace(/\D+/g, '');
      const nombre = cleanMojibake(String(it?.nombre || '').trim());
      const key = `${(docNum || doc).toLowerCase()}|${nombre.toLowerCase()}`;
      if (!key.trim() || seen.has(key)) return;
      seen.add(key);
      out.push({
        doc: doc || docNum || '-',
        nombre: nombre || '-',
      });
    });
    return out;
  }

  function ensureMedicosPopup(){
    let modalEl = document.getElementById('medicosDetModal');
    if (modalEl) return modalEl;
    const wrap = document.createElement('div');
    wrap.innerHTML = `
      <div class="modal fade" id="medicosDetModal" tabindex="-1" aria-hidden="true">
        <div class="modal-dialog modal-lg modal-dialog-scrollable">
          <div class="modal-content">
            <div class="modal-header bg-primary text-white">
              <h5 class="modal-title" id="medicosDetTitle">Medicos</h5>
              <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Cerrar"></button>
            </div>
            <div class="modal-body">
              <div class="table-responsive">
                <table class="table table-sm table-striped align-middle mb-0">
                  <thead>
                    <tr><th>Cedula</th><th>Nombre</th></tr>
                  </thead>
                  <tbody id="medicosDetBody"></tbody>
                </table>
              </div>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-secondary btn-pill" data-bs-dismiss="modal">Cerrar</button>
            </div>
          </div>
        </div>
      </div>`;
    const node = wrap.firstElementChild;
    document.body.appendChild(node);
    modalEl = document.getElementById('medicosDetModal');
    return modalEl;
  }

  function openMedicosPopup(medicos, factura){
    const modalEl = ensureMedicosPopup();
    const ttl = modalEl.querySelector('#medicosDetTitle');
    const body = modalEl.querySelector('#medicosDetBody');
    if (ttl){
      const facTxt = cleanMojibake(String(factura || '').trim());
      ttl.textContent = facTxt ? `Medicos - ${facTxt}` : 'Medicos';
    }
    clearNode(body);
    const list = Array.isArray(medicos) ? medicos : [];
    if (!list.length){
      const tr = document.createElement('tr');
      tr.innerHTML = '<td colspan="2" class="text-muted">Sin medicos para mostrar.</td>';
      body.appendChild(tr);
    } else {
      list.forEach((m) => {
        const tr = document.createElement('tr');
        tr.appendChild(tdWithText(maskDocumentForDisplay(m?.doc || '-')));
        tr.appendChild(tdWithText(m?.nombre || '-'));
        body.appendChild(tr);
      });
    }
    bootstrap.Modal.getOrCreateInstance(modalEl).show();
  }

  function ripsSectionTone(label){
    const k = cleanMojibake(String(label || '')).toLowerCase();
    if (k.indexOf('consulta') === 0) return 'rips-sec-cons';
    if (k.indexOf('proced') === 0) return 'rips-sec-proc';
    if (k.indexOf('medic') === 0) return 'rips-sec-med';
    return 'rips-sec-otros';
  }

  function ripsSectionIcon(label){
    const k = cleanMojibake(String(label || '')).toLowerCase();
    if (k.indexOf('consulta') === 0) return 'C';
    if (k.indexOf('proced') === 0) return 'P';
    if (k.indexOf('medic') === 0) return 'M';
    return 'O';
  }

  function ripsSectionIconHtml(label){
    const k = cleanMojibake(String(label || '')).toLowerCase();
    let src = '';
    let alt = '';
    if (k.indexOf('consulta') === 0){
      src = '/static/img/consulta.png';
      alt = 'Consultas';
    } else if (k.indexOf('proced') === 0){
      src = '/static/img/procedimiento.png';
      alt = 'Procedimientos';
    } else if (k.indexOf('medic') === 0){
      src = '/static/img/medicamento.png';
      alt = 'Medicamentos';
    } else {
      src = '/static/img/otro.png';
      alt = 'Otros';
    }
    if (src){
      return `<img class="rips-sec-icon-img" src="${src}" alt="${escapeHtml(alt)}" loading="lazy" decoding="async">`;
    }
    return escapeHtml(ripsSectionIcon(label));
  }

  function normalizeRipsMetaKey(s){
    return cleanMojibake(String(s || ''))
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  function humanizeRipsMeta(k, v){
    const key = normalizeRipsMetaKey(k);
    const raw = cleanMojibake(String(v || '')).trim();
    if (!raw) return raw;

    if (isDocumentField(key)) return maskDocumentForDisplay(raw);
    if (isBirthDateField(key)) return maskDateForDisplay(raw);
    if (key === 'nombre' || key.indexOf('paciente') >= 0){
      return maskNameForDisplay(raw);
    }

    if (key.indexOf('sexo') >= 0){
      const up = raw.toUpperCase().trim();
      if (up === 'F' || up === 'FEMENINO') return 'Femenino';
      if (up === 'M' || up === 'MASCULINO') return 'Masculino';
      return raw;
    }

    if (key.indexOf('municipio') >= 0){
      if (/[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(raw)) return raw;
      const digits = raw.replace(/\D+/g, '');
      if (!digits) return raw;
      const k5 = digits.length <= 5 ? digits.padStart(5, '0') : digits.slice(-5);
      const name = MUNI_MAP[k5] || MUNI_MAP[digits] || MUNI_MAP[digits.replace(/^0+/, '') || '0'] || '';
      return name ? `${k5} - ${name}` : raw;
    }

    if (key === 'zona' || key.indexOf('zona') >= 0){
      const m = /\b(\d{1,2})\b/.exec(raw);
      const code = m ? String(m[1]).padStart(2, '0') : '';
      if (code === '01') return '01 - Rural';
      if (code === '02') return '02 - Urbana';
      return raw;
    }
    return raw;
  }

  function parseRipsLineItem(line){
    let s = cleanMojibake(String(line || ''))
      .replace(/^\s*(?:â€¢|[•\u2022\-\*])+\s*/g, '')
      .trim();
    if (!s) return null;
    const parts = s.split('|').map(x => x.trim()).filter(Boolean);
    if (!parts.length) return null;

    const main = parts.shift() || '';
    let code = '';
    let name = main;
    const mMain = /^([A-Z0-9.\-]{2,})\s*\((.+)\)\s*$/i.exec(main);
    if (mMain){
      code = (mMain[1] || '').trim();
      name = (mMain[2] || '').trim();
    }

    const fields = [];
    let amount = '';
    let date = '';
    parts.forEach((p) => {
      const pm = /\$\s*([0-9][0-9.,]*)/i.exec(p);
      if (pm){
        amount = `$ ${pm[1]}`;
        return;
      }
      let m = /^(fecha|fec)\s*:\s*(.+)$/i.exec(p);
      if (m){
        date = (m[2] || '').trim();
        return;
      }
      m = /^([^:]{1,38})\s*:\s*(.+)$/.exec(p);
      if (m){
        fields.push({ k: (m[1] || '').trim(), v: (m[2] || '').trim() });
      } else if (p){
        fields.push({ k: 'Dato', v: p });
      }
    });
    return { main, code, name, date, amount, fields };
  }

  function renderRipsSectionCards(txt, esc){
    const lines = cleanMojibake(String(txt || ''))
      .split('\n')
      .map(x => x.trim())
      .filter(Boolean);
    if (!lines.length){
      return '<div class="text-muted small">Sin registros para mostrar.</div>';
    }

    const entries = lines.map(parseRipsLineItem).filter(Boolean);
    if (!entries.length){
      const fallback = esc(lines.join('\n'));
      return `<pre class="mono small mb-0 rips-section-pre">${fallback}</pre>`;
    }

    const cards = entries.map((e) => {
      const head = e.code
        ? `<span class="rips-entry-code">${esc(e.code)}</span><span class="rips-entry-name"> (${esc(e.name || '')})</span>`
        : `<span class="rips-entry-name">${esc(e.name || e.main || '-')}</span>`;
      const fieldsHtml = e.fields.length
        ? `<div class="rips-entry-grid">${e.fields.map((f) => `<div class="rips-entry-row"><span class="k">${esc(f.k)}:</span><span class="v">${esc(humanizeRipsMeta(f.k, f.v) || '-')}</span></div>`).join('')}</div>`
        : '';
      const moneyHtml = e.amount ? `<div class="rips-entry-foot"><span class="rips-entry-money">${esc(e.amount)}</span></div>` : '';
      const dateHtml = e.date ? `<span class="rips-entry-date">${esc(e.date)}</span>` : '';
      return `
        <article class="rips-entry">
          <div class="rips-entry-head">
            <div class="rips-entry-main">${head}</div>
            ${dateHtml}
          </div>
          ${fieldsHtml}
          ${moneyHtml}
        </article>`;
    }).join('');

    return `<div class="rips-entry-list">${cards}</div>`;
  }

  function ensureRipsUI(modalEl){
    if (!modalEl || modalEl.dataset.ripsUiBuilt === '1') return;
    const pre = modalEl.querySelector('pre'); if (!pre) return;
    const raw = pre.textContent || '';

    const esc = (s)=> (s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    const sectionText = (src, title) => {
      const re = new RegExp(`\\n${title}\\s*:\\s*([\\s\\S]*?)(?=\\n(?:Consultas|Procedimientos|Medicamentos|Otros\\s+servicios\\/insumos|Total\\s+RIPS|Paciente\\s+\\d+:)\\s*:|$)`,`i`);
      const m = re.exec(src); return m ? m[1].trim() : '';
    };

    const rowData = getRowFromRipsModal(modalEl) || {};
    const prof = (raw.match(/Profesional\(es\):\s*([^\n]+)/i) || [,''])[1].trim();
    let medicosDet = buildDoctorsFromRow(rowData);
    if (!medicosDet.length && prof){
      medicosDet = Array.from(new Set(
        String(prof).split(',').map(x => cleanMojibake(x).trim()).filter(Boolean)
      )).map((nombre) => ({ doc: '-', nombre }));
    }

    const idxs = [];
    let m; const rePac = /(^|\n)Paciente\s+(\d+)\s*:/gi;
    while ((m = rePac.exec(raw))) idxs.push({start: m.index + (m[1]?m[1].length:0), num: m[2]});
    if (!idxs.length){ idxs.push({start:0, num:1}); }

    const ui = document.createElement('div'); ui.className = 'rips-ui';

    if (prof || medicosDet.length){
      const medicosCnt = medicosDet.length;
      ui.insertAdjacentHTML('beforeend',
        `<div class="rips-info d-flex justify-content-between align-items-center gap-2">
          <div>
            <div class="small text-muted">Profesional(es)</div>
            <div class="fw-semibold">${medicosCnt} medico(s)</div>
          </div>
          ${medicosCnt ? '<button type="button" class="btn btn-sm btn-outline-primary btn-pill js-ver-medicos">Ver medicos</button>' : ''}
        </div>`);
      const b = ui.querySelector('.js-ver-medicos');
      if (b){
        b.addEventListener('click', () => openMedicosPopup(medicosDet, rowData?.FACTURA || ''));
      }
    }

    const total = (raw.match(/Total\s+RIPS\s*:\s*([^\n]+)/i) || [,''])[1].trim();
    if (total){
      ui.insertAdjacentHTML('beforeend',
        `<div><span class="rips-total-chip">Total RIPS: ${escapeHtml(total)}</span></div>`);
    }

    const accId = `rips-acc-${modalEl.id}`;
    const wrap = document.createElement('div'); wrap.className = 'accordion rips-ac'; wrap.id = accId;

    for (let i=0;i<idxs.length;i++){
      const start = idxs[i].start;
      const end   = (i+1<idxs.length) ? idxs[i+1].start : raw.length;
      const block = raw.slice(start, end);

      const headerPart = block.split(/\n(?:Consultas|Procedimientos|Medicamentos|Otros\s+servicios\/insumos|Total\s+RIPS)\s*:/i)[0] || '';
      const headLines = (headerPart.match(/^\s*-\s.*$/gm) || []).map(s=>s.replace(/^\s*-\s*/, '').trim());
      const metaPairs = [];
      headLines.forEach((ln)=>{
        String(ln || '').split('|').forEach((part)=>{
          const p = part.trim();
          if (!p) return;
          const m = /^([^:]+):\s*(.*)$/.exec(p);
          if (m){
            const kMeta = m[1].trim();
            const vMeta = humanizeRipsMeta(kMeta, (m[2] || '').trim());
            metaPairs.push({ k: kMeta, v: vMeta });
          } else {
            metaPairs.push({ k: 'Dato', v: p });
          }
        });
      });
      const headHtml = metaPairs.length
        ? `<ul class="rips-meta-list">${metaPairs.map(x => `<li><span class="k">${esc(x.k)}:</span><span class="v">${esc(x.v || '-')}</span></li>`).join('')}</ul>`
        : `<div class="text-muted small">Sin datos demograficos.</div>`;

      const txtC = sectionText(block, 'Consultas');
      const txtP = sectionText(block, 'Procedimientos');
      const txtM = sectionText(block, 'Medicamentos');
      const txtO = sectionText(block, 'Otros servicios/insumos');

      const pId = `${accId}-p${i+1}`;
      const li = document.createElement('div');
      li.className = 'accordion-item rips-paciente-item';
      const openPac = false;

      li.innerHTML = `
        <h2 class="accordion-header" id="${pId}-h">
          <button class="accordion-button${openPac ? '' : ' collapsed'}" type="button" data-bs-toggle="collapse"
                  data-bs-target="#${pId}-c">
            Paciente ${idxs[i].num}
          </button>
        </h2>
        <div id="${pId}-c" class="accordion-collapse collapse${openPac ? ' show' : ''}" data-bs-parent="#${accId}">
          <div class="accordion-body">
            ${headHtml}
            <div class="accordion mt-2" id="${pId}-sub"></div>
          </div>
        </div>`;
      wrap.appendChild(li);

      const sub = li.querySelector(`#${pId}-sub`);

      const sections = [
        ['Consultas','Consultas',txtC],
        ['Procedimientos','Procedimientos',txtP],
        ['Medicamentos','Medicamentos',txtM],
        ['Otros servicios/insumos','Otros servicios/insumos',txtO]
      ];
      sections.forEach(([key,label,txt], j)=>{
        if (!txt) return;
        const sid = `${pId}-s${j}`;
        const bodyHtml = renderRipsSectionCards(txt, esc);
        const tone = ripsSectionTone(label);
        const iconHtml = ripsSectionIconHtml(label);
        const count = cleanMojibake(String(txt || '')).split('\n').map(x => x.trim()).filter(Boolean).length;
        const openSec = i === 0 && j === 0;
        const item = document.createElement('div');
        item.className = `accordion-item rips-sec-item ${tone}`;
        item.innerHTML = `
          <h2 class="accordion-header" id="${sid}-h">
            <button class="accordion-button rips-sec-btn ${tone}${openSec ? '' : ' collapsed'}" type="button" data-bs-toggle="collapse"
                    data-bs-target="#${sid}-c">
              <span class="rips-sec-left"><span class="rips-sec-icon">${iconHtml}</span><span>${label}</span></span>
              <span class="rips-sec-count">${count}</span>
            </button>
          </h2>
          <div id="${sid}-c" class="accordion-collapse collapse${openSec ? ' show' : ''}" data-bs-parent="#${pId}-sub">
            <div class="accordion-body">${bodyHtml}</div>
          </div>`;
        sub.appendChild(item);
      });
    }

    const tools = document.createElement('div');
    tools.className = 'text-end';
    tools.innerHTML = `<button type="button" class="btn btn-sm btn-outline-secondary btn-pill">Ver texto original (dato sensible)</button>`;
    tools.querySelector('button').addEventListener('click', ()=> pre.classList.toggle('d-none'));

    ui.appendChild(wrap);
    ui.appendChild(tools);

    pre.classList.add('d-none','rips-raw');
    pre.parentNode.insertBefore(ui, pre);

    modalEl.dataset.ripsUiBuilt = '1';
  }

  function parseXmlText(raw){
    const out = {
      factura: '', fecha: '', total: '',
      eps: '', nit: '', contrato: '', paciente: ''
    };
    const lines = cleanMojibake(String(raw || ''))
      .replace(/\r/g, '')
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean);

    lines.forEach((ln) => {
      let m;
      m = /^factura\s*:\s*(.+)$/i.exec(ln);
      if (m){ out.factura = m[1].trim(); return; }

      m = /^fecha\s+emi(?:sion|si[oó]n)\s*:\s*(.+)$/i.exec(ln);
      if (m){ out.fecha = m[1].trim(); return; }

      m = /^total\s*:\s*(.+)$/i.exec(ln);
      if (m){ out.total = m[1].trim(); return; }

      m = /^eps\s*:\s*(.+)$/i.exec(ln);
      if (m){
        const v = m[1].trim();
        const mN = /^(.*?)\s*\(\s*NIT\s*([^)]+)\)\s*$/i.exec(v);
        if (mN){
          out.eps = (mN[1] || '').trim();
          out.nit = (mN[2] || '').trim();
        } else {
          out.eps = v;
        }
        return;
      }

      m = /^contrato\s*:\s*(.+)$/i.exec(ln);
      if (m){ out.contrato = m[1].trim(); return; }

      m = /^paciente(?:\s*\(xml\))?\s*:\s*(.+)$/i.exec(ln);
      if (m){ out.paciente = m[1].trim(); }
    });
    return out;
  }

  function ensureXmlUI(modalEl){
    if (!modalEl || modalEl.dataset.xmlUiBuilt === '1') return;
    const pre = modalEl.querySelector('pre');
    if (!pre) return;

    const rowData = (() => {
      const m = /^xmlModal(\d+)$/.exec((modalEl && modalEl.id) ? modalEl.id : '');
      if (!m) return null;
      const idx = (parseInt(m[1], 10) || 1) - 1;
      return (Array.isArray(ROWS_DATA) && idx >= 0) ? (ROWS_DATA[idx] || null) : null;
    })();
    const factTipo = String(rowData?.FACT_TIPO || '').trim().toUpperCase();
    const hidePaciente = (factTipo === 'CAPITA');

    const d = parseXmlText(pre.textContent || '');
    const val = (v) => {
      const t = cleanMojibake(String(v || '').trim());
      return t ? escapeHtml(t) : '-';
    };

    const ui = document.createElement('div');
    ui.className = 'xml-ui';

    const c1 = document.createElement('div');
    c1.className = 'xml-card';
    c1.innerHTML = `
      <div class="xml-title">Resumen XML</div>
      <div class="xml-grid">
        <div class="xml-field"><div class="k">Factura</div><div class="v">${val(d.factura)}</div></div>
        <div class="xml-field"><div class="k">Fecha emision</div><div class="v">${val(d.fecha)}</div></div>
        <div class="xml-field xml-total"><div class="k">Total</div><div class="v">${val(d.total)}</div></div>
        <div class="xml-field"><div class="k">Contrato</div><div class="v">${val(d.contrato)}</div></div>
      </div>`;
    ui.appendChild(c1);

    const c2 = document.createElement('div');
    c2.className = 'xml-card';
    c2.innerHTML = `
      <div class="xml-title">${hidePaciente ? 'Entidad' : 'Entidad y paciente'}</div>
      <div class="xml-grid">
        <div class="xml-field"><div class="k">EPS</div><div class="v">${val(d.eps)}</div></div>
        <div class="xml-field"><div class="k">NIT</div><div class="v">${val(d.nit)}</div></div>
      </div>
      ${(!hidePaciente && String(d.paciente || '').trim()) ? `<div class="xml-pills mt-2">
        <span class="xml-pill"><b>Paciente:</b> ${val(maskNameForDisplay(d.paciente))}</span>
      </div>` : ''}`;
    ui.appendChild(c2);

    const tools = document.createElement('div');
    tools.className = 'text-end';
    tools.innerHTML = '<button type="button" class="btn btn-sm btn-outline-secondary btn-pill">Ver texto original (dato sensible)</button>';
    tools.querySelector('button')?.addEventListener('click', () => pre.classList.toggle('d-none'));
    ui.appendChild(tools);

    pre.classList.add('d-none', 'xml-raw');
    pre.parentNode.insertBefore(ui, pre);
    modalEl.dataset.xmlUiBuilt = '1';
  }

  function parseCuvText(raw){
    const out = {
      numFactura: '',
      resultState: '',
      cuv: '',
      fecha: '',
      notifs: []
    };
    const lines = cleanMojibake(String(raw || ''))
      .replace(/\r/g, '')
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean);

    let inNotifs = false;
    let curSource = '';

    lines.forEach((lnRaw) => {
      const ln = String(lnRaw || '').trim();
      if (!ln) return;

      if (!inNotifs){
        let m;
        m = /^numfactura\s*:\s*(.+)$/i.exec(ln);
        if (m){ out.numFactura = m[1].trim(); return; }
        m = /^resultstate\s*:\s*(.+)$/i.exec(ln);
        if (m){ out.resultState = m[1].trim(); return; }
        m = /^cuv\s*:\s*(.+)$/i.exec(ln);
        if (m){ out.cuv = m[1].trim(); return; }
        m = /^fecha\s+radicaci(?:on|o?n)\s*:\s*(.+)$/i.exec(ln);
        if (m){ out.fecha = m[1].trim(); return; }
        if (/^notificaciones\s*:/i.test(ln)){ inNotifs = true; }
        return;
      }

      if (/^sin\s+notificaciones\.?$/i.test(ln)) return;

      const srcMatch = /^[-*•\u2022]?\s*([^:\[\]]{2,80})\s*:\s*$/i.exec(ln);
      if (srcMatch){
        const src = (srcMatch[1] || '').trim();
        if (src && !/^obs$|^campo$/i.test(src)){
          curSource = src;
          return;
        }
      }

      const item = ln.replace(/^(?:\s*(?:â€¢|[•\u2022\-\*]))+\s*/g, '').trim();
      if (!item) return;

      let code = '';
      let body = item;
      const mCode = /^\[([A-Z]{3}\d{3})\]\s*(.*)$/i.exec(item);
      if (mCode){
        code = String(mCode[1] || '').toUpperCase();
        body = (mCode[2] || '').trim();
      }

      let obs = '';
      let campo = '';
      const mObs = /\|\s*Obs\s*:\s*([^|]+)(?=\||$)/i.exec(body);
      if (mObs) obs = (mObs[1] || '').trim();
      const mCampo = /\|\s*Campo\s*:\s*(.+)$/i.exec(body);
      if (mCampo) campo = (mCampo[1] || '').trim();
      const desc = body.split(/\|\s*Obs\s*:|\|\s*Campo\s*:/i)[0].trim();

      out.notifs.push({
        source: curSource || 'Rips',
        code,
        desc,
        obs,
        campo
      });
    });

    return out;
  }

  function extractUserIdxFromPath(path){
    const m = /usuarios\[(\d+)\]/i.exec(String(path || ''));
    if (!m) return null;
    const n = parseInt(m[1], 10);
    return Number.isFinite(n) ? (n + 1) : null; // mostrar 1-based
  }

  function userLabelFromRow(rowData, userIdx){
    if (!Number.isFinite(userIdx) || userIdx < 1) return 'General';
    const users = rowData?.RIPS_USERS || rowData?.rips_users || [];
    const u = Array.isArray(users) ? users[userIdx - 1] : null;
    if (!u) return `Usuario ${userIdx}`;
    const doc = cleanMojibake(String(
      u.doc || u.documento || u.numDocumento || u.numeroDocumento || u.identificacion || ''
    ).trim());
    return doc ? `Usuario ${userIdx} (${maskDocumentForDisplay(doc)})` : `Usuario ${userIdx}`;
  }

  function buildCuvEntriesFromRow(rowData){
    const codes = Array.isArray(rowData?.CUV_CODES) ? rowData.CUV_CODES : [];
    const out = [];
    codes.forEach((c) => {
      const code = String(c?.code || '').toUpperCase();
      const title = cleanMojibake(String(c?.title || 'Validacion por campo'));
      const ai = cleanMojibake(String(c?.ai || c?.explain || ''));
      const examples = Array.isArray(c?.examples) ? c.examples : [];
      if (!examples.length){
        out.push({
          userIdx: null, code, title, ai,
          fuente: '', path: '', obs: '', descripcion: ''
        });
        return;
      }
      examples.forEach((ex) => {
        out.push({
          userIdx: extractUserIdxFromPath(ex?.path || ''),
          code,
          title,
          ai,
          fuente: cleanMojibake(String(ex?.fuente || '')),
          path: cleanMojibake(String(ex?.path || '')),
          obs: cleanMojibake(String(ex?.obs || '')),
          descripcion: cleanMojibake(String(ex?.descripcion || '')),
          valorRips: cleanMojibake(String(ex?.valor_rips || ex?.valorRips || '')),
          correccionRips: cleanMojibake(String(ex?.correccion_sugerida || ex?.correccionSugerida || ''))
        });
      });
    });
    return out;
  }

  function prettyPathLabel(path){
    const p = cleanMojibake(String(path || '').trim());
    if (!p) return '';
    let s = p
      .replace(/usuarios\[\d+\]/gi, 'usuario')
      .replace(/servicios/gi, 'servicios')
      .replace(/consultas/gi, 'consultas')
      .replace(/procedimientos/gi, 'procedimientos')
      .replace(/medicamentos/gi, 'medicamentos')
      .replace(/tipoUsuario/gi, 'tipo de usuario')
      .replace(/codConsulta/gi, 'codigo consulta')
      .replace(/codProcedimiento/gi, 'codigo procedimiento')
      .replace(/codTecnologiaSalud/gi, 'codigo tecnologia')
      .replace(/concentracionMedicamento/gi, 'concentracion medicamento')
      .replace(/unidadMedida/gi, 'unidad medida');
    s = s.replace(/\.+/g, ' > ');
    return s;
  }

  function explainCuvEntry(e){
    const code = String(e?.code || '').toUpperCase();
    const desc = cleanMojibake(String(e?.descripcion || e?.ai || '')).trim();
    const obs  = cleanMojibake(String(e?.obs || '')).trim();
    const pathRaw = cleanMojibake(String(e?.path || '')).trim();
    const pathUi = prettyPathLabel(pathRaw);
    const rawValorRips = cleanMojibake(String(e?.valorRips || e?.valor_rips || '')).trim();
    const rawCorreccionRips = cleanMojibake(String(e?.correccionRips || e?.correccion_rips || '')).trim();
    const sensitivePath = isDocumentField(pathRaw);
    const birthDatePath = isBirthDateField(pathRaw);
    const valorRips = (sensitivePath && rawValorRips)
      ? maskDocumentForDisplay(rawValorRips)
      : (birthDatePath && rawValorRips) ? maskDateForDisplay(rawValorRips) : rawValorRips;
    const correccionRips = (sensitivePath && rawCorreccionRips)
      ? maskDocumentForDisplay(rawCorreccionRips)
      : (birthDatePath && rawCorreccionRips) ? maskDateForDisplay(rawCorreccionRips) : rawCorreccionRips;

    const defaults = {
      message: desc || 'El validador CUV detecto un dato que no cumple la regla.',
      meaning: 'Hay una inconsistencia entre los datos enviados y la regla de validacion.',
      check: pathUi || 'Revise el dato reportado en RIPS/XML para este usuario.',
      action: 'Corrija el dato en el origen y vuelva a procesar.',
      ripsFix: 'Revise el campo indicado en RIPS y actualice el valor segun la referencia del CUV.'
    };

    const map = {
      RVC005: {
        message: 'El tipo de usuario no coincide con la cobertura informada en la factura/XML.',
        meaning: 'El tipo de usuario no coincide con la cobertura o plan reportado en la factura.',
        check: pathUi || 'Valide tipo de usuario contra plan/cobertura en XML.',
        action: 'Ajuste tipo de usuario o cobertura para que queden coherentes.',
        ripsFix: 'Corrija tipoUsuario en RIPS para que coincida con cobertura/plan del XML.'
      },
      RVC019: {
        message: 'El CUPS informado no cumple la regla frente al diagnostico principal.',
        meaning: 'El codigo CUPS no cumple la regla esperada frente al diagnostico principal.',
        check: pathUi || 'Revise codigo de consulta/procedimiento y diagnostico principal.',
        action: 'Use un CUPS compatible con el diagnostico o ajuste el diagnostico principal.',
        ripsFix: 'Actualice codConsulta/codProcedimiento o diagnostico principal para que sean compatibles.'
      },
      RVC059: {
        message: 'El CUPS reportado no coincide con su grupo/finalidad/causa.',
        meaning: 'El CUPS reportado no coincide con grupo de servicio/finalidad/causa.',
        check: pathUi || 'Revise grupo de servicio, finalidad y causa junto al CUPS.',
        action: 'Alinee CUPS con la tabla de referencia para esa combinacion.',
        ripsFix: 'Corrija CUPS/finalidad/causa en RIPS segun la combinacion valida.'
      },
      RVC063: {
        message: 'El medicamento no valida contra el catalogo oficial (IUM/CUM).',
        meaning: 'El medicamento reportado no valida contra catalogo oficial (IUM/CUM).',
        check: pathUi || 'Revise codigo de tecnologia o presentacion del medicamento.',
        action: 'Corrija el codigo del medicamento segun catalogo vigente.',
        ripsFix: 'Reemplace codTecnologiaSalud por un codigo IUM/CUM valido.'
      },
      RVC065: {
        message: 'El dato de concentracion/unidad no aplica para el tipo de medicamento reportado.',
        meaning: 'El campo de concentracion/unidad de medicamento no cumple la regla para el concepto.',
        check: pathUi || 'Valide concepto de recobro y estructura de campos del medicamento.',
        action: 'Ajuste concentracion/unidad segun regla del concepto aplicado.',
        ripsFix: 'Ajuste concentracion/unidad. Para algunos conceptos (01/02/04) puede ir en null.'
      }
    };

    const base = map[code] || defaults;
    return {
      message: base.message || defaults.message,
      meaning: base.meaning || defaults.meaning,
      check: base.check || defaults.check,
      action: base.action || defaults.action,
      ripsCurrent: valorRips || 'No disponible para esta ruta.',
      ripsFix: correccionRips || base.ripsFix || defaults.ripsFix,
      obs,
      pathRaw,
      pathUi
    };
  }

  function renderCuvCodesByUser(modalEl, rowData){
    const pane = modalEl?.querySelector('.cuv-codes-pane');
    if (!pane || pane.dataset.byUserBuilt === '1') return;

    const esc = (s) => escapeHtml(cleanMojibake(String(s || '')));
    const entries = buildCuvEntriesFromRow(rowData);
    if (!entries.length){
      pane.innerHTML = '<div class="text-muted">Sin errores para mostrar.</div>';
      pane.dataset.byUserBuilt = '1';
      return;
    }

    const groups = new Map();
    entries.forEach((e) => {
      const key = Number.isFinite(e.userIdx) ? `u:${e.userIdx}` : 'general';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(e);
    });

    const keys = Array.from(groups.keys()).sort((a, b) => {
      if (a === 'general') return 1;
      if (b === 'general') return -1;
      return parseInt(a.slice(2), 10) - parseInt(b.slice(2), 10);
    });

    const accId = `acc-users-${modalEl.id}`;
    let html = `<div class="cuv-user-wrap"><div class="cuv-title mb-2">Errores por usuario</div><div class="accordion cuv-user-acc" id="${accId}">`;
    keys.forEach((k, i) => {
      const arr = groups.get(k) || [];
      const userIdx = k.startsWith('u:') ? parseInt(k.slice(2), 10) : null;
      const head = userLabelFromRow(rowData, userIdx);
      const itemId = `${accId}-${i}`;
      html += `
        <div class="accordion-item">
          <h2 class="accordion-header" id="${itemId}-h">
            <button class="accordion-button collapsed" type="button" data-bs-toggle="collapse" data-bs-target="#${itemId}-c">
              <span class="badge bg-primary me-2">${esc(head)}</span>
              <span class="text-muted small">${arr.length} error(es)</span>
            </button>
          </h2>
          <div id="${itemId}-c" class="accordion-collapse collapse" data-bs-parent="#${accId}">
            <div class="accordion-body">`;
      arr.forEach((e) => {
        const desc = e.descripcion || e.ai || '';
        const ex = explainCuvEntry(e);
        html += `
              <div class="cuv-user-err">
                <div class="cuv-notif-top">
                  ${e.code ? `<span class="cuv-code-badge">${esc(e.code)}</span>` : ''}
                  <span class="small fw-semibold">${esc(e.title)}</span>
                  ${e.fuente ? `<span class="cuv-src-badge">${esc(e.fuente)}</span>` : ''}
                </div>
                <div class="cuv-help mt-2">
                  <div class="cuv-help-row"><span class="cuv-help-k">Mensaje CUV</span><span class="cuv-help-v">${esc(desc || ex.message)}</span></div>
                  <div class="cuv-help-row"><span class="cuv-help-k">Que significa</span><span class="cuv-help-v">${esc(ex.meaning)}</span></div>
                  <div class="cuv-help-row"><span class="cuv-help-k">Que revisar</span><span class="cuv-help-v">${esc(ex.check)}</span></div>
                  <div class="cuv-help-row"><span class="cuv-help-k">Accion sugerida</span><span class="cuv-help-v">${esc(ex.action)}</span></div>
                  <div class="cuv-help-row"><span class="cuv-help-k">Valor actual en RIPS</span><span class="cuv-help-v">${esc(ex.ripsCurrent)}</span></div>
                  <div class="cuv-help-row"><span class="cuv-help-k">Como corregir en RIPS</span><span class="cuv-help-v">${esc(ex.ripsFix)}</span></div>
                  ${ex.obs ? `<div class="cuv-help-row"><span class="cuv-help-k">Referencia CUV</span><span class="cuv-help-v">${esc(ex.obs)}</span></div>` : ''}
                  ${ex.pathUi ? `<div class="cuv-help-row"><span class="cuv-help-k">Campo</span><span class="cuv-help-v">${esc(ex.pathUi)}</span></div>` : ''}
                  ${ex.pathRaw && ex.pathRaw !== ex.pathUi ? `<div class="cuv-help-row"><span class="cuv-help-k">Ruta tecnica</span><span class="cuv-help-v"><span class="cuv-path">${esc(ex.pathRaw)}</span></span></div>` : ''}
                </div>
              </div>`;
      });
      html += `
            </div>
          </div>
        </div>`;
    });
    html += '</div></div>';

    pane.innerHTML = html;
    pane.dataset.byUserBuilt = '1';
  }

  function ensureCuvUI(modalEl){
    if (!modalEl || modalEl.dataset.cuvUiBuilt === '1') return;
    const pane = modalEl.querySelector('.cuv-text-pane');
    const pre = pane?.querySelector('pre');
    if (!pane || !pre) return;

    const rowData = (() => {
      const m = /^cuvModal(\d+)$/.exec((modalEl && modalEl.id) ? modalEl.id : '');
      if (!m) return null;
      const idx = (parseInt(m[1], 10) || 1) - 1;
      return (Array.isArray(ROWS_DATA) && idx >= 0) ? (ROWS_DATA[idx] || null) : null;
    })();

    const d = parseCuvText(pre.textContent || '');
    const val = (v) => {
      const t = cleanMojibake(String(v || '').trim());
      return t ? escapeHtml(t) : '-';
    };

    const rs = String(d.resultState || '').trim().toLowerCase();
    const ok = /^(true|ok|aprobado|success|1)$/i.test(rs);
    const rsClass = ok ? 'cuv-state-ok' : 'cuv-state-bad';

    const ui = document.createElement('div');
    ui.className = 'cuv-ui';

    const c1 = document.createElement('div');
    c1.className = 'cuv-card';
    c1.innerHTML = `
      <div class="cuv-title">Resumen CUV</div>
      <div class="cuv-grid">
        <div class="cuv-field"><div class="k">Factura</div><div class="v">${val(d.numFactura || rowData?.FACTURA || '')}</div></div>
        <div class="cuv-field"><div class="k">Estado</div><div class="v ${rsClass}">${val(d.resultState)}</div></div>
        <div class="cuv-field"><div class="k">Codigo CUV</div><div class="v">${val(d.cuv)}</div></div>
      </div>`;
    ui.appendChild(c1);

    const codes = Array.isArray(rowData?.CUV_CODES) ? rowData.CUV_CODES : [];
    const chips = [];
    if (codes.length){
      codes.forEach((c) => {
        const code = String(c?.code || '').toUpperCase();
        const count = parseInt(c?.count || 0, 10) || 0;
        if (!code) return;
        chips.push(`<span class="cuv-chip"><b>${escapeHtml(code)}</b> x${count}</span>`);
      });
    } else if (d.notifs.length){
      const cc = new Map();
      d.notifs.forEach((n) => {
        const k = String(n.code || '').toUpperCase();
        if (!k) return;
        cc.set(k, (cc.get(k) || 0) + 1);
      });
      cc.forEach((v, k) => chips.push(`<span class="cuv-chip"><b>${escapeHtml(k)}</b> x${v}</span>`));
    }
    if (chips.length){
      const c2 = document.createElement('div');
      c2.className = 'cuv-card';
      c2.innerHTML = `<div class="cuv-title">Codigos detectados</div><div class="cuv-chip-wrap">${chips.join('')}</div>`;
      ui.appendChild(c2);
    }

    const c3 = document.createElement('div');
    c3.className = 'cuv-card';
    c3.innerHTML = '<div class="cuv-title">Notificaciones</div>';
    if (!d.notifs.length){
      const e = document.createElement('div');
      e.className = 'text-muted small';
      e.textContent = 'Sin notificaciones para mostrar.';
      c3.appendChild(e);
    } else {
      const list = document.createElement('div');
      list.className = 'cuv-notif-list';
      d.notifs.forEach((n) => {
        const it = document.createElement('div');
        it.className = 'cuv-notif';
        it.innerHTML = `
          <div class="cuv-notif-top">
            ${n.code ? `<span class="cuv-code-badge">${escapeHtml(n.code)}</span>` : ''}
            ${n.source ? `<span class="cuv-src-badge">${escapeHtml(n.source)}</span>` : ''}
          </div>
          <div class="small">${val(n.desc)}</div>
          ${n.obs ? `<div class="small text-muted mt-1"><b>Obs:</b> ${val(n.obs)}</div>` : ''}
          ${n.campo ? `<div class="mt-1"><span class="cuv-path">${val(n.campo)}</span></div>` : ''}`;
        list.appendChild(it);
      });
      c3.appendChild(list);
    }
    ui.appendChild(c3);

    const tools = document.createElement('div');
    tools.className = 'text-end';
    tools.innerHTML = '<button type="button" class="btn btn-sm btn-outline-secondary btn-pill">Ver texto original (dato sensible)</button>';
    tools.querySelector('button')?.addEventListener('click', () => pre.classList.toggle('d-none'));
    ui.appendChild(tools);

    pre.classList.add('d-none', 'cuv-raw');
    pre.parentNode.insertBefore(ui, pre);
    renderCuvCodesByUser(modalEl, rowData || {});
    modalEl.dataset.cuvUiBuilt = '1';
  }

document.addEventListener('shown.bs.modal', function(ev){
  var el = ev.target;
  if (el && el.id && /^ripsModal/.test(el.id)) ensureRipsUI(el);
  if (el && el.id && /^xmlModal/.test(el.id)) ensureXmlUI(el);
  if (el && el.id && /^cuvModal/.test(el.id)) ensureCuvUI(el);
}, true);
});
