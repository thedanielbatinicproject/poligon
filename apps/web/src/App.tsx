import { useEffect, useState } from 'react';
import type { HealthResponse } from '@poligon/shared';

/** Temporary v3 placeholder; replaced by the real application shell in phase 4. */
export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/health')
      .then((res) =>
        res.ok ? (res.json() as Promise<HealthResponse>) : Promise.reject(res.status),
      )
      .then(setHealth)
      .catch(() => setError('Server nije dostupan'));
  }, []);

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: '3rem', textAlign: 'center' }}>
      <h1>Poligon v3</h1>
      <p>{health ? `Server ${health.version} radi` : (error ?? 'Provjera servera…')}</p>
    </main>
  );
}
