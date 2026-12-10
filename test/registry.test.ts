import { describe, expect, it } from 'vitest'
import { TerminalRegistry } from '../src/session/registry.js'

describe('terminal registry', () => {
  it('reclaims an exited session before enforcing the session limit', async () => {
    const registry = new TerminalRegistry({ maxSessions: 1 })
    try {
      const first = await registry.open({ shell: '/bin/bash' })
      await first.write('exit')
      const exited = await first.wait({ timeoutMs: 8000 })
      expect(exited.outcome).toBe('exited')

      const second = await registry.open({ shell: '/bin/bash' })
      expect(second.id).not.toBe(first.id)
      expect(registry.list()).toHaveLength(1)
      expect(registry.get(first.id)).toBeUndefined()
    } finally {
      await registry.closeAll()
    }
  })

  it('still refuses a new session when every slot is alive', async () => {
    const registry = new TerminalRegistry({ maxSessions: 1 })
    try {
      await registry.open({ shell: '/bin/bash' })
      await expect(registry.open({ shell: '/bin/bash' })).rejects.toThrow(/session limit/)
    } finally {
      await registry.closeAll()
    }
  })
})
