import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildShellLaunch } from '../src/session/shell.js'
import { TerminalSession } from '../src/session/session.js'

const sessions: TerminalSession[] = []
const tempHomes: string[] = []
const zsh = ['/usr/bin/zsh', '/bin/zsh', '/usr/local/bin/zsh'].find((path) => existsSync(path))

async function open(shell: string): Promise<TerminalSession> {
  const session = await TerminalSession.open({ id: `s-shell-${sessions.length}`, cols: 80, rows: 24, shell })
  sessions.push(session)
  return session
}

/**
 * Open a zsh session with a writable HOME. The user's real rc is still loaded
 * through the wrapper's ZDOTDIR, but its history file and oh-my-zsh cache move
 * into the temporary HOME so the test does not write to the user's profile.
 */
async function openZsh(): Promise<{ session: TerminalSession; home: string }> {
  const home = mkdtempSync(join(tmpdir(), 'ait-home-'))
  tempHomes.push(home)
  const session = await TerminalSession.open({
    id: `s-shell-${sessions.length}`,
    cols: 80,
    rows: 24,
    shell: zsh as string,
    env: { HOME: home },
  })
  sessions.push(session)
  return { session, home }
}

function markerKinds(session: TerminalSession): { stop: () => void; kinds: string[] } {
  const kinds: string[] = []
  const stop = session.onOutput((data) => {
    for (const match of data.matchAll(/\x1b\]9999;([A-Z])(?:;(\d+))?\x07/g)) {
      kinds.push(match[1] ?? '?')
    }
  })
  return { stop, kinds }
}

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((session) => session.close()))
  for (const home of tempHomes.splice(0)) rmSync(home, { recursive: true, force: true })
})

describe('shell integration', () => {
  it('keeps zsh history suggestions enabled and installs the ready marker in PS1', () => {
    const launch = buildShellLaunch('/bin/zsh')
    try {
      const dir = launch.env?.['ZDOTDIR']
      expect(dir).toBeTypeOf('string')
      const rc = readFileSync(join(dir as string, '.zshrc'), 'utf8')
      expect(rc).not.toContain('_zsh_autosuggest_disable')
      expect(rc).not.toContain('zle -N zle-line-init')
      expect(rc).toContain('9999;B')
      expect(rc).toContain('PS1=')
      expect(rc).toContain('ZSH_AUTOSUGGEST_HISTORY_IGNORE')
      expect(rc).toContain('?(#c60,)')
    } finally {
      launch.cleanup()
    }
  })

  it('installs prompt markers in bash without losing the user rc', async () => {
    const session = await open('/bin/bash')
    const markers = markerKinds(session)
    await session.write('echo "marker-check:$((6*7))"')
    const result = await session.wait({ timeoutMs: 8000 })
    expect(result.outcome).toBe('settled')
    expect(result.view.text).toContain('marker-check:42')
    expect(markers.kinds).toContain('A')
    expect(markers.kinds).toContain('B')
    expect(markers.kinds).toContain('D')
    markers.stop()
  })

  it.skipIf(zsh === undefined)('installs prompt markers in zsh and restores ZDOTDIR', async () => {
    const { session } = await openZsh()
    const markers = markerKinds(session)
    await session.write('echo "zdotdir=$ZDOTDIR"')
    const result = await session.wait({ timeoutMs: 8000 })
    expect(result.outcome).toBe('settled')
    expect(result.view.text).toContain(`zdotdir=${process.env['HOME']}`)
    expect(markers.kinds).toContain('A')
    expect(markers.kinds).toContain('B')
    expect(markers.kinds).toContain('D')
    markers.stop()
  })

  it.skipIf(zsh === undefined)('reports idle promptly on a zsh prompt', async () => {
    const started = Date.now()
    const session = await open(zsh as string)
    const settled = await session.wait({ settleOn: ['idle'], timeoutMs: 5000 })
    expect(settled.phase).toBe('idle')
    expect(Date.now() - started).toBeLessThan(5000)
    await session.write('true')
    const result = await session.wait({ timeoutMs: 5000 })
    expect(result.phase).toBe('idle')
  })
})
