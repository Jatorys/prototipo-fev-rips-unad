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
  document.addEventListener('informe:instant-ready', function(){ fixMojibakeInNode(document.body); }, true);
  document.addEventListener('informe:refreshed', function(){ fixMojibakeInNode(document.body); }, true);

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


  // ===== Top 10 desde servidor (compatibilidad) =====
  const TOP10_CIE_RAW = JSON.parse(document.getElementById('top10-data')?.textContent || '[]');
  const TOP10_CIE_SERVER = Array.isArray(TOP10_CIE_RAW)
    ? TOP10_CIE_RAW.map(x => ({
        code: String(x.codigo || x.code || '').toUpperCase(),
        label: x.etiqueta || ((x.codigo || x.code || '') + (x.nombre ? ' - ' + x.nombre : '')),
        count: parseInt(x.veces || x.count || 0, 10) || 0
      }))
    : [];

  const TOP10_FIN_RAW = JSON.parse(document.getElementById('top10-fin-data')?.textContent || '[]');
  const TOP10_FIN_SERVER = Array.isArray(TOP10_FIN_RAW)
    ? TOP10_FIN_RAW.map(x => ({
        code: String(x.codigo || x.code || '').padStart(2,'0'),
        label: x.etiqueta || (String(x.codigo || x.code || '').padStart(2,'0') + (x.nombre ? ' - ' + x.nombre : '')),
        count: parseInt(x.veces || x.count || 0, 10) || 0
      }))
    : [];

  /* ===== Carga catÃ¡logos (inyectados por backend) ===== */
  const CIE10_RAW = JSON.parse(document.getElementById('cie10-catalog')?.textContent || '{}');
  const FIN_RAW   = JSON.parse(document.getElementById('fin-catalog')?.textContent || '{}');
  const CUPS_RAW  = JSON.parse(document.getElementById('cups-catalog')?.textContent || '{}');
  const MUNI_RAW  = JSON.parse(document.getElementById('municipio-catalog')?.textContent || '{}');

  let CIE10_MAP = {}, FIN_MAP = {}, CUPS_MAP = {}, MUNI_MAP = buildMunicipioMap(MUNI_RAW), catalogsLoaded = false;

  // Nombres detectados directamente del texto del RIPS (fallback al catÃ¡logo)
  let cupsNameTextMap = new Map();

  function buildCIE10Map(raw){
    const map = {};
    Object.entries(raw || {}).forEach(([k,name])=>{
      if (!k) return;
      const codeNoDot = String(k).toUpperCase().replace(/\./g,'');
      const nm = String(name||'').trim();
      if (!nm) return;
      map[codeNoDot] = nm;
      const dotted = codeNoDot.length > 3 ? (codeNoDot.slice(0,3)+'.'+codeNoDot.slice(3)) : codeNoDot;
      map[dotted] = nm;
    });
    return map;
  }
  function buildFinMap(raw){
    const map = {};
    Object.entries(raw || {}).forEach(([k,name])=>{
      const code = String(k||'').padStart(2,'0');
      map[code] = String(name||'').trim();
    });
    return map;
  }
  function buildCupsMap(raw){
    const map = {};
    Object.entries(raw || {}).forEach(([k,name])=>{
      const key = String(k||'').toUpperCase().replace(/\s+/g,'');
      if (key) map[key] = String(name||'').trim();
    });
    return map;
  }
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
  async function ensureCatalogs(){
    if (catalogsLoaded) return;
    CIE10_MAP = buildCIE10Map(CIE10_RAW);
    FIN_MAP   = buildFinMap(FIN_RAW);
    CUPS_MAP  = buildCupsMap(CUPS_RAW);
    MUNI_MAP  = buildMunicipioMap(MUNI_RAW);
    catalogsLoaded = true;
  }

  // Helpers de etiquetas con catÃ¡logos locales
  function labelDxFallback(code){
    if(!code) return '';
    const C = String(code).toUpperCase().replace(/\s+/g,'');
    const nameRaw = CIE10_MAP[C] || CIE10_MAP[C.replace('.','')] ||
                    CIE10_MAP[(C.length>3 ? (C.slice(0,3)+'.'+C.slice(3)) : C)] || '';
    const name = cleanMojibake(nameRaw);
    return name ? `${C.replace('.','')} - ${name}` : C.replace('.','');
  }
  function labelFin(code){
    const k = String(code||'').padStart(2,'0');
    const name = cleanMojibake(FIN_MAP[k] || '');
    return name ? `${k} - ${name}` : `Finalidad ${k}`;
  }
  function labelCups(code){
    const k = String(code||'').toUpperCase().replace(/\s+/g,'');
    const nm = cupsName(k);
    return nm ? `${k} - ${nm}` : k;
  }
  function cupsName(code){
    const k = String(code||'').toUpperCase().replace(/\s+/g,'');
    return cleanMojibake(cupsNameTextMap.get(k) || CUPS_MAP[k] || '');
  }

  // ====== refs UI ======
  const $eps     = document.getElementById('f_eps');
  const $factura = document.getElementById('f_factura');
  const $medico  = document.getElementById('f_medico');
  const $code    = document.getElementById('f_code');
  const $paciente = document.getElementById('f_paciente');
  if ($paciente) { $paciente.addEventListener('input', () => applyFilters()); }
  const $ok      = document.getElementById('f_ok');
  const $warn    = document.getElementById('f_warn');
  const $err     = document.getElementById('f_err');
  const $conMed  = document.getElementById('f_con_medico');
  const $clear   = document.getElementById('f_clear');
  const $vis     = document.getElementById('f_visibles');
  const $tot     = document.getElementById('f_totales');

  const $pgSize  = document.getElementById('pg_size');
  const $pgPrev  = document.getElementById('pg_prev');
  const $pgNext  = document.getElementById('pg_next');
  const $pgCur   = document.getElementById('pg_cur');
  const $pgTotal = document.getElementById('pg_total');

  const $sumV = document.getElementById('sum_v');
  const $sumA = document.getElementById('sum_a');
  const $sumR = document.getElementById('sum_r');
  const $sumVp = document.getElementById('sum_vp');
  const $sumAp = document.getElementById('sum_ap');
  const $sumRp = document.getElementById('sum_rp');
  const $sumCoin = document.getElementById('sum_coinciden');
  const $tbCodigos = document.getElementById('tbCodigos');
  const $tbMedicos = document.getElementById('tbMedicos');
  const $chCanvas = document.getElementById('chartSemaforo');

  const $sumCONS = document.getElementById('sum_cons');
  const $sumCONSp = document.getElementById('sum_consp');
  const $sumPROC = document.getElementById('sum_proc');
  const $sumPROCp = document.getElementById('sum_procp');
  const $sumMEDS = document.getElementById('sum_meds');
  const $sumMEDSp = document.getElementById('sum_medsp');
  const $sumVAL  = document.getElementById('sum_val');
  const $tbCieCons = document.getElementById('tb_cie_cons');
  const $tbCieProc = document.getElementById('tb_cie_proc');
  const $tbFinCons = document.getElementById('tb_fin_cons');
  const $tbFinProc = document.getElementById('tb_fin_proc');
  const $tbConsCap  = document.getElementById('tb_cons_capita');
  const $tbConsEvt  = document.getElementById('tb_cons_evento');
  const $tbConsBoth = document.getElementById('tb_cons_ambas');
  const $tbProcCap  = document.getElementById('tb_proc_capita');
  const $tbProcEvt  = document.getElementById('tb_proc_evento');
  const $tbProcBoth = document.getElementById('tb_proc_ambas');
  let $btnDownloadConsAll = document.getElementById('btn_download_cons_all');
  const $btnDownloadConsBackend = document.getElementById('btn_download_cons_all_backend');
  const $btnDownloadProcBackend = document.getElementById('btn_download_proc_all_backend');
  const $tbZonaCap  = document.getElementById('tb_zona_capita');
  const $tbZonaEvt  = document.getElementById('tb_zona_evento');
  const $tbZonaBoth = document.getElementById('tb_zona_ambas');
  const $tbMunCap  = document.getElementById('tb_mun_capita');
  const $tbMunEvt  = document.getElementById('tb_mun_evento');
  const $tbMunBoth = document.getElementById('tb_mun_ambas');
  const $svcC = document.getElementById('f_svc_c');
  const $svcP = document.getElementById('f_svc_p');
  const $svcM = document.getElementById('f_svc_m');
  const $svcO = document.getElementById('f_svc_o');
  const $svcModeAny   = document.getElementById('f_svc_any');
  const $svcModeExact = document.getElementById('f_svc_exact');

  let codeCountsMap = new Map();
  let codeMetaMap   = new Map();
  let allConsultCodesRows = [];

  // ===== Helpers =====
  const norm = (s) => (s || '').toString().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const fmtPct = (x, total) => total ? (Math.round((x*1000/total))/10) : 0;
  const fmtCOP = (n) => new Intl.NumberFormat('es-CO', { style:'currency', currency:'COP', maximumFractionDigits: 0 }).format(n||0);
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

  function specialConsultCodeLabel(code){
    if (code === '__SIN_CODIGO__') return 'SIN CODIGO / NO DETECTADO EN CONSULTA';
    if (code === '__OTROS_TIPOS_SIN_CODIGO__') return 'OTROS TIPOS SIN CODIGO / NO DETECTADO EN CONSULTA';
    return '';
  }

  function specialProcedureCodeLabel(code){
    if (code === '__SIN_PROC_CODIGO__') return 'SIN CODIGO / NO DETECTADO EN PROCEDIMIENTO';
    if (code === '__OTROS_TIPOS_SIN_PROC_CODIGO__') return 'OTROS TIPOS SIN CODIGO / NO DETECTADO EN PROCEDIMIENTO';
    return '';
  }

  function buildAllConsultCodeRows(capMap, evtMap, otherMap){
    const codes = new Set();
    capMap.forEach((_v, k) => codes.add(k));
    evtMap.forEach((_v, k) => codes.add(k));
    if (otherMap) otherMap.forEach((_v, k) => codes.add(k));
    return Array.from(codes).map(code => {
      const capita = capMap.get(code) || 0;
      const evento = evtMap.get(code) || 0;
      const otros = otherMap ? (otherMap.get(code) || 0) : 0;
      const total = capita + evento + otros;
      return {
        codigo: code,
        nombre: specialConsultCodeLabel(code) || cupsName(code),
        capita,
        evento,
        otros,
        ambas: capita + evento,
        total
      };
    }).sort((a, b) => (b.total - a.total) || String(a.codigo).localeCompare(String(b.codigo)));
  }

  function csvCell(value){
    const text = cleanMojibake(value == null ? '' : String(value)).replace(/\r?\n/g, ' ');
    return `"${text.replace(/"/g, '""')}"`;
  }

  function downloadCsv(filename, rows){
    const csv = '\uFEFF' + rows.map(row => row.map(csvCell).join(';')).join('\r\n');
    const blob = new Blob([csv], {type: 'text/csv;charset=utf-8;'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 800);
  }

  async function downloadAllConsultCodes(){
    if (!allConsultCodesRows.length && typeof renderMore === 'function'){
      await renderMore();
    }
    if (!allConsultCodesRows.length){
      alert('No hay codigos de consulta para descargar con los filtros actuales.');
      return;
    }
    const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
    const rows = [
      ['Codigo consulta', 'Nombre', 'Cantidad Capita', 'Cantidad Evento', 'Cantidad Otros tipos', 'Cantidad Ambas', 'Cantidad Total'],
      ...allConsultCodesRows.map(row => [
        `="${row.codigo}"`,
        row.nombre || '',
        row.capita,
        row.evento,
        row.otros,
        row.ambas,
        row.total
      ])
    ];
    downloadCsv(`codigos_consulta_completo_${stamp}.csv`, rows);
  }

  function ensureConsultDownloadButton(){
    if (!$btnDownloadConsAll){
      const body = document.querySelector('#more-c4 .accordion-body');
      const tabContent = body?.querySelector('.tab-content');
      if (body){
        const wrap = document.createElement('div');
        wrap.className = 'd-flex justify-content-end mb-2';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-sm btn-outline-primary';
        btn.id = 'btn_download_cons_all';
        btn.textContent = 'Descargar todos';
        wrap.appendChild(btn);
        body.insertBefore(wrap, tabContent || body.firstChild);
        $btnDownloadConsAll = btn;
      }
    }
    $btnDownloadConsAll?.addEventListener('click', downloadAllConsultCodes);
  }

  function syncConsultCodesPanelText(){
    const header = document.querySelector('[data-bs-target="#more-c4"]');
    if (header) header.textContent = 'Codigos de servicios usados (Capita / Evento / Todas)';

    const allTab = document.getElementById('tab-cons-ambas');
    if (allTab) allTab.textContent = 'Todas';

    const panel = document.querySelector('#more-c4 .accordion-body');
    const note = panel ? Array.from(panel.querySelectorAll('.small.text-muted')).pop() : null;
    if (note) {
      note.textContent = 'El grafico muestra el top 10 para facilitar la lectura. La tabla muestra todos los codigos detectados; la pestana Todas suma Capita, Evento y otros tipos visibles, y si aplica agrega filas SIN CODIGO para cuadrar con el total de consultas. La descarga se genera desde los RIPS JSON de todas las facturas de los meses seleccionados.';
    }
  }

  syncConsultCodesPanelText();

  if ($btnDownloadConsBackend){
    const baseUrl = $btnDownloadConsBackend.dataset.baseUrl || $btnDownloadConsBackend.getAttribute('href') || '';
    $btnDownloadConsBackend.href = baseUrl + (window.location.search || '');
  }
  if ($btnDownloadProcBackend){
    const baseUrl = $btnDownloadProcBackend.dataset.baseUrl || $btnDownloadProcBackend.getAttribute('href') || '';
    $btnDownloadProcBackend.href = baseUrl + (window.location.search || '');
  }

  // Normaliza el tipo de factura a clave estable ('capita' | 'evento' | 'particular')
  function normalizeTipo(v){
    const s = String(v||'').toLowerCase().trim();
    if (/capit/.test(s)) return 'capita';
    if (/event/.test(s)) return 'evento';
    if (/part/.test(s)) return 'particular';
    return s;
  }

  function shortLabelEPS(label){
    const L = (label || '').toUpperCase();
    const aliases = [
      ['NUEVA EMPRESA PROMOTORA DE SALUD', 'Nueva EPS'],['ASOCIACION MUTUAL SER', 'Mutual Ser'],['MUTUAL SER', 'Mutual Ser'],
      ['SALUD TOTAL', 'Salud Total'],['FAMISANAR', 'Famisanar'],['ALIANSALUD', 'Aliansalud'],['COMPENSAR', 'Compensar'],
      ['COOSALUD', 'Coosalud'],['CAPRESOCA', 'Capresoca'],['EMSSANAR', 'Emssanar'],['ECOOPSOS', 'Ecoopsos'],
      ['ASMET SALUD', 'Asmet Salud'],['SAVIA SALUD', 'Savia Salud'],['SURA', 'SURA'],
    ];
    for (const [n,out] of aliases){ if (L.includes(n)) return out; }
    let s = (label||'')
      .replace(/EMPRESA PROMOTORA DE SALUD/gi,'EPS')
      .replace(/\bE\.?\s*P\.?\s*S\.?-?S?\b/gi,'EPS')
      .replace(/\b(SAS|S\.A\.S\.?|S\.A|LTDA|ESS|ESE|E\.S\.E)\b/gi,'')
      .replace(/\s+/g,' ').trim();
    const MAX=18; if (s.length>MAX) s=s.slice(0,MAX-3)+'...';
    return s;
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

  function medicoDisplayName(raw){
    const s = String(raw || '').trim();
    if (!s) return '';
    const compact = cleanMojibake(s).replace(/\s+/g, ' ');

    // Caso: "CC DOCUMENTO-EJEMPLO — NOMBRE APELLIDO"
    const withDash = compact.split(/\s+(?:—|–|-|â€”)\s+/);
    if (withDash.length > 1){
      return withDash.slice(1).join(' - ').trim() || compact;
    }

    // Caso: "CC DOCUMENTO-EJEMPLO (NOMBRE APELLIDO)"
    const paren = compact.match(/^\s*[A-Z]{1,4}\s*\d[\d.\- ]*\s*\(([^)]+)\)\s*$/i);
    if (paren && paren[1]){
      return paren[1].trim();
    }

    return compact;
  }

  // ===== dividir RIPS por cada "Paciente N:" =====
  function splitRipsPatients(text){
    const src = String(text || '');
    const parts = [];
    // Acepta "Paciente 1:", "Paciente:", "Usuario 3:", "Usuario:"
    const re = /(^|\n)(Paciente|Usuario)\s*\d*\s*:[\s\S]*?(?=\n(?:Paciente|Usuario)\s*\d*\s*:|$)/gi;
    let m;
    while ((m = re.exec(src))){ parts.push(m[0]); }
    return parts.length ? parts : (src.trim() ? [src] : []);
  }

  function sectionTextFromBlock(block, title){
    const re = new RegExp(`\\n${title}\\s*:\\s*([\\s\\S]*?)(?=\\n(?:Consultas|Procedimientos|Medicamentos|Otros\\s+servicios/insumos|Total\\s+RIPS|Paciente|Usuario)\\s*\\d*\\s*:|$)`, 'i');
    const m = re.exec(block);
    return m ? (m[1] || '').trim() : '';
  }

  function flagsFromBlock(block){
    return {
      c: !!sectionTextFromBlock(block, 'Consultas'),
      p: !!sectionTextFromBlock(block, 'Procedimientos'),
      m: !!sectionTextFromBlock(block, 'Medicamentos'),
      o: !!sectionTextFromBlock(block, 'Otros servicios/insumos')
    };
  }

  function patientMatches(flags, sel){
    if (!sel.anySelected) return true;
    if (sel.mode === 'exact'){
      return (flags.c === sel.wantC) && (flags.p === sel.wantP) && (flags.m === sel.wantM) && (flags.o === sel.wantO);
    }
    return (!sel.wantC || flags.c) && (!sel.wantP || flags.p) && (!sel.wantM || flags.m) && (!sel.wantO || flags.o);
  }

  function getRipsTextFromRow(tr){
    if (tr._ripsText !== undefined) return tr._ripsText;
    try{
      const btn = tr.querySelector('td:nth-child(5) [data-bs-target^="#ripsModal"]');
      if (!btn) return tr._ripsText = '';
      const tgt = btn.getAttribute('data-bs-target');
      const pre = document.querySelector(`${tgt} pre`);
      tr._ripsText = pre ? (pre.textContent || '') : '';
    }catch(_){ tr._ripsText = ''; }
    return tr._ripsText;
  }

  function getPatientFlagsForRow(tr){
    const raw = getRipsTextFromRow(tr);
    if (!raw) return [];
    const blocks = splitRipsPatients(raw);
    return blocks.map(flagsFromBlock);
  }

  // ===== Extractores tolerantes =====
  function getDxPrincipal(text){
    if (!text) return null;
    const U = String(text);
    const regs = [
      /"codDiagnosticoPrincipal"\s*:\s*"(?:CIE10\s*)?([A-Z][0-9]{2}(?:\.[0-9A-Z]{1,2}|[0-9A-Z])?)"/i,
      /<codDiagnosticoPrincipal>\s*([A-Z][0-9]{2}(?:\.[0-9A-Z]{1,2}|[0-9A-Z])?)\s*<\/codDiagnosticoPrincipal>/i,
      /\bcodDiagnosticoPrincipal\s*[:=]\s*"?(?:CIE10\s*)?([A-Z][0-9]{2}(?:\.[0-9A-Z]{1,2}|[0-9A-Z])?)"?/i,
      /\bdiag(?:n[oÃ³]stico)?\s*principal\s*[:=]\s*"?(?:CIE10\s*)?([A-Z][0-9]{2}(?:\.[0-9A-Z]{1,2}|[0-9A-Z])?)"?/i,
      /\bDx\s*[:=]\s*([A-Z][0-9]{2}(?:\.[0-9A-Z]{1,2}|[0-9A-Z])?)/i
    ];
    for (const re of regs){ const m = re.exec(U); if (m) return m[1].toUpperCase().replace(/\s+/g,''); }
    const fallback = /([A-Z][0-9]{2}(?:\.[0-9A-Z]{1,2}|[0-9A-Z])?)/.exec(U);
    return fallback ? fallback[1].toUpperCase() : null;
  }
  function getFinalidadFromText(text){
    if (!text) return null;
    const U = String(text);
    const regs = [
      /"finalidadTecnologiaSalud"\s*:\s*"?(0?\d{1,2})"?/i,
      /<finalidadTecnologiaSalud>\s*(0?\d{1,2})\s*<\/finalidadTecnologiaSalud>/i,
      /\bfinalidadTecnologiaSalud\s*[:=]\s*"?(0?\d{1,2})"?/i,
      /\bfinalidad\s*(?:de\s+la\s+consulta)?\s*[:=]\s*"?(0?\d{1,2})"?/i,
      /\bfinalidad\s*(?:del\s+procedimiento)?\s*[:=]\s*"?(0?\d{1,2})"?/i
    ];
    for (const re of regs){ const m = re.exec(U); if (m) return String(m[1]).padStart(2,'0'); }
    return null;
  }
  function getZonaFromBlock(block){
    if (!block) return null;
    const s = cleanMojibake(String(block || ''));
    const m =
      /\bZona\s*[:=]\s*(01|02|1|2|Rural|Urbana|Urbano)\b/i.exec(s) ||
      /"codZonaTerritorialResidencia"\s*:\s*"?(0?\d{1,2})"?/i.exec(s) ||
      /"codZonaResidencia"\s*:\s*"?(0?\d{1,2})"?/i.exec(s) ||
      /\bcodZonaTerritorialResidencia\s*[:=]\s*"?(0?\d{1,2})"?/i.exec(s);
    if (!m) return null;
    const raw = String(m[1] || '').trim().toUpperCase();
    if (raw === '01' || raw === '1' || raw.startsWith('RUR')) return 'rural';
    if (raw === '02' || raw === '2' || raw.startsWith('URB')) return 'urbana';
    return null;
  }

  function getMunicipioFromBlock(block){
    if (!block) return null;
    const s = cleanMojibake(String(block || ''));
    const m =
      /\bMunicipio\s*[:=]\s*([0-9]{1,6})\b/i.exec(s) ||
      /"codMunicipioResidencia"\s*:\s*"?(0?\d{1,6})"?/i.exec(s) ||
      /"codMunicipio"\s*:\s*"?(0?\d{1,6})"?/i.exec(s) ||
      /\bcodMunicipioResidencia\s*[:=]\s*"?(0?\d{1,6})"?/i.exec(s);
    if (!m) return null;
    const digits = String(m[1] || '').replace(/\D+/g, '');
    if (!digits) return null;
    return digits.length <= 5 ? digits.padStart(5, '0') : digits.slice(-5);
  }

  // ===== EXTRACTOR ROBUSTO DE CÃ“DIGOS DE CONSULTA (CUPS) =====
  // Devuelve una entrada por cada consulta detectada y evita montos ($ 85900), totales, etc.
  function extractConsultItems(text){
    if (!text) return [];
    const U = String(text);
    const lineItems = [];

    // 1) Lectura por linea del RIPS formateado. Cuenta cada renglon de consulta.
    const lines = U.split(/\r?\n/);
    for (const ln of lines){
      const L = ln.trim();
      if (!L) continue;
      if (/^\$/.test(L)) continue;                                   // evita montos
      if (/^(valor|total|copago)\s*[:=]/i.test(L)) continue;          // evita totales

      // CÃ³digo al inicio del renglÃ³n o tras "CÃ³digo ...:"
      const m = /^(?:\W{0,4})?(?:(?:codigo|c[o\u00F3]digo)\s*(?:cups|consulta)\s*[:=]\s*)?([A-Z]{1,3}\d{3,6}|\d{6})(?=\s*(?:[(-]|$))/i.exec(L);
      if (m){
        let code = (m[1]||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
        if (/^\d+$/.test(code) && code.length !== 6) continue;        // evita montos errÃ³neos

        // Nombre entre parÃ©ntesis si estÃ¡ en la misma lÃ­nea
        let name = null;
        const p = /\(\s*([^()]+?)\s*\)/.exec(L);
        if (p) name = p[1].trim();

        lineItems.push({code, name});
      }
    }
    if (lineItems.length) return lineItems;

    // 2) Fallback para JSON/XML/pares clave-valor crudos.
    const out = [];
    const reFields = [
      /"codConsulta"\s*:\s*"([A-Z0-9.\-]{4,12})"/gi,
      /"codCups"\s*:\s*"([A-Z0-9.\-]{4,12})"/gi,
      /<codConsulta>\s*([A-Z0-9.\-]{4,12})\s*<\/codConsulta>/gi,
      /<codCups>\s*([A-Z0-9.\-]{4,12})\s*<\/codCups>/gi,
      /\b(?:codConsulta|CUPS|codCups|codigoCUPS|codigoTecnologia)\s*[:=]\s*"?(?:CUPS\s*)?([A-Z0-9.\-]{4,12})"?/gi
    ];
    reFields.forEach(re=>{
      let m; while((m=re.exec(U))){
        const code = (m[1]||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
        if (!code) continue;
        if (/^\d+$/.test(code) && code.length !== 6) continue; // evita 85900 u otros montos
        out.push({code});
      }
    });
    return out;
  }

  // ===== EXTRACTOR ROBUSTO DE CODIGOS DE PROCEDIMIENTO (CUPS) =====
  // Devuelve una entrada por cada procedimiento detectado.
  function extractProcedureItems(text){
    if (!text) return [];
    const U = String(text);
    const lineItems = [];

    const lines = U.split(/\r?\n/);
    for (const ln of lines){
      const L = ln.trim();
      if (!L) continue;
      if (/^\$/.test(L)) continue;
      if (/^(valor|total|copago)\s*[:=]/i.test(L)) continue;

      const m = /^(?:\W{0,4})?(?:(?:codigo|c[o\u00F3]digo)\s*(?:cups|procedimiento)\s*[:=]\s*)?([A-Z]{1,3}\d{3,6}|\d{6})(?=\s*(?:[(-]|$))/i.exec(L);
      if (m){
        let code = (m[1]||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
        if (/^\d+$/.test(code) && code.length !== 6) continue;

        let name = null;
        const p = /\(\s*([^()]+?)\s*\)/.exec(L);
        if (p) name = p[1].trim();

        lineItems.push({code, name});
      }
    }
    if (lineItems.length) return lineItems;

    const out = [];
    const reFields = [
      /"codProcedimiento"\s*:\s*"([A-Z0-9.\-]{4,12})"/gi,
      /"codTecnologiaSalud"\s*:\s*"([A-Z0-9.\-]{4,12})"/gi,
      /"codCups"\s*:\s*"([A-Z0-9.\-]{4,12})"/gi,
      /<codProcedimiento>\s*([A-Z0-9.\-]{4,12})\s*<\/codProcedimiento>/gi,
      /<codCups>\s*([A-Z0-9.\-]{4,12})\s*<\/codCups>/gi,
      /\b(?:codProcedimiento|codTecnologiaSalud|CUPS|codCups|codigoCUPS|codigoTecnologia)\s*[:=]\s*"?(?:CUPS\s*)?([A-Z0-9.\-]{4,12})"?/gi
    ];
    reFields.forEach(re=>{
      let m; while((m=re.exec(U))){
        const code = (m[1]||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
        if (!code) continue;
        if (/^\d+$/.test(code) && code.length !== 6) continue;
        out.push({code});
      }
    });
    return out;
  }
  let chPobCap=null, chPobEvt=null, chPobAll=null;
  const AGE_LABELS = [
    'Primera infancia 0-5',
    'Infancia 6-11',
    'Adolescencia 12-17',
    'Joven 18-28',
    'Adultez 29-59',
    'Vejez 60-110'
  ];

  function parseFecha(s){
    if(!s) return null;
    const t = String(s).trim();
    let m = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(t); // dd/mm/yyyy
    if(m) return new Date(+m[3], +m[2]-1, +m[1]);
    m = /^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/.exec(t);     // yyyy-mm-dd
    if(m) return new Date(+m[1], +m[2]-1, +m[3]);
    return null;
  }
  function extractSexFromBlock(block){
    const s = String(block||'');
    const m =
      /\b(Sexo|G[eÃ©]nero)\s*[:=]\s*(Masculino|Femenino|Hombre|Mujer|M|F)\b/i.exec(s) ||
      /"sexo"\s*:\s*"(M|F)"/i.exec(s) ||
      /\b(Hombre|Mujer)\b/i.exec(s);
    if(!m) return null;
    const v = (m[2] || m[1] || '').toString().toUpperCase();
    if (/MASC|HOM|^M$/.test(v)) return 'M';
    if (/FEM|MUJ|^F$/.test(v)) return 'F';
    return null;
  }
  function extractAgeFromBlock(block, refDate){
    const s = String(block || '');

    // 1) Fecha de nacimiento -> edad a refDate (emisiÃ³n)
    //    Soporta: "fechaNacimiento": "YYYY-MM-DD", "Nacimiento: YYYY-MM-DD", "Fecha de nacimiento: DD/MM/YYYY"
    let m =
      /\bfechaNacimiento\s*["=:]\s*"?(?<iso>\d{4}[-/]\d{2}[-/]\d{2})"?/i.exec(s) ||
      /\bNacimiento\s*[:=]\s*(?<iso2>\d{4}[-/]\d{2}[-/]\d{2})\b/i.exec(s) ||
      /\b(Fecha\s*de\s*nacimiento|fNac)\s*[:=]\s*(?<dmy>\d{2}[\/-]\d{2}[\/-]\d{4})\b/i.exec(s);

    const parseFechaLocal = (t)=>{
      if(!t) return null;
      let m;
      if ((m = /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(t))) return new Date(+m[1], +m[2]-1, +m[3]);
      if ((m = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(t))) return new Date(+m[3], +m[2]-1, +m[1]);
      return null;
    };

    if (m) {
      const raw = (m.groups && (m.groups.iso || m.groups.iso2 || m.groups.dmy)) || null;
      const dob = parseFechaLocal(raw);
      const rd  = refDate || new Date();
      if (dob && rd) {
        let age = rd.getFullYear() - dob.getFullYear();
        const md = rd.getMonth() - dob.getMonth();
        if (md < 0 || (md === 0 && rd.getDate() < dob.getDate())) age--;
        return Number.isFinite(age) ? age : null;
      }
    }

    // 2) Fallback: "Edad: 37" o campos JSON "edad": 37
    m = /\bEdad\s*[:=]\s*(\d{1,3})\s*(?:aÃ±os|anios|anos|anio?s)?\b/i.exec(s) || /\"edad[A-Za-z]*\"\s*:\s*(\d{1,3})/i.exec(s);
    if (m) { const a = +m[1]; return Number.isFinite(a) ? a : null; }

    return null;
  }

  function bandFromAge(age){
    if(age==null || isNaN(age)) return null;
    if(age>=0   && age<=5)   return 0; // Primera infancia
    if(age>=6   && age<=11)  return 1; // Infancia
    if(age>=12  && age<=17)  return 2; // Adolescencia
    if(age>=18  && age<=28)  return 3; // Joven
    if(age>=29  && age<=59)  return 4; // Adultez
    if(age>=60  && age<=110) return 5; // Vejez
    return null;
  }
  // Exponer helpers una sola vez para bloques auxiliares.
  window.splitRipsPatients = splitRipsPatients;
  window.extractSexFromBlock = extractSexFromBlock;
  window.extractAgeFromBlock = extractAgeFromBlock;
  window.bandFromAge = bandFromAge;
  function makePyramidChart(canvas, malePct, femalePct, title){
    if(!canvas) return null;
    const max = Math.max(
      ...malePct.map(v=>Math.abs(v)),
      ...femalePct.map(v=>Math.abs(v)),
      5
    );
    return new Chart(canvas, {
      type:'bar',
      data:{
        labels: AGE_LABELS,
        datasets:[
          {label:'Femenino', data: femalePct.map(v=>-v), backgroundColor:'#fb923c', maxBarThickness:28},
          {label:'Masculino', data: malePct, backgroundColor:'#3b82f6', maxBarThickness:28}
        ]
      },
      options:{
        indexAxis:'y', maintainAspectRatio:false, responsive:true,
        plugins:{ legend:{position:'bottom'}, title:{display:true, text:title} },
        scales:{
          x:{ stacked:true, min:-max, max:max, ticks:{ callback:(v)=> `${Math.abs(v)}%` } },
          y:{ stacked:true }
        }
      }
    });
  }
  /* ======= /PIRÃMIDE helpers ======= */

  // ===== PaginaciÃ³n / conteos =====
  let page = 1;
  function getPageSize(){ const v = parseInt(document.getElementById('pg_size')?.value || '100', 10); return isNaN(v)?100:v; }
  function matchedRows(){ return rows.filter(tr => tr.dataset.match === '1'); }

  function renderRows(){
    const m = matchedRows(); const total = m.length;
    const $vis = document.getElementById('f_visibles'); if ($vis) $vis.textContent = total;
    const size = getPageSize();
    let totalPages = size === 0 ? 1 : Math.max(1, Math.ceil(total/size));
    if (page > totalPages) page = totalPages; if (page < 1) page = 1;
    const $pgCur = document.getElementById('pg_cur'); const $pgTotal = document.getElementById('pg_total');
    if ($pgCur) $pgCur.textContent = page; if ($pgTotal) $pgTotal.textContent = totalPages;
    rows.forEach(tr => tr.style.display = 'none');
    if (size === 0){ m.forEach(tr => tr.style.display = ''); return; }
    const start = (page-1)*size, end = start+size;
    m.forEach((tr,i)=>{ tr.style.display = (i>=start && i<end)? '' : 'none'; });
  }

  function parseCodes(tr){
    if (tr._codesParsed) return tr._codesParsed;
    let arr = []; try{ arr = JSON.parse(tr.dataset.codes || '[]'); }catch(_){}
    tr._codesParsed = Array.isArray(arr) ? arr : []; return tr._codesParsed;
  }
  function rowNotifCount(tr){ return parseCodes(tr).reduce((s,c)=> s + (parseInt(c.count||0,10)||0), 0); }

  // ===== KPIs / tablas rÃ¡pidas =====
  let chartSem = null;
  function computeSummary(){
    const m = matchedRows(); const total = m.length;
    let v=0,a=0,r=0;
    const codeCounts = new Map();
    const medCounts  = new Map();
    let tCONS=0,tPROC=0,tMEDS=0,tVAL=0;

    codeCountsMap = new Map(); codeMetaMap = new Map();

    const selSvc = svcSelection(); // â† selecciÃ³n de servicios

    m.forEach(tr=>{
      const notif = tr.dataset.notif;
      if (notif==='success') v++; else if (notif==='warning') a++; else if (notif==='danger') r++;

      const facturaTxt = tr.querySelector('td:nth-child(2)')?.textContent.trim() || '';
      const rowid = tr.dataset.rowid || '';

      parseCodes(tr).forEach(c=>{
        const k=(c.code||'').toUpperCase(); const n=parseInt(c.count||0,10)||0;
        if(!k) return;
        codeCounts.set(k,(codeCounts.get(k)||0)+n);
        codeCountsMap.set(k,(codeCountsMap.get(k)||0)+n);

        const meta = codeMetaMap.get(k) || {
          title: cleanMojibake(c.title || ''),
          explain: cleanMojibake(c.explain || ''),
          examples: []
        };

        let pushedForThisRow = 0;
        if (Array.isArray(c.examples) && c.examples.length){
          c.examples.forEach(ex=>{
            let userIdx = null;
            const mU = /usuarios\[(\d+)\]/i.exec(ex?.path || '');
            if (mU) { try{ userIdx = parseInt(mU[1],10) + 1; }catch(_){} }
            meta.examples.push({
              fuente: ex.fuente || '',
              path: ex.path || '',
              obs: ex.obs || '',
              descripcion: ex.descripcion || '',
              factura: facturaTxt,
              rowid: rowid,
              userIdx: userIdx
            });
            pushedForThisRow++;
          });
        }
        const toAdd = Math.max(0, n - pushedForThisRow);
        for (let i=0;i<toAdd;i++){
          meta.examples.push({fuente:'RIPS',path:'',obs:'',descripcion:'',factura:facturaTxt,rowid:rowid,userIdx:null});
        }
        if (meta.examples.length > 800) meta.examples = meta.examples.slice(0,800);
        if (!meta.title && c.title)   meta.title = cleanMojibake(c.title);
        if (!meta.explain && c.explain) meta.explain = cleanMojibake(c.explain);
        codeMetaMap.set(k, meta);
      });

      const nRow=rowNotifCount(tr);
      (tr.dataset.medlist||'').split('|').map(s=>s.trim()).filter(Boolean).forEach(s=>{
        const name = medicoDisplayName(s);
        medCounts.set(name,(medCounts.get(name)||0)+nRow);
      });

      // Totales por selecciÃ³n de servicios
      let addC = parseInt(tr.dataset.cons||'0',10)||0;
      let addP = parseInt(tr.dataset.proc||'0',10)||0;
      let addM = parseInt(tr.dataset.meds||'0',10)||0;
      if (selSvc.anySelected){
        addC = selSvc.wantC ? addC : 0;
        addP = selSvc.wantP ? addP : 0;
        addM = selSvc.wantM ? addM : 0;
      }
      tCONS += addC;
      tPROC += addP;
      tMEDS += addM;

      tVAL  += parseFloat(tr.dataset.valor||'0')||0;
    });

    const totSem=v+a+r;
    $sumCoin.textContent = total;
    $sumV.textContent=v; $sumA.textContent=a; $sumR.textContent=r;
    $sumVp.textContent=fmtPct(v, totSem)+'%';
    $sumAp.textContent=fmtPct(a, totSem)+'%';
    $sumRp.textContent=fmtPct(r, totSem)+'%';

    const totAct=tCONS+tPROC+tMEDS;
    $sumCONS.textContent=tCONS.toLocaleString('es-CO'); $sumCONSp.textContent=fmtPct(tCONS, totAct)+'%';
    $sumPROC.textContent=tPROC.toLocaleString('es-CO'); $sumPROCp.textContent=fmtPct(tPROC, totAct)+'%';
    $sumMEDS.textContent=tMEDS.toLocaleString('es-CO'); $sumMEDSp.textContent=fmtPct(tMEDS, totAct)+'%';
    $sumVAL.textContent = fmtCOP(tVAL);

    if ($chCanvas){
      chartSem?.destroy();
      chartSem = new Chart($chCanvas, {
        type:'doughnut',
        data:{ labels:['Verde','Amarillo','Rojo'], datasets:[{ data:[v,a,r], backgroundColor:['#22c55e','#f59e0b','#ef4444'] }] },
        options:{ plugins:{legend:{position:'bottom'}}, cutout:'55%',
          onClick: (_evt, active) => {
            if (!active?.length) return;
            const i = active[0].index, L=['Verde','Amarillo','Rojo'][i];
            const $ok = document.getElementById('f_ok');
            const $warn = document.getElementById('f_warn');
            const $err = document.getElementById('f_err');
            if (L==='Verde'){ $ok.checked=true; $warn.checked=false; $err.checked=false; }
            if (L==='Amarillo'){ $ok.checked=false; $warn.checked=true; $err.checked=false; }
            if (L==='Rojo'){ $ok.checked=false; $warn.checked=false; $err.checked=true; }
            applyFilters();
          }
        }
      });
    }

    if ($tbCodigos){
      const codesSorted = Array.from(codeCounts.entries()).map(([code,count])=>({code,count})).sort((x,y)=>y.count-x.count);
      clearNode($tbCodigos);
      codesSorted.forEach(row=>{
        const tr=document.createElement('tr');
        const tdCode = document.createElement('td');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-link p-0 code-info';
        btn.dataset.code = String(row.code || '');
        const badge = document.createElement('span');
        badge.className = 'badge bg-danger me-1';
        badge.textContent = String(row.code || '');
        btn.appendChild(badge);
        tdCode.appendChild(btn);
        tr.appendChild(tdCode);
        tr.appendChild(tdWithText((row.count || 0).toLocaleString('es-CO')));
        $tbCodigos.appendChild(tr);
      });
    }

    if ($tbMedicos){
      const medsSorted = Array.from(medCounts.entries()).map(([med,count])=>({med,count})).sort((x,y)=>y.count-x.count);
      clearNode($tbMedicos);
      medsSorted.forEach(row=>{
        const tr=document.createElement('tr');
        tr.appendChild(tdWithText(row.med));
        tr.appendChild(tdWithText((row.count || 0).toLocaleString('es-CO')));
        $tbMedicos.appendChild(tr);
      });
    }
    window.codeCountsMap = codeCountsMap;
    window.codeMetaMap = codeMetaMap;
  }

  // ====== VER MÃS (EPS/Dx/Finalidad/CÃ³digos de consulta) ======
  let chEpsStack=null, chCieCons=null, chCieProc=null, chFinCons=null, chFinProc=null;
  let chConsCap=null, chConsEvt=null, chConsBoth=null;
  let chProcCap=null, chProcEvt=null, chProcBoth=null;
  let chZonaCap=null, chZonaEvt=null, chZonaBoth=null;
  let chMunCap=null, chMunEvt=null, chMunBoth=null;

async function renderMore(){
  await ensureCatalogs();

  const m = matchedRows();
  const epsMap = new Map();
  const cieConsMap = new Map();
  const cieProcMap = new Map();
  const finConsMap = new Map();
  const finProcMap = new Map();

  // CUPS por tipo de factura
  const cupsCapMap = new Map();
  const cupsEvtMap = new Map();
  const cupsOtherMap = new Map();
  const procCapMap = new Map();
  const procEvtMap = new Map();
  const procOtherMap = new Map();
  let expectedConsCap = 0;
  let expectedConsEvt = 0;
  let expectedConsOther = 0;
  let expectedProcCap = 0;
  let expectedProcEvt = 0;
  let expectedProcOther = 0;
  const zonaCap = { rural: 0, urbana: 0, sin: 0 };
  const zonaEvt = { rural: 0, urbana: 0, sin: 0 };
  const munCapMap = new Map();
  const munEvtMap = new Map();
  let munCapSin = 0;
  let munEvtSin = 0;

  // SelecciÃ³n de servicios por paciente (C/P/M/O)
  const selSvc = svcSelection();

  m.forEach(tr=>{
    // EPS (por fila visible)
    const eps = (tr.querySelector('td:first-child')?.textContent || '').trim();
    const notif = tr.dataset.notif;
    const e = epsMap.get(eps) || {v:0,a:0,r:0,total:0};
    if (notif==='success') e.v++; else if (notif==='warning') e.a++; else e.r++;
    e.total++; epsMap.set(eps, e);

    const tipoRow = normalizeTipo(tr.dataset.tipo || '');
    let expectedConsRow = parseInt(tr.dataset.cons || '0', 10) || 0;
    if (selSvc.anySelected && !selSvc.wantC) expectedConsRow = 0;
    if (tipoRow === 'capita') expectedConsCap += expectedConsRow;
    else if (tipoRow === 'evento') expectedConsEvt += expectedConsRow;
    else expectedConsOther += expectedConsRow;

    let expectedProcRow = parseInt(tr.dataset.proc || '0', 10) || 0;
    if (selSvc.anySelected && !selSvc.wantP) expectedProcRow = 0;
    if (tipoRow === 'capita') expectedProcCap += expectedProcRow;
    else if (tipoRow === 'evento') expectedProcEvt += expectedProcRow;
    else expectedProcOther += expectedProcRow;

    // Por PACIENTE (respeta C/P/M/O)
    const txt = getRipsTextFromRow(tr);
    const blocks = splitRipsPatients(txt);
    blocks.forEach(block=>{
      const flags = flagsFromBlock(block);
      if (!patientMatches(flags, selSvc)) return;

      // Secciones
      const secC = sectionTextFromBlock(block, 'Consultas');
      const secP = sectionTextFromBlock(block, 'Procedimientos');

      // Finalidad
      const finC = getFinalidadFromText(secC) || (flags.c ? getFinalidadFromText(block) : null);
      const finP = getFinalidadFromText(secP) || (flags.p ? getFinalidadFromText(block) : null);
      if (finC) finConsMap.set(finC,(finConsMap.get(finC)||0)+1);
      if (finP) finProcMap.set(finP,(finProcMap.get(finP)||0)+1);

      // Dx
      const dxC = secC ? getDxPrincipal(secC) : null;
      const dxP = secP ? getDxPrincipal(secP) : null;
      const dxFallback = (!dxC && !dxP) ? getDxPrincipal(block) : null;
      if (dxC) cieConsMap.set(dxC,(cieConsMap.get(dxC)||0)+1);
      if (dxP) cieProcMap.set(dxP,(cieProcMap.get(dxP)||0)+1);
      if (dxFallback){
        if (flags.c && !dxC) cieConsMap.set(dxFallback,(cieConsMap.get(dxFallback)||0)+1);
        if (flags.p && !dxP) cieProcMap.set(dxFallback,(cieProcMap.get(dxFallback)||0)+1);
      }

      // CUPS (solo en â€œConsultasâ€)
      if (secC) {
        const items = extractConsultItems(secC); // [{code,name?}]
        if (items.length){
          const tipo = normalizeTipo(tr.dataset.tipo);
          const target = (normalizeTipo(tipo) === 'capita') ? cupsCapMap
                       : (normalizeTipo(tipo) === 'evento') ? cupsEvtMap
                       : cupsOtherMap;
          if (target){
            items.forEach(({code, name})=>{
              target.set(code, (target.get(code)||0)+1);
              if (name && !cupsNameTextMap.has(code)) cupsNameTextMap.set(code, name);
            });
          }
        }
      }

      // CUPS (solo en Procedimientos)
      if (secP) {
        const items = extractProcedureItems(secP);
        if (items.length){
          const tipo = normalizeTipo(tr.dataset.tipo);
          const target = (normalizeTipo(tipo) === 'capita') ? procCapMap
                       : (normalizeTipo(tipo) === 'evento') ? procEvtMap
                       : procOtherMap;
          if (target){
            items.forEach(({code, name})=>{
              target.set(code, (target.get(code)||0)+1);
              if (name && !cupsNameTextMap.has(code)) cupsNameTextMap.set(code, name);
            });
          }
        }
      }

      // Zona por paciente
      const zona = getZonaFromBlock(block);
      const tipoNorm = normalizeTipo(tr.dataset.tipo || '');
      if (tipoNorm === 'capita'){
        if (zona === 'rural') zonaCap.rural++;
        else if (zona === 'urbana') zonaCap.urbana++;
        else zonaCap.sin++;
      } else if (tipoNorm === 'evento'){
        if (zona === 'rural') zonaEvt.rural++;
        else if (zona === 'urbana') zonaEvt.urbana++;
        else zonaEvt.sin++;
      }

      // Municipio por paciente (codigo completo)
      const munCode = getMunicipioFromBlock(block);
      if (tipoNorm === 'capita'){
        if (munCode) munCapMap.set(munCode, (munCapMap.get(munCode) || 0) + 1);
        else munCapSin++;
      } else if (tipoNorm === 'evento'){
        if (munCode) munEvtMap.set(munCode, (munEvtMap.get(munCode) || 0) + 1);
        else munEvtSin++;
      }
    });
  });

  // ===== EPS stacked (ya lo tienes; esto solo usa ids existentes) =====
  const epsSorted = Array.from(epsMap.entries()).map(([k,v])=>({eps:k,...v}))
                     .sort((a,b)=> b.total-a.total).slice(0,10);
  const lblFull  = epsSorted.map(x=>x.eps), lblShort = epsSorted.map(x=> shortLabelEPS(x.eps));
  const dV = epsSorted.map(x=>x.v), dA = epsSorted.map(x=>x.a), dR = epsSorted.map(x=>x.r);
  const ctx1 = document.getElementById('ch_eps_stack');
  if (ctx1){
    chEpsStack?.destroy();
    chEpsStack = new Chart(ctx1, {
      type:'bar',
      data:{ labels: lblShort, datasets:[
        {label:'Verde', data:dV, backgroundColor:'#22c55e', stack:'s', maxBarThickness:22, barPercentage:0.7, categoryPercentage:0.6},
        {label:'Amarillo', data:dA, backgroundColor:'#f59e0b', stack:'s', maxBarThickness:22, barPercentage:0.7, categoryPercentage:0.6},
        {label:'Rojo', data:dR, backgroundColor:'#ef4444', stack:'s', maxBarThickness:22, barPercentage:0.7, categoryPercentage:0.6}
      ]},
      options:{ indexAxis:'y', responsive:true, maintainAspectRatio:false,
        plugins:{ legend:{position:'bottom'},
          tooltip:{ callbacks:{ title:(items)=>{ const i=items?.[0]?.dataIndex??0; return lblFull[i]||items?.[0]?.label||''; } } } },
        scales:{ y:{stacked:true, ticks:{font:{size:10}}}, x:{stacked:true, beginAtZero:true} }
      }
    });
  }

  // ===== CIE-10 (Consultas / Procedimientos) =====
  const mkTop = mp => Array.from(mp.entries()).map(([code,count])=>({code,count}))
                            .sort((a,b)=>b.count-a.count).slice(0,10);

  // Consultas
  const cieConsTop = mkTop(cieConsMap);
  const cieConsLabels = cieConsTop.map(x => labelDxFallback(x.code));
  const cieConsCounts = cieConsTop.map(x => x.count);
  const ctxC = document.getElementById('ch_cie_cons');
  if (ctxC){
    chCieCons?.destroy();
    chCieCons = new Chart(ctxC, {
      type:'bar',
      data:{ labels: cieConsLabels, datasets:[{label:'Veces', data: cieConsCounts, backgroundColor:'#6366f1', maxBarThickness:28 }] },
      options:{ indexAxis:'y', responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false}},
        scales:{ y:{ ticks:{ callback:(v,i)=>{ const s=cieConsLabels[i]||''; return s.length>34 ? s.slice(0,34)+'...' : s; }, font:{size:10} } } } }
    });
  }
  if ($tbCieCons){
    clearNode($tbCieCons);
    cieConsTop.forEach((it,i)=>{
      const tr=document.createElement('tr');
      tr.appendChild(tdWithText(cieConsLabels[i] || it.code));
      tr.appendChild(tdWithText((it.count||0).toLocaleString('es-CO')));
      $tbCieCons.appendChild(tr);
    });
  }

  // Procedimientos
  const cieProcTop = mkTop(cieProcMap);
  const cieProcLabels = cieProcTop.map(x => labelDxFallback(x.code));
  const cieProcCounts = cieProcTop.map(x => x.count);
  const ctxP = document.getElementById('ch_cie_proc');
  if (ctxP){
    chCieProc?.destroy();
    chCieProc = new Chart(ctxP, {
      type:'bar',
      data:{ labels: cieProcLabels, datasets:[{label:'Veces', data: cieProcCounts, backgroundColor:'#8b5cf6', maxBarThickness:28 }] },
      options:{ indexAxis:'y', responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false}},
        scales:{ y:{ ticks:{ callback:(v,i)=>{ const s=cieProcLabels[i]||''; return s.length>34 ? s.slice(0,34)+'...' : s; }, font:{size:10} } } } }
    });
  }
  if ($tbCieProc){
    clearNode($tbCieProc);
    cieProcTop.forEach((it,i)=>{
      const tr=document.createElement('tr');
      tr.appendChild(tdWithText(cieProcLabels[i] || it.code));
      tr.appendChild(tdWithText((it.count||0).toLocaleString('es-CO')));
      $tbCieProc.appendChild(tr);
    });
  }

  // ===== Finalidades (Consultas / Procedimientos) =====
  // Consultas
  const finConsTop = mkTop(finConsMap);
  const finConsLabels = finConsTop.map(x => labelFin(x.code));
  const finConsCounts = finConsTop.map(x => x.count);
  const ctxFC = document.getElementById('ch_finalidad_cons');
  if (ctxFC){
    chFinCons?.destroy();
    chFinCons = new Chart(ctxFC, {
      type:'bar',
      data:{ labels: finConsLabels, datasets:[{label:'Veces', data: finConsCounts, backgroundColor:'#0ea5e9', maxBarThickness:28 }] },
      options:{ indexAxis:'y', responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false}},
        scales:{ y:{ ticks:{ callback:(v,i)=>{ const s=finConsLabels[i]||''; return s.length>34 ? s.slice(0,34)+'...' : s; }, font:{size:10} } } } }
    });
  }
  if ($tbFinCons){
    clearNode($tbFinCons);
    finConsTop.forEach((it,i)=>{
      const tr=document.createElement('tr');
      tr.appendChild(tdWithText(finConsLabels[i]));
      tr.appendChild(tdWithText((it.count||0).toLocaleString('es-CO')));
      $tbFinCons.appendChild(tr);
    });
  }

  // Procedimientos
  const finProcTop = mkTop(finProcMap);
  const finProcLabels = finProcTop.map(x => labelFin(x.code));
  const finProcCounts = finProcTop.map(x => x.count);
  const ctxFP = document.getElementById('ch_finalidad_proc');
  if (ctxFP){
    chFinProc?.destroy();
    chFinProc = new Chart(ctxFP, {
      type:'bar',
      data:{ labels: finProcLabels, datasets:[{label:'Veces', data: finProcCounts, backgroundColor:'#14b8a6', maxBarThickness:28 }] },
      options:{ indexAxis:'y', responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false}},
        scales:{ y:{ ticks:{ callback:(v,i)=>{ const s=finProcLabels[i]||''; return s.length>34 ? s.slice(0,34)+'...' : s; }, font:{size:10} } } } }
    });
  }
  if ($tbFinProc){
    clearNode($tbFinProc);
    finProcTop.forEach((it,i)=>{
      const tr=document.createElement('tr');
      tr.appendChild(tdWithText(finProcLabels[i]));
      tr.appendChild(tdWithText((it.count||0).toLocaleString('es-CO')));
      $tbFinProc.appendChild(tr);
    });
  }

  // ===== CUPS (grafico top 10 / tabla completa) =====
  const top10FromMap = mp => Array.from(mp.entries()).map(([code,count])=>({code,count}))
                                   .sort((a,b)=> b.count-a.count).slice(0,10);
  const allFromMap = mp => Array.from(mp.entries()).map(([code,count])=>({code,count}))
                                  .sort((a,b)=> b.count-a.count || String(a.code).localeCompare(String(b.code)));
  const fillServiceCodeTable = (tbody, rows, specialLabelFn) => {
    if (!tbody) return;
    clearNode(tbody);
    rows.forEach((it) => {
      const tr = document.createElement('tr');
      const label = (typeof specialLabelFn === 'function' ? specialLabelFn(it.code) : '') || (labelCups(it.code) || it.code);
      tr.appendChild(tdWithText(label));
      tr.appendChild(tdWithText((it.count || 0).toLocaleString('es-CO')));
      tbody.appendChild(tr);
    });
  };

  const cupsBothMap = new Map(cupsCapMap);
  for (const [k,v] of cupsEvtMap) cupsBothMap.set(k, (cupsBothMap.get(k)||0)+v);
  for (const [k,v] of cupsOtherMap) cupsBothMap.set(k, (cupsBothMap.get(k)||0)+v);
  const tableCupsCapMap = new Map(cupsCapMap);
  const tableCupsEvtMap = new Map(cupsEvtMap);
  const tableCupsOtherMap = new Map(cupsOtherMap);
  const countedCap = Array.from(cupsCapMap.values()).reduce((a, b) => a + (parseInt(b, 10) || 0), 0);
  const countedEvt = Array.from(cupsEvtMap.values()).reduce((a, b) => a + (parseInt(b, 10) || 0), 0);
  const countedOther = Array.from(cupsOtherMap.values()).reduce((a, b) => a + (parseInt(b, 10) || 0), 0);
  const missingCap = Math.max(0, expectedConsCap - countedCap);
  const missingEvt = Math.max(0, expectedConsEvt - countedEvt);
  const missingOther = Math.max(0, expectedConsOther - countedOther);
  if (missingCap) tableCupsCapMap.set('__SIN_CODIGO__', missingCap);
  if (missingEvt) tableCupsEvtMap.set('__SIN_CODIGO__', missingEvt);
  if (missingOther) tableCupsOtherMap.set('__OTROS_TIPOS_SIN_CODIGO__', missingOther);
  const tableCupsBothMap = new Map(tableCupsCapMap);
  for (const [k,v] of tableCupsEvtMap) tableCupsBothMap.set(k, (tableCupsBothMap.get(k)||0)+v);
  for (const [k,v] of tableCupsOtherMap) tableCupsBothMap.set(k, (tableCupsBothMap.get(k)||0)+v);

  allConsultCodesRows = buildAllConsultCodeRows(tableCupsCapMap, tableCupsEvtMap, tableCupsOtherMap);
  if ($btnDownloadConsAll) $btnDownloadConsAll.disabled = allConsultCodesRows.length === 0;

  // Capita
  const cupCapTop  = top10FromMap(cupsCapMap);
  const cupCapLbl  = cupCapTop.map(x=> labelCups(x.code));
  const cupCapCnt  = cupCapTop.map(x=> x.count);
  const ctxCC = document.getElementById('ch_cons_capita');
  if (ctxCC){
    chConsCap?.destroy();
    chConsCap = new Chart(ctxCC, {
      type:'bar',
      data:{ labels: cupCapLbl, datasets:[{label:'Veces', data: cupCapCnt, backgroundColor:'#10b981', maxBarThickness:28 }] },
      options:{ indexAxis:'y', responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false}},
        scales:{ y:{ ticks:{ callback:(v,i)=>{ const s=cupCapLbl[i]||''; return s.length>34 ? s.slice(0,34)+'...' : s; }, font:{size:10} } } } }
    });
  }
  if ($tbConsCap){
    fillServiceCodeTable($tbConsCap, allFromMap(tableCupsCapMap), specialConsultCodeLabel);
  }

  // Evento
  const cupEvtTop  = top10FromMap(cupsEvtMap);
  const cupEvtLbl  = cupEvtTop.map(x=> labelCups(x.code));
  const cupEvtCnt  = cupEvtTop.map(x=> x.count);
  const ctxCE = document.getElementById('ch_cons_evento');
  if (ctxCE){
    chConsEvt?.destroy();
    chConsEvt = new Chart(ctxCE, {
      type:'bar',
      data:{ labels: cupEvtLbl, datasets:[{label:'Veces', data: cupEvtCnt, backgroundColor:'#f59e0b', maxBarThickness:28 }] },
      options:{ indexAxis:'y', responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false}},
        scales:{ y:{ ticks:{ callback:(v,i)=>{ const s=cupEvtLbl[i]||''; return s.length>34 ? s.slice(0,34)+'...' : s; }, font:{size:10} } } } }
    });
  }
  if ($tbConsEvt){
    fillServiceCodeTable($tbConsEvt, allFromMap(tableCupsEvtMap), specialConsultCodeLabel);
  }

  // Ambas
  const cupBothTop = top10FromMap(cupsBothMap);
  const cupBothLbl = cupBothTop.map(x=> labelCups(x.code));
  const cupBothCnt = cupBothTop.map(x=> x.count);
  const ctxCB = document.getElementById('ch_cons_ambas');
  if (ctxCB){
    chConsBoth?.destroy();
    chConsBoth = new Chart(ctxCB, {
      type:'bar',
      data:{ labels: cupBothLbl, datasets:[{label:'Veces', data: cupBothCnt, backgroundColor:'#3b82f6', maxBarThickness:28 }] },
      options:{ indexAxis:'y', responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false}},
        scales:{ y:{ ticks:{ callback:(v,i)=>{ const s=cupBothLbl[i]||''; return s.length>34 ? s.slice(0,34)+'...' : s; }, font:{size:10} } } } }
    });
  }
  if ($tbConsBoth){
    fillServiceCodeTable($tbConsBoth, allFromMap(tableCupsBothMap), specialConsultCodeLabel);
  }

  // ===== CUPS Procedimientos (grafico top 10 / tabla completa) =====
  const procBothMap = new Map(procCapMap);
  for (const [k,v] of procEvtMap) procBothMap.set(k, (procBothMap.get(k)||0)+v);
  for (const [k,v] of procOtherMap) procBothMap.set(k, (procBothMap.get(k)||0)+v);
  const tableProcCapMap = new Map(procCapMap);
  const tableProcEvtMap = new Map(procEvtMap);
  const tableProcOtherMap = new Map(procOtherMap);
  const countedProcCap = Array.from(procCapMap.values()).reduce((a, b) => a + (parseInt(b, 10) || 0), 0);
  const countedProcEvt = Array.from(procEvtMap.values()).reduce((a, b) => a + (parseInt(b, 10) || 0), 0);
  const countedProcOther = Array.from(procOtherMap.values()).reduce((a, b) => a + (parseInt(b, 10) || 0), 0);
  const missingProcCap = Math.max(0, expectedProcCap - countedProcCap);
  const missingProcEvt = Math.max(0, expectedProcEvt - countedProcEvt);
  const missingProcOther = Math.max(0, expectedProcOther - countedProcOther);
  if (missingProcCap) tableProcCapMap.set('__SIN_PROC_CODIGO__', missingProcCap);
  if (missingProcEvt) tableProcEvtMap.set('__SIN_PROC_CODIGO__', missingProcEvt);
  if (missingProcOther) tableProcOtherMap.set('__OTROS_TIPOS_SIN_PROC_CODIGO__', missingProcOther);
  const tableProcBothMap = new Map(tableProcCapMap);
  for (const [k,v] of tableProcEvtMap) tableProcBothMap.set(k, (tableProcBothMap.get(k)||0)+v);
  for (const [k,v] of tableProcOtherMap) tableProcBothMap.set(k, (tableProcBothMap.get(k)||0)+v);

  // Capita procedimientos
  const procCapTop  = top10FromMap(procCapMap);
  const procCapLbl  = procCapTop.map(x=> labelCups(x.code));
  const procCapCnt  = procCapTop.map(x=> x.count);
  const ctxPC = document.getElementById('ch_proc_capita');
  if (ctxPC){
    chProcCap?.destroy();
    chProcCap = new Chart(ctxPC, {
      type:'bar',
      data:{ labels: procCapLbl, datasets:[{label:'Veces', data: procCapCnt, backgroundColor:'#059669', maxBarThickness:28 }] },
      options:{ indexAxis:'y', responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false}},
        scales:{ y:{ ticks:{ callback:(v,i)=>{ const s=procCapLbl[i]||''; return s.length>34 ? s.slice(0,34)+'...' : s; }, font:{size:10} } } } }
    });
  }
  if ($tbProcCap){
    fillServiceCodeTable($tbProcCap, allFromMap(tableProcCapMap), specialProcedureCodeLabel);
  }

  // Evento procedimientos
  const procEvtTop  = top10FromMap(procEvtMap);
  const procEvtLbl  = procEvtTop.map(x=> labelCups(x.code));
  const procEvtCnt  = procEvtTop.map(x=> x.count);
  const ctxPE = document.getElementById('ch_proc_evento');
  if (ctxPE){
    chProcEvt?.destroy();
    chProcEvt = new Chart(ctxPE, {
      type:'bar',
      data:{ labels: procEvtLbl, datasets:[{label:'Veces', data: procEvtCnt, backgroundColor:'#d97706', maxBarThickness:28 }] },
      options:{ indexAxis:'y', responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false}},
        scales:{ y:{ ticks:{ callback:(v,i)=>{ const s=procEvtLbl[i]||''; return s.length>34 ? s.slice(0,34)+'...' : s; }, font:{size:10} } } } }
    });
  }
  if ($tbProcEvt){
    fillServiceCodeTable($tbProcEvt, allFromMap(tableProcEvtMap), specialProcedureCodeLabel);
  }

  // Todas procedimientos
  const procBothTop = top10FromMap(procBothMap);
  const procBothLbl = procBothTop.map(x=> labelCups(x.code));
  const procBothCnt = procBothTop.map(x=> x.count);
  const ctxPB = document.getElementById('ch_proc_ambas');
  if (ctxPB){
    chProcBoth?.destroy();
    chProcBoth = new Chart(ctxPB, {
      type:'bar',
      data:{ labels: procBothLbl, datasets:[{label:'Veces', data: procBothCnt, backgroundColor:'#2563eb', maxBarThickness:28 }] },
      options:{ indexAxis:'y', responsive:true, maintainAspectRatio:false, plugins:{legend:{display:false}},
        scales:{ y:{ ticks:{ callback:(v,i)=>{ const s=procBothLbl[i]||''; return s.length>34 ? s.slice(0,34)+'...' : s; }, font:{size:10} } } } }
    });
  }
  if ($tbProcBoth){
    fillServiceCodeTable($tbProcBoth, allFromMap(tableProcBothMap), specialProcedureCodeLabel);
  }

  // ===== Poblacion por Zona (Rural/Urbana) =====
  const zonaBoth = {
    rural: (zonaCap.rural || 0) + (zonaEvt.rural || 0),
    urbana: (zonaCap.urbana || 0) + (zonaEvt.urbana || 0),
    sin: (zonaCap.sin || 0) + (zonaEvt.sin || 0),
  };

  const buildZonaChart = (ctx, z, title) => {
    if (!ctx) return null;
    return new Chart(ctx, {
      type:'doughnut',
      data:{
        labels:['Rural (01)','Urbana (02)'],
        datasets:[{
          data:[z.rural || 0, z.urbana || 0],
          backgroundColor:['#16a34a','#2563eb']
        }]
      },
      options:{
        maintainAspectRatio:false,
        plugins:{ legend:{position:'bottom'}, title:{display:true, text:title} },
        cutout:'56%'
      }
    });
  };
  const renderZonaTable = (tbody, z) => {
    if (!tbody) return;
    clearNode(tbody);
    const total = (z.rural || 0) + (z.urbana || 0) + (z.sin || 0);
    const rows = [
      {label:'Rural (01)', count:(z.rural || 0)},
      {label:'Urbana (02)', count:(z.urbana || 0)}
    ];
    rows.forEach((r) => {
      const tr = document.createElement('tr');
      tr.appendChild(tdWithText(r.label));
      tr.appendChild(tdWithText((r.count || 0).toLocaleString('es-CO')));
      tr.appendChild(tdWithText((total ? ((r.count * 100) / total) : 0).toLocaleString('es-CO', {minimumFractionDigits:1, maximumFractionDigits:1}) + '%'));
      tbody.appendChild(tr);
    });
    if ((z.sin || 0) > 0){
      const tr = document.createElement('tr');
      tr.appendChild(tdWithText('Sin dato'));
      tr.appendChild(tdWithText((z.sin || 0).toLocaleString('es-CO')));
      tr.appendChild(tdWithText((total ? ((z.sin * 100) / total) : 0).toLocaleString('es-CO', {minimumFractionDigits:1, maximumFractionDigits:1}) + '%'));
      tbody.appendChild(tr);
    }
  };

  const munRowsFromMap = (mp) =>
    Array.from(mp.entries())
      .map(([code, count]) => {
        const digits = String(code || '').replace(/\D+/g, '');
        const c5 = digits.length <= 5 ? digits.padStart(5, '0') : digits.slice(-5);
        const name = MUNI_MAP[c5] || MUNI_MAP[digits] || MUNI_MAP[digits.replace(/^0+/, '') || '0'] || '(sin nombre)';
        return { code: c5, name: cleanMojibake(name), count: parseInt(count || 0, 10) || 0 };
      })
      .sort((a, b) => (b.count - a.count) || String(a.code).localeCompare(String(b.code)));

  const buildMunChart = (ctx, rowsMun, title) => {
    if (!ctx) return null;
    const top = (rowsMun || []).slice(0, 15);
    const labels = top.length ? top.map(r => `${r.code} - ${r.name}`) : ['Sin datos'];
    const data = top.length ? top.map(r => r.count) : [0];
    return new Chart(ctx, {
      type:'bar',
      data:{ labels, datasets:[{ label:'Pacientes', data, backgroundColor:'#3b82f6', maxBarThickness:24 }] },
      options:{
        indexAxis:'y',
        responsive:true,
        maintainAspectRatio:false,
        plugins:{ legend:{display:false}, title:{display:true, text:title} },
        scales:{
          y:{ ticks:{ callback:(v,i)=>{ const s=labels[i]||''; return s.length>38 ? s.slice(0,38)+'...' : s; }, font:{size:10} } },
          x:{ beginAtZero:true }
        }
      }
    });
  };

  const renderMunTable = (tbody, rowsMun, missing) => {
    if (!tbody) return;
    clearNode(tbody);
    const rowsLocal = Array.isArray(rowsMun) ? rowsMun : [];
    const total = rowsLocal.reduce((a, r) => a + (r.count || 0), 0) + (missing || 0);

    if (!rowsLocal.length && !(missing > 0)){
      const tr = document.createElement('tr');
      tr.appendChild(tdWithText('-'));
      tr.appendChild(tdWithText('Sin datos'));
      tr.appendChild(tdWithText('0'));
      tr.appendChild(tdWithText('0.0%'));
      tbody.appendChild(tr);
      return;
    }

    rowsLocal.forEach((r) => {
      const tr = document.createElement('tr');
      tr.appendChild(tdWithText(r.code));
      tr.appendChild(tdWithText(r.name));
      tr.appendChild(tdWithText((r.count || 0).toLocaleString('es-CO')));
      tr.appendChild(tdWithText((total ? ((r.count * 100) / total) : 0).toLocaleString('es-CO', {minimumFractionDigits:1, maximumFractionDigits:1}) + '%'));
      tbody.appendChild(tr);
    });
    if ((missing || 0) > 0){
      const tr = document.createElement('tr');
      tr.appendChild(tdWithText('-'));
      tr.appendChild(tdWithText('Sin dato'));
      tr.appendChild(tdWithText((missing || 0).toLocaleString('es-CO')));
      tr.appendChild(tdWithText((total ? ((missing * 100) / total) : 0).toLocaleString('es-CO', {minimumFractionDigits:1, maximumFractionDigits:1}) + '%'));
      tbody.appendChild(tr);
    }
  };

  chZonaCap?.destroy(); chZonaEvt?.destroy(); chZonaBoth?.destroy();
  chZonaCap  = buildZonaChart(document.getElementById('ch_zona_capita'), zonaCap, 'Capita');
  chZonaEvt  = buildZonaChart(document.getElementById('ch_zona_evento'), zonaEvt, 'Evento');
  chZonaBoth = buildZonaChart(document.getElementById('ch_zona_ambas'), zonaBoth, 'Ambas');
  renderZonaTable($tbZonaCap, zonaCap);
  renderZonaTable($tbZonaEvt, zonaEvt);
  renderZonaTable($tbZonaBoth, zonaBoth);

  // ===== Poblacion por Municipio (codigos completos) =====
  const munBothMap = new Map(munCapMap);
  for (const [k, v] of munEvtMap.entries()){
    munBothMap.set(k, (munBothMap.get(k) || 0) + (v || 0));
  }
  const munBothSin = (munCapSin || 0) + (munEvtSin || 0);

  const munCapRows = munRowsFromMap(munCapMap);
  const munEvtRows = munRowsFromMap(munEvtMap);
  const munBothRows = munRowsFromMap(munBothMap);

  chMunCap?.destroy(); chMunEvt?.destroy(); chMunBoth?.destroy();
  chMunCap  = buildMunChart(document.getElementById('ch_mun_capita'), munCapRows, 'Capita - Top municipios');
  chMunEvt  = buildMunChart(document.getElementById('ch_mun_evento'), munEvtRows, 'Evento - Top municipios');
  chMunBoth = buildMunChart(document.getElementById('ch_mun_ambas'), munBothRows, 'Ambas - Top municipios');

  renderMunTable($tbMunCap, munCapRows, munCapSin);
  renderMunTable($tbMunEvt, munEvtRows, munEvtSin);
  renderMunTable($tbMunBoth, munBothRows, munBothSin);
    const refDateFromRow = (tr)=>{
      const cell = tr.querySelector('td:nth-child(3)');
      return parseFecha(cell?.textContent || '') || new Date();
    };

    const countBy = (rowsSel)=>{
      const init = () => Array(AGE_LABELS.length).fill(0);
      const out = {M:init(), F:init()};
      rowsSel.forEach(tr=>{
        const tipo = normalizeTipo(tr.dataset.tipo);
        if(tipo!=='capita' && tipo!=='evento') return;
        const blocks = splitRipsPatients(getRipsTextFromRow(tr));
        const refD = refDateFromRow(tr);
        blocks.forEach(b=>{
          if (!patientMatches(flagsFromBlock(b), selSvc)) return;
          const sex = extractSexFromBlock(b);
          const age = extractAgeFromBlock(b, refD);
          const band = bandFromAge(age);
          if(sex && band!=null){ out[sex][band] += 1; }
        });
      });
      return out;
    };

    const byType = {
      capita: countBy(m.filter(tr=> (tr.dataset.tipo||'').toLowerCase()==='capita')),
      evento: countBy(m.filter(tr=> (tr.dataset.tipo||'').toLowerCase()==='evento'))
    };
    const both = { M: AGE_LABELS.map((_,i)=>(byType.capita.M[i]+byType.evento.M[i])),
                   F: AGE_LABELS.map((_,i)=>(byType.capita.F[i]+byType.evento.F[i])) };

    function toPercent(obj){
      const M = [], F = [];
      for(let i=0;i<AGE_LABELS.length;i++){
        const tot = (obj.M[i]||0)+(obj.F[i]||0);
        if(tot>0){ M.push(Math.round((obj.M[i]*1000)/tot)/10); F.push(Math.round((obj.F[i]*1000)/tot)/10); }
        else { M.push(0); F.push(0); }
      }
      return {M, F};
    }

    const pCap = toPercent(byType.capita);
    const pEvt = toPercent(byType.evento);
    const pAll = toPercent(both);

    chPobCap?.destroy(); chPobEvt?.destroy(); chPobAll?.destroy();
    chPobCap = makePyramidChart(document.getElementById('ch_pob_capita'), pCap.M, pCap.F, 'Capita');
    chPobEvt = makePyramidChart(document.getElementById('ch_pob_evento'), pEvt.M, pEvt.F, 'Evento');
    chPobAll = makePyramidChart(document.getElementById('ch_pob_ambas'),  pAll.M, pAll.F, 'Ambas');
    /* ====== /PIRÃMIDE ====== */
  }

  // Render charts al abrir paneles (AGREGADO more-c5)
  ['more-c1','more-c2','more-c3','more-c4','more-c4p','more-c5','more-c6','more-c7'].forEach(id=>{
    const el = document.getElementById(id);
    if (el) el.addEventListener('shown.bs.collapse', renderMore);
  });
  const morePanel = document.getElementById('morePanel');
  if (morePanel){ morePanel.addEventListener('shown.bs.collapse', renderMore); }
  ensureCatalogs();

  // ====== Filtros ======
  function parseCodeFilter(raw){
    const s = (raw || '').trim(); if (!s) return [];
    return s.split(/[, \n;]+/).map(x=>x.trim().toUpperCase()).filter(Boolean);
  }

  function svcSelection(){
    const wantC = $svcC?.checked ?? false;
    const wantP = $svcP?.checked ?? false;
    const wantM = $svcM?.checked ?? false;
    const wantO = $svcO?.checked ?? false;
    const anySelected = wantC || wantP || wantM || wantO;
    const mode = ($svcModeExact?.checked ? 'exact' : 'any');
    return {wantC, wantP, wantM, wantO, anySelected, mode};
  }
  function matchesSvc(hasC,hasP,hasM,hasO){
    const {wantC,wantP,wantM,wantO,anySelected,mode} = svcSelection();
    if (!anySelected) return true;
    if (mode === 'exact'){
      return (hasC===wantC)&&(hasP===wantP)&&(hasM===wantM)&&(hasO===wantO);
    }
    return (!wantC || hasC) && (!wantP || hasP) && (!wantM || hasM) && (!wantO || hasO);
  }

  function refreshOpenRips(){
    try{
      document.querySelectorAll('.modal.show[id^="ripsModal"]').forEach(modalEl=>{
        ensureRipsUI(modalEl);
        filterRipsPatients(modalEl);
      });
    }catch(_){}
  }

  function applyFilters(){
    const fEPS  = norm(document.getElementById('f_eps')?.value || '');
    const fFact = norm(document.getElementById('f_factura')?.value || '');
    const fMed  = norm(document.getElementById('f_medico')?.value || '');
    const fPac  = norm(document.getElementById('f_paciente')?.value || '');
    const fCodes = parseCodeFilter(document.getElementById('f_code')?.value || '');
    const $ok = document.getElementById('f_ok');
    const $warn = document.getElementById('f_warn');
    const $err = document.getElementById('f_err');
    const $conMed = document.getElementById('f_con_medico');

    const okOn   = $ok?.checked ?? true;
    const warnOn = $warn?.checked ?? true;
    const errOn  = $err?.checked ?? true;
    const soloMed= $conMed?.checked ?? false;

    const $tipoInputs = Array.from(document.querySelectorAll('input[name="f_tipo"]'));
    let tipoSel = ''; $tipoInputs.forEach(r => { if (r.checked) tipoSel = r.value; });
    const tipoSelKey = normalizeTipo(tipoSel);const selSvc = svcSelection();

    rows.forEach(tr=>{
      const eps = tr.dataset.eps||'';
      const factura = tr.dataset.factura||'';
      const medicos = tr.dataset.medicos||'';
      const medcnt = parseInt(tr.dataset.medcnt||'0',10);
      const notif = tr.dataset.notif;
      const tipo  = tr.dataset.tipo||'';

      let estadoOK = (notif==='success' && okOn) || (notif==='warning' && warnOn) || (notif==='danger' && errOn);

      
      if ((tipoSel||'').toUpperCase()==='PARTICULAR' && notif==='secondary') estadoOK = true;
let textoOK = true;
      if (fEPS && !norm(eps).includes(fEPS)) textoOK=false;
      if (fFact && !norm(factura).includes(fFact)) textoOK=false;
      if (fMed && !norm(medicos).includes(fMed)) textoOK=false;

      let medOK = !soloMed || (medcnt>0);

      let tipoOK = true;
      const tipoData = normalizeTipo(tipo);
      if (tipoSelKey && tipoData !== tipoSelKey) tipoOK = false;

      let codeOK = true;
      if (fCodes.length){
        const codesRow = parseCodes(tr).map(c => String(c.code||'').toUpperCase());
        codeOK = fCodes.some(f => codesRow.some(rc => rc.includes(f)));
      }

      // Filtro por SERVICIOS POR PACIENTE
      let svcOK = true;
      if (selSvc.anySelected){
        const perPatientFlags = getPatientFlagsForRow(tr);
        if (perPatientFlags.length){
          svcOK = perPatientFlags.some(f => patientMatches(f, selSvc));
        } else {
          svcOK = false;
        }
      }


      // Filtro por PACIENTE (doc o nombre)
      let pacOK = true;
      if (fPac) {
        // Asegura datos cacheados en data-*
        if (!tr.dataset.pacdocs && !tr.dataset.pacnames) {
          try {
            const idx = (parseInt(tr.dataset.rowid,10) || 1) - 1;
            const users = (ROWS_DATA?.[idx]?.RIPS_USERS || ROWS_DATA?.[idx]?.rips_users || []);
            const docs = [], names = [];
            for (const u of users) {
              const doc = String(u.documento || u.numDocumento || u.numeroDocumento || u.identificacion || u.doc || '')
                           .replace(/\D+/g,'').replace(/^0+/,'');
              const name = String(u.nombre || u.name || u.NombreCompleto || u.paciente || '').trim();
              if (doc) docs.push(doc);
              if (name) names.push(norm(name));
            }
            if (docs.length === 0 && names.length === 0) {
              const raw = getRipsTextFromRow(tr) || '';
              const blocks = splitRipsPatients(raw);
              blocks.forEach(b => {
                const md = /\bDoc\s*:?\s*(?:[A-Z]{1,4}\s*)?([0-9.\-]+)/i.exec(b);
                if (md) docs.push(md[1].replace(/\D+/g,'').replace(/^0+/,''));
                const mn = /\bNombre\s*:?\s*([^\n]+)/i.exec(b);
                if (mn) names.push(norm(mn[1]));
              });
            }
            tr.dataset.pacdocs = docs.join('|');
            tr.dataset.pacnames = names.join('|');
          } catch(e) { /* noop */ }
        }
        const isDoc = /^\d{4,}$/.test(fPac.replace(/\D+/g,''));
        if (isDoc) {
          const clean = fPac.replace(/\D+/g,'').replace(/^0+/,'');
          pacOK = (tr.dataset.pacdocs || '').split('|').some(d => d === clean);
        } else {
          pacOK = (tr.dataset.pacnames || '').includes(fPac);
        }
      }
      
      tr.dataset.match = (estadoOK && textoOK && medOK && tipoOK && codeOK && svcOK && pacOK) ? '1' : '0';
    });

    page=1; renderRows(); computeSummary();
    if (morePanel?.classList.contains('show')) renderMore();
    refreshOpenRips();
  }

  document.getElementById('btnResetChart')?.addEventListener('click', function(){
    document.getElementById('f_ok').checked=true;
    document.getElementById('f_warn').checked=true;
    document.getElementById('f_err').checked=true;
    applyFilters();
  });

  ['f_eps','f_factura','f_medico','f_code','f_ok','f_warn','f_err','f_con_medico']
    .forEach(id=>{
      const el=document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', applyFilters);
      el.addEventListener('change', applyFilters);
    });

  Array.from(document.querySelectorAll('input[name="f_tipo"]'))
    .forEach(r => r.addEventListener('change', applyFilters));

  // eventos del semÃ¡foro de servicios
  ['f_svc_c','f_svc_p','f_svc_m','f_svc_o','f_svc_any','f_svc_exact'].forEach(id=>{
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('change', applyFilters);
  });

  document.getElementById('f_clear')?.addEventListener('click', ()=>{
    ['f_eps','f_factura','f_medico','f_code','f_paciente'].forEach(id=>{ const el=document.getElementById(id); if(el) el.value=''; });
    document.getElementById('f_ok').checked=true;
    document.getElementById('f_warn').checked=true;
    document.getElementById('f_err').checked=true;
    document.getElementById('f_con_medico').checked=false;
    document.getElementById('f_tipo_all').checked = true;
    ['f_svc_c','f_svc_p','f_svc_m','f_svc_o'].forEach(id=>{ const el=document.getElementById(id); if (el) el.checked=false; });
    const any=document.getElementById('f_svc_any'); if(any) any.checked=true;
    page=1; applyFilters();
  });

  document.getElementById('pg_size')?.addEventListener('change', ()=>{ page=1; renderRows(); });
  document.getElementById('pg_prev')?.addEventListener('click', ()=>{ page=Math.max(1,page-1); renderRows(); });
  document.getElementById('pg_next')?.addEventListener('click', ()=>{ const totalPages=parseInt(document.getElementById('pg_total').textContent||'1',10); page=Math.min(totalPages,page+1); renderRows(); });
  // Inicializa estado de filtros y resumen al cargar.
  // Evita que el tablero quede en 0/blank hasta pulsar "Limpiar".
  function initFiltersOnLoad(){
    const semaforo = ['f_ok','f_warn','f_err']
      .map(id => document.getElementById(id))
      .filter(Boolean);
    if (semaforo.length && semaforo.every(el => !el.checked)){
      semaforo.forEach(el => { el.checked = true; });
    }

    const tipoChecked = document.querySelector('input[name="f_tipo"]:checked');
    if (!tipoChecked){
      const all = document.getElementById('f_tipo_all');
      if (all) all.checked = true;
    }

    const modeAny = document.getElementById('f_svc_any');
    const modeExact = document.getElementById('f_svc_exact');
    if (modeAny && modeExact && !modeAny.checked && !modeExact.checked){
      modeAny.checked = true;
    }

    page = 1;
    applyFilters();
  }

  initFiltersOnLoad();
  // segunda pasada para navegadores que restauran valores tarde (autofill/cache)
  setTimeout(initFiltersOnLoad, 60);

  /* ====== RIPS: acordeÃ³n bonito desde el <pre> ====== */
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

  function openMedicosPopupFromRowId(rowid){
    const idx = (parseInt(String(rowid || ''), 10) || 1) - 1;
    const rowData = (Array.isArray(ROWS_DATA) && idx >= 0) ? (ROWS_DATA[idx] || null) : null;
    if (!rowData) return;

    let medicosDet = buildDoctorsFromRow(rowData);
    if (!medicosDet.length){
      const raw = String(rowData?.MEDICOS_TT || '').trim();
      if (raw && raw !== '-'){
        medicosDet = raw
          .split(',')
          .map(s => cleanMojibake(String(s || '').trim()))
          .filter(Boolean)
          .map(nombre => ({ doc: '-', nombre }));
      }
    }
    openMedicosPopup(medicosDet, rowData?.FACTURA || '');
  }

  document.addEventListener('click', function(ev){
    const btn = ev.target.closest('.js-open-medicos[data-rowid]');
    if (!btn) return;
    const rowid = btn.getAttribute('data-rowid') || '';
    openMedicosPopupFromRowId(rowid);
  }, true);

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
    if (!modalEl || modalEl.dataset.ripsUiBuilt === '1') { filterRipsPatients(modalEl); return; }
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

      const hasC = !!(txtC && txtC.trim());
      const hasP = !!(txtP && txtP.trim());
      const hasM = !!(txtM && txtM.trim());
      const hasO = !!(txtO && txtO.trim());

      const pId = `${accId}-p${i+1}`;
      const li = document.createElement('div');
      li.className = 'accordion-item rips-paciente-item';
      li.dataset.hasc = hasC ? '1' : '0';
      li.dataset.hasp = hasP ? '1' : '0';
      li.dataset.hasm = hasM ? '1' : '0';
      li.dataset.haso = hasO ? '1' : '0';
      // === Nuevo: capturar Doc y Nombre para filtrar por paciente ===
      const docMatch = headerPart.match(/\bDoc\s*:?\s*(?:[A-Z]{1,4}\s*)?([0-9.\-]+)/i);
      const rawDoc   = docMatch ? docMatch[1] : '';
      const cleanDoc = rawDoc.replace(/\D+/g,'').replace(/^0+/,'');

      const nameMatch = headerPart.match(/\bNombre\s*:?\s*([^\n]+)/i);
      const rawName   = nameMatch ? nameMatch[1].trim() : '';

      const __norm = (s)=> String(s||'').toLowerCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim();

      li.dataset.pacdoc  = cleanDoc || '';
      li.dataset.pacname = __norm(rawName);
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
    filterRipsPatients(modalEl);
  }

  function parseDetalleText(raw){
    const out = {
      eps: '', factura: '', fecha: '', tipo: '', usuarios: '',
      act: { consultas: '0', procedimientos: '0', medicamentos: '0', otros: '0' },
      xml: '', rips: '', dif: '', resultado: '', cuv: '',
      medicos: []
    };
    const text = cleanMojibake(String(raw || '')).replace(/\r/g, '');
    const lines = text.split('\n').map(s => s.trim()).filter(Boolean);
    let inMedicos = false;

    lines.forEach((lineRaw) => {
      const line = String(lineRaw || '').replace(/\u2014/g, '-').trim();
      if (!line) return;

      if (/^medicos?\s*:/i.test(line)){
        inMedicos = true;
        return;
      }
      if (inMedicos){
        const m = line.replace(/^[\-\*\u2022]+\s*/, '').trim();
        if (m && m !== '-' && m !== '—') out.medicos.push(m);
        return;
      }

      let m;
      m = /^eps\s*:\s*(.+)$/i.exec(line);
      if (m){ out.eps = m[1].trim(); return; }

      if (/^factura\s*:/i.test(line)){
        line.split('|').forEach((part) => {
          const p = part.trim();
          let x = /^factura\s*:\s*(.+)$/i.exec(p);
          if (x){ out.factura = x[1].trim(); return; }
          x = /^fecha\s+de\s+emi(?:sion|si[oó]n)?\s*:\s*(.+)$/i.exec(p);
          if (x){ out.fecha = x[1].trim(); }
        });
        return;
      }

      if (/^tipo\s*:/i.test(line)){
        line.split('|').forEach((part) => {
          const p = part.trim();
          let x = /^tipo\s*:\s*(.+)$/i.exec(p);
          if (x){ out.tipo = x[1].trim(); return; }
          x = /^usuarios?\s*:\s*(.+)$/i.exec(p);
          if (x){ out.usuarios = x[1].trim(); }
        });
        return;
      }

      if (/^actividad\s+rips/i.test(line)){
        out.act.consultas      = ((/consultas\s*:\s*([\d.,]+)/i.exec(line) || [,'0'])[1] || '0').trim();
        out.act.procedimientos = ((/procedimientos\s*:\s*([\d.,]+)/i.exec(line) || [,'0'])[1] || '0').trim();
        out.act.medicamentos   = ((/medicamentos\s*:\s*([\d.,]+)/i.exec(line) || [,'0'])[1] || '0').trim();
        out.act.otros          = ((/otros\s*:\s*([\d.,]+)/i.exec(line) || [,'0'])[1] || '0').trim();
        return;
      }

      if (/^totales?\s*(?:->|:)/i.test(line)){
        out.xml  = ((/xml\s*:\s*([^|]+)/i.exec(line) || [,''])[1] || '').trim();
        out.rips = ((/rips\s*:\s*([^|]+)/i.exec(line) || [,''])[1] || '').trim();
        out.dif  = ((/(?:dif|diferencia|delta|d)\s*:\s*([^|]+)/i.exec(line) || [,''])[1] || '').trim();
        return;
      }

      m = /^resultado\s*:\s*(.+)$/i.exec(line);
      if (m){ out.resultado = m[1].trim(); return; }

      m = /^cuv\s*:\s*(.+)$/i.exec(line);
      if (m){ out.cuv = m[1].trim(); }
    });

    out.medicos = Array.from(new Set(out.medicos.map(x => cleanMojibake(x).trim()).filter(Boolean)));
    return out;
  }

  function ensureDetalleUI(modalEl){
    if (!modalEl || modalEl.dataset.detUiBuilt === '1') return;
    const pre = modalEl.querySelector('pre');
    if (!pre) return;

    const raw = pre.textContent || '';
    const d = parseDetalleText(raw);
    const val = (v) => {
      const t = cleanMojibake(String(v || '').trim());
      return t ? escapeHtml(t) : '-';
    };

    const ui = document.createElement('div');
    ui.className = 'det-ui';

    const cardTop = document.createElement('div');
    cardTop.className = 'det-card';
    cardTop.innerHTML = `
      <div class="det-title">Resumen factura</div>
      <div class="det-grid">
        <div class="det-field"><div class="k">EPS</div><div class="v">${val(d.eps)}</div></div>
        <div class="det-field"><div class="k">Factura</div><div class="v">${val(d.factura)}</div></div>
        <div class="det-field"><div class="k">Fecha emision</div><div class="v">${val(d.fecha)}</div></div>
        <div class="det-field"><div class="k">Tipo / Usuarios</div><div class="v">${val(d.tipo)} / ${val(d.usuarios)}</div></div>
      </div>`;
    ui.appendChild(cardTop);

    const cardAct = document.createElement('div');
    cardAct.className = 'det-card';
    cardAct.innerHTML = `
      <div class="det-title">Actividad RIPS</div>
      <div class="det-kpis">
        <div class="det-kpi"><div class="k">Consultas</div><div class="v">${val(d.act.consultas)}</div></div>
        <div class="det-kpi"><div class="k">Procedimientos</div><div class="v">${val(d.act.procedimientos)}</div></div>
        <div class="det-kpi"><div class="k">Medicamentos</div><div class="v">${val(d.act.medicamentos)}</div></div>
        <div class="det-kpi"><div class="k">Otros</div><div class="v">${val(d.act.otros)}</div></div>
      </div>`;
    ui.appendChild(cardAct);

    const cardTot = document.createElement('div');
    cardTot.className = 'det-card';
    cardTot.innerHTML = `
      <div class="det-title">Totales y validacion</div>
      <div class="det-grid">
        <div class="det-field"><div class="k">Total XML</div><div class="v">${val(d.xml)}</div></div>
        <div class="det-field"><div class="k">Total RIPS</div><div class="v">${val(d.rips)}</div></div>
        <div class="det-field"><div class="k">Diferencia</div><div class="v">${val(d.dif)}</div></div>
        <div class="det-field"><div class="k">Resultado</div><div class="v">${val(d.resultado)}</div></div>
      </div>
      <div class="det-flags mt-2">
        <span class="det-pill"><b>CUV:</b> ${val(d.cuv)}</span>
      </div>`;
    ui.appendChild(cardTot);

    const cardMed = document.createElement('div');
    cardMed.className = 'det-card';
    cardMed.innerHTML = `<div class="det-title">Medicos (${d.medicos.length})</div>`;
    if (d.medicos.length){
      const ul = document.createElement('ul');
      ul.className = 'det-med-list';
      d.medicos.forEach((m) => {
        const li = document.createElement('li');
        li.textContent = cleanMojibake(String(m || ''));
        ul.appendChild(li);
      });
      cardMed.appendChild(ul);
    } else {
      const em = document.createElement('div');
      em.className = 'text-muted small';
      em.textContent = 'Sin medicos para mostrar.';
      cardMed.appendChild(em);
    }
    ui.appendChild(cardMed);

    const tools = document.createElement('div');
    tools.className = 'text-end';
    tools.innerHTML = '<button type="button" class="btn btn-sm btn-outline-secondary btn-pill">Ver texto original (dato sensible)</button>';
    tools.querySelector('button')?.addEventListener('click', () => pre.classList.toggle('d-none'));
    ui.appendChild(tools);

    pre.classList.add('d-none', 'det-raw');
    pre.parentNode.insertBefore(ui, pre);
    modalEl.dataset.detUiBuilt = '1';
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

  function filterRipsPatients(modalEl){
  if (!modalEl) return;
  const items = modalEl.querySelectorAll('.rips-paciente-item');
  if (!items || !items.length) return;

  // leer filtro de servicios (ya existe)
  const matchBySvc = (it)=>{
    const hasC = it.dataset.hasc === '1';
    const hasP = it.dataset.hasp === '1';
    const hasM = it.dataset.hasm === '1';
    const hasO = it.dataset.haso === '1';
    return matchesSvc(hasC,hasP,hasM,hasO);
  };

  // === Nuevo: leer filtro de paciente (de la caja de texto global)
  const inp = document.getElementById('f_paciente');
  const q   = (inp?.value || '').trim();
  const norm = (s)=> String(s||'').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim();

  const isDocQuery = /^\d{4,}$/.test(q.replace(/\D+/g,''));
  const qDoc  = isDocQuery ? q.replace(/\D+/g,'').replace(/^0+/,'') : '';
  const qName = isDocQuery ? '' : norm(q);

  let anyVisible = false;
  let firstShown = null;

  items.forEach(it=>{
    // match por servicios
    let ok = matchBySvc(it);

    // === Nuevo: match por paciente
    if (ok && q){
      if (isDocQuery){
        ok = (it.dataset.pacdoc || (it.textContent.match(/\b\d{5,}\b/)||[''])[0].replace(/\D+/g,'').replace(/^0+/,'') || '') === qDoc;
      } else {
        const txt = it.dataset.pacname || norm(it.textContent || '');
        ok = txt.includes(qName);
      }
    }

    it.classList.toggle('d-none', !ok);
    if (!ok){
      const col = it.querySelector('.accordion-collapse.show');
      if (col) bootstrap.Collapse.getOrCreateInstance(col).hide();
    } else {
      anyVisible = true;
      if (!firstShown) firstShown = it;
    }
  });

  // Expande automaticamente solo cuando hay busqueda por paciente activa.
  if (anyVisible && q){
    const visibles = Array.from(items).filter(x=>!x.classList.contains('d-none'));
    if (visibles.length === 1){
      const body = visibles[0].querySelector('.accordion-collapse');
      if (body) bootstrap.Collapse.getOrCreateInstance(body).show();
    }
  }
}

// === Hook: construir UI del RIPS al abrir el modal ===
function hookRipsModals(){
  try{
    document.querySelectorAll('[id^="ripsModal"]').forEach(function(el){
      if (el.dataset.ripsHooked === '1') return;
      el.addEventListener('shown.bs.modal', function(){ ensureRipsUI(el); });
      el.dataset.ripsHooked = '1';
    });
  }catch(_){}
}
function hookDetalleModals(){
  try{
    document.querySelectorAll('[id^="detModal"]').forEach(function(el){
      if (el.dataset.detHooked === '1') return;
      el.addEventListener('shown.bs.modal', function(){ ensureDetalleUI(el); });
      el.dataset.detHooked = '1';
    });
  }catch(_){}
}
function hookXmlModals(){
  try{
    document.querySelectorAll('[id^="xmlModal"]').forEach(function(el){
      if (el.dataset.xmlHooked === '1') return;
      el.addEventListener('shown.bs.modal', function(){ ensureXmlUI(el); });
      el.dataset.xmlHooked = '1';
    });
  }catch(_){}
}
function hookCuvModals(){
  try{
    document.querySelectorAll('[id^="cuvModal"]').forEach(function(el){
      if (el.dataset.cuvHooked === '1') return;
      el.addEventListener('shown.bs.modal', function(){ ensureCuvUI(el); });
      el.dataset.cuvHooked = '1';
    });
  }catch(_){}
}
// Para modales ya presentes
hookRipsModals();
hookDetalleModals();
hookXmlModals();
hookCuvModals();
// Para modales creados dinÃ¡micamente
document.addEventListener('shown.bs.modal', function(ev){
  var el = ev.target;
  if (el && el.id && /^ripsModal/.test(el.id)) ensureRipsUI(el);
  if (el && el.id && /^detModal/.test(el.id)) ensureDetalleUI(el);
  if (el && el.id && /^xmlModal/.test(el.id)) ensureXmlUI(el);
  if (el && el.id && /^cuvModal/.test(el.id)) ensureCuvUI(el);
}, true);
// === Tabla etaria por gÃ©nero ===
(function () {
  function fmtInt(n) { return (n || 0).toLocaleString('es-CO'); }
  function fmtPctVal(v) {
    if (!isFinite(v)) return '0.00%';
    return (v * 100).toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%';
  }
  function parseFechaLocal(t) {
    if (!t) return null;
    let m;
    if ((m = /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(t))) return new Date(+m[1], +m[2] - 1, +m[3]);
    if ((m = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(t))) return new Date(+m[3], +m[2] - 1, +m[1]);
    return null;
  }
  function getRefDateFromRow(tr) {
    try {
      const td = tr.querySelector('td:nth-child(3)');
      const txt = td ? (td.textContent || '').trim() : '';
      return parseFechaLocal(txt) || new Date();
    } catch (_) { return new Date(); }
  }

  // Reutiliza helpers definidos en el bloque principal.

  // --- CÃ³mputo por bandas + diagnÃ³stico opcional ---
  // -- helper: obtiene TODAS las filas de la tabla (todas las pÃ¡ginas si hay DataTables)
  function getAllDataRows() {
    // Encuentra la tabla que contiene .data-row
    const ownerTable = Array.from(document.querySelectorAll('table'))
      .find(t => t.querySelector('tbody tr.data-row'));

    const $ = window.jQuery;
    if ($ && $.fn && $.fn.dataTable && ownerTable && $.fn.dataTable.isDataTable(ownerTable)) {
      const dt = $(ownerTable).DataTable();
      try {
        const serverSide = !!dt.settings()[0]?.oFeatures?.bServerSide;
        if (!serverSide) {
          // CLIENT-SIDE: DataTables tiene todas las filas en memoria (todas las pÃ¡ginas)
          return Array.from(dt.rows({ search: 'applied' }).nodes());
        }
        // SERVER-SIDE: solo podemos ver la pÃ¡gina actual desde el front
        return Array.from(ownerTable.querySelectorAll('tbody tr.data-row'));
      } catch (_e) {
        // Fallback DOM
        return Array.from(document.querySelectorAll('tbody tr.data-row'));
      }
    }

    // Sin DataTables: DOM
    return Array.from(document.querySelectorAll('tbody tr.data-row'));
  }

  // --- CÃ³mputo por bandas usando TODAS las filas filtradas (dataset.match = '1') ---
  function computeBuckets(tabKey) {
    const allRows = getAllDataRows();
    // Usa el resultado del filtrado lÃ³gico, no la paginaciÃ³n visual
    const rows = allRows.filter(tr => tr.dataset.match === '1');

    const sel = svcSelection();
    const counts = Array.from({ length: 6 }, () => ({ female: 0, male: 0 }));

    for (const tr of rows) {
      const tipo = normalizeTipo(tr.dataset.tipo);
      if (tabKey === 'Capita' && normalizeTipo(tipo) !== 'capita') continue;
      if (tabKey === 'Evento' && normalizeTipo(tipo) !== 'evento') continue;
      if (tabKey === 'Ambas' && !['capita','evento'].includes(normalizeTipo(tipo))) continue;

      const refDate = getRefDateFromRow(tr);
      const txt = getRipsTextFromRow(tr);
      if (!txt) continue;

      const blocks = splitRipsPatients(txt);
      for (const b of blocks) {
        const flags = flagsFromBlock(b);
        if (!patientMatches(flags, sel)) continue;

        const sex = extractSexFromBlock(b);
        const age = extractAgeFromBlock(b, refDate);
        const band = bandFromAge(age);
        if (band == null) continue;

        if (sex === 'F') counts[band].female += 1;
        else if (sex === 'M') counts[band].male += 1;
      }
    }

    const labels = ['0-5', '6-11', '12-17', '18-28', '29-59', '60-110'];
    return labels.map((lb, i) => ({ label: lb, female: counts[i].female, male: counts[i].male }));
  }

  function renderTablaEtaria(tabKey, buckets) {
    const table = document.getElementById('tabla-etaria'); if (!table) return;
    const totalM = buckets.reduce((a, x) => a + (+x.female || 0), 0);
    const totalH = buckets.reduce((a, x) => a + (+x.male || 0), 0);
    let html = '';
    html += '<thead><tr>';
    html += '<th class="col-edad">EDAD</th>';
    html += '<th class="col-muj">MUJERES</th>';
    html += '<th class="col-muj">% MUJERES POR EDAD</th>';
    html += '<th class="col-muj">% MUJERES POBLACION</th>';
    html += '<th class="col-hom">HOMBRES</th>';
    html += '<th class="col-hom">% HOMBRES POR EDAD</th>';
    html += '<th class="col-hom">% HOMBRES POBLACION</th>';
    html += '</tr></thead><tbody>';
    for (const b of buckets) {
      const m = +b.female || 0, h = +b.male || 0; const tot = m + h;
      html += '<tr>';
      html += `<td class="col-edad">${b.label}</td>`;
      html += `<td class="col-muj">${fmtInt(m)}</td>`;
      html += `<td class="col-muj">${fmtPctVal(tot ? m / tot : 0)}</td>`;
      html += `<td class="col-muj">${fmtPctVal(totalM ? m / totalM : 0)}</td>`;
      html += `<td class="col-hom">${fmtInt(h)}</td>`;
      html += `<td class="col-hom">${fmtPctVal(tot ? h / tot : 0)}</td>`;
      html += `<td class="col-hom">${fmtPctVal(totalH ? h / totalH : 0)}</td>`;
      html += '</tr>';
    }
    const total = totalM + totalH;
    html += '</tbody><tfoot><tr>';
    html += '<td class="col-edad total-cell">TOTAL</td>';
    html += `<td class="col-muj total-cell">${fmtInt(totalM)}</td>`;
    html += `<td class="col-muj total-cell">${fmtPctVal(total ? totalM / total : 0)}</td>`;
    html += '<td class="col-muj total-cell">100.00%</td>';
    html += `<td class="col-hom total-cell">${fmtInt(totalH)}</td>`;
    html += `<td class="col-hom total-cell">${fmtPctVal(total ? totalH / total : 0)}</td>`;
    html += '<td class="col-hom total-cell">100.00%</td>';
    html += '</tr></tfoot>';
    table.innerHTML = html;

    const sub = document.querySelector('.agepivot-sub');
    if (sub) sub.textContent = 'Se actualiza con los mismos filtros y pestanas (Capita / Evento / Ambas). Pestana activa: ' + tabKey;
  }

  // ===== Estado del tab activo (robusto) + listeners =====
  let currentPobTabKey = '';

  function detectKeyFromPaneId(paneId) {
    const id = String(paneId || '').toLowerCase();
    if (id.includes('capita')) return 'Capita';
    if (id.includes('evento')) return 'Evento';
    return 'Ambas';
  }

  function activePobTabKey() {
    if (currentPobTabKey) return currentPobTabKey;
    const activePane =
      document.querySelector('.tab-pane.active.show[id*="pob"]') ||
      document.querySelector('.tab-pane.active.show[id*="capita"]') ||
      document.querySelector('.tab-pane.active.show[id*="evento"]') ||
      document.querySelector('.tab-pane.active.show[id*="ambas"]');
    if (activePane) return detectKeyFromPaneId(activePane.id);

    const activeLink =
      document.querySelector('[data-bs-toggle="tab"].active,[role="tab"].active');
    if (activeLink) {
      const tgt = activeLink.getAttribute('data-bs-target') || activeLink.getAttribute('href') || '';
      return detectKeyFromPaneId(tgt.replace('#', ''));
    }
    return 'Capita';
  }

  function refreshAgeTable() {
    const key = activePobTabKey();
    const buckets = computeBuckets(key);
    renderTablaEtaria(key, buckets);
  }

  document.addEventListener('shown.bs.tab', (ev) => {
    const el = ev.target;
    if (!el) return;
    const tgt = el.getAttribute('data-bs-target') || el.getAttribute('href') || '';
    if (!tgt || !/pob|capita|evento|ambas/i.test(tgt)) return;
    currentPobTabKey = detectKeyFromPaneId(tgt.replace('#', ''));
    if (typeof renderMore === 'function') renderMore();
    refreshAgeTable();
  }, true);

  ['f_svc_c', 'f_svc_p', 'f_svc_m', 'f_svc_o', 'f_svc_any', 'f_svc_exact'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', refreshAgeTable);
  });

  const acc = document.getElementById('more-c5');
  if (acc) { acc.addEventListener('shown.bs.collapse', refreshAgeTable); }

  currentPobTabKey = '';
refreshAgeTable();
})();
});
