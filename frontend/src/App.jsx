import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  ChevronDown,
  Code2,
  Copy,
  Cpu,
  Download,
  FileCode,
  FileText,
  HardDrive,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Maximize2,
  Mic,
  PanelLeft,
  Paperclip,
  Pencil,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  SquarePen,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
  Zap,
} from 'lucide-react'
import './App.css'
import {
  DEFAULT_PROFILE_ID,
  MAX_DEVICE_CHATS,
  clearLocalProfileData,
  createLocalProfile,
  deleteLocalFileRecord,
  deleteLocalProfile,
  estimateDeviceStorage,
  exportUserWorkspaceFile,
  importUserWorkspaceFile,
  loadInitialDeviceState,
  renameLocalProfile,
  saveLocalFileRecord,
  saveWorkspaceState,
  switchLocalProfile,
  triggerFileDownload,
} from './localStore'

const USE_LOCAL_BACKEND_ORIGIN =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
  window.location.port === '5173'
const API_BASE_URL = USE_LOCAL_BACKEND_ORIGIN ? 'http://127.0.0.1:8000' : ''
const STREAM_ENDPOINT = `${API_BASE_URL}/api/generate/stream`
const IMAGE_ENDPOINT = `${API_BASE_URL}/api/image`
const EXTRACT_ENDPOINT = `${API_BASE_URL}/api/files/extract`
const TRANSCRIBE_ENDPOINT = `${API_BASE_URL}/api/transcribe`
const HEALTH_ENDPOINT = `${API_BASE_URL}/api/health`
const MAX_SAVED_CHATS = MAX_DEVICE_CHATS
const MAX_CONTEXT_TURNS = 30
const MAX_ATTACHMENTS = 4
const SPEECH_LANGUAGES = [
  { id: 'auto', label: 'Auto', title: 'Auto-detect Malayalam or English' },
  { id: 'en', label: 'EN', title: 'English speech-to-text' },
  { id: 'ml', label: 'മലയാളം', title: 'Malayalam speech-to-text' },
]

function formatDuration(seconds) {
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`
}
const CODE_EXTENSION_RE =
  /\.(c|cpp|cc|cxx|h|hpp|cs|fs|vb|py|pyw|ipynb|js|jsx|mjs|cjs|ts|tsx|mts|cts|vue|svelte|astro|html|htm|css|scss|sass|less|json|jsonc|json5|jsonl|xml|svg|yaml|yml|toml|ini|conf|cfg|env|sql|graphql|gql|prisma|proto|sh|bash|zsh|fish|ps1|psm1|bat|cmd|java|kt|kts|scala|groovy|gradle|go|rs|zig|nim|dart|swift|rb|php|pl|lua|r|jl|ex|exs|erl|hs|ml|clj|tf|tfvars|hcl|dockerfile|makefile|cmake|lock)$/i
const CODE_BASENAMES = new Set([
  'dockerfile',
  'makefile',
  'procfile',
  'jenkinsfile',
  'vagrantfile',
  'cmakelists.txt',
  'gemfile',
  'rakefile',
  '.gitignore',
  '.dockerignore',
  '.env',
  '.editorconfig',
])
const SERVER_EXTRACT_RE = /\.(pdf|docx|xlsx|pptx|odt|ipynb|zip)$/i
const RASTER_IMAGE_RE = /\.(png|jpe?g|webp|gif|bmp|avif|ico|tiff?)$/i

function isCodeFileName(name = '') {
  const lower = name.trim().toLowerCase()
  return CODE_EXTENSION_RE.test(lower) || CODE_BASENAMES.has(lower)
}

function AttachmentFileIcon({ name }) {
  if (isCodeFileName(name)) {
    return <FileCode size={13} className="file-icon-code" />
  }
  return <FileText size={13} className="file-icon-doc" />
}

const ASPECT_RATIOS = [
  { id: '1:1', label: '1:1' },
  { id: '16:9', label: '16:9' },
  { id: '9:16', label: '9:16' },
]

const IMAGE_PROVIDERS = [
  { id: 'pollinations', label: 'Pollinations · Free Image', shortLabel: 'Flux', models: ['flux', 'turbo'] },
  {
    id: 'gemini',
    label: 'Google Gemini Image',
    shortLabel: 'Gemini',
    models: ['gemini-3.1-flash-lite-image', 'gemini-2.5-flash-image'],
  },
]

const IMAGE_MODEL_DETAILS = {
  flux: { name: 'Flux Image', tag: 'Free', desc: 'High-quality images · no API key needed' },
  turbo: { name: 'Turbo Image', tag: 'Free', desc: 'Fast experimental image generation' },
  'gemini-3.1-flash-lite-image': {
    name: 'Gemini 3.1 Image',
    tag: 'Billing',
    desc: 'Google image generation (requires image quota)',
  },
  'gemini-2.5-flash-image': {
    name: 'Gemini 2.5 Image',
    tag: 'Billing',
    desc: 'Google image generation (requires image quota)',
  },
}

const PROVIDERS = [
  { id: 'groq', label: 'Groq', shortLabel: 'Groq', hint: 'Ultra-fast LPU inference' },
  { id: 'tokenrouter', label: 'DeepSeek · TokenRouter', shortLabel: 'DeepSeek', hint: 'DeepSeek via TokenRouter' },
  { id: 'gemini', label: 'Google Gemini', shortLabel: 'Gemini', hint: 'Balanced reasoning & clarity' },
]

const DEFAULT_MODEL_CATALOG = {
  groq: ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b'],
  tokenrouter: [
    'deepseek/deepseek-v4.1-flash-1017-free',
    'deepseek/deepseek-v4.1-flash',
    'deepseek/deepseek-v4-flash-0731',
  ],
  gemini: [
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-3.6-flash',
    'gemini-3.5-flash',
  ],
}

const MODEL_DETAILS = {
  'qwen/qwen3.8-27b': { name: 'Qwen 3.8 27B', tag: 'Fastest', desc: 'Instant answers & crisp Markdown' },
  'openai/gpt-oss-120b': { name: 'GPT-OSS 120B', tag: 'Smart', desc: 'Deep reasoning & complex tasks' },
  'openai/gpt-oss-20b': { name: 'GPT-OSS 20B', tag: 'Light', desc: 'Quick lightweight responses' },
  'deepseek/deepseek-v4.1-flash-1017-free': { name: 'DeepSeek V4.1 Flash', tag: 'Free', desc: 'Free DeepSeek V4.1 via TokenRouter' },
  'deepseek/deepseek-v4.1-flash': { name: 'DeepSeek V4.1 Pro-Tier', tag: 'Fast', desc: 'Standard V4.1 Flash (requires balance)' },
  'deepseek/deepseek-v4-flash-0731': { name: 'DeepSeek V4 Flash', tag: '0731', desc: 'DeepSeek V4 Flash (requires balance)' },
  'deepseek/deepseek-v4.1-flash-1017': { name: 'DeepSeek V4.1 1017', tag: '1017', desc: 'TokenRouter V4.1 Flash 1017' },
  'deepseek/deepseek-v4-flash-vision-exp': { name: 'DeepSeek V4 Vision', tag: 'Vision', desc: 'Experimental vision model' },
  'deepseek/deepseek-chat': { name: 'DeepSeek Chat', tag: 'V3', desc: 'DeepSeek V3 chat model' },
  'gemini-3.5-flash-lite': { name: 'Gemini 3.5 Flash Lite', tag: 'Fastest', desc: 'Speedy everyday assistant' },
  'gemini-3.1-flash-lite': { name: 'Gemini 3.1 Flash Lite', tag: 'Fast', desc: 'Low-latency daily work' },
  'gemini-3.6-flash': { name: 'Gemini 3.6 Flash', tag: 'Balanced', desc: 'Well-rounded general intelligence' },
  'gemini-3.5-flash': { name: 'Gemini 3.5 Flash', tag: 'Reliable', desc: 'Consistent structured output' },
}

const MODES = [
  {
    id: 'general',
    label: 'General',
    headline: 'What can I help with?',
    subtitle: 'Writing, planning & everyday productivity',
    placeholder: 'Ask anything…',
    icon: Sparkles,
  },
  {
    id: 'study',
    label: 'Study',
    headline: 'What are we learning today?',
    subtitle: 'Clear explanations, flashcards & practice quizzes',
    placeholder: 'Ask to explain a topic, quiz you, or make flashcards…',
    icon: BookOpen,
  },
  {
    id: 'coding',
    label: 'Coding',
    headline: 'What are we building?',
    subtitle: 'React components, APIs, CSS & debugging',
    placeholder: 'Describe a feature, component, bug, or architecture question…',
    icon: Code2,
  },
  {
    id: 'image',
    label: 'Image',
    headline: 'What would you like to create?',
    subtitle: 'Generate custom images in seconds — free with Flux, no extra key needed',
    placeholder: 'Describe the image you want to create…',
    icon: ImageIcon,
  },
]

function normalizeProvider(raw, fallbackProvider) {
  if (raw === 'groq' || raw === 'gemini' || raw === 'tokenrouter') return raw
  if (fallbackProvider === 'gemini' || fallbackProvider === 'tokenrouter') return fallbackProvider
  return 'groq'
}

function getProviderMeta(providerId) {
  return (
    PROVIDERS.find((p) => p.id === providerId) ||
    IMAGE_PROVIDERS.find((p) => p.id === providerId) ||
    PROVIDERS[0]
  )
}

function getImageModelMeta(modelId) {
  return IMAGE_MODEL_DETAILS[modelId] || { name: modelId, tag: '', desc: '' }
}

function ProviderIcon({ providerId, size = 13 }) {
  if (providerId === 'groq') return <Zap size={size} />
  if (providerId === 'tokenrouter') return <Cpu size={size} />
  return <Sparkles size={size} />
}

function getModelMeta(modelId) {
  return MODEL_DETAILS[modelId] || { name: modelId, tag: '', desc: '' }
}

function makeId(prefix = 'id') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
}

function buildChatTitle(text) {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > 42 ? `${clean.slice(0, 42)}…` : clean || 'New Chat'
}

function formatTime(date = new Date()) {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function getChatGroupLabel(timestamp) {
  if (!timestamp) return 'Recent'
  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const oneDay = 86400000
  if (timestamp >= startOfToday) return 'Today'
  if (timestamp >= startOfToday - oneDay) return 'Yesterday'
  if (timestamp >= startOfToday - oneDay * 7) return 'Previous 7 Days'
  return 'Earlier'
}

function createChatMessage({
  role,
  content = '',
  model,
  provider,
  imageUrl,
  imagePrompt,
  aspectRatio,
  isImage,
  attachments,
}) {
  return {
    id: makeId(role === 'user' ? 'u' : 'a'),
    role,
    content,
    ...(model ? { model } : {}),
    ...(provider ? { provider } : {}),
    ...(imageUrl ? { imageUrl } : {}),
    ...(imagePrompt ? { imagePrompt } : {}),
    ...(aspectRatio ? { aspectRatio } : {}),
    ...(isImage ? { isImage: true } : {}),
    ...(attachments?.length ? { attachments } : {}),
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

function toApiAttachments(attachments) {
  if (!Array.isArray(attachments) || attachments.length === 0) return []
  return attachments
    .filter((att) => att && (att.data_url || att.text_content !== undefined))
    .map((att) => ({
      name: att.name,
      mime_type: att.mime_type || 'application/octet-stream',
      kind: att.kind === 'image' ? 'image' : 'text',
      ...(att.kind === 'image' ? { data_url: att.data_url } : { text_content: att.text_content }),
    }))
}

function toApiMessages(messages) {
  return messages
    .filter((m) => (typeof m.content === 'string' && m.content.trim()) || m.attachments?.length)
    .map((m) => ({
      role: m.role,
      content: m.content || '',
      ...(m.attachments?.length ? { attachments: toApiAttachments(m.attachments) } : {}),
    }))
}

function formatFileSize(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function prepareImageDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`))
    reader.onload = () => {
      const originalUrl = String(reader.result || '')
      const img = new Image()
      img.onerror = () => reject(new Error(`Invalid image file: ${file.name}`))
      img.onload = () => {
        const maxSide = 1600
        const { width, height } = img
        const standardMime = ['image/png', 'image/jpeg', 'image/webp'].includes(file.type)
        if (standardMime && width <= maxSide && height <= maxSide && file.size <= 1_400_000) {
          resolve({
            data_url: originalUrl,
            mime_type: file.type,
          })
          return
        }
        const scale = Math.min(1, maxSide / Math.max(width, height))
        const targetW = Math.max(32, Math.round(width * scale))
        const targetH = Math.max(32, Math.round(height * scale))
        const canvas = document.createElement('canvas')
        canvas.width = targetW
        canvas.height = targetH
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          resolve({ data_url: originalUrl, mime_type: standardMime ? file.type : 'image/png' })
          return
        }
        ctx.drawImage(img, 0, 0, targetW, targetH)
        const preferPng = !standardMime && file.size <= 1_400_000
        resolve({
          data_url: preferPng ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.86),
          mime_type: preferPng ? 'image/png' : 'image/jpeg',
        })
      }
      img.src = originalUrl
    }
    reader.readAsDataURL(file)
  })
}

function emptyCustomKeys() {
  return { groq: '', gemini: '', tokenrouter: '' }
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

function BrandEmblem({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 2L14.4 9.6L22 12L14.4 14.4L12 22L9.6 14.4L2 12L9.6 9.6L12 2Z"
        fill="currentColor"
      />
    </svg>
  )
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
          {copied ? <Check size={12} /> : <Copy size={12} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre>
        <code className={className} {...props}>{children}</code>
      </pre>
    </div>
  )
}

function ModelPicker({
  selectedProvider,
  activeModel,
  modelCatalog,
  availableProviders,
  customKeys,
  isStreaming,
  onSelect,
}) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef(null)
  const activeMeta = getModelMeta(activeModel)
  const isOpen = open && !isStreaming

  useEffect(() => {
    if (!isOpen) return undefined
    const handleOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false)
      }
    }
    const handleEscape = (e) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [isOpen])

  return (
    <div className="model-picker" ref={containerRef}>
      <button
        type="button"
        className={`model-picker-trigger ${isOpen ? 'open' : ''}`}
        onClick={() => !isStreaming && setOpen((prev) => !prev)}
        disabled={isStreaming}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label="Choose AI model"
      >
        <span className="model-picker-icon" data-provider={selectedProvider}>
          <ProviderIcon providerId={selectedProvider} size={13} />
        </span>
        <span className="model-picker-label">{activeMeta.name}</span>
        {isStreaming ? (
          <span className="streaming-pill">
            <span className="streaming-pill-dot" />
            live
          </span>
        ) : (
          <ChevronDown size={13} className="model-picker-chevron" />
        )}
      </button>

      {isOpen && (
        <div className="model-picker-menu" role="listbox" aria-label="Available AI models">
          {PROVIDERS.map((provider, pIdx) => {
            const models = modelCatalog[provider.id] || DEFAULT_MODEL_CATALOG[provider.id]
            const hasServerKey = availableProviders[provider.id]
            const hasCustomKey = Boolean(customKeys[provider.id])

            return (
              <div key={provider.id} className={`model-group ${pIdx > 0 ? 'divided' : ''}`}>
                <div className="model-group-header">
                  <span className="model-group-title">
                    <ProviderIcon providerId={provider.id} size={11} />
                    <span>{provider.label}</span>
                  </span>
                  {!hasServerKey && (
                    <span className={`model-group-badge ${hasCustomKey ? 'saved' : 'warn'}`}>
                      {hasCustomKey ? 'Browser key' : 'Needs key'}
                    </span>
                  )}
                </div>

                <div className="model-group-items">
                  {models.map((modelId) => {
                    const meta = getModelMeta(modelId)
                    const isSelected =
                      selectedProvider === provider.id && activeModel === modelId
                    return (
                      <button
                        key={modelId}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={`model-option ${isSelected ? 'selected' : ''}`}
                        onClick={() => {
                          onSelect(provider.id, modelId)
                          setOpen(false)
                        }}
                      >
                        <span className="model-option-main">
                          <span className="model-option-name-row">
                            <span className="model-option-name">{meta.name}</span>
                            {meta.tag && <span className="model-option-tag">{meta.tag}</span>}
                          </span>
                          {meta.desc && <span className="model-option-desc">{meta.desc}</span>}
                        </span>
                        {isSelected && <Check size={14} className="model-option-check" />}
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function ImageModelPicker({
  imageProvider,
  imageModel,
  availableProviders,
  customKeys,
  isStreaming,
  onSelect,
}) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef(null)
  const activeMeta = getImageModelMeta(imageModel)
  const isOpen = open && !isStreaming

  useEffect(() => {
    if (!isOpen) return undefined
    const handleOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false)
      }
    }
    const handleEscape = (e) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [isOpen])

  return (
    <div className="model-picker" ref={containerRef}>
      <button
        type="button"
        className={`model-picker-trigger ${isOpen ? 'open' : ''}`}
        onClick={() => !isStreaming && setOpen((prev) => !prev)}
        disabled={isStreaming}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label="Choose image model"
      >
        <span className="model-picker-icon" data-provider={imageProvider}>
          {imageProvider === 'gemini' ? <Sparkles size={13} /> : <ImageIcon size={13} />}
        </span>
        <span className="model-picker-label">{activeMeta.name}</span>
        {isStreaming ? (
          <span className="streaming-pill">
            <span className="streaming-pill-dot" />
            creating
          </span>
        ) : (
          <ChevronDown size={13} className="model-picker-chevron" />
        )}
      </button>

      {isOpen && (
        <div className="model-picker-menu" role="listbox" aria-label="Available image models">
          {IMAGE_PROVIDERS.map((provider, pIdx) => {
            const needsKey =
              provider.id === 'gemini' && !availableProviders.gemini && !customKeys.gemini
            return (
              <div key={provider.id} className={`model-group ${pIdx > 0 ? 'divided' : ''}`}>
                <div className="model-group-header">
                  <span className="model-group-title">
                    {provider.id === 'gemini' ? <Sparkles size={11} /> : <ImageIcon size={11} />}
                    <span>{provider.label}</span>
                  </span>
                  {needsKey && <span className="model-group-badge warn">Needs key</span>}
                </div>
                <div className="model-group-items">
                  {provider.models.map((modelId) => {
                    const meta = getImageModelMeta(modelId)
                    const isSelected = imageProvider === provider.id && imageModel === modelId
                    return (
                      <button
                        key={modelId}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={`model-option ${isSelected ? 'selected' : ''}`}
                        onClick={() => {
                          onSelect(provider.id, modelId)
                          setOpen(false)
                        }}
                      >
                        <span className="model-option-main">
                          <span className="model-option-name-row">
                            <span className="model-option-name">{meta.name}</span>
                            {meta.tag && <span className="model-option-tag">{meta.tag}</span>}
                          </span>
                          {meta.desc && <span className="model-option-desc">{meta.desc}</span>}
                        </span>
                        {isSelected && <Check size={14} className="model-option-check" />}
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}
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
  onPreviewImage,
}) {
  const [copied, setCopied] = useState(false)
  const effectiveMode = message.imageUrl || message.isImage ? 'image' : modeId
  const modeMeta = MODES.find((m) => m.id === effectiveMode) || MODES[0]
  const ModeIcon = modeMeta.icon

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

  const handleDownloadImage = () => {
    if (!message.imageUrl) return
    const ext = message.imageUrl.startsWith('data:image/png') ? 'png' : 'jpg'
    const a = document.createElement('a')
    a.href = message.imageUrl
    a.download = `ai-hub-image-${Date.now()}.${ext}`
    document.body.appendChild(a)
    a.click()
    a.remove()
  }

  if (message.role === 'user') {
    const atts = message.attachments || []
    return (
      <div className="msg-row msg-row-user">
        <div className="user-bubble">
          {atts.length > 0 && (
            <div className="msg-attachment-list">
              {atts.map((att, idx) =>
                att.kind === 'image' && att.data_url ? (
                  <button
                    key={att.id || `${att.name}-${idx}`}
                    type="button"
                    className="msg-attachment-img-btn"
                    onClick={() => onPreviewImage?.({ url: att.data_url, prompt: att.name })}
                    title={`Preview ${att.name}`}
                  >
                    <img src={att.data_url} alt={att.name} className="msg-attachment-img" />
                  </button>
                ) : (
                  <div key={att.id || `${att.name}-${idx}`} className="msg-attachment-file">
                    <AttachmentFileIcon name={att.name} />
                    <span className="msg-attachment-name">{att.name}</span>
                    {att.page_count ? (
                      <span className="msg-attachment-meta">{att.page_count}p</span>
                    ) : att.sizeBytes ? (
                      <span className="msg-attachment-meta">{formatFileSize(att.sizeBytes)}</span>
                    ) : null}
                  </div>
                )
              )}
            </div>
          )}
          {message.content && <div className="user-bubble-text">{message.content}</div>}
        </div>
      </div>
    )
  }

  const providerTag = getProviderMeta(message.provider).shortLabel
  const modelLabel = message.model
    ? message.imageUrl
      ? getImageModelMeta(message.model).name
      : getModelMeta(message.model).name
    : ''

  return (
    <div className="msg-row msg-row-assistant">
      <div className="msg-avatar msg-avatar-ai" data-mode={effectiveMode} aria-hidden="true">
        <ModeIcon size={14} />
      </div>
      <div className="assistant-body">
        {message.imageUrl ? (
          <div className="generated-image-card">
            <button
              type="button"
              className="generated-image-btn"
              onClick={() =>
                onPreviewImage?.({
                  url: message.imageUrl,
                  prompt: message.imagePrompt || '',
                })
              }
              title="Open full preview"
            >
              <img
                src={message.imageUrl}
                alt={message.imagePrompt || 'AI generated image'}
                className="generated-image-img"
              />
              <span className="generated-image-zoom" aria-hidden="true">
                <Maximize2 size={13} />
              </span>
            </button>
          </div>
        ) : null}

        {message.content ? (
          <div className="markdown-content">
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              rehypePlugins={[rehypeHighlight]}
              components={{
                code: CodeBlock,
                table: ({ children }) => (
                  <div className="table-scroll">
                    <table>{children}</table>
                  </div>
                ),
                a: (props) => <a {...props} target="_blank" rel="noopener noreferrer" />,
              }}
            >
              {message.content}
            </ReactMarkdown>
            {isStreamingThis && <span className="cursor-blink" aria-hidden="true" />}
          </div>
        ) : isStreamingThis && !message.imageUrl ? (
          message.isImage ? (
            <div className="image-loading-card" data-ratio={message.aspectRatio || '1:1'}>
              <div className="loading-title">
                <Loader2 size={16} className="spin" />
                <span>{message.statusText || 'Creating your image…'}</span>
              </div>
            </div>
          ) : (
            <div className="loading-state">
              <div className="loading-title">
                <Loader2 size={15} className="spin" />
                <span>{message.statusText || 'Thinking…'}</span>
              </div>
              <div className="skeleton-line" style={{ width: '72%' }} />
              <div className="skeleton-line" style={{ width: '48%' }} />
            </div>
          )
        ) : null}

        {!isStreamingThis && (message.content || message.imageUrl) && (
          <div className={`msg-actions ${isLastAssistant ? 'always-visible' : ''}`}>
            {message.imageUrl && (
              <button type="button" className="msg-action-btn" onClick={handleDownloadImage}>
                <Download size={12.5} />
                <span>Download</span>
              </button>
            )}
            {message.content && (
              <button type="button" className="msg-action-btn" onClick={handleCopy}>
                {copied ? <Check size={12.5} /> : <Copy size={12.5} />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            )}
            {isLastAssistant && canRegenerate && (
              <button type="button" className="msg-action-btn" onClick={onRegenerate}>
                <RotateCcw size={12.5} />
                <span>Regenerate</span>
              </button>
            )}
            {modelLabel && (
              <span className="msg-model-meta">
                {providerTag} · {modelLabel}
                {message.aspectRatio ? ` · ${message.aspectRatio}` : ''}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function DeviceStorageModal({
  isOpen,
  onClose,
  profiles,
  activeProfileId,
  chatsCount,
  localFiles,
  storageEstimate,
  storageType,
  onSwitchProfile,
  onCreateProfile,
  onRenameProfile,
  onDeleteProfile,
  onDownloadFile,
  onDeleteFile,
  onExportBackup,
  onImportBackup,
  onClearData,
}) {
  const [newUserName, setNewUserName] = useState('')
  const [editingProfileId, setEditingProfileId] = useState(null)
  const [editingName, setEditingName] = useState('')
  const [confirmClear, setConfirmClear] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState(null)
  const [importError, setImportError] = useState('')
  const importInputRef = useRef(null)

  useEffect(() => {
    if (!isOpen) return undefined
    const onEsc = (e) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onEsc)
    return () => document.removeEventListener('keydown', onEsc)
  }, [isOpen, onClose])

  if (!isOpen) return null

  const activeProfile = profiles.find((p) => p.id === activeProfileId) || profiles[0]

  const handleAddUser = async (e) => {
    e.preventDefault()
    if (!newUserName.trim()) return
    await onCreateProfile(newUserName.trim())
    setNewUserName('')
  }

  const handleCommitRename = async (profileId) => {
    if (editingName.trim()) {
      await onRenameProfile(profileId, editingName.trim())
    }
    setEditingProfileId(null)
    setEditingName('')
  }

  const handleImportFileChange = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setImportError('')
    try {
      const text = await file.text()
      await onImportBackup(text)
    } catch (err) {
      setImportError(err?.message || 'Could not import backup file.')
    }
  }

  return (
    <div
      className="device-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Local device storage and users"
      onClick={onClose}
    >
      <div className="device-modal" onClick={(e) => e.stopPropagation()}>
        <div className="device-modal-header">
          <div className="device-modal-title-group">
            <HardDrive size={16} />
            <div>
              <h3 className="device-modal-title">Device Storage & Users</h3>
              <p className="device-modal-sub">
                Saved only on this laptop or mobile ({storageType === 'indexeddb' ? 'IndexedDB' : 'Local'}) · Zero server storage
              </p>
            </div>
          </div>
          <button
            type="button"
            className="lightbox-close"
            onClick={onClose}
            aria-label="Close storage settings"
          >
            <X size={16} />
          </button>
        </div>

        <div className="device-modal-body">
          <div className="device-privacy-banner">
            <ShieldCheck size={16} />
            <div className="device-privacy-text">
              <strong>100% Private to This Device</strong>
              <span>
                {activeProfile?.name || 'My Device'}: {chatsCount} chat{chatsCount === 1 ? '' : 's'} ·{' '}
                {localFiles.length} file{localFiles.length === 1 ? '' : 's'} ·{' '}
                {formatFileSize(storageEstimate.profileBytes || 0)} stored locally
              </span>
            </div>
          </div>

          <section className="device-section">
            <div className="device-section-head">
              <span className="device-section-title">
                <Users size={13} />
                <span>Separate Users on This Device</span>
              </span>
            </div>

            <div className="device-profile-list">
              {profiles.map((prof) => {
                const isActive = prof.id === activeProfileId
                const isEditing = editingProfileId === prof.id
                return (
                  <div key={prof.id} className={`device-profile-row ${isActive ? 'active' : ''}`}>
                    {isEditing ? (
                      <form
                        className="device-inline-edit"
                        onSubmit={(e) => {
                          e.preventDefault()
                          handleCommitRename(prof.id)
                        }}
                      >
                        <input
                          type="text"
                          value={editingName}
                          onChange={(e) => setEditingName(e.target.value)}
                          maxLength={32}
                          autoFocus
                          aria-label="Profile name"
                        />
                        <button type="submit" className="device-mini-btn accent">
                          Save
                        </button>
                      </form>
                    ) : (
                      <button
                        type="button"
                        className="device-profile-select"
                        onClick={() => !isActive && onSwitchProfile(prof.id)}
                      >
                        <span className={`device-profile-dot ${isActive ? 'active' : ''}`} />
                        <span className="device-profile-name">{prof.name}</span>
                        {isActive && <span className="device-active-pill">Active</span>}
                      </button>
                    )}

                    {!isEditing && (
                      <div className="device-row-actions">
                        <button
                          type="button"
                          className="device-icon-btn"
                          title="Rename user"
                          aria-label={`Rename ${prof.name}`}
                          onClick={() => {
                            setEditingProfileId(prof.id)
                            setEditingName(prof.name)
                          }}
                        >
                          <Pencil size={12} />
                        </button>
                        {profiles.length > 1 && (
                          <button
                            type="button"
                            className={`device-icon-btn danger ${confirmDeleteId === prof.id ? 'confirming' : ''}`}
                            title={
                              confirmDeleteId === prof.id
                                ? 'Click again to delete user and their files'
                                : 'Delete user'
                            }
                            aria-label={`Delete ${prof.name}`}
                            onClick={async () => {
                              if (confirmDeleteId === prof.id) {
                                setConfirmDeleteId(null)
                                await onDeleteProfile(prof.id)
                              } else {
                                setConfirmDeleteId(prof.id)
                              }
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            <form className="device-add-user-form" onSubmit={handleAddUser}>
              <input
                type="text"
                value={newUserName}
                onChange={(e) => setNewUserName(e.target.value)}
                placeholder="Add another user (e.g., Work, Alex, Mobile)…"
                maxLength={32}
                aria-label="New user name"
              />
              <button type="submit" className="device-mini-btn" disabled={!newUserName.trim()}>
                <UserPlus size={13} />
                <span>Add User</span>
              </button>
            </form>
          </section>

          <section className="device-section">
            <div className="device-section-head">
              <span className="device-section-title">
                <FileText size={13} />
                <span>
                  {activeProfile?.name || 'My Device'}&apos;s Saved Files ({localFiles.length})
                </span>
              </span>
            </div>

            {localFiles.length === 0 ? (
              <p className="device-empty-note">
                Files you upload and images you create will be stored here privately on your device.
              </p>
            ) : (
              <div className="device-files-list">
                {localFiles.map((file) => (
                  <div key={file.fileId} className="device-file-row">
                    <span className="device-file-icon">
                      {file.kind === 'image' ? (
                        <ImageIcon size={14} />
                      ) : CODE_EXTENSION_RE.test(file.name || '') ? (
                        <FileCode size={14} />
                      ) : (
                        <FileText size={14} />
                      )}
                    </span>
                    <div className="device-file-meta">
                      <span className="device-file-name" title={file.name}>
                        {file.name}
                      </span>
                      <span className="device-file-sub">
                        {file.source === 'generated' ? 'Generated' : 'Uploaded'} ·{' '}
                        {formatFileSize(file.sizeBytes || file.data_url?.length || file.text_content?.length || 0)}
                      </span>
                    </div>
                    <div className="device-row-actions">
                      <button
                        type="button"
                        className="device-icon-btn"
                        title="Download to laptop / mobile"
                        aria-label={`Download ${file.name}`}
                        onClick={() => onDownloadFile(file)}
                      >
                        <Download size={13} />
                      </button>
                      <button
                        type="button"
                        className="device-icon-btn danger"
                        title="Remove from device"
                        aria-label={`Delete ${file.name}`}
                        onClick={() => onDeleteFile(file.fileId)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="device-section">
            <div className="device-section-head">
              <span className="device-section-title">
                <span>Your Backup File (Laptop / Mobile)</span>
              </span>
            </div>
            <div className="device-backup-actions">
              <button type="button" className="device-action-btn" onClick={onExportBackup}>
                <Download size={13} />
                <span>Export My File (.json)</span>
              </button>
              <button
                type="button"
                className="device-action-btn"
                onClick={() => importInputRef.current?.click()}
              >
                <Upload size={13} />
                <span>Import File (.json)</span>
              </button>
              <button
                type="button"
                className={`device-action-btn danger ${confirmClear ? 'confirming' : ''}`}
                onClick={async () => {
                  if (confirmClear) {
                    setConfirmClear(false)
                    await onClearData()
                  } else {
                    setConfirmClear(true)
                  }
                }}
              >
                <Trash2 size={13} />
                <span>{confirmClear ? 'Click again to wipe' : 'Clear My Data'}</span>
              </button>
              <input
                ref={importInputRef}
                type="file"
                accept=".json,application/json"
                className="sr-only-input"
                onChange={handleImportFileChange}
              />
            </div>
            {importError && <p className="device-error-note">{importError}</p>}
          </section>
        </div>
      </div>
    </div>
  )
}

export default function App() {
  const [profiles, setProfiles] = useState([{ id: DEFAULT_PROFILE_ID, name: 'My Device' }])
  const [activeProfileId, setActiveProfileId] = useState(DEFAULT_PROFILE_ID)
  const [localFiles, setLocalFiles] = useState([])
  const [storageType, setStorageType] = useState('indexeddb')
  const [storageReady, setStorageReady] = useState(false)
  const [storageModalOpen, setStorageModalOpen] = useState(false)
  const [storageEstimate, setStorageEstimate] = useState({
    profileBytes: 0,
    browserQuota: null,
    browserUsage: null,
  })
  const [chats, setChats] = useState([])
  const [activeChatId, setActiveChatId] = useState(null)
  const [selectedMode, setSelectedMode] = useState('general')
  const [selectedProvider, setSelectedProvider] = useState('groq')
  const [selectedModels, setSelectedModels] = useState({
    groq: DEFAULT_MODEL_CATALOG.groq[0],
    tokenrouter: DEFAULT_MODEL_CATALOG.tokenrouter[0],
    gemini: DEFAULT_MODEL_CATALOG.gemini[0],
  })
  const [modelCatalog, setModelCatalog] = useState(DEFAULT_MODEL_CATALOG)
  const [prompt, setPrompt] = useState('')
  const [streamingChatId, setStreamingChatId] = useState(null)
  const [availableProviders, setAvailableProviders] = useState({
    groq: true,
    tokenrouter: true,
    gemini: true,
  })
  const [customKeys, setCustomKeys] = useState(emptyCustomKeys)
  const [keyDraft, setKeyDraft] = useState('')
  const [error, setError] = useState('')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [showScrollBtn, setShowScrollBtn] = useState(false)
  const [installPrompt, setInstallPrompt] = useState(null)
  const [isStandalone, setIsStandalone] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia('(display-mode: standalone)').matches
  )
  const [backendState, setBackendState] = useState('checking')
  const [imageProvider, setImageProvider] = useState('pollinations')
  const [imageModel, setImageModel] = useState('flux')
  const [imageAspectRatio, setImageAspectRatio] = useState('1:1')
  const [previewImage, setPreviewImage] = useState(null)
  const [attachments, setAttachments] = useState([])
  const [uploadingCount, setUploadingCount] = useState(0)
  const [isDragging, setIsDragging] = useState(false)
  const [speechLang, setSpeechLang] = useState('auto')
  const [isRecording, setIsRecording] = useState(false)
  const [recordingSeconds, setRecordingSeconds] = useState(0)
  const [isTranscribing, setIsTranscribing] = useState(false)

  const abortRef = useRef(null)
  const threadRef = useRef(null)
  const textareaRef = useRef(null)
  const fileInputRef = useRef(null)
  const mediaRecorderRef = useRef(null)
  const mediaStreamRef = useRef(null)
  const audioChunksRef = useRef([])
  const discardRecordingRef = useRef(false)
  const recordTimerRef = useRef(null)
  const speechLangRef = useRef('auto')
  const activeProfileIdRef = useRef(DEFAULT_PROFILE_ID)
  const autoScrollRef = useRef(true)
  const userPickedProviderRef = useRef(false)

  const currentCatalog = modelCatalog[selectedProvider] || DEFAULT_MODEL_CATALOG[selectedProvider]
  const activeModel = currentCatalog.includes(selectedModels[selectedProvider])
    ? selectedModels[selectedProvider]
    : currentCatalog[0]

  const isStreaming = Boolean(streamingChatId)
  const activeChat = chats.find((c) => c.id === activeChatId) || null
  const activeMessages = activeChat?.messages || []
  const isEmptyChat = activeMessages.length === 0
  const lastMessageContent = activeMessages[activeMessages.length - 1]?.content
  const lastMessageImageUrl = activeMessages[activeMessages.length - 1]?.imageUrl
  const currentMode = MODES.find((m) => m.id === selectedMode) || MODES[0]
  const CurrentModeIcon = currentMode.icon

  const groupedChats = useMemo(() => {
    const sorted = [...chats].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    const groups = []
    const groupMap = new Map()
    for (const chat of sorted) {
      const label = getChatGroupLabel(chat.updatedAt)
      if (!groupMap.has(label)) {
        const list = []
        groupMap.set(label, list)
        groups.push({ label, items: list })
      }
      groupMap.get(label).push(chat)
    }
    return groups
  }, [chats])

  const applyLoadedDeviceState = useCallback((state) => {
    if (!state) return
    const nextProfiles = state.profiles?.length
      ? state.profiles
      : [{ id: DEFAULT_PROFILE_ID, name: 'My Device' }]
    const nextProfileId = state.activeProfileId || nextProfiles[0].id
    const ws = state.workspace || {}
    const prefs = ws.preferences || {}
    const savedModels = prefs.selectedModels || {}

    activeProfileIdRef.current = nextProfileId
    setProfiles(nextProfiles)
    setActiveProfileId(nextProfileId)
    setLocalFiles(state.files || [])
    if (state.storageType) setStorageType(state.storageType)

    setChats(Array.isArray(ws.chats) ? ws.chats : [])
    setActiveChatId(ws.activeChatId || null)
    setCustomKeys(ws.customKeys || emptyCustomKeys())
    setSelectedMode(MODES.some((m) => m.id === prefs.selectedMode) ? prefs.selectedMode : 'general')

    const restProv = ['groq', 'gemini', 'tokenrouter'].includes(prefs.selectedProvider)
      ? prefs.selectedProvider
      : 'groq'
    setSelectedProvider(restProv)
    userPickedProviderRef.current = restProv !== 'groq' || (ws.chats || []).length > 0

    setSelectedModels({
      groq: savedModels.groq || DEFAULT_MODEL_CATALOG.groq[0],
      tokenrouter: savedModels.tokenrouter || DEFAULT_MODEL_CATALOG.tokenrouter[0],
      gemini: savedModels.gemini || DEFAULT_MODEL_CATALOG.gemini[0],
    })
    setImageProvider(prefs.imageProvider || 'pollinations')
    setImageModel(prefs.imageModel || 'flux')
    setImageAspectRatio(prefs.imageAspectRatio || '1:1')
    const nextLang = ['auto', 'en', 'ml'].includes(prefs.speechLang) ? prefs.speechLang : 'auto'
    speechLangRef.current = nextLang
    setSpeechLang(nextLang)

    setPrompt('')
    setAttachments([])
    setError('')
    setShowScrollBtn(false)
  }, [])

  // Load this device's isolated user profiles, chats, and local files on startup
  useEffect(() => {
    let cancelled = false
    loadInitialDeviceState()
      .then((state) => {
        if (cancelled) return
        applyLoadedDeviceState(state)
        setStorageReady(true)
      })
      .catch(() => {
        if (!cancelled) setStorageReady(true)
      })
    return () => {
      cancelled = true
    }
  }, [applyLoadedDeviceState])

  // Persist current user's workspace cleanly on this device (IndexedDB)
  useEffect(() => {
    if (!storageReady) return undefined
    const profileIdToSave = activeProfileId
    const timer = setTimeout(() => {
      saveWorkspaceState(profileIdToSave, {
        chats,
        activeChatId,
        customKeys,
        preferences: {
          selectedMode,
          selectedProvider,
          selectedModels,
          imageProvider,
          imageModel,
          imageAspectRatio,
          speechLang,
        },
      })
    }, 160)
    return () => clearTimeout(timer)
  }, [
    storageReady,
    activeProfileId,
    chats,
    activeChatId,
    customKeys,
    selectedMode,
    selectedProvider,
    selectedModels,
    imageProvider,
    imageModel,
    imageAspectRatio,
    speechLang,
  ])

  useEffect(() => {
    if (!storageModalOpen) return undefined
    let cancelled = false
    estimateDeviceStorage({ chats }, localFiles).then((est) => {
      if (!cancelled) setStorageEstimate(est)
    })
    return () => {
      cancelled = true
    }
  }, [storageModalOpen, chats, localFiles])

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
          tokenrouter: Boolean(data.tokenrouter_configured),
          gemini: Boolean(data.gemini_configured),
        })
        if (
          data.available_models?.groq?.length ||
          data.available_models?.tokenrouter?.length ||
          data.available_models?.gemini?.length
        ) {
          setModelCatalog({
            groq: data.available_models.groq?.length
              ? data.available_models.groq
              : DEFAULT_MODEL_CATALOG.groq,
            tokenrouter: data.available_models.tokenrouter?.length
              ? data.available_models.tokenrouter
              : DEFAULT_MODEL_CATALOG.tokenrouter,
            gemini: data.available_models.gemini?.length
              ? data.available_models.gemini
              : DEFAULT_MODEL_CATALOG.gemini,
          })
        }
        if (!userPickedProviderRef.current && !data.groq_configured) {
          if (data.gemini_configured) setSelectedProvider('gemini')
          else if (data.tokenrouter_configured) setSelectedProvider('tokenrouter')
        }
        const configured =
          data.groq_configured || data.gemini_configured || data.tokenrouter_configured
        setBackendState(configured ? 'ready' : 'warn')
      } catch {
        if (!cancelled) {
          setBackendState(USE_LOCAL_BACKEND_ORIGIN ? 'offline' : 'waking')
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

  // Close image preview lightbox on Escape
  useEffect(() => {
    if (!previewImage) return undefined
    const onEsc = (e) => {
      if (e.key === 'Escape') setPreviewImage(null)
    }
    document.addEventListener('keydown', onEsc)
    return () => document.removeEventListener('keydown', onEsc)
  }, [previewImage])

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

  // Scroll along with streamed tokens or generated images if user hasn't scrolled up
  useEffect(() => {
    if (!isEmptyChat && autoScrollRef.current && threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight
    }
  }, [isEmptyChat, activeMessages.length, lastMessageContent, lastMessageImageUrl])

  const handleThreadScroll = () => {
    const el = threadRef.current
    if (!el || isEmptyChat) return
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

  const toggleSidebar = () => {
    if (typeof window !== 'undefined' && window.innerWidth <= 900) {
      setSidebarOpen((prev) => !prev)
    } else {
      setSidebarCollapsed((prev) => !prev)
    }
  }

  const stopMicTracks = useCallback(() => {
    clearInterval(recordTimerRef.current)
    recordTimerRef.current = null
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop())
      mediaStreamRef.current = null
    }
  }, [])

  useEffect(() => () => {
    discardRecordingRef.current = true
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop()
    }
    stopMicTracks()
  }, [stopMicTracks])

  const transcribeAudioBlob = async (blob, mimeType) => {
    setIsTranscribing(true)
    setError('')
    try {
      const buffer = await blob.arrayBuffer()
      const res = await fetch(TRANSCRIBE_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audio_base64: arrayBufferToBase64(buffer),
          mime_type: mimeType || blob.type || 'audio/webm',
          language: speechLangRef.current,
          ...(customKeys.groq ? { api_key: customKeys.groq } : {}),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data?.detail || `Transcription failed (${res.status})`)
      }
      const transcript = (data.text || '').trim()
      if (!transcript) {
        setError('No clear speech detected — try speaking a little closer to your microphone.')
        return
      }
      setPrompt((prev) => {
        const trimmedPrev = prev.trimEnd()
        return trimmedPrev ? `${trimmedPrev} ${transcript}` : transcript
      })
      setTimeout(() => textareaRef.current?.focus(), 0)
    } catch (err) {
      setError(err.message || 'Could not transcribe audio.')
    } finally {
      setIsTranscribing(false)
    }
  }

  const startRecording = async () => {
    if (isRecording || isTranscribing || isStreaming) return
    setError('')

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      const SpeechRec =
        typeof window !== 'undefined' &&
        (window.SpeechRecognition || window.webkitSpeechRecognition)
      if (!SpeechRec) {
        setError('Microphone recording is not supported in this browser.')
        return
      }
      const recognition = new SpeechRec()
      recognition.lang = speechLangRef.current === 'ml' ? 'ml-IN' : 'en-US'
      recognition.interimResults = false
      recognition.onresult = (event) => {
        const text = event.results?.[0]?.[0]?.transcript?.trim() || ''
        if (text) {
          setPrompt((prev) => (prev.trimEnd() ? `${prev.trimEnd()} ${text}` : text))
        }
      }
      recognition.onerror = () => setError('Voice recognition failed or permission was denied.')
      recognition.start()
      return
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      mediaStreamRef.current = stream
      const preferredTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ]
      const supportedMime =
        preferredTypes.find((type) => MediaRecorder.isTypeSupported?.(type)) || ''
      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream)

      audioChunksRef.current = []
      discardRecordingRef.current = false
      mediaRecorderRef.current = recorder

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          audioChunksRef.current.push(e.data)
        }
      }
      recorder.onstop = async () => {
        stopMicTracks()
        setIsRecording(false)
        const chunks = audioChunksRef.current
        audioChunksRef.current = []
        if (discardRecordingRef.current || chunks.length === 0) return
        const finalMime = recorder.mimeType || supportedMime || 'audio/webm'
        const blob = new Blob(chunks, { type: finalMime })
        if (blob.size > 0) {
          await transcribeAudioBlob(blob, finalMime)
        }
      }

      recorder.start(250)
      setIsRecording(true)
      setRecordingSeconds(0)
      clearInterval(recordTimerRef.current)
      recordTimerRef.current = setInterval(() => {
        setRecordingSeconds((sec) => {
          if (sec + 1 >= 120) {
            if (mediaRecorderRef.current?.state === 'recording') {
              mediaRecorderRef.current.stop()
            }
            return 120
          }
          return sec + 1
        })
      }, 1000)
    } catch (err) {
      stopMicTracks()
      setIsRecording(false)
      setError(
        err?.name === 'NotAllowedError'
          ? 'Microphone permission was blocked. Allow mic access in browser settings and try again.'
          : err?.message || 'Could not access microphone.'
      )
    }
  }

  const stopRecording = (discard = false) => {
    discardRecordingRef.current = discard
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop()
    } else {
      stopMicTracks()
      setIsRecording(false)
    }
  }

  const selectSpeechLanguage = (langId) => {
    speechLangRef.current = langId
    setSpeechLang(langId)
  }

  const startNewChat = () => {
    stopStreaming()
    if (isRecording) stopRecording(true)
    setActiveChatId(null)
    setError('')
    setPrompt('')
    setAttachments([])
    setShowScrollBtn(false)
    setSidebarOpen(false)
    setTimeout(() => textareaRef.current?.focus(), 0)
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
    setShowScrollBtn(false)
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
    textareaRef.current?.focus()
  }

  const handleSelectModel = (providerId, modelId) => {
    if (isStreaming) return
    userPickedProviderRef.current = true
    setSelectedProvider(providerId)
    setSelectedModels((prev) => ({ ...prev, [providerId]: modelId }))
    setError('')
    if (activeChatId) {
      setChats((prev) =>
        prev.map((c) =>
          c.id === activeChatId
            ? { ...c, providerPreference: providerId, modelPreference: modelId }
            : c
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
          throw new Error('Server is still waking up — tap Retry in a few seconds.')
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
            ? 'Could not reach the backend server on port 8000.'
            : 'Server is waking up or unreachable — tap Retry in a few seconds.'
          : err.message || 'Failed to generate response.'
      setError(msg)
    } finally {
      setStreamingChatId(null)
      abortRef.current = null
    }
  }

  const generateImageForChat = async ({
    chatId,
    assistantMsgId,
    imagePromptText,
    aspectRatioToUse,
    providerToUse,
    modelToUse,
  }) => {
    const controller = new AbortController()
    abortRef.current = controller
    setStreamingChatId(chatId)
    setError('')
    autoScrollRef.current = true

    const removeEmptyPlaceholder = () => {
      setChats((prev) =>
        prev.map((c) =>
          c.id === chatId
            ? {
              ...c,
              messages: c.messages.filter(
                (m) => m.id !== assistantMsgId || Boolean(m.imageUrl) || Boolean(m.content)
              ),
            }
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
            mode: 'image',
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
      const maxAttempts = USE_LOCAL_BACKEND_ORIGIN ? 1 : 3
      let res = null

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          res = await fetch(IMAGE_ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              prompt: imagePromptText,
              aspect_ratio: aspectRatioToUse,
              provider: providerToUse,
              model: modelToUse,
              ...(providerToUse === 'gemini' && customKeys.gemini
                ? { api_key: customKeys.gemini }
                : {}),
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
          statusText: `Waking up image engine (${attempt}/${maxAttempts - 1})…`,
        })
        await waitWithAbort(3500, controller.signal)
      }

      if (!res.ok) {
        const contentType = res.headers.get('content-type') || ''
        const body = contentType.includes('application/json')
          ? await res.json().catch(() => ({}))
          : {}
        const detail = Array.isArray(body?.detail)
          ? body.detail.map((i) => i?.msg || JSON.stringify(i)).join('; ')
          : body?.detail
        throw new Error(detail || `Image generation failed: ${res.status}`)
      }

      const data = await res.json()
      const imgFileExt = data.image_data_url?.startsWith('data:image/png') ? 'png' : 'jpg'
      const imgRecord = await saveLocalFileRecord(activeProfileIdRef.current, {
        fileId: `img-${assistantMsgId}`,
        chatId,
        name: `${(imagePromptText || 'generated-image').slice(0, 36).trim() || 'generated-image'}.${imgFileExt}`,
        mime_type: imgFileExt === 'png' ? 'image/png' : 'image/jpeg',
        kind: 'image',
        sizeBytes: data.image_data_url?.length || 0,
        data_url: data.image_data_url,
        source: 'generated',
      })
      setLocalFiles((prev) => [
        imgRecord,
        ...prev.filter((f) => f.fileId !== imgRecord.fileId),
      ])
      updateAssistantMessage({
        imageUrl: data.image_data_url,
        imagePrompt: imagePromptText,
        aspectRatio: data.aspect_ratio,
        provider: data.provider,
        model: data.model,
        content: data.caption || '',
        statusText: '',
        isImage: true,
      })
    } catch (err) {
      removeEmptyPlaceholder()
      if (err.name === 'AbortError') return
      const msg =
        err instanceof TypeError
          ? USE_LOCAL_BACKEND_ORIGIN
            ? 'Could not reach the backend server on port 8000.'
            : 'Server is waking up or unreachable — tap Retry in a few seconds.'
          : err.message || 'Failed to generate image.'
      setError(msg)
    } finally {
      setStreamingChatId(null)
      abortRef.current = null
    }
  }

  const processSelectedFiles = async (fileList) => {
    const incoming = Array.from(fileList || [])
    if (incoming.length === 0) return

    const remainingSlots = Math.max(0, MAX_ATTACHMENTS - attachments.length)
    if (remainingSlots === 0) {
      setError(`You can attach up to ${MAX_ATTACHMENTS} files per message.`)
      return
    }

    if (selectedMode === 'image') {
      setSelectedMode('general')
    }

    const batch = incoming.slice(0, remainingSlots)
    setError('')
    setUploadingCount((c) => c + batch.length)

    const storeOnDevice = async (attItem, rawBuffer) => {
      const saved = await saveLocalFileRecord(activeProfileIdRef.current, {
        fileId: attItem.id,
        chatId: activeChatId,
        name: attItem.name,
        mime_type: attItem.mime_type,
        kind: attItem.kind,
        sizeBytes: attItem.sizeBytes,
        page_count: attItem.page_count,
        text_content: attItem.text_content,
        data_url: attItem.data_url,
        rawBuffer,
        source: 'upload',
      })
      setLocalFiles((prev) => [saved, ...prev.filter((f) => f.fileId !== saved.fileId)])
    }

    const processed = []
    for (const file of batch) {
      try {
        if (file.size > 50 * 1024 * 1024) {
          throw new Error(`${file.name} exceeds the 50 MB upload limit.`)
        }
        const lowerName = (file.name || '').toLowerCase()
        const isSvg = file.type === 'image/svg+xml' || lowerName.endsWith('.svg')
        const isRasterImage =
          !isSvg &&
          ((file.type.startsWith('image/') && file.type !== 'image/svg+xml') ||
            RASTER_IMAGE_RE.test(lowerName))

        if (isRasterImage) {
          const [{ data_url, mime_type }, rawBuffer] = await Promise.all([
            prepareImageDataUrl(file),
            file.arrayBuffer(),
          ])
          const attItem = {
            id: makeId('att'),
            name: file.name || 'image.png',
            mime_type,
            kind: 'image',
            data_url,
            sizeBytes: file.size,
          }
          await storeOnDevice(attItem, rawBuffer)
          processed.push(attItem)
          continue
        }

        const needsServerExtract =
          file.type === 'application/pdf' || SERVER_EXTRACT_RE.test(lowerName)

        if (!needsServerExtract && file.size <= 15 * 1024 * 1024) {
          const rawText = await file.text()
          if (!rawText.includes('\u0000') && !rawText.includes('\ufffd')) {
            const trimmedText = rawText.trim()
            if (!trimmedText) {
              throw new Error(`${file.name} contains no readable text.`)
            }
            const capped =
              trimmedText.length > 80_000
                ? `${trimmedText.slice(0, 80_000)}\n\n[Truncated due to length]`
                : trimmedText
            const rawBuffer = await file.arrayBuffer()
            const attItem = {
              id: makeId('att'),
              name: file.name,
              mime_type: file.type || 'text/plain',
              kind: 'text',
              text_content: capped,
              sizeBytes: file.size,
            }
            await storeOnDevice(attItem, rawBuffer)
            processed.push(attItem)
            continue
          }
        }

        const buffer = await file.arrayBuffer()
        const res = await fetch(EXTRACT_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            filename: file.name,
            mime_type: file.type || 'application/octet-stream',
            data_base64: arrayBufferToBase64(buffer),
          }),
        })
        const body = await res.json().catch(() => ({}))
        if (!res.ok) {
          throw new Error(body?.detail || `Could not read ${file.name}.`)
        }
        const attItem = {
          id: makeId('att'),
          name: body.name || file.name,
          mime_type: body.mime_type || file.type || 'text/plain',
          kind: 'text',
          text_content: body.text_content,
          page_count: body.page_count,
          sizeBytes: file.size,
        }
        await storeOnDevice(attItem, buffer)
        processed.push(attItem)
      } catch (err) {
        setError(err.message || `Failed to attach ${file.name}.`)
      }
    }

    if (processed.length > 0) {
      setAttachments((prev) => [...prev, ...processed].slice(0, MAX_ATTACHMENTS))
    }
    setUploadingCount((c) => Math.max(0, c - batch.length))
  }

  const handleFileInputChange = (e) => {
    if (e.target.files?.length) {
      processSelectedFiles(e.target.files)
    }
    e.target.value = ''
  }

  const handlePaste = (e) => {
    const items = Array.from(e.clipboardData?.items || [])
    const pastedFiles = items
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile())
      .filter(Boolean)
    if (pastedFiles.length > 0) {
      e.preventDefault()
      processSelectedFiles(pastedFiles)
    }
  }

  const removeAttachment = (attId) => {
    setAttachments((prev) => prev.filter((a) => a.id !== attId))
  }

  const sendMessage = async (overrideText) => {
    const textToSend = (overrideText ?? prompt).trim()
    const currentAttachments = overrideText ? [] : attachments
    if ((!textToSend && currentAttachments.length === 0) || isStreaming || uploadingCount > 0) {
      return
    }

    if (!overrideText) {
      setPrompt('')
      setAttachments([])
    }
    setError('')

    const isImageReq = selectedMode === 'image' && currentAttachments.length === 0
    const userMsg = createChatMessage({
      role: 'user',
      content: textToSend,
      attachments: currentAttachments,
    })
    const assistantMsg = createChatMessage(
      isImageReq
        ? {
          role: 'assistant',
          model: imageModel,
          provider: imageProvider,
          imagePrompt: textToSend,
          aspectRatio: imageAspectRatio,
          isImage: true,
        }
        : {
          role: 'assistant',
          model: activeModel,
          provider: selectedProvider,
        }
    )

    const apiUserTurn = {
      role: 'user',
      content: textToSend,
      ...(currentAttachments.length ? { attachments: toApiAttachments(currentAttachments) } : {}),
    }
    const chatTitleSource =
      textToSend || currentAttachments.map((a) => a.name).join(', ')

    let targetChatId = activeChatId
    let conversationForApi = []

    if (activeChat) {
      conversationForApi = [...toApiMessages(activeChat.messages), apiUserTurn]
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
        title: buildChatTitle(chatTitleSource),
        mode: selectedMode,
        model: isImageReq ? imageModel : activeModel,
        provider: isImageReq ? imageProvider : selectedProvider,
        providerPreference: selectedProvider,
        modelPreference: activeModel,
        messages: [userMsg, assistantMsg],
      })
      targetChatId = newChat.id
      conversationForApi = [apiUserTurn]
      setChats((prev) => [newChat, ...prev].slice(0, MAX_SAVED_CHATS))
      setActiveChatId(targetChatId)
    }

    if (isImageReq) {
      await generateImageForChat({
        chatId: targetChatId,
        assistantMsgId: assistantMsg.id,
        imagePromptText: textToSend,
        aspectRatioToUse: imageAspectRatio,
        providerToUse: imageProvider,
        modelToUse: imageModel,
      })
      return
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

    const lastMsg = msgs[msgs.length - 1]
    const trimmed = lastMsg.role === 'assistant' ? msgs.slice(0, -1) : msgs
    if (trimmed.length === 0) return

    const lastUserText = [...trimmed].reverse().find((m) => m.role === 'user')?.content || ''
    const isImageRegen =
      selectedMode === 'image' ||
      Boolean(lastMsg.imageUrl) ||
      Boolean(lastMsg.isImage)

    if (isImageRegen && lastUserText) {
      const assistantMsg = createChatMessage({
        role: 'assistant',
        model: imageModel,
        provider: imageProvider,
        imagePrompt: lastUserText,
        aspectRatio: lastMsg.aspectRatio || imageAspectRatio,
        isImage: true,
      })
      setChats((prev) =>
        prev.map((c) =>
          c.id === activeChat.id
            ? { ...c, updatedAt: Date.now(), messages: [...trimmed, assistantMsg] }
            : c
        )
      )
      await generateImageForChat({
        chatId: activeChat.id,
        assistantMsgId: assistantMsg.id,
        imagePromptText: lastUserText,
        aspectRatioToUse: lastMsg.aspectRatio || imageAspectRatio,
        providerToUse: imageProvider,
        modelToUse: imageModel,
      })
      return
    }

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
    setKeyDraft('')
    setError('')
  }

  const handleClearCustomKey = () => {
    const next = { ...customKeys, [selectedProvider]: '' }
    setCustomKeys(next)
  }

  const stopActiveSessionBeforeSwitch = () => {
    stopStreaming()
    if (isRecording) stopRecording(true)
  }

  const handleSwitchProfile = async (profileId) => {
    stopActiveSessionBeforeSwitch()
    const next = await switchLocalProfile(profileId)
    applyLoadedDeviceState(next)
  }

  const handleCreateProfile = async (name) => {
    stopActiveSessionBeforeSwitch()
    const next = await createLocalProfile(name)
    applyLoadedDeviceState(next)
  }

  const handleRenameProfile = async (profileId, name) => {
    const nextProfiles = await renameLocalProfile(profileId, name)
    if (nextProfiles) setProfiles(nextProfiles)
  }

  const handleDeleteProfile = async (profileId) => {
    stopActiveSessionBeforeSwitch()
    const next = await deleteLocalProfile(profileId)
    if (next) applyLoadedDeviceState(next)
  }

  const handleDeleteLocalFile = async (fileId) => {
    await deleteLocalFileRecord(activeProfileId, fileId)
    setLocalFiles((prev) => prev.filter((f) => f.fileId !== fileId))
  }

  const handleExportBackup = () => {
    const activeProfile = profiles.find((p) => p.id === activeProfileId) || profiles[0]
    exportUserWorkspaceFile(
      activeProfile,
      {
        chats,
        preferences: {
          selectedMode,
          selectedProvider,
          selectedModels,
          imageProvider,
          imageModel,
          imageAspectRatio,
          speechLang,
        },
      },
      localFiles
    )
  }

  const handleImportBackup = async (jsonText) => {
    stopActiveSessionBeforeSwitch()
    const next = await importUserWorkspaceFile(jsonText)
    applyLoadedDeviceState(next)
  }

  const handleClearProfileData = async () => {
    stopActiveSessionBeforeSwitch()
    const next = await clearLocalProfileData(activeProfileId, {
      customKeys,
      preferences: {
        selectedMode,
        selectedProvider,
        selectedModels,
        imageProvider,
        imageModel,
        imageAspectRatio,
        speechLang,
      },
    })
    setChats(next.workspace.chats)
    setActiveChatId(null)
    setLocalFiles(next.files)
    setAttachments([])
    setPrompt('')
    setError('')
  }

  const activeProfile = profiles.find((p) => p.id === activeProfileId) || profiles[0]

  const activeProviderReady =
    availableProviders[selectedProvider] || Boolean(customKeys[selectedProvider])

  const fallbackProvider =
    ['groq', 'tokenrouter', 'gemini'].find(
      (id) => id !== selectedProvider && (availableProviders[id] || Boolean(customKeys[id]))
    ) || null
  const canSwitchToFallback = Boolean(fallbackProvider)
  const selectedProviderMeta = getProviderMeta(selectedProvider)
  const fallbackProviderMeta = fallbackProvider ? getProviderMeta(fallbackProvider) : null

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
        className={`sidebar ${sidebarOpen ? 'open' : ''} ${sidebarCollapsed ? 'collapsed' : ''}`}
        aria-label="Conversation history"
      >
        <div className="sidebar-top">
          <button type="button" className="brand" onClick={startNewChat} title="New chat">
            <span className="brand-icon">
              <BrandEmblem size={15} />
            </span>
            <span className="brand-title">AI Productivity Hub</span>
          </button>
          <button
            type="button"
            className="mobile-close-btn"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close sidebar"
          >
            <X size={16} />
          </button>
        </div>

        <button type="button" className="new-chat-btn" onClick={startNewChat}>
          <SquarePen size={15} />
          <span>New chat</span>
        </button>

        <div className="history-section">
          <div className="history-header">
            <span className="sidebar-section-label">Chats</span>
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
                Clear
              </button>
            )}
          </div>

          <div className="history-list">
            {chats.length === 0 ? (
              <p className="history-empty">Your conversations will appear here.</p>
            ) : (
              groupedChats.map((group) => (
                <div key={group.label} className="history-group">
                  <div className="history-group-label">{group.label}</div>
                  {group.items.map((chat) => (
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
                      <span className="history-mode-dot" data-mode={chat.mode || 'general'} />
                      <span className="history-item-title">{chat.title}</span>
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
                  ))}
                </div>
              ))
            )}
          </div>
        </div>

        <div className="sidebar-footer">
          <button
            type="button"
            className="device-storage-btn"
            onClick={() => setStorageModalOpen(true)}
            title="Manage local device storage, separate users, and saved files"
          >
            <HardDrive size={14} className="device-storage-icon" />
            <span className="device-storage-text">
              <span className="device-storage-name">{activeProfile?.name || 'My Device'}</span>
              <span className="device-storage-meta">
                On device · {localFiles.length} file{localFiles.length === 1 ? '' : 's'}
              </span>
            </span>
          </button>

          {installPrompt && !isStandalone && (
            <button type="button" className="install-app-btn" onClick={handleInstallApp}>
              <Download size={14} />
              <span>Install App</span>
            </button>
          )}
        </div>
      </aside>

      {/* Main Workspace */}
      <main className="workspace">
        <header className="app-topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="topbar-icon-btn"
              onClick={toggleSidebar}
              aria-label="Toggle sidebar"
              title="Toggle sidebar"
            >
              <PanelLeft size={17} />
            </button>
            <button
              type="button"
              className={`topbar-icon-btn topbar-newchat-btn ${sidebarCollapsed ? 'show-desktop' : ''}`}
              onClick={startNewChat}
              aria-label="New chat"
              title="New chat"
            >
              <SquarePen size={16} />
            </button>
            <h2 className="topbar-title">
              {activeChat ? activeChat.title : sidebarCollapsed ? 'AI Productivity Hub' : ''}
            </h2>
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
            {selectedMode === 'image' ? (
              <ImageModelPicker
                imageProvider={imageProvider}
                imageModel={imageModel}
                availableProviders={availableProviders}
                customKeys={customKeys}
                isStreaming={isStreaming}
                onSelect={(prov, mod) => {
                  setImageProvider(prov)
                  setImageModel(mod)
                  setError('')
                }}
              />
            ) : (
              <ModelPicker
                selectedProvider={selectedProvider}
                activeModel={activeModel}
                modelCatalog={modelCatalog}
                availableProviders={availableProviders}
                customKeys={customKeys}
                isStreaming={isStreaming}
                onSelect={handleSelectModel}
              />
            )}
          </div>
        </header>

        {/* Subtle Config / Connection Notices */}
        {selectedMode !== 'image' && backendState === 'ready' && !activeProviderReady && (
          <div className="topbar-alert">
            <div className="alert-banner warning key-banner" role="status">
              <KeyRound size={15} className="alert-icon" />
              <div className="key-banner-body">
                <span>
                  {selectedProviderMeta.shortLabel} isn&apos;t configured on this server yet. Paste
                  your own API key for this browser
                  {canSwitchToFallback && fallbackProviderMeta
                    ? `, or switch back to ${fallbackProviderMeta.shortLabel}.`
                    : '.'}
                </span>
                <form className="key-inline-form" onSubmit={handleSaveCustomKey}>
                  <input
                    type="password"
                    className="key-inline-input"
                    value={keyDraft}
                    onChange={(e) => setKeyDraft(e.target.value)}
                    placeholder={
                      selectedProvider === 'tokenrouter'
                        ? 'Paste TokenRouter API key (sk-… or tr_…)…'
                        : `Paste ${selectedProviderMeta.shortLabel} API key…`
                    }
                    aria-label="API key override"
                  />
                  <button type="submit" className="key-inline-btn" disabled={!keyDraft.trim()}>
                    Save Key
                  </button>
                  {canSwitchToFallback && fallbackProviderMeta && (
                    <button
                      type="button"
                      className="key-switch-btn"
                      onClick={() =>
                        handleSelectModel(
                          fallbackProvider,
                          (modelCatalog[fallbackProvider] || DEFAULT_MODEL_CATALOG[fallbackProvider])[0]
                        )
                      }
                    >
                      Use {fallbackProviderMeta.shortLabel}
                    </button>
                  )}
                </form>
              </div>
            </div>
          </div>
        )}

        {selectedMode !== 'image' &&
          backendState === 'ready' &&
          !availableProviders[selectedProvider] &&
          Boolean(customKeys[selectedProvider]) && (
            <div className="topbar-alert">
              <div className="alert-banner info-key" role="status">
                <span>
                  Using your browser-saved <strong>{selectedProviderMeta.shortLabel}</strong> key.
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

        {selectedMode !== 'image' && backendState === 'warn' && (
          <div className="topbar-alert">
            <div className="alert-banner warning" role="status">
              <AlertCircle size={16} className="alert-icon" />
              <span>
                No server API key configured. Add <code>GROQ_API_KEY</code>,{' '}
                <code>TOKENROUTER_API_KEY</code>, or <code>GEMINI_API_KEY</code> in{' '}
                <code>backend/.env</code>.
              </span>
            </div>
          </div>
        )}

        {/* Workspace Stage (Centered on Empty Chat, Docked During Conversation) */}
        <div
          className={`workspace-stage ${isEmptyChat ? 'is-empty' : ''} ${isDragging ? 'is-dragging' : ''}`}
          onDragOver={(e) => {
            e.preventDefault()
            if (!isDragging) setIsDragging(true)
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) {
              setIsDragging(false)
            }
          }}
          onDrop={(e) => {
            e.preventDefault()
            setIsDragging(false)
            if (e.dataTransfer?.files?.length) {
              processSelectedFiles(e.dataTransfer.files)
            }
          }}
        >
          {isDragging && (
            <div className="drop-overlay" aria-hidden="true">
              <div className="drop-overlay-card">
                <Paperclip size={20} />
                <span>Drop code, images, PDFs, Office docs, or ZIP files</span>
              </div>
            </div>
          )}
          <div
            className="chat-thread"
            ref={threadRef}
            onScroll={handleThreadScroll}
            aria-live="polite"
          >
            <div className="chat-thread-inner">
              {isEmptyChat ? (
                <div className="welcome-hero">
                  <div className="welcome-icon" data-mode={currentMode.id}>
                    <CurrentModeIcon size={21} />
                  </div>
                  <h1 className="welcome-title">{currentMode.headline}</h1>
                  <p className="welcome-sub">{currentMode.subtitle}</p>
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
                      onPreviewImage={setPreviewImage}
                    />
                  ))}
                </div>
              )}
            </div>

            {!isEmptyChat && showScrollBtn && (
              <button
                type="button"
                className="scroll-bottom-btn"
                onClick={() => scrollToBottom('smooth')}
                aria-label="Scroll to latest message"
              >
                <ArrowDown size={15} />
              </button>
            )}
          </div>

          <div className="composer-dock">
            <div className="composer-dock-inner">
              {error && (
                <div className="alert-banner error" role="alert">
                  <AlertCircle size={16} className="alert-icon" />
                  <span className="alert-text">{error}</span>
                  {activeMessages.length > 0 && !isStreaming && (
                    <button
                      type="button"
                      className="alert-retry-btn"
                      onClick={handleRegenerate}
                    >
                      <RotateCcw size={12} />
                      <span>Retry</span>
                    </button>
                  )}
                </div>
              )}

              <form className="chat-composer" onSubmit={handleSubmit}>
                <input
                  ref={fileInputRef}
                  type="file"
                  className="sr-only-input"
                  multiple
                  onChange={handleFileInputChange}
                  aria-label="Upload files"
                />

                {isRecording && (
                  <div className="recording-bar" role="status">
                    <span className="recording-indicator">
                      <span className="recording-dot" />
                      <span>Listening</span>
                      <span className="recording-time">{formatDuration(recordingSeconds)}</span>
                    </span>
                    <div className="recording-lang-pills" role="group" aria-label="Voice language">
                      {SPEECH_LANGUAGES.map((lang) => (
                        <button
                          key={lang.id}
                          type="button"
                          className={`recording-lang-pill ${speechLang === lang.id ? 'active' : ''}`}
                          onClick={() => selectSpeechLanguage(lang.id)}
                          title={lang.title}
                        >
                          {lang.label}
                        </button>
                      ))}
                    </div>
                    <div className="recording-actions">
                      <button
                        type="button"
                        className="recording-cancel-btn"
                        onClick={() => stopRecording(true)}
                        title="Cancel recording"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="recording-done-btn"
                        onClick={() => stopRecording(false)}
                        title="Stop and transcribe speech"
                      >
                        <Check size={12} />
                        <span>Done</span>
                      </button>
                    </div>
                  </div>
                )}

                {(attachments.length > 0 || uploadingCount > 0) && (
                  <div className="composer-attachments">
                    {attachments.map((att) =>
                      att.kind === 'image' ? (
                        <div key={att.id} className="composer-att-image">
                          <img
                            src={att.data_url}
                            alt={att.name}
                            onClick={() =>
                              setPreviewImage({ url: att.data_url, prompt: att.name })
                            }
                          />
                          <button
                            type="button"
                            className="composer-att-remove"
                            onClick={() => removeAttachment(att.id)}
                            aria-label={`Remove ${att.name}`}
                          >
                            <X size={11} />
                          </button>
                        </div>
                      ) : (
                        <div key={att.id} className="composer-att-file">
                          <AttachmentFileIcon name={att.name} />
                          <span className="composer-att-name">{att.name}</span>
                          <span className="composer-att-meta">
                            {att.page_count ? `${att.page_count}p` : formatFileSize(att.sizeBytes)}
                          </span>
                          <button
                            type="button"
                            className="composer-att-file-remove"
                            onClick={() => removeAttachment(att.id)}
                            aria-label={`Remove ${att.name}`}
                          >
                            <X size={12} />
                          </button>
                        </div>
                      )
                    )}
                    {uploadingCount > 0 && (
                      <div className="composer-att-file loading">
                        <Loader2 size={13} className="spin" />
                        <span>Reading file…</span>
                      </div>
                    )}
                  </div>
                )}

                <textarea
                  ref={textareaRef}
                  rows={1}
                  className="chat-textarea"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={handleKeyDown}
                  onPaste={handlePaste}
                  placeholder={currentMode.placeholder}
                  aria-label="Message input"
                  disabled={isStreaming}
                  autoFocus
                />

                <div className="composer-toolbar">
                  <div className="mode-pills" role="group" aria-label="Assistant mode">
                    <button
                      type="button"
                      className="attach-btn"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={isStreaming || attachments.length >= MAX_ATTACHMENTS}
                      aria-label="Attach files"
                      title="Attach any file (code, images, PDF, Word, Excel, ZIP, text)"
                    >
                      <Paperclip size={14} />
                    </button>
                    {MODES.map((mode) => {
                      const Icon = mode.icon
                      const active = mode.id === selectedMode
                      return (
                        <button
                          key={mode.id}
                          type="button"
                          data-mode={mode.id}
                          title={mode.subtitle}
                          className={`mode-pill ${active ? 'active' : ''}`}
                          onClick={() => handleModeChange(mode.id)}
                          disabled={isStreaming}
                        >
                          <Icon size={13} />
                          <span>{mode.label}</span>
                        </button>
                      )
                    })}
                    {selectedMode === 'image' && (
                      <div className="aspect-pills" role="group" aria-label="Image aspect ratio">
                        {ASPECT_RATIOS.map((ratio) => (
                          <button
                            key={ratio.id}
                            type="button"
                            className={`aspect-pill ${imageAspectRatio === ratio.id ? 'active' : ''}`}
                            onClick={() => setImageAspectRatio(ratio.id)}
                            disabled={isStreaming}
                          >
                            {ratio.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="chat-composer-actions">
                    <button
                      type="button"
                      className={`mic-btn ${isRecording ? 'recording' : ''}`}
                      onClick={() => (isRecording ? stopRecording(false) : startRecording())}
                      disabled={isStreaming || isTranscribing}
                      aria-label={isRecording ? 'Stop recording' : 'Voice input (Malayalam or English)'}
                      title={
                        isTranscribing
                          ? 'Transcribing speech…'
                          : isRecording
                            ? 'Tap to finish recording'
                            : 'Speak in Malayalam or English'
                      }
                    >
                      {isTranscribing ? (
                        <Loader2 size={15} className="spin" />
                      ) : (
                        <Mic size={15} />
                      )}
                    </button>

                    {isStreaming ? (
                      <button
                        type="button"
                        className="composer-circle-btn stop"
                        onClick={stopStreaming}
                        aria-label="Stop generating"
                        title="Stop generating"
                      >
                        <Square size={12} fill="currentColor" />
                      </button>
                    ) : (
                      <button
                        type="submit"
                        className="composer-circle-btn send"
                        disabled={
                          (!prompt.trim() && attachments.length === 0) ||
                          uploadingCount > 0 ||
                          isRecording ||
                          isTranscribing
                        }
                        aria-label="Send message"
                        title="Send message"
                      >
                        <ArrowUp size={16} strokeWidth={2.4} />
                      </button>
                    )}
                  </div>
                </div>
              </form>
            </div>
          </div>
        </div>
      </main>

      <DeviceStorageModal
        isOpen={storageModalOpen}
        onClose={() => setStorageModalOpen(false)}
        profiles={profiles}
        activeProfileId={activeProfileId}
        chatsCount={chats.length}
        localFiles={localFiles}
        storageEstimate={storageEstimate}
        storageType={storageType}
        onSwitchProfile={handleSwitchProfile}
        onCreateProfile={handleCreateProfile}
        onRenameProfile={handleRenameProfile}
        onDeleteProfile={handleDeleteProfile}
        onDownloadFile={triggerFileDownload}
        onDeleteFile={handleDeleteLocalFile}
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
        onClearData={handleClearProfileData}
      />

      {previewImage && (
        <div
          className="lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Generated image preview"
          onClick={() => setPreviewImage(null)}
        >
          <div className="lightbox-content" onClick={(e) => e.stopPropagation()}>
            <div className="lightbox-bar">
              <span className="lightbox-prompt">{previewImage.prompt || 'Generated image'}</span>
              <div className="lightbox-actions">
                <a
                  href={previewImage.url}
                  download={
                    previewImage.url.startsWith('data:image/png')
                      ? 'ai-hub-image.png'
                      : 'ai-hub-image.jpg'
                  }
                  className="lightbox-btn"
                >
                  <Download size={14} />
                  <span>Download</span>
                </a>
                <button
                  type="button"
                  className="lightbox-close"
                  onClick={() => setPreviewImage(null)}
                  aria-label="Close preview"
                >
                  <X size={16} />
                </button>
              </div>
            </div>
            <img src={previewImage.url} alt={previewImage.prompt} className="lightbox-img" />
          </div>
        </div>
      )}
    </div>
  )
}
