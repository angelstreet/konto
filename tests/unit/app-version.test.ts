import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let app: typeof import('../../frontend/src/lib/appVersion');
const reload = vi.fn();
const serve = (body: unknown, ok = true) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok, status: ok ? 200 : 500, json: async () => body })));
const settle = () => new Promise(resolve => setTimeout(resolve));

beforeEach(async () => {
  vi.resetModules();
  reload.mockClear();
  vi.stubGlobal('window', { location: { reload } });
  app = await import('../../frontend/src/lib/appVersion');
});
afterEach(() => vi.unstubAllGlobals());

it('offers an update only when the server has another build', async () => {
  serve({ id: app.APP_VERSION.id });
  await app.checkForUpdate();
  expect(app.getUpdateStatus()).toBe('current');
  serve({ id: 'newer' });
  await app.checkForUpdate();
  expect(app.getUpdateStatus()).toBe('available');
});

it('reports a failed check, but keeps an update already found', async () => {
  serve({}, false);
  await app.checkForUpdate();
  expect(app.getUpdateStatus()).toBe('failed');
  serve({ id: 'newer' });
  await app.checkForUpdate();
  serve({}, false);
  await app.checkForUpdate();
  expect(app.getUpdateStatus()).toBe('available');
});

function installingWorker() {
  const worker = Object.assign(new EventTarget(), { state: 'installing' });
  const registration = { update: async () => {}, installing: worker, waiting: null };
  vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => registration } });
  return (state: string) => { worker.state = state; worker.dispatchEvent(new Event('statechange')); };
}

it('reloads only once the new service worker is active', async () => {
  const become = installingWorker();
  const done = app.applyUpdate();
  await settle();
  become('installed');
  await settle();
  expect(reload).not.toHaveBeenCalled();
  become('activated');
  await done;
  expect(reload).toHaveBeenCalledOnce();
});

it('does not reload when the install fails', async () => {
  const become = installingWorker();
  const done = app.applyUpdate();
  await settle();
  become('redundant');
  await done;
  expect(reload).not.toHaveBeenCalled();
  expect(app.getUpdateStatus()).toBe('failed');
});

it('reloads directly without a service worker', async () => {
  vi.stubGlobal('navigator', {});
  await app.applyUpdate();
  expect(reload).toHaveBeenCalledOnce();
});
