import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

interface SlotRegistration {
  name: string
  key?: string
  id?: string
  locale?: string
  inject?: (sessionId: string) => Record<string, unknown>
  component?: unknown
}

interface CloseHandler {
  kind: string
  run(sessionId: string, tab: { id: string; navigation?: { params?: Record<string, unknown> } }): void
}

interface Harness {
  inject: string[]
  slots: SlotRegistration[]
  tabs: Record<string, unknown>[]
  opened: { kind: string; options?: Record<string, unknown> }[]
  toggled: number[]
  focused: string[]
  closed: string[]
  closeHandlers: CloseHandler[]
  fetch: ReturnType<typeof vi.fn>
  storage: Map<string, string>
  openTabs: Record<string, unknown>[]
  effects: (() => unknown)[]
  intervals: (() => void)[]
  isExpanded(): boolean
  setExpanded(value: boolean): void
  apply(): void
}

/**
 * Execute the browser half in a sandbox with just enough DOM and React to run
 * the registration code, then return what it registered.
 *
 * Components render as plain descriptors; no DOM is involved.
 *
 * @returns the registered slots, tab types and recorded navigation.
 */
function loadClient(): Harness {
  const source = readFileSync(resolve(process.cwd(), 'client/index.js'), 'utf8')
  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ sessions: [] }),
  }))
  const storage = new Map<string, string>()
  const effects: (() => unknown)[] = []
  const intervals: (() => void)[] = []
  let expanded = false
  const sandbox: Record<string, unknown> = {
    console,
    fetch: (...args: unknown[]) => fetchMock(...args),
  }
  const loaded: { module?: { factory(require: (id: string) => unknown): Record<string, unknown> } } = {}
  sandbox['window'] = {
    location: { protocol: 'http:', host: '127.0.0.1:3080' },
    setInterval: (fn: () => void) => {
      intervals.push(fn)
      return intervals.length
    },
    clearInterval: () => undefined,
    localStorage: {
      getItem: (key: string) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
    __ModuleLoader__: {
      load(module: { factory(require: (id: string) => unknown): Record<string, unknown> }): void {
        loaded.module = module
      },
    },
  }
  sandbox['document'] = {
    querySelector: () => ({}),
    createElement: () => ({ dataset: {}, textContent: '' }),
    head: { appendChild: () => undefined },
  }
  runInNewContext(source, sandbox)

  const reactStub = {
    createElement: (type: unknown, props: unknown, ...children: unknown[]) => ({
      type,
      props: { ...(props as object), children: children.length === 1 ? children[0] : children },
    }),
    lazy: (factory: () => unknown) => ({ lazy: factory }),
    Suspense: 'suspense',
    useState: (value: unknown) => [value, () => undefined],
    useEffect: (effect: () => unknown) => {
      effects.push(effect)
    },
    useRef: (value: unknown) => ({ current: value }),
    useCallback: (fn: unknown) => fn,
    useMemo: (factory: () => unknown) => factory(),
  }
  if (loaded.module === undefined) throw new Error('the client half did not call the module loader')
  const exports = loaded.module.factory(() => reactStub)

  const slots: SlotRegistration[] = []
  const tabs: Record<string, unknown>[] = []
  const opened: { kind: string; options?: Record<string, unknown> }[] = []
  const toggled: number[] = []
  const focused: string[] = []
  const closed: string[] = []
  const closeHandlers: CloseHandler[] = []
  const openTabs: Record<string, unknown>[] = []
  const ctx = {
    effect(effect: () => unknown): void {
      effect()
    },
    locale: {
      register: () => undefined,
      bind: () => (key: string) => key,
    },
    slots: {
      inject(_name: string, setup: () => unknown): void {
        setup()
      },
      register(definition: SlotRegistration, component?: unknown): () => void {
        slots.push({ ...definition, component })
        return () => undefined
      },
    },
    sidebarRightTabs: {
      register(definition: Record<string, unknown>): () => void {
        tabs.push(definition)
        return () => undefined
      },
    },
    sidebarRight: {
      openTabs: { getSnapshot: () => openTabs },
      isExpanded: () => expanded,
      openTab(kind: string, options?: Record<string, unknown>): void {
        opened.push({ kind, ...(options === undefined ? {} : { options }) })
      },
      toggleExpanded(): void {
        toggled.push(1)
        expanded = !expanded
      },
      focus(tabId: string): void {
        focused.push(tabId)
      },
      close(tabId: string): void {
        closed.push(tabId)
      },
      registerCloseHandler(kind: string, run: CloseHandler['run']): () => void {
        closeHandlers.push({ kind, run })
        return () => undefined
      },
    },
    require: {
      async: () => Promise.resolve({ TerminalView: () => null }),
    },
  }
  return {
    inject: (exports as { inject: string[] }).inject,
    slots,
    tabs,
    opened,
    toggled,
    focused,
    closed,
    closeHandlers,
    fetch: fetchMock,
    storage,
    openTabs,
    effects,
    intervals,
    isExpanded: () => expanded,
    setExpanded(value: boolean) {
      expanded = value
    },
    apply(): void {
      ;(exports as { apply(ctx: unknown): void }).apply(ctx)
    },
  }
}

/** Let a pending bridge response and its continuation settle. */
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/** Render the header entry so its effect registers, then run that effect. */
async function startHeader(client: Harness): Promise<{ tick(): Promise<void>; stop(): void }> {
  const header = client.slots.find((slot) => slot.name === 'conversation.session.header.utilities')
  const component = header?.component as ((props: Record<string, unknown>) => unknown) | undefined
  const props = header?.inject?.('session-1') as Record<string, unknown> | undefined
  if (component === undefined || props === undefined) throw new Error('header entry is missing')
  component(props)
  const cleanups = client.effects.splice(0).map((effect) => effect())
  await flush()
  return {
    async tick() {
      for (const interval of client.intervals) interval()
      await flush()
    },
    stop() {
      for (const cleanup of cleanups) {
        if (typeof cleanup === 'function') cleanup()
      }
    },
  }
}

/** One bridge `/state` response. */
function stateResponse(sessions: Record<string, unknown>[]): {
  ok: boolean
  status: number
  json(): Promise<unknown>
} {
  return { ok: true, status: 200, json: async () => ({ sessions }) }
}

describe('browser half', () => {
  it('declares the services the seats need', () => {
    const client = loadClient()
    expect(client.inject).toEqual(['slots', 'locale', 'sidebarRight', 'sidebarRightTabs', 'configForms'])
  })

  it('registers one terminal page, its body and title, and the header button', () => {
    const client = loadClient()
    client.apply()
    expect(client.slots.map((slot) => slot.name).sort()).toEqual([
      'conversation.session.header.utilities',
      'plugins.bundle.config',
      'plugins.row.config',
      'sidebar.right.pane.tab',
      'sidebar.right.pane.tab.title',
    ])
    expect(client.slots.find((slot) => slot.name === 'plugins.row.config')?.key).toBe(
      'agent-interactive-terminal#ait-terminal',
    )
    expect(client.slots.find((slot) => slot.name === 'plugins.bundle.config')?.key).toBe(
      'agent-interactive-terminal',
    )
    expect(client.tabs).toHaveLength(1)
    expect(client.tabs[0]?.['kind']).toBe('agent-terminal')
    expect(client.tabs[0]?.['multiple']).toBe(false)
    // Closing the page must not kill the sessions the agent may still be using.
    expect(client.closeHandlers).toHaveLength(0)
  })

  it('numbers terminal tabs by position and defaults to following DSH', () => {
    const source = readFileSync(resolve(process.cwd(), 'client/terminal.src.js'), 'utf8')
    expect(source).toContain('labelOf(session, index)')
    expect(source).toContain('${labels.terminal ?? \'Terminal\'} ${index + 1}')
    expect(source).toContain("label: 'Adwaita'")
    expect(source).toContain("theme: 'follow'")
    expect(source).toContain("inputLocked: false")
  })

  it('builds the chunk with the panel export the loader expects', () => {
    const chunk = readFileSync(resolve(process.cwd(), 'client/client.terminal.js'), 'utf8')
    expect(chunk).toContain('TerminalPanel:()=>')
    expect(chunk).toContain('TerminalPreferences:()=>')
  })

  it('opens the single terminal page from the header button without a terminal id', async () => {
    const client = loadClient()
    client.apply()
    const header = client.slots.find((slot) => slot.name === 'conversation.session.header.utilities')
    ;(header?.inject?.('session-1') as { openTerminal(): void }).openTerminal()
    expect(client.opened).toEqual([{ kind: 'agent-terminal' }])
    // The page polls for sessions itself, so opening it does not fetch first.
    expect(client.fetch).not.toHaveBeenCalled()
  })


  it('does not open the sidebar for terminals that already existed at page load', async () => {
    const client = loadClient()
    client.apply()
    client.setExpanded(false)
    client.fetch.mockImplementation(async () =>
      stateResponse([{ id: '1', agentAt: 0, suspended: false }]),
    )
    const run = await startHeader(client)
    expect(client.opened).toHaveLength(0)
    run.stop()
  })

  it('opens the hidden sidebar when the agent starts a new terminal', async () => {
    const client = loadClient()
    client.apply()
    client.setExpanded(false)
    const run = await startHeader(client)
    client.fetch.mockImplementation(async () =>
      stateResponse([{ id: '1', agentAt: 0, suspended: false }]),
    )
    await run.tick()
    expect(client.opened).toEqual([{ kind: 'agent-terminal' }])
    run.stop()
  })

  it('expands a collapsed sidebar when the agent writes into a terminal', async () => {
    const client = loadClient()
    client.apply()
    client.setExpanded(false)
    client.fetch.mockImplementation(async () =>
      stateResponse([{ id: '1', agentAt: 0, suspended: false }]),
    )
    const run = await startHeader(client)
    expect(client.opened).toHaveLength(0)
    expect(client.toggled).toHaveLength(0)
    client.fetch.mockImplementation(async () =>
      stateResponse([{ id: '1', agentAt: 120, suspended: false }]),
    )
    await run.tick()
    expect(client.opened).toHaveLength(0)
    expect(client.toggled).toHaveLength(1)
    expect(client.isExpanded()).toBe(true)
    run.stop()
  })

  it('leaves an open sidebar alone for ordinary agent activity', async () => {
    const client = loadClient()
    client.apply()
    client.setExpanded(true)
    client.fetch.mockImplementation(async () =>
      stateResponse([{ id: '1', agentAt: 0, suspended: false }]),
    )
    const run = await startHeader(client)
    client.fetch.mockImplementation(async () =>
      stateResponse([{ id: '1', agentAt: 240, suspended: false }]),
    )
    await run.tick()
    expect(client.opened).toHaveLength(0)
    expect(client.toggled).toHaveLength(0)
    run.stop()
  })

  it('does not re-expand for another ordinary write within the reminder cooldown', async () => {
    const client = loadClient()
    client.apply()
    client.setExpanded(false)
    client.fetch.mockImplementation(async () =>
      stateResponse([{ id: '1', agentAt: 0, suspended: false }]),
    )
    const run = await startHeader(client)
    client.fetch.mockImplementation(async () =>
      stateResponse([{ id: '1', agentAt: 100, suspended: false }]),
    )
    await run.tick()
    expect(client.toggled).toHaveLength(1)
    // The person collapses the column again; a second write inside the 60s
    // cooldown must not yank it back open.
    client.setExpanded(false)
    client.fetch.mockImplementation(async () =>
      stateResponse([{ id: '1', agentAt: 200, suspended: false }]),
    )
    await run.tick()
    expect(client.toggled).toHaveLength(1)
    expect(client.isExpanded()).toBe(false)
    run.stop()
  })

  it('focuses the terminal for a prompt already waiting on the first snapshot', async () => {
    const client = loadClient()
    client.apply()
    client.setExpanded(false)
    client.fetch.mockImplementation(async () =>
      stateResponse([{ id: '1', agentAt: 0, suspended: true }]),
    )
    const run = await startHeader(client)
    expect(client.opened).toEqual([{ kind: 'agent-terminal' }])
    run.stop()
  })

  it('reveals the terminal for a credential prompt even when the sidebar is open', async () => {
    const client = loadClient()
    client.apply()
    client.setExpanded(true)
    client.fetch.mockImplementation(async () =>
      stateResponse([{ id: '1', agentAt: 40, suspended: false }]),
    )
    const run = await startHeader(client)
    client.fetch.mockImplementation(async () =>
      stateResponse([{ id: '1', agentAt: 40, suspended: true }]),
    )
    await run.tick()
    expect(client.opened).toEqual([{ kind: 'agent-terminal' }])
    run.stop()
  })

  it('renders the panel host for the DSH session that opened the page', () => {
    const client = loadClient()
    client.apply()
    const body = client.slots.find((slot) => slot.name === 'sidebar.right.pane.tab')
    const injected = body?.component as (props: Record<string, unknown>) => {
      props: { children: { props: Record<string, unknown> } }
    }
    const tree = injected(body?.inject?.('session-1') as Record<string, unknown>)
    const panelProps = tree.props.children.props
    expect(panelProps['sessionId']).toBe('session-1')
    expect(panelProps['attachPath']).toBe('/agent-terminal-bridge/attach')
    expect(typeof (panelProps['api'] as Record<string, unknown>)['state']).toBe('function')
    expect(typeof (panelProps['api'] as Record<string, unknown>)['open']).toBe('function')
    expect(typeof (panelProps['api'] as Record<string, unknown>)['close']).toBe('function')
    const labels = panelProps['labels'] as Record<string, string>
    expect(labels['observe']).toBe('state.observe')
    expect(labels['sealed']).toBe('state.sealed')
    expect(labels['newTerminal']).toBe('action.newTerminal')
    expect(labels['title']).toBe('tab.title')
    expect(labels['terminal']).toBe('tab.terminal')
    expect(labels['closeTab']).toBe('closeTab')
  })

  it('titles the page without a session number', () => {
    const client = loadClient()
    client.apply()
    const title = client.slots.find((slot) => slot.name === 'sidebar.right.pane.tab.title')
    const rendered = (title?.component as (props: Record<string, unknown>) => { props: { children: unknown[] } })({
      ...(title?.inject?.('session-1') as Record<string, unknown>),
    })
    expect(JSON.stringify(rendered)).toContain('tab.title')
    expect(JSON.stringify(rendered)).not.toContain('terminal')
  })
})
