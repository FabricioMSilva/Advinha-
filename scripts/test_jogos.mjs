import handler from '../netlify/functions/jogos.mjs';

(async () => {
  try {
    const res = await handler();
    if (res && typeof res.json === 'function') {
      const data = await res.json();
      console.log(JSON.stringify(data, null, 2));
    } else {
      console.log(res);
    }
  } catch (e) {
    console.error('Erro ao executar handler:', e);
    process.exit(1);
  }
})();
