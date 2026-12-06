// Aplica o tema salvo antes da página aparecer (evita piscar claro antes do escuro).
try {
  const t = localStorage.getItem('radar-tema');
  if (t === 'claro' || t === 'escuro') document.documentElement.dataset.theme = t === 'claro' ? 'light' : 'dark';
} catch { /* navegador sem localStorage: fica no automático */ }
