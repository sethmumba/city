// Keeps the sim clock running while the tab is hidden.
// A Worker timer is used because setInterval is throttled in hidden tabs.
const WORKER_CODE =
  'let id=null;onmessage=e=>{if(e.data==="start"){id=setInterval(()=>postMessage(1),250)}else{clearInterval(id)}}';

export function setupBackground({ step, onVisible }) {
  let worker = null;
  let lastT = 0;

  function tick() {
    const now = performance.now();
    let remaining = Math.max(0, (now - lastT) / 1000);
    lastT = now;
    let n = 0;
    while (remaining > 0 && n < 600) {
      const d = Math.min(remaining, 0.1);
      step(d);
      remaining -= d;
      n++;
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (worker) return;
      lastT = performance.now();
      worker = new Worker(URL.createObjectURL(new Blob([WORKER_CODE])));
      worker.onmessage = tick;
      worker.postMessage('start');
    } else {
      if (worker) {
        worker.terminate();
        worker = null;
      }
      if (onVisible) onVisible();
    }
  });
}