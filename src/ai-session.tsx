import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { baseCaps, discover, initialConfig, labels, offline, session, type Caps, type Config, type Policy, type Source } from './ai-connect'
import { useChatPreferences } from './ai-permissions'
import { isNativeConnected } from './native-connector'
import { errorText } from './useEditor'

export type RetentionPolicy = 'session' | 'local' | 'memory'

const RETENTION_KEY = 'frame-ai-retention-v1'
const SESSION_KEY = 'frame-ai-connection-session-v1'
const LOCAL_KEY = 'frame-ai-connection-local-v1'
const VALID_PROTOCOLS = new Set(['chat', 'responses', 'anthropic', 'gemini'])

function readRetention(): RetentionPolicy {
  try {
    const value = localStorage.getItem(RETENTION_KEY)
    if (value === 'session' || value === 'local' || value === 'memory') return value
  } catch { /* storage may be unavailable */ }
  // Keep credentials in page memory unless the user opts in to persistence.
  return 'memory'
}

function parseStoredConfig(raw: string | null): Config | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw)
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null
    const source = v.source as Source
    if (!Object.hasOwn(labels, source)) return null
    const protocol = typeof v.protocol === 'string' && VALID_PROTOCOLS.has(v.protocol) ? v.protocol : 'chat'
    const endpoint = typeof v.endpoint === 'string' ? v.endpoint.slice(0, 1024) : ''
    const model = typeof v.model === 'string' ? v.model.slice(0, 180) : ''
    const apiKey = typeof v.apiKey === 'string' ? v.apiKey.slice(0, 4096) : ''
    return { source, protocol, endpoint, model, apiKey }
  } catch {
    return null
  }
}

function loadConfig(retention: RetentionPolicy): Config {
  if (retention === 'memory') return initialConfig
  try {
    const store = retention === 'local' ? localStorage : sessionStorage
    const key = retention === 'local' ? LOCAL_KEY : SESSION_KEY
    return parseStoredConfig(store.getItem(key)) ?? initialConfig
  } catch {
    return initialConfig
  }
}

function persistConfig(retention: RetentionPolicy, config: Config) {
  try {
    if (retention === 'memory') {
      sessionStorage.removeItem(SESSION_KEY)
      localStorage.removeItem(LOCAL_KEY)
      return
    }
    const payload = JSON.stringify(config)
    if (retention === 'session') {
      sessionStorage.setItem(SESSION_KEY, payload)
      localStorage.removeItem(LOCAL_KEY)
    } else {
      localStorage.setItem(LOCAL_KEY, payload)
      sessionStorage.removeItem(SESSION_KEY)
    }
  } catch { /* private browsing or quota limits */ }
}

export type AssistantLaunch = {
  id: number
  tab: 'chat' | 'settings'
  clipId?: string
  lockSelection?: boolean
}

export type OpenAssistantOptions = {
  tab?: 'chat' | 'settings'
  clipId?: string
  lockSelection?: boolean
}

export type AiSession = {
  config: Config
  retention: RetentionPolicy
  setRetention: (next: RetentionPolicy) => void
  boundEndpoint: string
  markKeyUsed: (endpoint: string) => void
  models: string[]
  setModels: (ids: string[]) => void
  caps: Caps
  policy: Policy
  discoverError: string
  preferences: ReturnType<typeof useChatPreferences>
  configVersion: number
  launch?: AssistantLaunch
  consumeLaunch: () => void
  changeConfig: (next: Config) => void
  clearKey: () => void
  probe: () => void
  refresh: () => void
  openAssistant: (options?: OpenAssistantOptions) => void
}

export const AiSessionContext = createContext<AiSession | null>(null)

export function useAiSessionState(
  docId: string,
  onOpenAssistant: (options?: OpenAssistantOptions) => void,
): AiSession {
  const [retention, setRetentionState] = useState<RetentionPolicy>(readRetention)
  const [config, setConfig] = useState<Config>(() => loadConfig(readRetention()))
  const [boundEndpoint, setBoundEndpoint] = useState<string>(() => {
    // A restored key counts as already used with its endpoint. An empty
    // endpoint means the protocol default, so it binds as '__default__'.
    const initial = loadConfig(readRetention())
    return initial.source === 'personal' && initial.apiKey.trim() ? initial.endpoint.trim() || '__default__' : ''
  })
  const [models, setModels] = useState<string[]>([])
  const [caps, setCaps] = useState<Caps>(baseCaps)
  const [policy, setPolicy] = useState<Policy>(offline)
  const [discoverError, setDiscoverError] = useState('')
  const [configVersion, setConfigVersion] = useState(0)
  const [launch, setLaunch] = useState<AssistantLaunch>()
  const preferences = useChatPreferences()
  const probeController = useRef<AbortController | null>(null)
  const launchSeq = useRef(0)
  const prevDocId = useRef(docId)
  const openUiRef = useRef(onOpenAssistant)
  openUiRef.current = onOpenAssistant

  useEffect(() => {
    persistConfig(retention, config)
  }, [retention, config])

  // Under strict memory-only retention, clear personal key and fetched models when switching projects.
  useEffect(() => {
    if (prevDocId.current === docId) return
    prevDocId.current = docId
    setLaunch(undefined)
    if (retention === 'memory') {
      setConfig(prev => (prev.apiKey ? { ...prev, apiKey: '' } : prev))
      setBoundEndpoint('')
      setModels([])
      setConfigVersion(v => v + 1)
    }
  }, [docId, retention])

  useEffect(() => () => { probeController.current?.abort() }, [])

  const probe = useCallback(() => {
    probeController.current?.abort()
    const ctl = new AbortController()
    probeController.current = ctl
    discover(ctl.signal).then(v => {
      if (ctl.signal.aborted) return
      setCaps(v.caps)
      setPolicy(v.policy)
      setDiscoverError('')
    }).catch(err => {
      if (ctl.signal.aborted) return
      setPolicy(offline)
      setCaps(baseCaps)
      setDiscoverError(errorText(err))
    })
  }, [])

  // If a restored non-rules connection is loaded on a live session, hydrate capabilities right away.
  useEffect(() => {
    if (config.source !== 'rules' && (session || isNativeConnected())) probe()
    // Run only once on initial mount for restored connections.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const setRetention = useCallback((next: RetentionPolicy) => {
    setRetentionState(next)
    try { localStorage.setItem(RETENTION_KEY, next) } catch { /* optional */ }
  }, [])

  const markKeyUsed = useCallback((endpoint: string) => {
    setBoundEndpoint(endpoint.trim() || '__default__')
  }, [])

  const changeConfig = useCallback((next: Config) => {
    setConfig(prev => {
      if (prev.apiKey !== next.apiKey || prev.endpoint !== next.endpoint ||
          prev.protocol !== next.protocol || prev.source !== next.source) {
        setModels([])
      }
      if (!next.apiKey.trim() || next.source !== 'personal' || prev.protocol !== next.protocol) {
        setBoundEndpoint('')
      }
      return next
    })
    setConfigVersion(v => v + 1)
  }, [])

  const clearKey = useCallback(() => {
    setConfig(prev => {
      const next = { ...prev, apiKey: '', model: models.includes(prev.model) ? '' : prev.model }
      persistConfig(retention, next)
      return next
    })
    setBoundEndpoint('')
    setModels([])
    setConfigVersion(v => v + 1)
  }, [models, retention])

  const refresh = useCallback(() => {
    setConfig(initialConfig)
    setBoundEndpoint('')
    setModels([])
    setConfigVersion(v => v + 1)
    probe()
  }, [probe])

  const openAssistant = useCallback((options: OpenAssistantOptions = {}) => {
    openUiRef.current(options)
    setLaunch({
      id: ++launchSeq.current,
      tab: options.tab ?? 'chat',
      clipId: options.clipId,
      lockSelection: options.lockSelection,
    })
  }, [])

  const consumeLaunch = useCallback(() => setLaunch(undefined), [])

  return {
    config, retention, setRetention, boundEndpoint, markKeyUsed, models, setModels,
    caps, policy, discoverError, preferences, configVersion, launch, consumeLaunch,
    changeConfig, clearKey, probe, refresh, openAssistant,
  }
}

export function useAiSession() {
  const value = useContext(AiSessionContext)
  if (!value) throw new Error('useAiSession must be used inside AiSessionContext.Provider')
  return value
}
