import { describe, it, expect } from 'vitest';
import { resolveBaseUrl, DEFAULT_BASE_URL } from '../../src/utils/baseUrl';

describe('resolveBaseUrl', () => {
  it('uses the official instance when nothing is set', () => {
    expect(resolveBaseUrl(undefined)).toBe(DEFAULT_BASE_URL);
    expect(resolveBaseUrl('')).toBe(DEFAULT_BASE_URL);
    expect(DEFAULT_BASE_URL).toBe('https://lynxprompt.com');
  });

  it('maps both official addresses to the same server', () => {
    for (const saved of [
      'https://lynxprompt.geiser.cloud',
      'https://lynxprompt.geiser.cloud///',
      'https://LynxPrompt.geiser.cloud/',
      'https://lynxprompt.com',
      'https://lynxprompt.com/',
    ]) {
      expect(resolveBaseUrl(saved)).toBe('https://lynxprompt.com');
    }
  });

  it('leaves any other custom URL alone', () => {
    expect(resolveBaseUrl('https://lp.example.com/')).toBe('https://lp.example.com');
    expect(resolveBaseUrl('https://www.lynxprompt.com')).toBe('https://www.lynxprompt.com');
    expect(resolveBaseUrl('https://lynxprompt.com/sub')).toBe('https://lynxprompt.com/sub');
  });

  it.each([
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://[::1]:3000',
    'http://10.1.2.3',
    'http://172.31.0.5:3000',
    'http://192.168.1.20:3000',
    'http://100.101.102.103',
    'http://[fd7a:115c:a1e0::1]',
    'http://nas:3000',
    'http://nas.local',
    'http://box.tail1234.ts.net',
  ])('accepts plain http on a private host: %s', (url) => {
    expect(resolveBaseUrl(url)).toBe(url);
  });

  it.each([
    'http://lynxprompt.com',
    'http://lp.example.com',
    'http://172.32.0.1',
    'http://100.128.0.1',
    'http://8.8.8.8',
    'http://10.0.0.1.example.com',
    'http://localhost.example.com',
    'http://[2001:db8::1]',
    'ftp://192.168.1.20',
    'localhost:3000',
  ])('asks for https on any other URL: %s', (url) => {
    expect(() => resolveBaseUrl(url)).toThrow(/https:\/\//);
  });

  it('reports a value that is not a URL', () => {
    expect(() => resolveBaseUrl('lp.example.com')).toThrow('not a valid URL');
  });
});
