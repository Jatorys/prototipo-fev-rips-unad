// La pantalla sigue disponible mientras el servidor lee y concilia las facturas.
document.addEventListener('DOMContentLoaded', function () {
  const form = document.getElementById('frmValidador');
  const button = document.getElementById('btnProcesar');
  const panel = document.getElementById('informe-load-status');
  const phase = document.getElementById('informe-load-phase');
  const bar = document.getElementById('informe-load-bar');
  if (!form || !button || !panel || !window.fetch) return;
  let busy = false;

  function setBusy(value) {
    busy = value;
    button.disabled = value;
    button.classList.toggle('disabled', value);
    button.querySelector('.label')?.classList.toggle('d-none', value);
    button.querySelector('.spinner-border')?.classList.toggle('d-none', !value);
  }
  async function readJSON(url) {
    const response = await fetch(url, {cache: 'no-store', credentials: 'same-origin', headers: {Accept: 'application/json'}});
    if (response.redirected || response.status === 381 || response.status === 401) {
      throw new Error('Tu sesión terminó. Vuelve a iniciar sesión y procesa la consulta.');
    }
    if (!response.ok) throw new Error('No se pudo procesar la consulta. Revisa la ruta y la conexión con la carpeta.');
    return response.json();
  }
  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    if (busy) return;
    const target = new URL(form.action, window.location.href);
    target.search = new URLSearchParams(new FormData(form)).toString();
    target.searchParams.set('run', '1');
    if (!target.searchParams.get('months')?.trim()) {
      phase.textContent = 'Escribe al menos un mes para procesar.';
      panel.hidden = false;
      return;
    }
    setBusy(true);
    panel.hidden = false;
    panel.classList.remove('alert-danger');
    panel.classList.add('alert-info');
    phase.textContent = 'Iniciando lectura de archivos…';
    bar.style.width = '0%';
    bar.setAttribute('aria-valuenow', '0');
    try {
      const launch = new URL(target);
      launch.searchParams.set('async', '1');
      const job = await readJSON(launch);
      if (!job.key) throw new Error('No se recibió el identificador del informe. Intenta nuevamente.');
      if (job.status !== 'ready') {
        const progress = new URL(form.dataset.progressUrl, window.location.href);
        progress.searchParams.set('key', job.key);
        const deadline = Date.now() + 60 * 60 * 1000;
        while (true) {
          const state = await readJSON(progress);
          if (state.error) throw new Error(state.phase || 'No se pudo completar el informe.');
          const percent = Math.max(0, Math.min(100, Number(state.pct) || 0));
          phase.textContent = state.phase || 'Procesando archivos…';
          bar.style.width = percent + '%';
          bar.setAttribute('aria-valuenow', String(percent));
          if (state.done) break;
          if (Date.now() > deadline) throw new Error('La consulta tarda más de lo esperado. Revisa la conexión con la carpeta antes de reintentar.');
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
      }
      phase.textContent = 'Informe listo. Abriendo resultados…';
      // El resultado ya se guardó en memoria para esta sesión; no volver a calcularlo.
      target.searchParams.delete('refresh');
      window.location.assign(target.toString());
    } catch (error) {
      phase.textContent = error.message || 'Se interrumpió la conexión. Intenta nuevamente.';
      panel.classList.remove('alert-info');
      panel.classList.add('alert-danger');
      setBusy(false);
    }
  });
});
