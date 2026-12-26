import '@testing-library/jest-dom/vitest';

// The test environment has no cross-tab Web Locks implementation.
if (!navigator.locks) {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: (_name: string, callback: () => unknown) => Promise.resolve(callback()),
  } });
}
