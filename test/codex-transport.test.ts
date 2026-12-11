import { describe, expect, it, vi } from 'vitest'
import { createMcpTransport } from '../src/adapters/codex/transport.js'

describe('Codex MCP transport', () => {
  it('passes through the state used by shared terminal selection', async () => {
    const call = vi.fn(async (name: string) => {
      if (name !== 'terminal_ui_list') throw new Error(`unexpected call: ${name}`)
      return {
        sessions: [
          {
            id: 2,
            name: null,
            agentAt: 120,
            revision: 8,
            holder: 'human',
            suspended: true,
            access: 'observe',
          },
        ],
      }
    })
    const { api } = createMcpTransport(call)

    await expect(api.state()).resolves.toEqual({
      sessions: [
        {
          id: '2',
          name: '终端 2',
          agentAt: 120,
          holder: 'human',
          suspended: true,
          access: 'observe',
        },
      ],
    })
  })
})
