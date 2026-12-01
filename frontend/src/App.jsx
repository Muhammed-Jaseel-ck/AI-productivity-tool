import { useCallback, useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import 'highlight.js/styles/github-dark.css'
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  Code2,
  Copy,
  Download,
  Loader2,
  Menu,
  MessageSquare,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  User,
  X,
} from 'lucide-react'
import './App.css'

const USE_LOCAL_BACKEND_ORIGIN =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
  window.location.port === '5173'
const API_BASE_URL = USE_LOCAL_BACKEND_ORIGIN ? 'http://127.0.0.1:8000' : ''
const STREAM_ENDPOINT = `${API_BASE_URL}/api/generate/stream`
const HEALTH_ENDPOINT = `${API_BASE_URL}/api/health`
const STORAGE_KEY = 'ai_hub_chats_v1'
const KEYS_STORAGE_KEY = 'ai_hub_custom_keys_v1'
const MAX_SAVED_CHATS = 30
const MAX_CONTEXT_TURNS = 30

const PROVIDERS = [
  { id: 'groq', label: '⚡ Groq', title: 'Groq LPU' },
  { id: 'gemini', label: '◆ Gemini', title: 'Google Gemini' },
]

const DEFAULT_MODEL_CATALOG = {
  groq: ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b'],
  gemini: [
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-3.6-flash',
    'gemini-3.5-flash',
  ],
}

const MODEL_LABELS = {
  'qwen/qwen3.8-27b': 'Qwen 3.8 27B (Fastest)',
  'openai/gpt-oss-120b': 'GPT-OSS 120B',
  'openai/gpt-oss-20b': 'GPT-OSS 20B',
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash Lite (Fastest)',
  'gemini-3.1-flash-lite': 'Gemini 3.1 Flash Lite (Fast)',
  'gemini-3.6-flash': 'Gemini 3.6 Flash',
  'gemini-3.5-flash': 'Gemini 3.5 Flash',
}

function normalizeProvider(raw, fallbackProvider) {
  if (raw === 'groq' || raw === 'gemini') return raw
  if (fallbackProvider === 'gemini') return 'gemini'
  return 'groq'
}

const MODES = [
  {
    id: 'general',
    label: 'General',
    shortLabel: 'General',
    subtitle: 'Writing, planning & productivity',
    placeholder: 'Message AI Productivity Hub…',
    icon: Sparkles,
    starters: [
      { title: 'Morning routine', prompt: 'Create a focused 5-step morning productivity routine' },
      { title: 'Follow-up email', prompt: 'Draft a polite follow-up email after a client demo' },
      { title: 'Work model pros & cons', prompt: 'Summarize the pros and cons of remote vs. hybrid work in a table' },
    ],
  },
  {
    id: 'study',
    label: 'Study & Quiz',
    shortLabel: 'Study',
    subtitle: 'Tutor, breakdowns & quizzes',
    placeholder: 'Ask to explain a topic, quiz you, or make flashcards…',
    icon: BookOpen,
    starters: [
      { title: 'HTTP & REST quiz', prompt: 'Explain how HTTP & REST APIs work, then give me a 3-question quiz' },
      { title: 'Big-O flashcards', prompt: 'Create 5 flashcards for Big-O time complexity basics' },
      { title: 'Python practice', prompt: 'Teach me Python list comprehensions with examples and a quick test' },
    ],
  },
  {
    id: 'coding',
    label: 'Website & Coding',
    shortLabel: 'Coding',
    subtitle: 'React, APIs, CSS & debugging',
    placeholder: 'Describe a feature, component, bug, or architecture question…',
    icon: Code2,
    starters: [
      { title: 'React pricing card', prompt: 'Build a responsive React pricing card component with clean CSS' },
      { title: 'FastAPI validation', prompt: 'Write a FastAPI endpoint with Pydantic validation and error handling' },
      { title: 'Debounce hook', prompt: 'Explain how to debounce search inputs in React using a custom hook' },
    ],
  },
]

function makeId(prefix = 'id') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
}

function buildChatTitle(text) {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > 44 ? `${clean.slice(0, 44)}…` : clean || 'New Chat'
}

function formatTime(date = new Date()) {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function createChatMessage({ role, content = '', model, provider }) {
  return {
    id: makeId(role === 'user' ? 'u' : 'a'),
    role,
    content,
    ...(model ? { model } : {}),
    ...(provider ? { provider } : {}),
    timestamp: formatTime(),
  }
}

function createChatEntry({
  title,
  mode,
  model,
  provider,
  providerPreference,
  modelPreference,
  messages,
}) {
  return {
    id: makeId('chat'),
    title,
    mode,
    model,
    provider,
    providerPreference: normalizeProvider(providerPreference, provider),
    modelPreference: modelPreference || model,
    updatedAt: Date.now(),
    messages,
  }
}

function toApiMessages(messages) {
  return messages
    .filter((m) => m.content.trim())
    .map((m) => ({ role: m.role, content: m.content }))
}

function loadSavedChats() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed)
      ? parsed.filter((c) => c && typeof c.id === 'string' && Array.isArray(c.messages))
      : []
  } catch {
    return []
  }
}

function saveChats(chats) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(chats.slice(0, MAX_SAVED_CHATS)))
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function loadCustomKeys() {
  try {
    const raw = localStorage.getItem(KEYS_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : {}
    return {
      groq: typeof parsed?.groq === 'string' ? parsed.groq : '',
      gemini: typeof parsed?.gemini === 'string' ? parsed.gemini : '',
    }
  } catch {
    return { groq: '', gemini: '' }
  }
}

function saveCustomKeys(keys) {
  try {
    localStorage.setItem(KEYS_STORAGE_KEY, JSON.stringify(keys))
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function extractTextFromChildren(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractTextFromChildren).join('')
  if (node && typeof node === 'object' && node.props?.children !== undefined) {
    return extractTextFromChildren(node.props.children)
  }
  return ''
}

function waitWithAbort(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    function onAbort() {
      clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function CodeBlock({ className, children, ...props }) {
  const [copied, setCopied] = useState(false)
  const languageMatch = /language-([\w-]+)/.exec(className || '')
  const codeText = extractTextFromChildren(children).replace(/\n$/, '')
  const isBlock = Boolean(languageMatch) || codeText.includes('\n')

  if (!isBlock) {
    return <code className={className} {...props}>{children}</code>
  }

  const language = languageMatch ? languageMatch[1] : 'code'

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(codeText)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="code-block-wrapper">
      <div className="code-block-header">
        <span className="code-lang">{language}</span>
        <button type="button" className="copy-code-btn" onClick={handleCopy}>
          {copied ? <Check size={13} /> : <Copy size={13} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre>
        <code className={className} {...props}>{children}</code>
      </pre>
    </div>
  )
}

function MessageRow({
  message,
  modeId,
  isStreamingThis,
  isLastAssistant,
  canRegenerate,
  onRegenerate,
}) {
  const [copied, setCopied] = useState(false)
  const modeMeta = MODES.find((m) => m.id === modeId) || MODES[0]

  const handleCopy = async () => {
    if (!message.content) return
    try {
      await navigator.clipboard.writeText(message.content)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }

  if (message.role === 'user') {
    return (
      <div className="msg-row msg-row-user">
        <div className="user-bubble">
          <div className="user-bubble-text">{message.content}</div>
        </div>
        <div className="msg-avatar msg-avatar-user" aria-hidden="true">
          <User size={15} />
        </div>
      </div>
    )
  }

  const providerTag = message.provider === 'gemini' ? '◆ Gemini' : '⚡ Groq'

  return (
    <div className="msg-row msg-row-assistant">
      <div className="msg-avatar msg-avatar-ai" data-mode={modeId} aria-hidden="true">
        <Sparkles size={15} />
      </div>
      <div className="assistant-body">
        {message.content ? (
          <div className="markdown-content">
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              rehypePlugins={[rehypeHighlight]}
              components={{
                code: CodeBlock,
                a: (props) => <a {...props} target="_blank" rel="noopener noreferrer" />,
              }}
            >
              {message.content}
            </ReactMarkdown>
            {isStreamingThis && <span className="cursor-blink">▌</span>}
          </div>
        ) : isStreamingThis ? (
          <div className="loading-state">
            <div className="loading-title">
              <Loader2 size={16} className="spin" />
              <span>{message.statusText || `Thinking in ${modeMeta.label} mode…`}</span>
            </div>
            <div className="skeleton-line" style={{ width: '78%' }} />
            <div className="skeleton-line" style={{ width: '56%' }} />
          </div>
        ) : null}

        {!isStreamingThis && message.content && (
          <div className="msg-actions">
            <button type="button" className="msg-action-btn" onClick={handleCopy}>
              {copied ? <Check size={13} /> : <Copy size={13} />}
              {copied ? 'Copied' : 'Copy'}
            </button>
            {isLastAssistant && canRegenerate && (
              <button type="button" className="msg-action-btn" onClick={onRegenerate}>
                <RotateCcw size={13} />
                Regenerate
              </button>
            )}
            {message.model && (
              <span className="msg-model-meta">
                {providerTag} · {message.model}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export default function App() {
  const [chats, setChats] = useState(loadSavedChats)
  const [activeChatId, setActiveChatId] = useState(null)
  const [selectedMode, setSelectedMode] = useState('general')
  const [selectedProvider, setSelectedProvider] = useState('groq')
  const [selectedModels, setSelectedModels] = useState({
    groq: DEFAULT_MODEL_CATALOG.groq[0],
    gemini: DEFAULT_MODEL_CATALOG.gemini[0],
  })
  const [modelCatalog, setModelCatalog] = useState(DEFAULT_MODEL_CATALOG)
  const [prompt, setPrompt] = useState('')
  const [streamingChatId, setStreamingChatId] = useState(null)
  const [availableProviders, setAvailableProviders] = useState({ groq: true, gemini: true })
  const [customKeys, setCustomKeys] = useState(loadCustomKeys)
  const [keyDraft, setKeyDraft] = useState('')
  const [error, setError] = useState('')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [showScrollBtn, setShowScrollBtn] = useState(false)
  const [installPrompt, setInstallPrompt] = useState(null)
  const [isStandalone, setIsStandalone] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia('(display-mode: standalone)').matches
  )
  const [backendStatus, setBackendStatus] = useState({
    state: 'checking',
    detail: 'Checking backend connection…',
  })

  const abortRef = useRef(null)
  const threadRef = useRef(null)
  const textareaRef = useRef(null)
  const autoScrollRef = useRef(true)
  const userPickedProviderRef = useRef(false)

  const currentCatalog = modelCatalog[selectedProvider] || DEFAULT_MODEL_CATALOG[selectedProvider]
  const activeModel = currentCatalog.includes(selectedModels[selectedProvider])
    ? selectedModels[selectedProvider]
    : currentCatalog[0]

  const isStreaming = Boolean(streamingChatId)
  const activeChat = chats.find((c) => c.id === activeChatId) || null
  const activeMessages = activeChat?.messages || []
  const lastMessageContent = activeMessages[activeMessages.length - 1]?.content
  const currentMode = MODES.find((m) => m.id === selectedMode) || MODES[0]
  const CurrentModeIcon = currentMode.icon

  // Persist chats to localStorage
  useEffect(() => {
    saveChats(chats)
  }, [chats])

  // Track PWA installability & standalone mode
  useEffect(() => {
    const onBeforeInstall = (e) => {
      e.preventDefault()
      setInstallPrompt(e)
    }
    const onInstalled = () => {
      setInstallPrompt(null)
      setIsStandalone(true)
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  // Health check on startup, focus, and automatic recovery while waking/offline
  useEffect(() => {
    let cancelled = false
    let retryTimer = null
    let inFlightController = null

    async function checkHealth() {
      if (cancelled) return
      clearTimeout(retryTimer)
      inFlightController?.abort()
      const controller = new AbortController()
      inFlightController = controller
      const timeoutId = setTimeout(() => controller.abort(), 12000)

      try {
        const res = await fetch(HEALTH_ENDPOINT, {
          cache: 'no-store',
          signal: controller.signal,
        })
        const contentType = res.headers.get('content-type') || ''
        if (!res.ok || !contentType.includes('application/json')) {
          throw new Error(`HTTP ${res.status}`)
        }
        const data = await res.json()
        if (cancelled) return
        setAvailableProviders({
          groq: Boolean(data.groq_configured),
          gemini: Boolean(data.gemini_configured),
        })
        if (data.available_models?.groq?.length || data.available_models?.gemini?.length) {
          setModelCatalog({
            groq: data.available_models.groq?.length
              ? data.available_models.groq
              : DEFAULT_MODEL_CATALOG.groq,
            gemini: data.available_models.gemini?.length
              ? data.available_models.gemini
              : DEFAULT_MODEL_CATALOG.gemini,
          })
        }
        if (!userPickedProviderRef.current && !data.groq_configured && data.gemini_configured) {
          setSelectedProvider('gemini')
        }
        const configured = data.groq_configured || data.gemini_configured
        setBackendStatus(
          configured
            ? {
                state: 'ready',
                detail: `Online · ${data.provider === 'groq' ? '⚡ Groq' : '◆ Gemini'} · ${data.model}`,
              }
            : { state: 'warn', detail: 'Online · Add GROQ_API_KEY in backend/.env' }
        )
      } catch {
        if (!cancelled) {
          setBackendStatus({
            state: USE_LOCAL_BACKEND_ORIGIN ? 'offline' : 'waking',
            detail: USE_LOCAL_BACKEND_ORIGIN
              ? 'Offline · Run uvicorn main:app on port 8000'
              : 'Waking up cloud server… (auto-retrying)',
          })
          retryTimer = setTimeout(checkHealth, USE_LOCAL_BACKEND_ORIGIN ? 5000 : 4000)
        }
      } finally {
        clearTimeout(timeoutId)
      }
    }

    checkHealth()
    const onFocus = () => checkHealth()
    window.addEventListener('focus', onFocus)
    return () => {
      cancelled = true
      clearTimeout(retryTimer)
      inFlightController?.abort()
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  // Auto-resize composer textarea cleanly
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [prompt])

  const scrollToBottom = useCallback((behavior = 'smooth') => {
    const el = threadRef.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior })
    autoScrollRef.current = true
    setShowScrollBtn(false)
  }, [])

  // Scroll along with streamed tokens if user hasn't scrolled up
  useEffect(() => {
    if (autoScrollRef.current && threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight
    }
  }, [activeMessages.length, lastMessageContent])

  const handleThreadScroll = () => {
    const el = threadRef.current
    if (!el) return
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    const nearBottom = distanceFromBottom < 80
    autoScrollRef.current = nearBottom
    setShowScrollBtn(!nearBottom && activeMessages.length > 0)
  }

  const stopStreaming = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort()
      abortRef.current = null
    }
    setStreamingChatId(null)
  }, [])

  const handleInstallApp = async () => {
    if (!installPrompt) return
    await installPrompt.prompt()
    const choice = await installPrompt.userChoice.catch(() => null)
    if (choice?.outcome === 'accepted') {
      setInstallPrompt(null)
    }
  }

  const startNewChat = () => {
    stopStreaming()
    setActiveChatId(null)
    setError('')
    setPrompt('')
    setSidebarOpen(false)
    textareaRef.current?.focus()
  }

  const selectChat = (chat) => {
    if (isStreaming) stopStreaming()
    const prov = normalizeProvider(chat.providerPreference, chat.provider)
    const candidateModel = chat.modelPreference || chat.model
    const allowedModels = modelCatalog[prov] || DEFAULT_MODEL_CATALOG[prov]

    userPickedProviderRef.current = true
    setActiveChatId(chat.id)
    setSelectedMode(chat.mode || 'general')
    setSelectedProvider(prov)
    if (candidateModel && allowedModels.includes(candidateModel)) {
      setSelectedModels((prev) => ({ ...prev, [prov]: candidateModel }))
    }
    setError('')
    setSidebarOpen(false)
    autoScrollRef.current = true
  }

  const deleteChat = (e, chatId) => {
    e.stopPropagation()
    if (streamingChatId === chatId) stopStreaming()
    setChats((prev) => prev.filter((c) => c.id !== chatId))
    if (activeChatId === chatId) {
      setActiveChatId(null)
      setError('')
    }
  }

  const handleModeChange = (modeId) => {
    if (isStreaming) return
    setSelectedMode(modeId)
    if (activeChatId) {
      setChats((prev) =>
        prev.map((c) => (c.id === activeChatId ? { ...c, mode: modeId } : c))
      )
    }
    setSidebarOpen(false)
  }

  const handleProviderChange = (providerId) => {
    if (isStreaming) return
    userPickedProviderRef.current = true
    setSelectedProvider(providerId)
    setError('')
    const nextCatalog = modelCatalog[providerId] || DEFAULT_MODEL_CATALOG[providerId]
    const nextModel = nextCatalog.includes(selectedModels[providerId])
      ? selectedModels[providerId]
      : nextCatalog[0]
    if (activeChatId) {
      setChats((prev) =>
        prev.map((c) =>
          c.id === activeChatId
            ? { ...c, providerPreference: providerId, modelPreference: nextModel }
            : c
        )
      )
    }
  }

  const handleModelChange = (modelId) => {
    if (isStreaming) return
    userPickedProviderRef.current = true
    setSelectedModels((prev) => ({ ...prev, [selectedProvider]: modelId }))
    setError('')
    if (activeChatId) {
      setChats((prev) =>
        prev.map((c) =>
          c.id === activeChatId ? { ...c, modelPreference: modelId } : c
        )
      )
    }
  }

  const streamConversation = async ({
    chatId,
    assistantMsgId,
    apiMessages,
    modeToUse,
    providerToUse,
    modelToUse,
  }) => {
    const controller = new AbortController()
    abortRef.current = controller
    setStreamingChatId(chatId)
    setError('')
    autoScrollRef.current = true

    let accumulated = ''
    let usedModel = modelToUse
    let usedProvider = providerToUse

    const removeEmptyPlaceholder = () => {
      if (accumulated) return
      setChats((prev) =>
        prev.map((c) =>
          c.id === chatId
            ? { ...c, messages: c.messages.filter((m) => m.id !== assistantMsgId) }
            : c
        )
      )
    }

    const updateAssistantMessage = (patch) => {
      setChats((prev) =>
        prev.map((c) => {
          if (c.id !== chatId) return c
          return {
            ...c,
            mode: modeToUse,
            model: patch.model ?? c.model,
            provider: patch.provider ?? c.provider,
            updatedAt: Date.now(),
            messages: c.messages.map((m) =>
              m.id === assistantMsgId ? { ...m, ...patch } : m
            ),
          }
        })
      )
    }

    try {
      const wakeStatuses = new Set([502, 503, 504])
      const maxAttempts = USE_LOCAL_BACKEND_ORIGIN ? 1 : 4
      let res = null

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          res = await fetch(STREAM_ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              messages: apiMessages.slice(-MAX_CONTEXT_TURNS),
              mode: modeToUse,
              provider: providerToUse,
              model: modelToUse,
              ...(customKeys[providerToUse] ? { api_key: customKeys[providerToUse] } : {}),
            }),
            signal: controller.signal,
          })

          if (res.ok || !wakeStatuses.has(res.status) || attempt === maxAttempts) {
            break
          }
        } catch (fetchErr) {
          if (fetchErr.name === 'AbortError' || attempt === maxAttempts) {
            throw fetchErr
          }
        }

        updateAssistantMessage({
          statusText: `Waking up server (${attempt}/${maxAttempts - 1})…`,
        })
        await waitWithAbort(4000, controller.signal)
      }

      if (!res.ok) {
        const contentType = res.headers.get('content-type') || ''
        const body = contentType.includes('application/json')
          ? await res.json().catch(() => ({}))
          : {}
        const detail = Array.isArray(body?.detail)
          ? body.detail.map((i) => i?.msg || JSON.stringify(i)).join('; ')
          : body?.detail
        if (!detail && wakeStatuses.has(res.status) && !USE_LOCAL_BACKEND_ORIGIN) {
          throw new Error('Server is still waking up on Render — tap Retry in a few seconds.')
        }
        throw new Error(detail || `Request failed: ${res.status}`)
      }

      updateAssistantMessage({ statusText: '' })

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      const processFrame = (frame) => {
        if (!frame.trim()) return
        const eventMatch = /^event: (.+)$/m.exec(frame)
        const dataMatch = /^data: (.+)$/m.exec(frame)
        if (!eventMatch || !dataMatch) return

        const event = eventMatch[1].trim()
        let payload
        try {
          payload = JSON.parse(dataMatch[1])
        } catch {
          return
        }

        if (event === 'model') {
          usedModel = payload.model
          if (payload.provider) usedProvider = payload.provider
          updateAssistantMessage({ model: usedModel, provider: usedProvider })
        } else if (event === 'chunk') {
          accumulated += payload.text
          updateAssistantMessage({ content: accumulated })
        } else if (event === 'error') {
          throw new Error(payload.detail || 'Generation error')
        }
      }

      while (true) {
        const { done, value } = await reader.read()
        if (done) {
          if (buffer.trim()) processFrame(buffer)
          break
        }
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
        const frames = buffer.split('\n\n')
        buffer = frames.pop() ?? ''
        for (const frame of frames) {
          processFrame(frame)
        }
      }

      removeEmptyPlaceholder()
    } catch (err) {
      removeEmptyPlaceholder()
      if (err.name === 'AbortError') return
      const msg =
        err instanceof TypeError
          ? USE_LOCAL_BACKEND_ORIGIN
            ? 'Could not reach the backend server. Make sure FastAPI is running on port 8000.'
            : 'Server is waking up or unreachable — tap Retry in a few seconds.'
          : err.message || 'Failed to generate response.'
      setError(msg)
    } finally {
      setStreamingChatId(null)
      abortRef.current = null
    }
  }

  const sendMessage = async (overrideText) => {
    const textToSend = (overrideText ?? prompt).trim()
    if (!textToSend || isStreaming) return

    if (!overrideText) setPrompt('')
    setError('')

    const userMsg = createChatMessage({ role: 'user', content: textToSend })
    const assistantMsg = createChatMessage({
      role: 'assistant',
      model: activeModel,
      provider: selectedProvider,
    })

    let targetChatId = activeChatId
    let conversationForApi = []

    if (activeChat) {
      conversationForApi = [
        ...toApiMessages(activeChat.messages),
        { role: 'user', content: textToSend },
      ]
      setChats((prev) =>
        prev.map((c) =>
          c.id === activeChatId
            ? {
                ...c,
                mode: selectedMode,
                providerPreference: selectedProvider,
                modelPreference: activeModel,
                updatedAt: Date.now(),
                messages: [...c.messages, userMsg, assistantMsg],
              }
            : c
        )
      )
    } else {
      const newChat = createChatEntry({
        title: buildChatTitle(textToSend),
        mode: selectedMode,
        model: activeModel,
        provider: selectedProvider,
        providerPreference: selectedProvider,
        modelPreference: activeModel,
        messages: [userMsg, assistantMsg],
      })
      targetChatId = newChat.id
      conversationForApi = [{ role: 'user', content: textToSend }]
      setChats((prev) => [newChat, ...prev].slice(0, MAX_SAVED_CHATS))
      setActiveChatId(targetChatId)
    }

    await streamConversation({
      chatId: targetChatId,
      assistantMsgId: assistantMsg.id,
      apiMessages: conversationForApi,
      modeToUse: selectedMode,
      providerToUse: selectedProvider,
      modelToUse: activeModel,
    })
  }

  const handleRegenerate = async () => {
    if (!activeChat || isStreaming) return
    const msgs = activeChat.messages
    if (msgs.length === 0) return

    const trimmed =
      msgs[msgs.length - 1].role === 'assistant' ? msgs.slice(0, -1) : msgs
    if (trimmed.length === 0) return

    const assistantMsg = createChatMessage({
      role: 'assistant',
      model: activeModel,
      provider: selectedProvider,
    })

    setChats((prev) =>
      prev.map((c) =>
        c.id === activeChat.id
          ? {
              ...c,
              providerPreference: selectedProvider,
              modelPreference: activeModel,
              updatedAt: Date.now(),
              messages: [...trimmed, assistantMsg],
            }
          : c
      )
    )

    await streamConversation({
      chatId: activeChat.id,
      assistantMsgId: assistantMsg.id,
      apiMessages: toApiMessages(trimmed),
      modeToUse: selectedMode,
      providerToUse: selectedProvider,
      modelToUse: activeModel,
    })
  }

  const handleSubmit = (e) => {
    e.preventDefault()
    sendMessage()
  }

  const handleKeyDown = (e) => {
    if (e.nativeEvent?.isComposing) return
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    } else if (e.key === 'Escape') {
      if (isStreaming) stopStreaming()
      if (sidebarOpen) setSidebarOpen(false)
    }
  }

  const handleSaveCustomKey = (e) => {
    e.preventDefault()
    const cleaned = keyDraft.trim()
    if (!cleaned) return
    const next = { ...customKeys, [selectedProvider]: cleaned }
    setCustomKeys(next)
    saveCustomKeys(next)
    setKeyDraft('')
    setError('')
  }

  const handleClearCustomKey = () => {
    const next = { ...customKeys, [selectedProvider]: '' }
    setCustomKeys(next)
    saveCustomKeys(next)
  }

  const activeProviderReady =
    availableProviders[selectedProvider] || Boolean(customKeys[selectedProvider])

  const lastAssistantId = [...activeMessages]
    .reverse()
    .find((m) => m.role === 'assistant')?.id

  return (
    <div className="app-shell">
      {sidebarOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside
        className={`sidebar ${sidebarOpen ? 'open' : ''}`}
        aria-label="Chats and AI modes"
      >
        <div className="sidebar-top">
          <div className="brand">
            <div className="brand-icon">
              <Terminal size={18} />
            </div>
            <div className="brand-text">
              <h1 className="brand-title">AI Productivity Hub</h1>
              <p className="brand-subtitle">Developed by Jaseel</p>
            </div>
          </div>
          <button
            type="button"
            className="mobile-close-btn"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close sidebar"
          >
            <X size={18} />
          </button>
        </div>

        <button
          type="button"
          className="new-chat-btn"
          onClick={startNewChat}
        >
          <Plus size={16} />
          <span>New Chat</span>
        </button>

        <div>
          <div className="sidebar-section-label">Mode</div>
          <nav className="mode-list" aria-label="AI Modes">
            {MODES.map((mode) => {
              const Icon = mode.icon
              return (
                <button
                  key={mode.id}
                  type="button"
                  data-mode={mode.id}
                  className={`mode-button ${mode.id === selectedMode ? 'active' : ''}`}
                  onClick={() => handleModeChange(mode.id)}
                  disabled={isStreaming}
                >
                  <span className="mode-button-icon">
                    <Icon size={16} />
                  </span>
                  <span className="mode-button-text">
                    <span className="mode-button-title">{mode.label}</span>
                    <span className="mode-button-desc">{mode.subtitle}</span>
                  </span>
                </button>
              )
            })}
          </nav>
        </div>

        <div className="history-section">
          <div className="history-header">
            <span className="sidebar-section-label" style={{ marginBottom: 0 }}>
              Chats
            </span>
            {chats.length > 0 && (
              <button
                type="button"
                className="history-clear-btn"
                onClick={() => {
                  stopStreaming()
                  setChats([])
                  setActiveChatId(null)
                }}
              >
                Clear all
              </button>
            )}
          </div>
          <div className="history-list">
            {chats.length === 0 ? (
              <p className="history-empty">No saved conversations yet.</p>
            ) : (
              chats.map((chat) => (
                <div
                  key={chat.id}
                  role="button"
                  tabIndex={0}
                  className={`history-item ${chat.id === activeChatId ? 'active' : ''}`}
                  onClick={() => selectChat(chat)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      selectChat(chat)
                    }
                  }}
                >
                  <span className={`history-mode-dot`} data-mode={chat.mode || 'general'} />
                  <span className="history-item-content">
                    <span className="history-item-title">{chat.title}</span>
                    <span className="history-item-meta">
                      {MODES.find((m) => m.id === chat.mode)?.shortLabel || 'General'} ·{' '}
                      {chat.messages.length} msgs
                    </span>
                  </span>
                  <button
                    type="button"
                    className="history-delete-btn"
                    onClick={(e) => deleteChat(e, chat.id)}
                    aria-label={`Delete ${chat.title}`}
                    title="Delete chat"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="sidebar-footer">
          {installPrompt && !isStandalone && (
            <button type="button" className="install-app-btn" onClick={handleInstallApp}>
              <Download size={15} />
              <span>Install App</span>
            </button>
          )}
          <div className="status-card">
            <div className="status-row">
              <span className={`status-dot ${backendStatus.state}`} />
              <span>API Status</span>
            </div>
            <p className="status-detail">{backendStatus.detail}</p>
          </div>
        </div>
      </aside>

      {/* Main Chat App Workspace */}
      <main className="workspace">
        <header className="app-topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="menu-toggle-btn"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open sidebar"
            >
              <Menu size={19} />
            </button>
            <div className="workspace-mode-badge" data-mode={currentMode.id}>
              <CurrentModeIcon size={17} />
            </div>
            <div className="topbar-title-group">
              <h2 className="topbar-title">
                {activeChat ? activeChat.title : `${currentMode.label} Chat`}
              </h2>
              <span className="topbar-subtitle">
                {currentMode.label} Mode · AI Hub by Jaseel
              </span>
            </div>
          </div>

          <div className="topbar-right">
            {installPrompt && !isStandalone && (
              <button
                type="button"
                className="install-pill-btn"
                onClick={handleInstallApp}
              >
                <Download size={13} />
                <span>Install</span>
              </button>
            )}
            <div className="provider-switcher" role="group" aria-label="Choose AI provider">
              {PROVIDERS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  data-provider={p.id}
                  title={p.title}
                  className={`provider-switch-btn ${selectedProvider === p.id ? 'active' : ''}`}
                  onClick={() => handleProviderChange(p.id)}
                  disabled={isStreaming}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <label className="model-select-wrap" aria-label="Select AI model">
              <Sparkles size={12} />
              <select
                className="model-select"
                value={activeModel}
                onChange={(e) => handleModelChange(e.target.value)}
                disabled={isStreaming}
              >
                {currentCatalog.map((m) => (
                  <option key={m} value={m}>
                    {MODEL_LABELS[m] || m}
                  </option>
                ))}
              </select>
              {isStreaming && <span className="streaming-badge">live</span>}
            </label>
          </div>
        </header>

        {backendStatus.state === 'ready' && !activeProviderReady && (
          <div className="topbar-alert">
            <div className="alert-banner warning key-banner" role="status">
              <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
              <div className="key-banner-body">
                <span>
                  <code>{selectedProvider === 'gemini' ? 'GEMINI_API_KEY' : 'GROQ_API_KEY'}</code>{' '}
                  is not set on this server yet. Add it in Render Environment (for all devices),
                  or paste a key here for this browser:
                </span>
                <form className="key-inline-form" onSubmit={handleSaveCustomKey}>
                  <input
                    type="password"
                    className="key-inline-input"
                    value={keyDraft}
                    onChange={(e) => setKeyDraft(e.target.value)}
                    placeholder={`Paste ${selectedProvider === 'gemini' ? 'Gemini' : 'Groq'} API key…`}
                    aria-label="API key override"
                  />
                  <button type="submit" className="key-inline-btn" disabled={!keyDraft.trim()}>
                    Use Key
                  </button>
                </form>
              </div>
            </div>
          </div>
        )}

        {backendStatus.state === 'ready' &&
          !availableProviders[selectedProvider] &&
          Boolean(customKeys[selectedProvider]) && (
            <div className="topbar-alert">
              <div className="alert-banner info-key" role="status">
                <span>
                  Using your browser-saved{' '}
                  <strong>{selectedProvider === 'gemini' ? 'Gemini' : 'Groq'}</strong> key.
                </span>
                <button
                  type="button"
                  className="key-clear-btn"
                  onClick={handleClearCustomKey}
                >
                  Clear key
                </button>
              </div>
            </div>
          )}

        {backendStatus.state === 'warn' && (
          <div className="topbar-alert">
            <div className="alert-banner warning" role="status">
              <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>
                No API key configured. Add <code>GROQ_API_KEY</code> (free at{' '}
                <a href="https://console.groq.com" target="_blank" rel="noopener noreferrer">
                  console.groq.com
                </a>
                ) or <code>GEMINI_API_KEY</code> in <code>backend/.env</code>, then restart the server.
              </span>
            </div>
          </div>
        )}

        {/* Scrollable Thread */}
        <div
          className="chat-thread"
          ref={threadRef}
          onScroll={handleThreadScroll}
          aria-live="polite"
        >
          <div className="chat-thread-inner">
            {activeMessages.length === 0 ? (
              <div className="welcome-screen">
                <div className="welcome-icon" data-mode={currentMode.id}>
                  <CurrentModeIcon size={28} />
                </div>
                <h2 className="welcome-title">How can I help you today?</h2>
                <p className="welcome-sub">
                  You&apos;re in <strong>{currentMode.label}</strong> mode — {currentMode.subtitle.toLowerCase()}.
                  Multi-turn memory keeps context across follow-up messages.
                </p>

                <div className="starter-grid">
                  {currentMode.starters.map((s) => (
                    <button
                      key={s.title}
                      type="button"
                      className="starter-card"
                      onClick={() => sendMessage(s.prompt)}
                      disabled={isStreaming}
                    >
                      <span className="starter-card-head">
                        <MessageSquare size={14} />
                        <strong>{s.title}</strong>
                      </span>
                      <span className="starter-card-prompt">{s.prompt}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="message-list">
                {activeMessages.map((msg, idx) => (
                  <MessageRow
                    key={msg.id}
                    message={msg}
                    modeId={selectedMode}
                    isStreamingThis={
                      isStreaming && idx === activeMessages.length - 1 && msg.role === 'assistant'
                    }
                    isLastAssistant={msg.id === lastAssistantId}
                    canRegenerate={!isStreaming}
                    onRegenerate={handleRegenerate}
                  />
                ))}
              </div>
            )}
          </div>

          {showScrollBtn && (
            <button
              type="button"
              className="scroll-bottom-btn"
              onClick={() => scrollToBottom('smooth')}
              aria-label="Scroll to latest message"
            >
              <ArrowDown size={16} />
            </button>
          )}
        </div>

        {/* Sticky Bottom Composer */}
        <div className="composer-dock">
          <div className="composer-dock-inner">
            {error && (
              <div className="alert-banner error" role="alert">
                <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
                <span className="alert-text">{error}</span>
                {activeMessages.length > 0 && !isStreaming && (
                  <button
                    type="button"
                    className="alert-retry-btn"
                    onClick={handleRegenerate}
                  >
                    <RotateCcw size={13} />
                    Retry
                  </button>
                )}
              </div>
            )}

            <form className="chat-composer" onSubmit={handleSubmit}>
              <textarea
                ref={textareaRef}
                rows={1}
                className="chat-textarea"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={currentMode.placeholder}
                aria-label="Message input"
                disabled={isStreaming}
              />
              <div className="chat-composer-actions">
                {isStreaming ? (
                  <button
                    type="button"
                    className="composer-circle-btn stop"
                    onClick={stopStreaming}
                    aria-label="Stop generating"
                    title="Stop generating"
                  >
                    <Square size={14} fill="currentColor" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    className="composer-circle-btn send"
                    disabled={!prompt.trim()}
                    aria-label="Send message"
                    title="Send message"
                  >
                    <ArrowUp size={17} strokeWidth={2.4} />
                  </button>
                )}
              </div>
            </form>

            <div className="composer-caption">
              <span>
                <kbd>Enter</kbd> to send · <kbd>Shift</kbd> + <kbd>Enter</kbd> for new line
              </span>
              <span>Built by Jaseel</span>
            </div>
          </div>
        </div>
      </main>
    </div>
  )
}
