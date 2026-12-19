/**
 * Tests for the rules every Ollama request shares.
 *
 * A credential and a server address travel together, so the redaction tests are
 * the ones that matter most here: a token reaching a log line is a leak a user
 * cannot see.
 */
import { describe, expect, it } from 'vitest';
import {
  authHeaders,
  httpError,
  isPrivateNetworkAddress,
  isReasoningModel,
  redactEndpoint,
  redactSecrets,
  tokenMayTravelTo,
} from '../src/llm/endpoint.js';

describe('redactEndpoint', () => {
  it('keeps host and port', () => {
    expect(redactEndpoint('http://192.168.1.9:11434')).toBe(
      '192.168.1.9:11434',
    );
    expect(redactEndpoint('https://u:p@ai.example.com:8443/v1/x?y=1')).toBe(
      'ai.example.com:8443',
    );
  });

  it('works on a bare host:port with no scheme', () => {
    expect(redactEndpoint('u:p@box.local:11434')).toBe('box.local:11434');
  });
});

describe('redactSecrets', () => {
  it('hides a token a proxy echoed inside an error body', () => {
    expect(redactSecrets('{"error":"bad Authorization: Bearer abc123"}')).toBe(
      '{"error":"bad Authorization: Bearer [redacted]"}',
    );
    expect(redactSecrets('authorization = hunter2, other=kept')).toBe(
      'authorization = [redacted], other=kept',
    );
  });

  it('leaves an ordinary message alone', () => {
    expect(redactSecrets('model requires a gpu')).toBe('model requires a gpu');
  });
});

describe('authHeaders', () => {
  it('sends nothing when there is no credential', () => {
    expect(authHeaders()).toEqual({});
    expect(authHeaders('   ')).toEqual({});
  });

  it('adds the scheme a typed token is missing', () => {
    expect(authHeaders('abc123')).toEqual({ authorization: 'Bearer abc123' });
  });

  it('sends a value that already names a scheme untouched', () => {
    expect(authHeaders('Basic abc123')).toEqual({
      authorization: 'Basic abc123',
    });
  });
});

describe('httpError', () => {
  it('names the status and redacts a token in the body', async () => {
    const res = new Response('failed: authorization: Bearer sk-secret', {
      status: 401,
    });
    const err = await httpError(res);
    expect(err.message).toContain('Ollama 401');
    expect(err.message).toContain('[redacted]');
    expect(err.message).not.toContain('sk-secret');
  });

  it('survives a body it cannot read', async () => {
    const res = new Response(null, { status: 500 });
    expect((await httpError(res)).message).toContain('Ollama 500');
  });
});

describe('isPrivateNetworkAddress', () => {
  it('accepts the addresses that stay on this machine or this network', () => {
    for (const host of [
      'localhost',
      'box.local',
      '127.0.0.1',
      '::1',
      '10.1.2.3',
      '192.168.0.9',
    ]) {
      expect(isPrivateNetworkAddress(host)).toBe(true);
    }
  });

  it('rejects a public address', () => {
    expect(isPrivateNetworkAddress('ai.example.com')).toBe(false);
    expect(isPrivateNetworkAddress('8.8.8.8')).toBe(false);
  });
});

describe('tokenMayTravelTo', () => {
  it('allows anything when no credential is being sent', () => {
    expect(tokenMayTravelTo('http://ai.example.com')).toBe(true);
  });

  it('allows a credential over https, or to a local address', () => {
    expect(tokenMayTravelTo('https://ai.example.com', 'abc123')).toBe(true);
    expect(tokenMayTravelTo('http://127.0.0.1:11434', 'abc123')).toBe(true);
  });

  it('refuses a credential over plain http to a public host', () => {
    expect(tokenMayTravelTo('http://ai.example.com', 'abc123')).toBe(false);
  });

  it('judges an unparsable address by the address itself', () => {
    expect(tokenMayTravelTo('127.0.0.1:11434', 'abc123')).toBe(true);
    expect(tokenMayTravelTo('ai.example.com', 'abc123')).toBe(false);
  });
});

describe('isReasoningModel', () => {
  it('names the tags known to think, and the suffix that pins it', () => {
    for (const tag of [
      'qwen3-vl:8b',
      'qwen3-vl:4b',
      'qwen3-vl:2b',
      'qwen3-vl:32b',
      'qwen3-vl:30b',
    ]) {
      expect(isReasoningModel(tag), tag).toBe(true);
    }
    expect(isReasoningModel('qwen3-vl:4b-thinking')).toBe(true);
  });

  it('does not treat an explicit instruct tag as a thinker', () => {
    expect(isReasoningModel('qwen3-vl:2b-instruct')).toBe(false);
    expect(isReasoningModel('gemma3:4b')).toBe(false);
  });
});
