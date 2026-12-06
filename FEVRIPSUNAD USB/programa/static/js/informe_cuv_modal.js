/* ========= Modal "Codigo CUV" - reconstruido ========= */
(function(){
  function clearNodeLocal(el){
    if (!el) return;
    while (el.firstChild) el.removeChild(el.firstChild);
  }

  function grpByFactura(examples){
    const out = new Map();
    (examples||[]).forEach(ex=>{
      const fac = (ex.factura||'').trim() || '(sin factura)';
      if (!out.has(fac)) out.set(fac, []);
      out.get(fac).push(ex);
    });
    return Array.from(out.entries()).map(([k,v])=>({factura:k, items:v})).sort((a,b)=>b.items.length - a.items.length);
  }
  function escapeHtml(s){ return (s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
  function goToRow(rowid){
    const tr = document.querySelector(`tr.data-row[data-rowid="${rowid}"]`);
    if (!tr) return;
    tr.scrollIntoView({behavior:'smooth', block:'center'});
    tr.classList.add('table-warning');
    setTimeout(()=>tr.classList.remove('table-warning'), 2000);
  }
  function makeCodeModalBtn(label, className, rowid, act, userIdx, path){
    const b = document.createElement('button');
    b.type = 'button';
    b.className = className;
    b.textContent = label;
    b.dataset.row = String(rowid || '');
    b.dataset.act = act;
    if (userIdx !== undefined && userIdx !== null && userIdx !== '') b.dataset.user = String(userIdx);
    if (path) b.dataset.path = String(path);
    return b;
  }

  function renderCodeModal(code){
    try{
      const $modal = document.getElementById('codeInfoModal');
      if (!$modal) return;

      const meta  = (window.codeMetaMap && window.codeMetaMap.get(code)) || {title:'', explain:'', examples:[]};
      const total = (window.codeCountsMap && window.codeCountsMap.get(code)) || (meta.examples?.length || 0);

      const hCode = $modal.querySelector('#ci_code');
      const hTitle= $modal.querySelector('#ci_title');
      const hCount= $modal.querySelector('#ci_count');
      if (hCode)  hCode.textContent = String(code||'').toUpperCase();
      if (hTitle) hTitle.textContent = meta.title || '';
      if (hCount) hCount.textContent = (total||0).toLocaleString('es-CO');

      const expBox = $modal.querySelector('#ci_explain');
      if (expBox){
        clearNodeLocal(expBox);
        if (meta.explain){
          expBox.textContent = String(meta.explain);
        } else {
          const em = document.createElement('em');
          em.textContent = 'Sin descripcion';
          expBox.appendChild(em);
        }
      }

      const cont = $modal.querySelector('#ci_examples');
      if (cont){
        clearNodeLocal(cont);
        const groups = grpByFactura(meta.examples||[]);
        if (!groups.length){
          const empty = document.createElement('div');
          empty.className = 'text-muted';
          empty.textContent = 'No hay ejemplos para este codigo.';
          cont.appendChild(empty);
        } else {
          groups.forEach((g,idx)=>{
            const accId = `ci-acc-${String(code).toLowerCase()}-${idx}`;
            const cap = document.createElement('div');
            cap.className = 'card mb-2';

            const hdr = document.createElement('div');
            hdr.className = 'card-header d-flex justify-content-between align-items-center';
            hdr.setAttribute('role', 'button');
            hdr.dataset.bsToggle = 'collapse';
            hdr.dataset.bsTarget = `#${accId}`;

            const ttl = document.createElement('div');
            ttl.className = 'fw-semibold';
            ttl.textContent = String(g.factura || '');
            const cnt = document.createElement('span');
            cnt.className = 'badge bg-primary rounded-pill';
            cnt.textContent = String((g.items || []).length);
            hdr.appendChild(ttl);
            hdr.appendChild(cnt);

            const collapse = document.createElement('div');
            collapse.id = accId;
            collapse.className = 'collapse';
            const list = document.createElement('div');
            list.className = 'list-group list-group-flush';
            collapse.appendChild(list);

            cap.appendChild(hdr);
            cap.appendChild(collapse);
            g.items.forEach((ex)=>{
              const li = document.createElement('div');
              li.className = 'list-group-item';
              const rowid = ex.rowid || '';
              const userIdx = (()=>{
  const m = /usuarios\[(\d+)\]/.exec(ex.path||''); 
  return m? (parseInt(m[1],10)+1) : '';
})();
              const pathTxt = String(ex.path || '');
              if (pathTxt){
                const chip = document.createElement('span');
                chip.className = 'badge bg-light text-dark me-2';
                chip.textContent = pathTxt;
                li.appendChild(chip);
              }
              if (ex.descripcion){
                const desc = document.createElement('div');
                desc.className = 'small';
                desc.textContent = String(ex.descripcion);
                li.appendChild(desc);
              }
              if (ex.obs){
                const obs = document.createElement('div');
                obs.className = 'small text-muted';
                obs.textContent = `Obs: ${String(ex.obs)}`;
                li.appendChild(obs);
              }

              const btns = document.createElement('div');
              btns.className = 'mt-2 d-flex flex-wrap gap-2';
              btns.appendChild(makeCodeModalBtn('Ver RIPS', 'btn btn-sm btn-outline-primary', rowid, 'rips', userIdx, pathTxt));
              if (userIdx !== ''){
                btns.appendChild(makeCodeModalBtn('Ver usuario', 'btn btn-sm btn-outline-success', rowid, 'rips-user', userIdx, pathTxt));
              }
              btns.appendChild(makeCodeModalBtn('Ver XML', 'btn btn-sm btn-outline-secondary', rowid, 'xml'));
              btns.appendChild(makeCodeModalBtn('Ir a la fila', 'btn btn-sm btn-outline-dark', rowid, 'goto'));
              li.appendChild(btns);
              list.appendChild(li);
            });
            cont.appendChild(cap);
          });
          if (!cont.dataset.boundClick){
            cont.addEventListener('click', function(ev){
  const btn = ev.target.closest('button[data-row][data-act]');
  if (!btn) return;
  const rowid = btn.getAttribute('data-row');
  const act   = btn.getAttribute('data-act');
  if (act==='rips' || act==='rips-user'){
    const userIdx = btn.getAttribute('data-user') || '';
    const path    = btn.getAttribute('data-path') || '';
    openRowModal(rowid, act, { userIdx, path });
  }
  else if (act==='xml') openRowModal(rowid, 'xml');
  else if (act==='goto') goToRow(rowid);
}, { once:false });
            cont.dataset.boundClick = '1';
          }
        }
      }
      const modal = bootstrap.Modal.getOrCreateInstance($modal);
      modal.show();
    }catch(e){ console.error('renderCodeModal error', e); }
  }
  window.renderCodeModal = renderCodeModal;

  document.addEventListener('click', function(ev){
    const btn = ev.target.closest('.code-info[data-code]');
    if (!btn) return;
    const code = (btn.getAttribute('data-code')||'').toUpperCase();
    renderCodeModal(code);
  }, true);
// ===== Helpers for opening RIPS/XML from "Codigo CUV" modal ====
function highlightTextInPre(pre, tokens){
  if (!pre || !tokens || !tokens.length) return;
  const s = pre.textContent || '';
  const escHtml = (v) => String(v || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  let html = escHtml(s);
  try{
    tokens.forEach(tok=>{
      if (!tok) return;
      const tokenEscaped = escHtml(tok);
      const esc = tokenEscaped.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(esc, 'gi');
      html = html.replace(re, m=>`<mark data-hi="1">${m}</mark>`);
    });
  }catch(_){}
  const wrap = document.createElement('div');
  wrap.className = 'pre-wrap';
  wrap.innerHTML = html.replace(/\n/g,'<br>');
  pre.classList.add('d-none');
  pre.insertAdjacentElement('afterend', wrap);
}

function clearHighlightInPre(pre){
  if (!pre) return;
  const wrap = pre.nextElementSibling;
  if (wrap && wrap.classList.contains('pre-wrap')){
    wrap.remove();
    pre.classList.remove('d-none');
  }
}

function openRowModal(rowid, kind, opts={}){
  if (!rowid) return;
  const k = (kind || '').toLowerCase();
  const sel = (k === 'rips' || k === 'rips-user') ? `#ripsModal${rowid}` :
              (k === 'xml')  ? `#xmlModal${rowid}`  : null;
  if (!sel) return;

  const codeEl = document.getElementById('codeInfoModal');
  const codeShown = codeEl?.classList.contains('show');
  const codeInst  = codeEl ? bootstrap.Modal.getOrCreateInstance(codeEl) : null;

  function actuallyShow(){
    const el = document.querySelector(sel);
    if (!el) { alert('No hay ' + ((k==='xml')?'XML':'RIPS') + ' disponible para esta factura.'); return; }
    const modal = new bootstrap.Modal(el);

    if (k === 'rips' || k === 'rips-user'){
      el.addEventListener('hidden.bs.modal', function cleanup(){
        const pre = el.querySelector('pre');
        clearHighlightInPre(pre);
        if (codeShown && codeInst) codeInst.show();
        el.removeEventListener('hidden.bs.modal', cleanup);
      });

      el.addEventListener('shown.bs.modal', function onceShown(){
        el.removeEventListener('shown.bs.modal', onceShown);
        const pre = el.querySelector('pre');
        const tokens = [];
        if (opts.path) tokens.push(opts.path);
        if (opts.userIdx != null && opts.userIdx !== '' && !Number.isNaN(+opts.userIdx)){
          tokens.push(`usuarios[${(+opts.userIdx)-1}]`);
          tokens.push(`Paciente ${(+opts.userIdx)}:`);
        }
        highlightTextInPre(pre, tokens);

        if (opts.userIdx){
          const uiBtn = Array.from(el.querySelectorAll('.rips-ui .accordion.rips-ac .accordion-button'))
            .find(b => (b.textContent || '').includes(`Paciente ${(+opts.userIdx)}`));
          if (uiBtn){
            const tgt = uiBtn.getAttribute('data-bs-target');
            const col = tgt ? el.querySelector(tgt) : null;
            if (col) bootstrap.Collapse.getOrCreateInstance(col).show();
            uiBtn.scrollIntoView({behavior:'smooth', block:'center'});
          }
        }
      });
    }else{
      el.addEventListener('hidden.bs.modal', function reopen(){
        if (codeShown && codeInst) codeInst.show();
        el.removeEventListener('hidden.bs.modal', reopen);
      });
    }

    modal.show();
  }

  if (codeShown && codeInst){
    const onceHidden = function(){
      codeEl.removeEventListener('hidden.bs.modal', onceHidden);
      actuallyShow();
    };
    codeEl.addEventListener('hidden.bs.modal', onceHidden);
    codeInst.hide();
  } else {
    actuallyShow();
  }
}
// ==== end helpers ====
})();
/* ========= /Modal "Codigo CUV" ========= */
