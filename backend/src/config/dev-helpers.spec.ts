import { devHelpersEnabled } from './env';

describe('devHelpersEnabled', () => {
  const original = process.env.NODE_ENV;
  afterEach(() => {
    process.env.NODE_ENV = original;
  });

  it.each([
    ['development', true],
    ['test', true],
    ['staging', false],
    ['production', false],
  ])('NODE_ENV=%s → %s', (env, expected) => {
    process.env.NODE_ENV = env;
    expect(devHelpersEnabled()).toBe(expected);
  });
});
