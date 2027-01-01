import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { command } from '../src/lib/http';

const schema = z.object({ ok: z.literal(true) });

const post = (headers: Record<string, string>, consultantCode?: string) =>
  command(
    new Request('http://127.0.0.1:3100/api', {
      method: 'POST',
      headers,
      body: '{"ok":true}',
    }),
    consultantCode === undefined ? {} : { consultantCode },
    schema,
    async () => ({}),
  ).then((response) => response.status);

describe('route guard', () => {
  const host = '127.0.0.1:3100';

  it('answers this device only', async () => {
    expect(await post({ host })).toBe(200);
    expect(await post({ host: 'attacker.example:3100' })).toBe(403);
    expect(await post({ host, origin: 'http://attacker.example' })).toBe(403);
  });

  it('needs the consultant code, and refuses when none is set', async () => {
    expect(await post({ host }, '')).toBe(503);
    expect(await post({ host }, 'secret')).toBe(401);
    expect(await post({ host, 'x-consultant-code': 'secret' }, 'secret')).toBe(
      200,
    );
  });
});
