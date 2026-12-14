import { pathToFileURL } from 'node:url';

export async function checkHealth(request = fetch) {
  try {
    const response = await request('https://app.micm-mm.com/api/healthz', {
      signal: AbortSignal.timeout(10000),
      redirect: 'error',
      cache: 'no-store',
    });
    if (response.status !== 200) return false;
    const body = await response.json();
    return body?.status === 'ok' && body?.database?.status === 'ok';
  } catch {
    return false;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ok = await checkHealth();
  process.stdout.write(ok ? 'MICM healthy\n' : 'MICM unavailable\n');
  process.exitCode = ok ? 0 : 1;
}
