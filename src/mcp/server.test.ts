import { describe, expect, it } from 'vitest';
import { handleMcpRequest, TOOLS } from './server';

describe('SKYLINE 9 JetBrains Junie MCP Server', () => {
  it('initializes and exposes all 4 booth-engineering tools', () => {
    const init = handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize' }) as { result: { serverInfo: { name: string } } };
    expect(init.result.serverInfo.name).toBe('skyline9-mcp');
    const list = handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) as { result: { tools: typeof TOOLS } };
    expect(list.result.tools.map((t) => t.name)).toEqual([
      'skyline9_simulate_seed',
      'skyline9_verify_qr',
      'skyline9_cup_bracket',
      'skyline9_booth_readiness',
    ]);
  });

  it('deterministically simulates seeds, verifies QR codes, and builds 4-fan cups', () => {
    const sim1 = handleMcpRequest({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'skyline9_simulate_seed', arguments: { seed: 'C9-GDC27' } } }) as { result: { content: { text: string }[]; isError: boolean } };
    const sim2 = handleMcpRequest({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'skyline9_simulate_seed', arguments: { seed: 'C9-GDC27' } } }) as { result: { content: { text: string }[]; isError: boolean } };
    expect(sim1.result.isError).toBe(false);
    expect(sim1.result.content[0].text).toBe(sim2.result.content[0].text);
    const data = JSON.parse(sim1.result.content[0].text);
    expect(data.score).toBeGreaterThan(0);

    const qr = handleMcpRequest({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'skyline9_verify_qr', arguments: { seed: 'C9-GDC27', event: 'GDC 2027' } } }) as { result: { content: { text: string }[]; isError: boolean } };
    expect(JSON.parse(qr.result.content[0].text).valid).toBe(true);

    const cup = handleMcpRequest({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'skyline9_cup_bracket', arguments: { seed: 'C9-GDC27', tags: ['ACE', 'FOX', 'KAI', 'ZOE'] } } }) as { result: { content: { text: string }[]; isError: boolean } };
    expect(JSON.parse(cup.result.content[0].text).championTag).toBe('ACE');

    const ready = handleMcpRequest({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'skyline9_booth_readiness', arguments: { seed: 'C9-GDC27', event: 'GDC 2027' } } }) as { result: { content: { text: string }[]; isError: boolean } };
    expect(ready.result.isError).toBe(false);
    const readyData = JSON.parse(ready.result.content[0].text);
    expect(readyData.ready).toBe(true);
    expect(readyData.determinismVerified).toBe(true);
    expect(readyData.qrValid).toBe(true);
  });
});
