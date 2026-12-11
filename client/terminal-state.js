/**
 * Multi-terminal selection rules for the right-sidebar panel.
 *
 * This module is deliberately DOM-free and side-effect free so the selection
 * policy can be unit-tested directly. `TerminalPanel` owns the refs and the
 * clock and hands this function the previous selector state plus the latest
 * bridge snapshot; it returns the new state, the terminal to show, and why.
 */

/** Agent writes newer than this still count as "current" on the first poll. */
const RECENT_MS = 5000

/**
 * @typedef {object} SelectorState
 * @property {boolean} primed - whether the first snapshot has been seen.
 * @property {Map<string, {agentAt: number, suspended: boolean}>} seen -
 *   per-terminal baselines recorded so far.
 * @property {string | null} selected - the terminal selected last poll.
 */

/**
 * Decide which terminal the panel should show next.
 *
 * Priority order:
 *   1. A suspended lease (a credential prompt) always wins; on the first
 *      snapshot any suspended terminal is chosen, afterwards only one that just
 *      became suspended.
 *   2. A terminal that appeared after the baseline is selectable even before
 *      the agent has written to it (agentAt can still be 0).
 *   3. Ordinary agent activity switches to the terminal the agent wrote to,
 *      but never steals the terminal the person is currently typing into.
 *   4. The first snapshot falls back to the most recent agent write, then the
 *      last terminal, so the panel still has something to show.
 *
 * @param {SelectorState} state - the previous selector state.
 * @param {Array<{id: string, agentAt: number, holder: string, suspended: boolean}>} items -
 *   the latest bridge snapshot, in registry order.
 * @param {number} now - the current time in epoch milliseconds.
 * @returns {{ state: SelectorState, selected: string | null, reason: string | null }}
 */
export function chooseTerminal(state, items, now) {
  const seen = new Map(state.seen)
  const { primed, selected } = state
  let nextSelected = selected
  let reason = null

  // 1. Suspended leases always win.
  let suspendedPick = null
  for (const item of items) {
    if (item.suspended !== true) continue
    const previous = seen.get(item.id)
    const wasSuspended = previous !== undefined && previous.suspended === true
    if (!primed || !wasSuspended) {
      suspendedPick = item
      break
    }
  }

  if (suspendedPick !== null) {
    nextSelected = suspendedPick.id
    reason = 'suspended'
  } else if (primed) {
    // 2. A brand-new terminal, newest first; agentAt may still be 0.
    let freshPick = null
    for (let i = items.length - 1; i >= 0; i -= 1) {
      if (!seen.has(items[i].id)) {
        freshPick = items[i]
        break
      }
    }
    if (freshPick !== null) {
      nextSelected = freshPick.id
      reason = 'fresh'
    } else {
      // 3. Ordinary agent activity, holding the person's lease in place.
      const active = items.find((item) => item.id === selected)
      if (active === undefined || active.holder !== 'human') {
        let pick = null
        for (const item of items) {
          const previous = seen.get(item.id)
          const advanced = previous === undefined ? item.agentAt > 0 : item.agentAt > previous.agentAt
          if (advanced && (pick === null || item.agentAt > pick.agentAt)) pick = item
        }
        if (pick !== null && pick.id !== selected) {
          nextSelected = pick.id
          reason = 'activity'
        }
      }
    }
  } else {
    // First snapshot with no prompt: recent agent write, else the last terminal.
    const recent = items
      .filter((item) => item.agentAt > 0 && now - item.agentAt < RECENT_MS)
      .reduce((best, item) => (best === null || item.agentAt > best.agentAt ? item : best), null)
    const fallback = recent !== null ? recent : items[items.length - 1]
    if (fallback !== undefined) {
      nextSelected = fallback.id
      reason = 'baseline'
    }
  }

  // 4. If the chosen terminal disappeared, fall back to the last one left.
  if (nextSelected !== null && !items.some((item) => item.id === nextSelected)) {
    const last = items[items.length - 1]
    nextSelected = last === undefined ? null : last.id
    reason = 'fallback'
  }

  // 5. Record baselines. While the person holds the active lease and neither a
  //    prompt nor a new terminal stole the view, leave the agent's newer writes
  //    unacknowledged so the switch still fires once the lease returns.
  const active = items.find((item) => item.id === selected)
  const humanHoldsActive = primed && active !== undefined && active.holder === 'human'
  const stole = reason === 'suspended' || reason === 'fresh'
  const acknowledge = !(humanHoldsActive && !stole)
  for (const item of items) {
    const previous = seen.get(item.id)
    const agentAt = acknowledge || previous === undefined ? item.agentAt : previous.agentAt
    seen.set(item.id, { agentAt, suspended: item.suspended === true })
  }
  const alive = new Set(items.map((item) => item.id))
  for (const id of [...seen.keys()]) {
    if (!alive.has(id)) seen.delete(id)
  }

  return {
    state: { primed: true, seen, selected: nextSelected },
    selected: nextSelected,
    reason,
  }
}
