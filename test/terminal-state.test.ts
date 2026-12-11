import { describe, expect, it } from 'vitest'
import { chooseTerminal } from '../client/terminal-state.js'

interface Item {
  id: string
  agentAt: number
  holder: 'agent' | 'human'
  suspended: boolean
}

interface SelectorState {
  primed: boolean
  seen: Map<string, { agentAt: number; suspended: boolean }>
  selected: string | null
}

function item(id: string, over: Partial<Item> = {}): Item {
  return { id, agentAt: 0, holder: 'agent', suspended: false, ...over }
}

function state(over: Partial<SelectorState> = {}): SelectorState {
  return { primed: true, seen: new Map(), selected: null, ...over }
}

const NOW = 100_000

describe('chooseTerminal', () => {
  it('prefers an already-suspended prompt on the first snapshot', () => {
    const result = chooseTerminal(
      state({ primed: false }),
      [item('1', { agentAt: 10 }), item('2', { suspended: true })],
      NOW,
    )
    expect(result.selected).toBe('2')
    expect(result.reason).toBe('suspended')
  })

  it('selects a second terminal that becomes suspended in the background', () => {
    const initial = state({
      primed: true,
      selected: '1',
      seen: new Map([['1', { agentAt: 0, suspended: false }]]),
    })
    const result = chooseTerminal(
      initial,
      [item('1'), item('2', { suspended: true })],
      NOW,
    )
    expect(result.selected).toBe('2')
    expect(result.reason).toBe('suspended')
  })

  it('selects a brand-new terminal even before the agent writes to it', () => {
    const initial = state({
      primed: true,
      selected: '1',
      seen: new Map([['1', { agentAt: 0, suspended: false }]]),
    })
    const result = chooseTerminal(initial, [item('1'), item('2', { agentAt: 0 })], NOW)
    expect(result.selected).toBe('2')
    expect(result.reason).toBe('fresh')
  })

  it('does not let ordinary activity steal while the person holds the active terminal', () => {
    const initial = state({
      primed: true,
      selected: '1',
      seen: new Map([
        ['1', { agentAt: 0, suspended: false }],
        ['2', { agentAt: 0, suspended: false }],
      ]),
    })
    const result = chooseTerminal(
      initial,
      [item('1', { holder: 'human' }), item('2', { agentAt: 120 })],
      NOW,
    )
    expect(result.selected).toBe('1')
    expect(result.reason).toBeNull()
  })

  it('acknowledges the pending activity once the person hands the lease back', () => {
    const seen = new Map<string, { agentAt: number; suspended: boolean }>([
      ['1', { agentAt: 0, suspended: false }],
      ['2', { agentAt: 0, suspended: false }],
    ])
    const first = chooseTerminal(
      state({ primed: true, selected: '1', seen }),
      [item('1', { holder: 'human' }), item('2', { agentAt: 120 })],
      NOW,
    )
    expect(first.selected).toBe('1')
    // The agent's newer write was left unacknowledged while the human held on.
    const second = chooseTerminal(
      first.state,
      [item('1', { holder: 'agent' }), item('2', { agentAt: 120 })],
      NOW,
    )
    expect(second.selected).toBe('2')
    expect(second.reason).toBe('activity')
  })

  it('falls back to the most recent write when the first snapshot has no prompt', () => {
    const result = chooseTerminal(
      state({ primed: false }),
      [item('1', { agentAt: NOW - 1000 }), item('2', { agentAt: NOW - 50 })],
      NOW,
    )
    expect(result.selected).toBe('2')
    expect(result.reason).toBe('baseline')
  })

  it('forgets terminals that disappear from the snapshot', () => {
    const initial = state({
      primed: true,
      selected: '1',
      seen: new Map([
        ['1', { agentAt: 0, suspended: false }],
        ['2', { agentAt: 0, suspended: false }],
      ]),
    })
    const result = chooseTerminal(initial, [item('1')], NOW)
    expect(result.state.seen.has('2')).toBe(false)
    expect(result.state.seen.has('1')).toBe(true)
  })
})
