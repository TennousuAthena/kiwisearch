// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TestRow, type TestReply } from '../entrypoints/options/TestRow';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function render(watch: string, run: () => Promise<TestReply | undefined>) {
  act(() => root.render(<TestRow watch={watch} run={run} />));
}

function start() {
  act(() => container.querySelector('button')!.click());
}

function status() {
  return container.querySelector('[role="status"]')!;
}

it('does not display a slow successful test under an edited endpoint', async () => {
  const slow = Promise.withResolvers<TestReply>();
  render('https://slow.example/v1', () => slow.promise);
  start();
  expect(container.querySelector('button')!.disabled).toBe(true);

  const unavailable = vi.fn(async () => ({ ok: false, error: 'HTTP 503' }));
  render('https://unavailable.example/v1', unavailable);
  expect(container.querySelector('button')!.disabled).toBe(false);
  await act(async () => slow.resolve({ ok: true, ms: 3500 }));
  expect(status().textContent).toBe('');
  expect(unavailable).not.toHaveBeenCalled();

  await act(async () => container.querySelector('button')!.click());
  expect(status().textContent).toContain('HTTP 503');
});

it('does not let a rejected request replace a newer result after reverting an edit', async () => {
  const slow = Promise.withResolvers<TestReply>();
  render('https://model.example/v1', () => slow.promise);
  start();

  render('https://other.example/v1', () => slow.promise);
  render('https://model.example/v1', async () => ({ ok: true, ms: 10 }));
  await act(async () => container.querySelector('button')!.click());
  expect(status().classList.contains('ok')).toBe(true);

  await act(async () => slow.reject(new Error('stale error')));
  expect(status().classList.contains('ok')).toBe(true);
});
