/**
 * Client-side per-user device storage using IndexedDB (with localStorage fallback).
 *
 * Every user's chats, attachments, generated images, custom API keys, and workspace
 * preferences live strictly on their own laptop or mobile browser — never on the server.
 * Separate profiles isolate each user's files and history on shared devices.
 */

const DB_NAME = 'ai_hub_device_storage_v1'
const DB_VERSION = 1
const STORE_PROFILES = 'profiles'
const STORE_WORKSPACES = 'workspaces'
const STORE_FILES = 'files'

const ACTIVE_PROFILE_KEY = 'ai_hub_active_profile_v1'
const LEGACY_CHATS_KEY = 'ai_hub_chats_v1'
const LEGACY_KEYS_KEY = 'ai_hub_custom_keys_v1'
const FALLBACK_PREFIX = 'ai_hub_fallback_v1_'

export const DEFAULT_PROFILE_ID = 'default'
export const MAX_DEVICE_CHATS = 100

let dbPromise = null

function canUseLocalStorage() {
  try {
    return typeof window !== 'undefined' && Boolean(window.localStorage)
  } catch {
    return false
  }
}

function defaultKeys() {
  return { groq: '', gemini: '', tokenrouter: '' }
}

function defaultPreferences() {
  return {
    selectedMode: 'general',
    selectedProvider: 'groq',
    selectedModels: {},
    imageProvider: 'pollinations',
    imageModel: 'flux',
    imageAspectRatio: '1:1',
    speechLang: 'auto',
  }
}

function sanitizeKeys(raw) {
  return {
    groq: typeof raw?.groq === 'string' ? raw.groq : '',
    gemini: typeof raw?.gemini === 'string' ? raw.gemini : '',
    tokenrouter: typeof raw?.tokenrouter === 'string' ? raw.tokenrouter : '',
  }
}

function sanitizePreferences(raw) {
  const base = defaultPreferences()
  if (!raw || typeof raw !== 'object') return base
  return {
    selectedMode: typeof raw.selectedMode === 'string' ? raw.selectedMode : base.selectedMode,
    selectedProvider:
      typeof raw.selectedProvider === 'string' ? raw.selectedProvider : base.selectedProvider,
    selectedModels:
      raw.selectedModels && typeof raw.selectedModels === 'object' ? raw.selectedModels : {},
    imageProvider:
      typeof raw.imageProvider === 'string' ? raw.imageProvider : base.imageProvider,
    imageModel: typeof raw.imageModel === 'string' ? raw.imageModel : base.imageModel,
    imageAspectRatio:
      typeof raw.imageAspectRatio === 'string' ? raw.imageAspectRatio : base.imageAspectRatio,
    speechLang: typeof raw.speechLang === 'string' ? raw.speechLang : base.speechLang,
  }
}

function makeEmptyWorkspace(profileId) {
  return {
    profileId,
    chats: [],
    activeChatId: null,
    customKeys: defaultKeys(),
    preferences: defaultPreferences(),
    updatedAt: Date.now(),
  }
}

function readActiveProfileId() {
  if (!canUseLocalStorage()) return DEFAULT_PROFILE_ID
  try {
    return window.localStorage.getItem(ACTIVE_PROFILE_KEY) || DEFAULT_PROFILE_ID
  } catch {
    return DEFAULT_PROFILE_ID
  }
}

function writeActiveProfileId(profileId) {
  if (!canUseLocalStorage()) return
  try {
    window.localStorage.setItem(ACTIVE_PROFILE_KEY, profileId)
  } catch {
    // Ignore storage errors cleanly
  }
}

function idbRequest(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed'))
  })
}

function idbTransactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'))
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'))
  })
}

async function openDeviceDb() {
  if (typeof indexedDB === 'undefined') return null
  if (dbPromise) return dbPromise

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_PROFILES)) {
          db.createObjectStore(STORE_PROFILES, { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains(STORE_WORKSPACES)) {
          db.createObjectStore(STORE_WORKSPACES, { keyPath: 'profileId' })
        }
        if (!db.objectStoreNames.contains(STORE_FILES)) {
          const filesStore = db.createObjectStore(STORE_FILES, { keyPath: 'key' })
          filesStore.createIndex('byProfile', 'profileId', { unique: false })
        }
      }
      req.onsuccess = () => {
        const db = req.result
        db.onclose = () => {
          dbPromise = null
        }
        db.onversionchange = () => {
          db.close()
          dbPromise = null
        }
        resolve(db)
      }
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })

  return dbPromise
}

function readFallbackJson(name, fallbackValue) {
  if (!canUseLocalStorage()) return fallbackValue
  try {
    const raw = window.localStorage.getItem(`${FALLBACK_PREFIX}${name}`)
    return raw ? JSON.parse(raw) : fallbackValue
  } catch {
    return fallbackValue
  }
}

function writeFallbackJson(name, value) {
  if (!canUseLocalStorage()) return
  try {
    window.localStorage.setItem(`${FALLBACK_PREFIX}${name}`, JSON.stringify(value))
  } catch {
    // Best-effort fallback only
  }
}

function normalizeWorkspace(profileId, raw) {
  const chats = Array.isArray(raw?.chats)
    ? raw.chats
        .filter((c) => c && typeof c.id === 'string' && Array.isArray(c.messages))
        .slice(0, MAX_DEVICE_CHATS)
    : []
  return {
    profileId,
    chats,
    activeChatId: typeof raw?.activeChatId === 'string' ? raw.activeChatId : null,
    customKeys: sanitizeKeys(raw?.customKeys),
    preferences: sanitizePreferences(raw?.preferences),
    updatedAt: typeof raw?.updatedAt === 'number' ? raw.updatedAt : Date.now(),
  }
}

function stripLegacyAttachments(chats) {
  return chats.map((chat) => ({
    ...chat,
    messages: (chat.messages || []).map((msg) => {
      const next = { ...msg }
      if (next.attachments?.length) {
        next.attachments = next.attachments.map((att) => ({
          id: att.id,
          name: att.name,
          mime_type: att.mime_type,
          kind: att.kind,
          sizeBytes: att.sizeBytes,
          page_count: att.page_count,
          text_content: att.text_content,
          data_url: att.data_url,
        }))
      }
      return next
    }),
  }))
}

async function migrateLegacyLocalStorage(db) {
  if (!canUseLocalStorage()) return null
  let legacyChats = []
  let legacyKeys = defaultKeys()
  let hasLegacy = false

  try {
    const rawChats = window.localStorage.getItem(LEGACY_CHATS_KEY)
    if (rawChats) {
      const parsed = JSON.parse(rawChats)
      if (Array.isArray(parsed)) {
        legacyChats = stripLegacyAttachments(
          parsed.filter((c) => c && typeof c.id === 'string' && Array.isArray(c.messages))
        )
        hasLegacy = true
      }
    }
  } catch {
    // Ignore malformed legacy chats
  }

  try {
    const rawKeys = window.localStorage.getItem(LEGACY_KEYS_KEY)
    if (rawKeys) {
      legacyKeys = sanitizeKeys(JSON.parse(rawKeys))
      hasLegacy = true
    }
  } catch {
    // Ignore malformed legacy keys
  }

  if (!hasLegacy) return null

  const now = Date.now()
  const migratedWorkspace = {
    profileId: DEFAULT_PROFILE_ID,
    chats: legacyChats.slice(0, MAX_DEVICE_CHATS),
    activeChatId: legacyChats[0]?.id || null,
    customKeys: legacyKeys,
    preferences: defaultPreferences(),
    updatedAt: now,
  }

  if (db) {
    const tx = db.transaction([STORE_PROFILES, STORE_WORKSPACES, STORE_FILES], 'readwrite')
    tx.objectStore(STORE_PROFILES).put({
      id: DEFAULT_PROFILE_ID,
      name: 'My Device',
      createdAt: now,
      updatedAt: now,
    })
    tx.objectStore(STORE_WORKSPACES).put(migratedWorkspace)

    const filesStore = tx.objectStore(STORE_FILES)
    for (const chat of migratedWorkspace.chats) {
      for (const msg of chat.messages || []) {
        if (msg.imageUrl) {
          filesStore.put({
            key: `${DEFAULT_PROFILE_ID}::img-${msg.id}`,
            profileId: DEFAULT_PROFILE_ID,
            fileId: `img-${msg.id}`,
            chatId: chat.id,
            name: `${(msg.imagePrompt || 'generated-image').slice(0, 40)}.png`,
            mime_type: msg.imageUrl.startsWith('data:image/png') ? 'image/png' : 'image/jpeg',
            kind: 'image',
            sizeBytes: msg.imageUrl.length,
            data_url: msg.imageUrl,
            source: 'generated',
            createdAt: msg.createdAt || chat.updatedAt || now,
          })
        }
        for (const att of msg.attachments || []) {
          if (att?.id && (att.data_url || att.text_content)) {
            filesStore.put({
              key: `${DEFAULT_PROFILE_ID}::${att.id}`,
              profileId: DEFAULT_PROFILE_ID,
              fileId: att.id,
              chatId: chat.id,
              name: att.name || 'attachment',
              mime_type: att.mime_type || 'text/plain',
              kind: att.kind || 'text',
              sizeBytes: att.sizeBytes || 0,
              page_count: att.page_count,
              text_content: att.text_content,
              data_url: att.data_url,
              source: 'upload',
              createdAt: msg.createdAt || chat.updatedAt || now,
            })
          }
        }
      }
    }
    await idbTransactionDone(tx)
  } else {
    writeFallbackJson(`workspace_${DEFAULT_PROFILE_ID}`, migratedWorkspace)
  }

  try {
    window.localStorage.removeItem(LEGACY_CHATS_KEY)
    window.localStorage.removeItem(LEGACY_KEYS_KEY)
  } catch {
    // Ignore
  }

  return migratedWorkspace
}

export async function listLocalFiles(profileId) {
  const db = await openDeviceDb()
  if (!db) {
    const items = readFallbackJson(`files_${profileId}`, [])
    return Array.isArray(items)
      ? [...items].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      : []
  }

  const tx = db.transaction(STORE_FILES, 'readonly')
  const index = tx.objectStore(STORE_FILES).index('byProfile')
  const rows = await idbRequest(index.getAll(profileId))
  return (rows || [])
    .map((row) => ({ ...row }))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
}

async function readWorkspaceFromStore(db, profileId) {
  if (!db) {
    const raw = readFallbackJson(`workspace_${profileId}`, null)
    return raw ? normalizeWorkspace(profileId, raw) : makeEmptyWorkspace(profileId)
  }
  const tx = db.transaction(STORE_WORKSPACES, 'readonly')
  const raw = await idbRequest(tx.objectStore(STORE_WORKSPACES).get(profileId))
  return raw ? normalizeWorkspace(profileId, raw) : makeEmptyWorkspace(profileId)
}

async function listProfilesFromStore(db) {
  if (!db) {
    const list = readFallbackJson('profiles', [])
    return Array.isArray(list) ? list : []
  }
  const tx = db.transaction(STORE_PROFILES, 'readonly')
  const list = await idbRequest(tx.objectStore(STORE_PROFILES).getAll())
  return (list || []).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
}

export async function loadInitialDeviceState() {
  const db = await openDeviceDb()
  let profiles = await listProfilesFromStore(db)

  if (profiles.length === 0) {
    const migrated = await migrateLegacyLocalStorage(db)
    const now = Date.now()
    const defaultProfile = {
      id: DEFAULT_PROFILE_ID,
      name: 'My Device',
      createdAt: now,
      updatedAt: now,
    }
    if (db) {
      const tx = db.transaction(
        migrated ? STORE_PROFILES : [STORE_PROFILES, STORE_WORKSPACES],
        'readwrite'
      )
      tx.objectStore(STORE_PROFILES).put(defaultProfile)
      if (!migrated) {
        tx.objectStore(STORE_WORKSPACES).put(makeEmptyWorkspace(DEFAULT_PROFILE_ID))
      }
      await idbTransactionDone(tx)
    } else {
      writeFallbackJson('profiles', [defaultProfile])
      if (!migrated) {
        writeFallbackJson(`workspace_${DEFAULT_PROFILE_ID}`, makeEmptyWorkspace(DEFAULT_PROFILE_ID))
      }
    }
    profiles = [defaultProfile]
  }

  let activeProfileId = readActiveProfileId()
  if (!profiles.some((p) => p.id === activeProfileId)) {
    activeProfileId = profiles[0].id
    writeActiveProfileId(activeProfileId)
  }

  const workspace = await readWorkspaceFromStore(db, activeProfileId)
  const files = await listLocalFiles(activeProfileId)

  return {
    profiles,
    activeProfileId,
    workspace,
    files,
    storageType: db ? 'indexeddb' : 'localstorage',
  }
}

export async function saveWorkspaceState(profileId, workspace) {
  const payload = {
    profileId,
    chats: (workspace.chats || []).slice(0, MAX_DEVICE_CHATS),
    activeChatId: workspace.activeChatId || null,
    customKeys: sanitizeKeys(workspace.customKeys),
    preferences: sanitizePreferences(workspace.preferences),
    updatedAt: Date.now(),
  }

  const db = await openDeviceDb()
  if (!db) {
    writeFallbackJson(`workspace_${profileId}`, payload)
    return
  }

  try {
    const tx = db.transaction(STORE_WORKSPACES, 'readwrite')
    tx.objectStore(STORE_WORKSPACES).put(payload)
    await idbTransactionDone(tx)
  } catch {
    // If a gigantic attachment ever hit quota inside workspace, keep text metadata cleanly
    const compactChats = payload.chats.map((c) => ({
      ...c,
      messages: (c.messages || []).map((m) => ({
        ...m,
        attachments: (m.attachments || []).map((att) => ({
          id: att.id,
          name: att.name,
          mime_type: att.mime_type,
          kind: att.kind,
          sizeBytes: att.sizeBytes,
          page_count: att.page_count,
          text_content:
            typeof att.text_content === 'string' ? att.text_content.slice(0, 80_000) : undefined,
          data_url: att.data_url,
        })),
      })),
    }))
    try {
      const tx = db.transaction(STORE_WORKSPACES, 'readwrite')
      tx.objectStore(STORE_WORKSPACES).put({ ...payload, chats: compactChats })
      await idbTransactionDone(tx)
    } catch {
      writeFallbackJson(`workspace_${profileId}`, { ...payload, chats: compactChats })
    }
  }
}

export async function saveLocalFileRecord(profileId, record) {
  const cleanRecord = {
    key: `${profileId}::${record.fileId}`,
    profileId,
    fileId: record.fileId,
    chatId: record.chatId || null,
    name: record.name || 'file',
    mime_type: record.mime_type || 'application/octet-stream',
    kind: record.kind || 'text',
    sizeBytes: Number(record.sizeBytes) || 0,
    page_count: record.page_count,
    text_content: record.text_content,
    data_url: record.data_url,
    rawBuffer: record.rawBuffer instanceof ArrayBuffer ? record.rawBuffer : undefined,
    source: record.source === 'generated' ? 'generated' : 'upload',
    createdAt: record.createdAt || Date.now(),
  }

  const db = await openDeviceDb()
  if (!db) {
    const current = readFallbackJson(`files_${profileId}`, [])
    const withoutRaw = { ...cleanRecord, rawBuffer: undefined }
    const next = [withoutRaw, ...current.filter((f) => f.fileId !== cleanRecord.fileId)].slice(
      0,
      100
    )
    writeFallbackJson(`files_${profileId}`, next)
    return withoutRaw
  }

  try {
    const tx = db.transaction(STORE_FILES, 'readwrite')
    tx.objectStore(STORE_FILES).put(cleanRecord)
    await idbTransactionDone(tx)
    return cleanRecord
  } catch {
    // Fallback without large binary buffer if device quota is tight
    const compactRecord = { ...cleanRecord, rawBuffer: undefined }
    try {
      const tx = db.transaction(STORE_FILES, 'readwrite')
      tx.objectStore(STORE_FILES).put(compactRecord)
      await idbTransactionDone(tx)
    } catch {
      // Best-effort storage only
    }
    return compactRecord
  }
}

export async function deleteLocalFileRecord(profileId, fileId) {
  const db = await openDeviceDb()
  if (!db) {
    const current = readFallbackJson(`files_${profileId}`, [])
    writeFallbackJson(
      `files_${profileId}`,
      current.filter((f) => f.fileId !== fileId)
    )
    return
  }
  const tx = db.transaction(STORE_FILES, 'readwrite')
  tx.objectStore(STORE_FILES).delete(`${profileId}::${fileId}`)
  await idbTransactionDone(tx)
}

export async function deleteChatFiles(profileId, chatId) {
  if (!chatId) return
  const db = await openDeviceDb()
  if (!db) {
    const current = readFallbackJson(`files_${profileId}`, [])
    writeFallbackJson(
      `files_${profileId}`,
      current.filter((f) => f.chatId !== chatId)
    )
    return
  }
  const tx = db.transaction(STORE_FILES, 'readwrite')
  const store = tx.objectStore(STORE_FILES)
  const rows = await idbRequest(store.index('byProfile').getAll(profileId))
  for (const row of rows || []) {
    if (row.chatId === chatId) {
      store.delete(row.key)
    }
  }
  await idbTransactionDone(tx)
}

export async function updateFileRecordsChatId(profileId, fileIds, chatId) {
  if (!chatId || !Array.isArray(fileIds) || fileIds.length === 0) return
  const db = await openDeviceDb()
  if (!db) {
    const idSet = new Set(fileIds)
    const current = readFallbackJson(`files_${profileId}`, [])
    writeFallbackJson(
      `files_${profileId}`,
      current.map((f) => (idSet.has(f.fileId) ? { ...f, chatId } : f))
    )
    return
  }
  const tx = db.transaction(STORE_FILES, 'readwrite')
  const store = tx.objectStore(STORE_FILES)
  for (const fileId of fileIds) {
    const row = await idbRequest(store.get(`${profileId}::${fileId}`))
    if (row) {
      store.put({ ...row, chatId })
    }
  }
  await idbTransactionDone(tx)
}

export async function createLocalProfile(name) {
  const cleanName = (name || '').trim().slice(0, 32) || 'New User'
  const now = Date.now()
  const profile = {
    id: `user-${now}-${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    createdAt: now,
    updatedAt: now,
  }
  const workspace = makeEmptyWorkspace(profile.id)

  const db = await openDeviceDb()
  if (db) {
    const tx = db.transaction([STORE_PROFILES, STORE_WORKSPACES], 'readwrite')
    tx.objectStore(STORE_PROFILES).put(profile)
    tx.objectStore(STORE_WORKSPACES).put(workspace)
    await idbTransactionDone(tx)
  } else {
    const current = readFallbackJson('profiles', [])
    writeFallbackJson('profiles', [...current, profile])
    writeFallbackJson(`workspace_${profile.id}`, workspace)
  }

  writeActiveProfileId(profile.id)
  const profiles = await listProfilesFromStore(db)
  return {
    profiles,
    activeProfileId: profile.id,
    workspace,
    files: [],
  }
}

export async function switchLocalProfile(profileId) {
  const db = await openDeviceDb()
  const profiles = await listProfilesFromStore(db)
  const target = profiles.find((p) => p.id === profileId) || profiles[0]
  if (!target) return loadInitialDeviceState()

  writeActiveProfileId(target.id)
  const workspace = await readWorkspaceFromStore(db, target.id)
  const files = await listLocalFiles(target.id)
  return {
    profiles,
    activeProfileId: target.id,
    workspace,
    files,
  }
}

export async function renameLocalProfile(profileId, newName) {
  const cleanName = (newName || '').trim().slice(0, 32)
  if (!cleanName) return null
  const db = await openDeviceDb()
  if (db) {
    const tx = db.transaction(STORE_PROFILES, 'readwrite')
    const store = tx.objectStore(STORE_PROFILES)
    const existing = await idbRequest(store.get(profileId))
    if (existing) {
      store.put({ ...existing, name: cleanName, updatedAt: Date.now() })
    }
    await idbTransactionDone(tx)
  } else {
    const profiles = readFallbackJson('profiles', []).map((p) =>
      p.id === profileId ? { ...p, name: cleanName, updatedAt: Date.now() } : p
    )
    writeFallbackJson('profiles', profiles)
  }
  return listProfilesFromStore(db)
}

async function deleteAllProfileFiles(db, profileId) {
  if (!db) {
    if (canUseLocalStorage()) {
      window.localStorage.removeItem(`${FALLBACK_PREFIX}files_${profileId}`)
    }
    return
  }
  const tx = db.transaction(STORE_FILES, 'readwrite')
  const store = tx.objectStore(STORE_FILES)
  const keys = await idbRequest(store.index('byProfile').getAllKeys(profileId))
  for (const key of keys || []) {
    store.delete(key)
  }
  await idbTransactionDone(tx)
}

export async function deleteLocalProfile(profileId) {
  const db = await openDeviceDb()
  const existing = await listProfilesFromStore(db)
  if (existing.length <= 1) {
    return null
  }

  await deleteAllProfileFiles(db, profileId)

  if (db) {
    const tx = db.transaction([STORE_PROFILES, STORE_WORKSPACES], 'readwrite')
    tx.objectStore(STORE_PROFILES).delete(profileId)
    tx.objectStore(STORE_WORKSPACES).delete(profileId)
    await idbTransactionDone(tx)
  } else {
    writeFallbackJson(
      'profiles',
      existing.filter((p) => p.id !== profileId)
    )
    if (canUseLocalStorage()) {
      window.localStorage.removeItem(`${FALLBACK_PREFIX}workspace_${profileId}`)
    }
  }

  const remaining = await listProfilesFromStore(db)
  const nextId = remaining[0]?.id || DEFAULT_PROFILE_ID
  writeActiveProfileId(nextId)
  const workspace = await readWorkspaceFromStore(db, nextId)
  const files = await listLocalFiles(nextId)
  return {
    profiles: remaining,
    activeProfileId: nextId,
    workspace,
    files,
  }
}

export async function clearLocalProfileData(profileId, currentWorkspace) {
  const db = await openDeviceDb()
  await deleteAllProfileFiles(db, profileId)
  const clearedWorkspace = {
    ...makeEmptyWorkspace(profileId),
    customKeys: sanitizeKeys(currentWorkspace?.customKeys),
    preferences: sanitizePreferences(currentWorkspace?.preferences),
  }
  await saveWorkspaceState(profileId, clearedWorkspace)
  return {
    workspace: clearedWorkspace,
    files: [],
  }
}

export function triggerFileDownload(fileRecord) {
  if (typeof document === 'undefined' || !fileRecord) return false

  let href = ''
  let revokeAfter = false

  if (fileRecord.rawBuffer instanceof ArrayBuffer) {
    const blob = new Blob([fileRecord.rawBuffer], {
      type: fileRecord.mime_type || 'application/octet-stream',
    })
    href = URL.createObjectURL(blob)
    revokeAfter = true
  } else if (fileRecord.data_url) {
    href = fileRecord.data_url
  } else if (typeof fileRecord.text_content === 'string') {
    const blob = new Blob([fileRecord.text_content], {
      type: fileRecord.mime_type || 'text/plain;charset=utf-8',
    })
    href = URL.createObjectURL(blob)
    revokeAfter = true
  } else {
    return false
  }

  const a = document.createElement('a')
  a.href = href
  a.download = fileRecord.name || 'download'
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  if (revokeAfter) {
    setTimeout(() => URL.revokeObjectURL(href), 1500)
  }
  return true
}

function arrayBufferToBase64Local(buffer) {
  const bytes = new Uint8Array(buffer)
  const chunkSize = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function base64ToArrayBufferLocal(b64) {
  const binary = atob(b64)
  const len = binary.length
  const bytes = new Uint8Array(len)
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes.buffer
}

export function exportUserWorkspaceFile(profile, workspace, files) {
  const safeSlug = (profile?.name || 'my-device')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'my-device'

  const portableFiles = (files || []).map((f) => ({
    fileId: f.fileId,
    chatId: f.chatId,
    name: f.name,
    mime_type: f.mime_type,
    kind: f.kind,
    sizeBytes: f.sizeBytes,
    page_count: f.page_count,
    text_content: f.text_content,
    data_url: f.data_url,
    rawBase64: f.rawBuffer instanceof ArrayBuffer ? arrayBufferToBase64Local(f.rawBuffer) : undefined,
    source: f.source,
    createdAt: f.createdAt,
  }))

  const payload = {
    app: 'AI Productivity Hub',
    version: 1,
    exportedAt: new Date().toISOString(),
    profileName: profile?.name || 'My Device',
    chats: workspace?.chats || [],
    preferences: sanitizePreferences(workspace?.preferences),
    files: portableFiles,
  }

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `ai-hub-${safeSlug}-${new Date().toISOString().slice(0, 10)}.json`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

export async function importUserWorkspaceFile(jsonText) {
  const parsed = JSON.parse(jsonText)
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.chats)) {
    throw new Error('Invalid AI Productivity Hub backup file.')
  }

  const label = typeof parsed.profileName === 'string' && parsed.profileName.trim()
    ? parsed.profileName.trim().slice(0, 24)
    : 'Imported'
  const created = await createLocalProfile(`${label} (Imported)`.slice(0, 32))
  const profileId = created.activeProfileId

  const importedWorkspace = {
    profileId,
    chats: parsed.chats
      .filter((c) => c && typeof c.id === 'string' && Array.isArray(c.messages))
      .slice(0, MAX_DEVICE_CHATS),
    activeChatId: parsed.chats[0]?.id || null,
    customKeys: defaultKeys(),
    preferences: sanitizePreferences(parsed.preferences),
    updatedAt: Date.now(),
  }

  await saveWorkspaceState(profileId, importedWorkspace)

  const importedFiles = Array.isArray(parsed.files) ? parsed.files : []
  for (const f of importedFiles) {
    if (!f || !f.name) continue
    await saveLocalFileRecord(profileId, {
      fileId: f.fileId || `imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      chatId: f.chatId || null,
      name: f.name,
      mime_type: f.mime_type || 'application/octet-stream',
      kind: f.kind || 'text',
      sizeBytes: f.sizeBytes || 0,
      page_count: f.page_count,
      text_content: f.text_content,
      data_url: f.data_url,
      rawBuffer: typeof f.rawBase64 === 'string' ? base64ToArrayBufferLocal(f.rawBase64) : undefined,
      source: f.source === 'generated' ? 'generated' : 'upload',
      createdAt: f.createdAt || Date.now(),
    })
  }

  return switchLocalProfile(profileId)
}

export async function estimateDeviceStorage(workspace, files) {
  let profileBytes = 0
  try {
    profileBytes += new Blob([JSON.stringify(workspace?.chats || [])]).size
  } catch {
    // Ignore estimation error
  }
  for (const f of files || []) {
    if (f.rawBuffer instanceof ArrayBuffer) {
      profileBytes += f.rawBuffer.byteLength
    } else if (f.data_url) {
      profileBytes += f.data_url.length
    } else if (f.text_content) {
      profileBytes += f.text_content.length
    }
  }

  let browserQuota = null
  let browserUsage = null
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate()
      browserQuota = est?.quota ?? null
      browserUsage = est?.usage ?? null
    } catch {
      // Ignore
    }
  }

  return {
    profileBytes,
    browserQuota,
    browserUsage,
  }
}
