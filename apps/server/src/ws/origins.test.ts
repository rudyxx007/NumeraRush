import { describe, expect, it } from 'vitest';
import { parseAllowedOrigins } from './origins';

describe('parseAllowedOrigins', () => {
  it('strips a trailing slash so a browser origin matches', () => {
    expect(parseAllowedOrigins('https://numera-rush.vercel.app/')).toEqual([
      'https://numera-rush.vercel.app',
    ]);
  });

  it('splits and trims a list', () => {
    expect(parseAllowedOrigins('http://localhost:5173, https://numera-rush.vercel.app/ ')).toEqual([
      'http://localhost:5173',
      'https://numera-rush.vercel.app',
    ]);
  });

  it('keeps a wildcard entry', () => {
    expect(parseAllowedOrigins('*')).toEqual(['*']);
  });

  it('drops empty entries', () => {
    expect(parseAllowedOrigins(' , https://a.example ,')).toEqual(['https://a.example']);
  });
});
