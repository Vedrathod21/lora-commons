import { useState, useEffect, useCallback, useMemo } from 'react'
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls.tsx'
import './index.css'

const API = import.meta.env.VITE_API_URL || ''

type SafetensorsInfo = {
  valid: boolean
  error?: string
  header_bytes: number
  tensor_count: number
  dtypes: string[]
  sample_keys: string[]
  inferred_architecture: string
  is_placeholder: boolean
  metadata: Record<string, unknown>
}

type SignatureVerification = {
  signed: boolean
  valid: boolean
  key_id: string | null
  reason: string
}

type Model = {
  id: string
  name: string
  type: string
  base_model: string
  creator: string
  license?: string
  commercial_use?: boolean
  status?: string
  signature_valid?: boolean
  source_node?: string
  file_hash: string
  created_at: string
  size_bytes: number
  safetensors_info?: SafetensorsInfo | null
}

type ModelDetail = {
  entry: Model
  manifest: Record<string, unknown>
  safetensors_info?: SafetensorsInfo | null
  signature_verification?: SignatureVerification
}

type LocalNodeInfo = {
  id: string
  name: string
  url: string
  status: string
  key_id: string
  public_key: string
  models: number
}

type PeerNodeInfo = {
  node_id: string
  name: string
  url: string
  trust_level: string
  status: string
  public_key: string
  model_count: number
  last_sync_at: string | null
  last_error: string | null
}

type FederatedModelInfo = {
  uid: string
  node_id: string
  node_name: string
  remote_model_id: string
  name: string
  type: string
  base_model: string
  creator: string
  license: string
  commercial_use: boolean
  file_hash: string
  size_bytes: number
  signature_valid: boolean
  download_url: string
  manifest_url: string
  synced_at: string
}

type Dataset = {
  id: string
  name: string
  count: number
  total_bytes?: number
  files: string[]
  created_at?: string
}

type DatasetReadiness = {
  dataset_id: string
  image_count: number
  captioned_count: number
  duplicate_count: number
  low_res_count: number
  readiness_score: number
  warnings: string[]
  images: Array<{
    filename: string
    format: string
    width: number | null
    height: number | null
    size_bytes: number
    sha256: string
    caption: string
    duplicate_of?: string
  }>
}

type Job = {
  job_id: string
  status: string
  mode?: string
  worker_id?: string | null
  progress: number
  message: string
  logs?: string[]
  model_id?: string | null
  license_warnings?: string[]
  created_at?: string
}

type WorkerInfo = {
  worker_id: string
  name: string
  hardware: { gpu?: string; vram_gb?: number | null; backend?: string }
  status: string
  last_seen_at: string
}

type ComposerResult = {
  composition: Array<{
    id: string
    name: string
    type: string
    base_model: string
    base_family: string
    license: string
    commercial_use: boolean
    weight: number
    trigger_word?: string
  }>
  compatible: boolean
  base_model_families: string[]
  warnings: string[]
  a1111_prompt: string
  comfyui_recipe: Record<string, unknown>
  note: string
}

type DecisionOutcome = 'ALLOW' | 'WARN' | 'BLOCK' | 'REVIEW_REQUIRED'

type OperationType =
  | 'local_composition'
  | 'saving_recipe'
  | 'weight_export'
  | 'model_publishing'
  | 'commercial_use'
  | 'redistribution'

type TriStatePermission = boolean | 'unknown'

type RightsEvaluation = {
  evaluation_id: string
  engine_version: string
  evaluated_at: string
  requested_operation: OperationType
  strict_trust: boolean
  overall_decision: DecisionOutcome
  requested_operation_decision: DecisionOutcome
  technical_compatibility: {
    compatible: boolean
    base_model_families: string[]
    tensor_checks: Array<{
      adapter_id: string
      name: string
      valid: boolean
      inferred_architecture: string
      is_placeholder: boolean
      tensor_count: number
      error?: string
    }>
    notes: string[]
  }
  licensing_compatibility: {
    decision: DecisionOutcome
    commercial_use_allowed: TriStatePermission
    redistribution_allowed: TriStatePermission
    derivatives_allowed: TriStatePermission
    share_alike_obligations: string[]
    attribution_obligations: Array<{
      adapter_id: string
      name: string
      creator: string
      license: string
      text: string
    }>
    conflicts: string[]
    warnings: string[]
    missing_information: string[]
    required_user_actions: string[]
  }
  operations: Record<
    OperationType,
    {
      operation: OperationType
      label: string
      decision: DecisionOutcome
      allowed: boolean
      requires_acknowledgement: boolean
      reasons: string[]
      required_actions: string[]
      obligations: string[]
    }
  >
  adapters: Array<{
    source_adapter_id: string
    name: string
    creator: string
    original_license_id: string
    normalized_license_id: string
    license_family: string
    base_model: string
    base_family: string
    weight: number
    permissions: {
      personal_use: TriStatePermission
      commercial_use: TriStatePermission
      redistribution: TriStatePermission
      derivatives: TriStatePermission
      modification: TriStatePermission
    }
    verification: {
      manifest_present: boolean
      hash_verified: boolean
      signature_status: 'valid' | 'unsigned' | 'invalid' | 'missing_manifest'
      signature_key_id: string | null
      signature_reason: string
    }
    evaluation_result: DecisionOutcome
    reasoning: string[]
    confidence: 'high' | 'medium' | 'low'
    missing_information: string[]
    required_user_actions: string[]
  }>
  required_acknowledgements: Array<{
    id: string
    category: string
    label: string
    required: boolean
  }>
  can_create_composition: boolean
}

type SavedCompositionItem = {
  composition_id: string
  evaluation_id: string
  name: string
  creator: string
  base_model: string
  requested_operation: OperationType
  overall_decision: DecisionOutcome
  manifest_version: string
  manifest_hash: string
  a1111_prompt: string
  created_at: string
}

type CreatedCompositionResponse = {
  composition_id: string
  evaluation_id: string
  manifest_version: string
  manifest_hash: string
  a1111_prompt: string
  overall_decision: DecisionOutcome
  manifest: Record<string, unknown>
}

type ManifestValidationReport = {
  valid: boolean
  manifest_version: string
  artifact_type: string
  errors: string[]
  warnings: string[]
  signature_verification: SignatureVerification & { attestation_note: string }
  hash_verification: {
    checked: boolean
    valid: boolean | null
    reason: string
  }
}

function decisionBadgeClass(decision: DecisionOutcome): string {
  if (decision === 'ALLOW') return 'success'
  if (decision === 'BLOCK') return 'danger'
  return 'warn'
}

function formatPerm(v: TriStatePermission): string {
  if (v === true) return 'Allowed'
  if (v === false) return 'Prohibited'
  return 'Unknown'
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function extractApiError(raw: string, fallback: string): string {
  try {
    const parsed = JSON.parse(raw) as { detail?: string; message?: string }
    return parsed.detail || parsed.message || fallback
  } catch {
    return raw || fallback
  }
}

function App() {
  const [page, setPage] = useState<'home' | 'train' | 'library' | 'composer' | 'federation'>('home')
  const [models, setModels] = useState<Model[]>([])
  const [datasets, setDatasets] = useState<Dataset[]>([])
  const [jobs, setJobs] = useState<Job[]>([])
  const [workers, setWorkers] = useState<WorkerInfo[]>([])
  const [localNode, setLocalNode] = useState<LocalNodeInfo | null>(null)
  const [peerNodes, setPeerNodes] = useState<PeerNodeInfo[]>([])
  const [federatedModels, setFederatedModels] = useState<FederatedModelInfo[]>([])
  const [health, setHealth] = useState<string>('checking...')
  const [job, setJob] = useState<Job | null>(null)
  const [uploading, setUploading] = useState(false)
  const [training, setTraining] = useState(false)
  const [uploadNotice, setUploadNotice] = useState('')

  // Dataset upload & workbench state
  const [datasetName, setDatasetName] = useState('My Character Dataset')
  const [files, setFiles] = useState<FileList | null>(null)
  const [activeDatasetDetail, setActiveDatasetDetail] = useState<{ dataset: Dataset; readiness: DatasetReadiness } | null>(null)
  const [captionEdits, setCaptionEdits] = useState<Record<string, string>>({})
  const [bulkPrefix, setBulkPrefix] = useState('')
  const [savingCaptions, setSavingCaptions] = useState(false)

  // Training & Rights state
  const [loraName, setLoraName] = useState('My Character LoRA')
  const [selectedDataset, setSelectedDataset] = useState('')
  const [trainMode, setTrainMode] = useState<'mock' | 'worker'>('mock')
  const [loraType, setLoraType] = useState<'character' | 'style' | 'concept'>('character')
  const [baseModel, setBaseModel] = useState('stabilityai/stable-diffusion-xl-base-1.0')
  const [rank, setRank] = useState(16)
  const [steps, setSteps] = useState(500)
  const [triggerWord, setTriggerWord] = useState('')
  const [creatorName, setCreatorName] = useState('LoRA Commons User')
  const [license, setLicense] = useState('CC-BY-4.0')
  const [commercialUse, setCommercialUse] = useState(false)
  const [allowDerivatives, setAllowDerivatives] = useState(true)
  const [attributionRequired, setAttributionRequired] = useState(true)

  // Worker pairing state
  const [newWorkerName, setNewWorkerName] = useState('Home RTX Workstation')
  const [pairedToken, setPairedToken] = useState<{ worker_id: string; name: string; token: string } | null>(null)

  // Library search/filter & modal state
  const [searchQuery, setSearchQuery] = useState('')
  const [typeFilter, setTypeFilter] = useState('all')
  const [commercialFilter, setCommercialFilter] = useState(false)
  const [inspectedModel, setInspectedModel] = useState<ModelDetail | null>(null)
  const [withdrawReason, setWithdrawReason] = useState('')
  const [trustActionBusy, setTrustActionBusy] = useState(false)
  const [inspectFileResult, setInspectFileResult] = useState<Record<string, unknown> | null>(null)
  const [inspectingFile, setInspectingFile] = useState(false)

  // Federation state
  const [peerUrl, setPeerUrl] = useState('')
  const [peerName, setPeerName] = useState('')
  const [peerTrust, setPeerTrust] = useState<'community' | 'verified' | 'sandbox'>('community')
  const [fedSearch, setFedSearch] = useState('')
  const [fedBusy, setFedBusy] = useState(false)
  const [fedNotice, setFedNotice] = useState('')

  // Composer & RACE state
  const [composerWeights, setComposerWeights] = useState<Record<string, number>>({})
  const [composerResult, setComposerResult] = useState<ComposerResult | null>(null)
  const [requestedOperation, setRequestedOperation] = useState<OperationType>('local_composition')
  const [strictTrust, setStrictTrust] = useState(false)
  const [compositionName, setCompositionName] = useState('Composed LoRA Recipe')
  const [compositionCreator, setCompositionCreator] = useState('LoRA Commons User')
  const [raceEvaluation, setRaceEvaluation] = useState<RightsEvaluation | null>(null)
  const [raceLoading, setRaceLoading] = useState(false)
  const [raceAcks, setRaceAcks] = useState<Record<string, boolean>>({})
  const [creatingManifest, setCreatingManifest] = useState(false)
  const [createdComposition, setCreatedComposition] = useState<CreatedCompositionResponse | null>(null)
  const [savedCompositions, setSavedCompositions] = useState<SavedCompositionItem[]>([])
  const [inspectedProvenance, setInspectedProvenance] = useState<Record<string, unknown> | null>(null)
  const [manifestValidation, setManifestValidation] = useState<ManifestValidationReport | null>(null)
  const [copiedPrompt, setCopiedPrompt] = useState(false)
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    try {
      const [h, m, d, j, w, fn, fm, rc] = await Promise.all([
        fetch(`${API}/health`).then(r => r.json()),
        fetch(`${API}/models`).then(r => r.json()),
        fetch(`${API}/datasets`).then(r => r.json()),
        fetch(`${API}/jobs`).then(r => r.json()),
        fetch(`${API}/workers`).then(r => r.json()),
        fetch(`${API}/federation/nodes`).then(r => r.json()),
        fetch(`${API}/federation/models`).then(r => r.json()),
        fetch(`${API}/rights/compositions`).then(r => (r.ok ? r.json() : { compositions: [] })),
      ])
      setHealth(h.status)
      setModels(m.models || [])
      setDatasets(d.datasets || [])
      setJobs(j.jobs || [])
      setWorkers(w.workers || [])
      setLocalNode(fn.local_node || null)
      setPeerNodes(fn.peers || [])
      setFederatedModels(fm.models || [])
      setSavedCompositions(rc.compositions || [])
    } catch {
      setHealth('offline')
    }
  }, [])

  useEffect(() => {
    refresh()
    const t = setInterval(refresh, 8000)
    return () => clearInterval(t)
  }, [refresh])

  // Subscribe to SSE stream when viewing an active queued/running job
  useEffect(() => {
    if (!job || (job.status !== 'queued' && job.status !== 'running')) return
    const es = new EventSource(`${API}/jobs/${job.job_id}/events`)
    const handleJobEvent = (evt: MessageEvent) => {
      try {
        const updated = JSON.parse(evt.data) as Job
        setJob(updated)
        if (updated.status === 'completed' || updated.status === 'failed') {
          es.close()
          void refresh()
        }
      } catch {
        // ignore parse errors
      }
    }
    es.addEventListener('job', handleJobEvent as EventListener)
    es.onerror = () => {
      es.close()
    }
    return () => es.close()
  }, [job?.job_id, job?.status, refresh])

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault()
    if (!files || files.length === 0) return
    setUploading(true)
    setError('')
    setUploadNotice('')
    const fd = new FormData()
    fd.append('name', datasetName)
    Array.from(files).forEach(f => fd.append('files', f))
    try {
      const r = await fetch(`${API}/datasets/upload`, { method: 'POST', body: fd })
      const text = await r.text()
      if (!r.ok) throw new Error(extractApiError(text, 'Upload failed'))
      const data = JSON.parse(text) as { dataset_id: string; count: number; rejected?: string[] }
      setSelectedDataset(data.dataset_id)
      const skipped = data.rejected && data.rejected.length > 0
        ? ` (${data.rejected.length} invalid file(s) skipped)`
        : ''
      setUploadNotice(`Dataset ${data.dataset_id} saved with ${data.count} valid image(s)${skipped}.`)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed')
    } finally {
      setUploading(false)
    }
  }

  async function openDatasetWorkbench(datasetId: string) {
    setError('')
    try {
      const r = await fetch(`${API}/datasets/${datasetId}/details`)
      const text = await r.text()
      if (!r.ok) throw new Error(extractApiError(text, 'Failed to load dataset details'))
      const data = JSON.parse(text) as { dataset: Dataset; readiness: DatasetReadiness }
      setActiveDatasetDetail(data)
      const capMap: Record<string, string> = {}
      for (const img of data.readiness.images) {
        capMap[img.filename] = img.caption
      }
      setCaptionEdits(capMap)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to inspect dataset')
    }
  }

  async function saveDatasetCaptions() {
    if (!activeDatasetDetail) return
    setSavingCaptions(true)
    setError('')
    try {
      const r = await fetch(`${API}/datasets/${activeDatasetDetail.dataset.id}/captions`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ captions: captionEdits }),
      })
      if (!r.ok) throw new Error(extractApiError(await r.text(), 'Failed to save captions'))
      await openDatasetWorkbench(activeDatasetDetail.dataset.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save captions')
    } finally {
      setSavingCaptions(false)
    }
  }

  function applyBulkTriggerPrefix() {
    const prefix = bulkPrefix.trim()
    if (!prefix || !activeDatasetDetail) return
    setCaptionEdits(prev => {
      const next = { ...prev }
      for (const img of activeDatasetDetail.readiness.images) {
        const cur = (next[img.filename] ?? '').trim()
        if (!cur) {
          next[img.filename] = prefix
        } else if (!cur.startsWith(prefix)) {
          next[img.filename] = `${prefix}, ${cur}`
        }
      }
      return next
    })
  }

  async function handleDeleteDataset(id: string) {
    setError('')
    try {
      const r = await fetch(`${API}/datasets/${id}`, { method: 'DELETE' })
      if (!r.ok) throw new Error(extractApiError(await r.text(), 'Delete failed'))
      if (selectedDataset === id) setSelectedDataset('')
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed')
    }
  }

  async function handleTrain(e: React.FormEvent) {
    e.preventDefault()
    if (!selectedDataset) {
      setError('Select or upload a dataset first')
      return
    }
    setTraining(true)
    setError('')
    setJob(null)
    try {
      const r = await fetch(`${API}/train`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: loraName,
          dataset_id: selectedDataset,
          mode: trainMode,
          type: loraType,
          rank,
          alpha: rank,
          steps,
          base_model: baseModel,
          trigger_word: triggerWord,
          creator: creatorName,
          license,
          attribution_required: attributionRequired,
          permissions: {
            personal_use: true,
            commercial_use: commercialUse,
            redistribution: true,
            derivatives: allowDerivatives,
          },
        }),
      })
      const text = await r.text()
      if (!r.ok) throw new Error(extractApiError(text, 'Training failed'))
      const data = JSON.parse(text) as Job
      setJob(data)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Training failed')
    } finally {
      setTraining(false)
    }
  }

  async function handleRegisterWorker(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    try {
      const r = await fetch(`${API}/workers/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newWorkerName }),
      })
      const text = await r.text()
      if (!r.ok) throw new Error(extractApiError(text, 'Failed to register worker'))
      const data = JSON.parse(text) as { worker_id: string; name: string; token: string }
      setPairedToken(data)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register worker')
    }
  }

  async function handleRevokeWorker(workerId: string) {
    setError('')
    try {
      const r = await fetch(`${API}/workers/${workerId}`, { method: 'DELETE' })
      if (!r.ok) throw new Error(extractApiError(await r.text(), 'Failed to revoke worker'))
      if (pairedToken?.worker_id === workerId) setPairedToken(null)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke worker')
    }
  }

  async function openModelDetail(modelId: string) {
    setError('')
    setWithdrawReason('')
    setManifestValidation(null)
    setInspectedProvenance(null)
    try {
      const r = await fetch(`${API}/models/${modelId}`)
      const text = await r.text()
      if (!r.ok) throw new Error(extractApiError(text, 'Failed to load model details'))
      setInspectedModel(JSON.parse(text) as ModelDetail)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load model details')
    }
  }

  async function handleValidateModelManifest(detail: ModelDetail) {
    setTrustActionBusy(true)
    setError('')
    try {
      const r = await fetch(`${API}/rights/validate-manifest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          manifest: detail.manifest,
          model_id: detail.entry.id,
        }),
      })
      const text = await r.text()
      if (!r.ok) throw new Error(extractApiError(text, 'Manifest validation failed'))
      setManifestValidation(JSON.parse(text) as ManifestValidationReport)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Manifest validation failed')
    } finally {
      setTrustActionBusy(false)
    }
  }

  async function handleInspectProvenance(artifactId: string) {
    setError('')
    try {
      const r = await fetch(`${API}/rights/provenance/${artifactId}`)
      const text = await r.text()
      if (!r.ok) throw new Error(extractApiError(text, 'Failed to load provenance'))
      setInspectedProvenance(JSON.parse(text) as Record<string, unknown>)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load provenance')
    }
  }

  async function handleSignModel(modelId: string) {
    setTrustActionBusy(true)
    setError('')
    try {
      const r = await fetch(`${API}/models/${modelId}/sign`, { method: 'POST' })
      const text = await r.text()
      if (!r.ok) throw new Error(extractApiError(text, 'Failed to sign manifest'))
      setInspectedModel(JSON.parse(text) as ModelDetail)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to sign manifest')
    } finally {
      setTrustActionBusy(false)
    }
  }

  async function handleWithdrawModel(modelId: string) {
    setTrustActionBusy(true)
    setError('')
    try {
      const r = await fetch(`${API}/models/${modelId}/withdraw`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: withdrawReason }),
      })
      const text = await r.text()
      if (!r.ok) throw new Error(extractApiError(text, 'Failed to withdraw model'))
      setInspectedModel(JSON.parse(text) as ModelDetail)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to withdraw model')
    } finally {
      setTrustActionBusy(false)
    }
  }

  async function handleAddPeerNode(e: React.FormEvent) {
    e.preventDefault()
    if (!peerUrl.trim()) return
    setFedBusy(true)
    setError('')
    setFedNotice('')
    try {
      const r = await fetch(`${API}/federation/nodes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: peerUrl.trim(), name: peerName.trim(), trust_level: peerTrust }),
      })
      const text = await r.text()
      if (!r.ok) throw new Error(extractApiError(text, 'Failed to connect peer node'))
      const data = JSON.parse(text) as { node: PeerNodeInfo; synced_models: number; sync_error: string | null }
      setPeerUrl('')
      setPeerName('')
      setFedNotice(
        data.sync_error
          ? `Peer saved (${data.node.name}), sync reported: ${data.sync_error}`
          : `Connected ${data.node.name} and synced ${data.synced_models} model(s).`
      )
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect peer node')
    } finally {
      setFedBusy(false)
    }
  }

  async function handleSyncPeerNode(nodeId: string) {
    setFedBusy(true)
    setError('')
    setFedNotice('')
    try {
      const r = await fetch(`${API}/federation/nodes/${nodeId}/sync`, { method: 'POST' })
      const text = await r.text()
      if (!r.ok) throw new Error(extractApiError(text, 'Sync failed'))
      const data = JSON.parse(text) as { node: PeerNodeInfo; synced_models: number; error: string | null }
      setFedNotice(
        data.error
          ? `${data.node.name}: ${data.error}`
          : `Synced ${data.synced_models} model(s) from ${data.node.name}.`
      )
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync failed')
    } finally {
      setFedBusy(false)
    }
  }

  async function handleDeletePeerNode(nodeId: string) {
    setError('')
    try {
      const r = await fetch(`${API}/federation/nodes/${nodeId}`, { method: 'DELETE' })
      if (!r.ok) throw new Error(extractApiError(await r.text(), 'Failed to remove node'))
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove node')
    }
  }

  async function handleMirrorFederatedModel(uid: string) {
    setFedBusy(true)
    setError('')
    setFedNotice('')
    try {
      const r = await fetch(`${API}/federation/models/${uid}/mirror`, { method: 'POST' })
      const text = await r.text()
      if (!r.ok) throw new Error(extractApiError(text, 'Mirror failed'))
      const data = JSON.parse(text) as { entry: Model }
      setFedNotice(`Verified SHA-256 and mirrored "${data.entry.name}" into local library (${data.entry.id}).`)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mirror failed')
    } finally {
      setFedBusy(false)
    }
  }

  async function handleInspectSafetensors(file: File | null) {
    if (!file) return
    setInspectingFile(true)
    setError('')
    const fd = new FormData()
    fd.append('file', file)
    try {
      const r = await fetch(`${API}/models/inspect`, { method: 'POST', body: fd })
      const text = await r.text()
      if (!r.ok) throw new Error(extractApiError(text, 'Safetensors inspection failed'))
      setInspectFileResult(JSON.parse(text) as Record<string, unknown>)
    } catch (err) {
      setInspectFileResult(null)
      setError(err instanceof Error ? err.message : 'Inspection failed')
    } finally {
      setInspectingFile(false)
    }
  }

  const composerIds = useMemo(() => Object.keys(composerWeights), [composerWeights])

  function toggleComposerModel(id: string) {
    setComposerWeights(prev => {
      const next = { ...prev }
      if (id in next) {
        delete next[id]
      } else {
        next[id] = 0.8
      }
      return next
    })
  }

  async function runComposer() {
    if (composerIds.length === 0) return
    setError('')
    setCopiedPrompt(false)
    setRaceLoading(true)
    setCreatedComposition(null)
    setRaceAcks({})
    const weights = composerIds.map(id => composerWeights[id] ?? 0.8)
    try {
      const [previewRes, evalRes] = await Promise.all([
        fetch(`${API}/composer/preview`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lora_ids: composerIds,
            weights,
            requested_operation: requestedOperation,
            strict_trust: strictTrust,
          }),
        }),
        fetch(`${API}/rights/evaluate-composition`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lora_ids: composerIds,
            weights,
            requested_operation: requestedOperation,
            strict_trust: strictTrust,
          }),
        }),
      ])
      const previewText = await previewRes.text()
      if (!previewRes.ok) throw new Error(extractApiError(previewText, 'Composer failed'))
      const evalText = await evalRes.text()
      if (!evalRes.ok) throw new Error(extractApiError(evalText, 'Rights evaluation failed'))

      setComposerResult(JSON.parse(previewText) as ComposerResult)
      const evalBody = JSON.parse(evalText) as { evaluation: RightsEvaluation }
      setRaceEvaluation(evalBody.evaluation)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Composer failed')
    } finally {
      setRaceLoading(false)
    }
  }

  async function handleCreateCompositionManifest() {
    if (!raceEvaluation) return
    setCreatingManifest(true)
    setError('')
    try {
      const ackIds = Object.entries(raceAcks)
        .filter(([, checked]) => checked)
        .map(([id]) => id)
      const r = await fetch(`${API}/rights/create-composition-manifest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          evaluation_id: raceEvaluation.evaluation_id,
          name: compositionName,
          creator: compositionCreator,
          acknowledgements: ackIds,
        }),
      })
      const text = await r.text()
      if (!r.ok) throw new Error(extractApiError(text, 'Failed to create composition manifest'))
      setCreatedComposition(JSON.parse(text) as CreatedCompositionResponse)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create composition manifest')
    } finally {
      setCreatingManifest(false)
    }
  }

  function downloadComposerRecipe() {
    if (!composerResult) return
    const blob = new Blob([JSON.stringify(composerResult.comfyui_recipe, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'lora-commons-recipe.lc-recipe.json'
    a.click()
    URL.revokeObjectURL(url)
  }

  function downloadJsonFile(filename: string, data: unknown) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
  }

  const filteredModels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return models.filter(m => {
      if (typeFilter !== 'all' && m.type.toLowerCase() !== typeFilter) return false
      if (commercialFilter && !m.commercial_use) return false
      if (!q) return true
      return (
        m.name.toLowerCase().includes(q) ||
        m.creator.toLowerCase().includes(q) ||
        m.base_model.toLowerCase().includes(q) ||
        (m.license ?? '').toLowerCase().includes(q)
      )
    })
  }, [models, searchQuery, typeFilter, commercialFilter])

  const filteredFederatedModels = useMemo(() => {
    const q = fedSearch.trim().toLowerCase()
    if (!q) return federatedModels
    return federatedModels.filter(m =>
      m.name.toLowerCase().includes(q) ||
      m.creator.toLowerCase().includes(q) ||
      m.base_model.toLowerCase().includes(q) ||
      m.node_name.toLowerCase().includes(q)
    )
  }, [federatedModels, fedSearch])

  const onlineWorkersCount = workers.filter(w => w.status === 'online').length

  return (
    <>
      <header className="app-header">
        <div className="container" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
          <div className="brand">CLOUD <span>DYNASTY</span> · LORA COMMONS</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem', flexWrap: 'wrap' }}>
            <nav>
              <a href="#" className={page === 'home' ? 'active' : ''} onClick={e => { e.preventDefault(); setPage('home') }}>Home</a>
              <a href="#" className={page === 'train' ? 'active' : ''} onClick={e => { e.preventDefault(); setPage('train') }}>Train</a>
              <a href="#" className={page === 'library' ? 'active' : ''} onClick={e => { e.preventDefault(); setPage('library') }}>Library</a>
              <a href="#" className={page === 'composer' ? 'active' : ''} onClick={e => { e.preventDefault(); setPage('composer') }}>Composer</a>
              <a href="#" className={page === 'federation' ? 'active' : ''} onClick={e => { e.preventDefault(); setPage('federation') }}>Federation</a>
            </nav>
            <PWAInstallButton />
          </div>
        </div>
      </header>

      <main className="container">
        {error && (
          <div className="card" style={{ marginTop: '1.5rem', borderColor: '#c85050', color: '#ffb4b4' }}>
            {error}
          </div>
        )}

        {page === 'home' && (
          <section className="hero">
            <p className="muted" style={{ letterSpacing: '0.25em', fontSize: '0.75rem', marginBottom: '1rem' }}>
              BEYOND BOUNDARIES · BEYOND TIME
            </p>
            <h1>LoRA Commons</h1>
            <p>
              Open-source, federated, rights-aware Character & Style LoRA ecosystem.
              Train on paired GPU workers, sign manifests with Ed25519, and mirror models across independent nodes.
            </p>
            <div style={{ display: 'flex', gap: '1rem', justifyContent: 'center', flexWrap: 'wrap' }}>
              <button onClick={() => setPage('train')}>Start Training</button>
              <button onClick={() => setPage('library')}>Explore Library</button>
              <button onClick={() => setPage('federation')}>Federation Network</button>
            </div>
            <div style={{ marginTop: '2.5rem', display: 'flex', justifyContent: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              <span className={`badge ${health === 'healthy' ? 'success' : ''}`}>API {health}</span>
              <span className="badge">{models.length} models</span>
              <span className="badge">{datasets.length} datasets</span>
              <span className={`badge ${onlineWorkersCount > 0 ? 'success' : ''}`}>{onlineWorkersCount} GPU workers online</span>
              <span className="badge">{peerNodes.length} peer nodes</span>
            </div>
          </section>
        )}

        {page === 'train' && (
          <section style={{ padding: '2.5rem 0' }}>
            <h2 className="section-title">Dataset, Workers & Training</h2>
            <div className="grid grid-2">
              <div className="card">
                <form onSubmit={handleUpload}>
                  <h3 style={{ marginBottom: '1rem' }}>01 · Upload Dataset</h3>
                  <label className="label">Dataset Name</label>
                  <input className="input" value={datasetName} onChange={e => setDatasetName(e.target.value)} maxLength={120} />
                  <label className="label" style={{ marginTop: '1rem' }}>Images (JPEG, PNG, WebP, GIF · max 15 MB/file)</label>
                  <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple onChange={e => setFiles(e.target.files)} />
                  <button type="submit" style={{ marginTop: '1.25rem' }} disabled={uploading || !files || files.length === 0}>
                    {uploading ? 'Validating & Uploading…' : 'Upload Dataset'}
                  </button>
                  {uploadNotice && (
                    <p style={{ marginTop: '0.75rem', fontSize: '0.85rem', color: '#3EE89A' }}>{uploadNotice}</p>
                  )}
                </form>

                {datasets.length > 0 && (
                  <div style={{ marginTop: '1.5rem', borderTop: '1px solid var(--cd-border)', paddingTop: '1rem' }}>
                    <label className="label">Stored Datasets ({datasets.length})</label>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                      {datasets.map(d => (
                        <div key={d.id} className="row-between" style={{ fontSize: '0.85rem', padding: '0.5rem 0.75rem', background: 'var(--cd-midnight)', borderRadius: '8px', border: '1px solid var(--cd-border)' }}>
                          <div>
                            <strong>{d.name}</strong>{' '}
                            <span className="muted">({d.count} imgs · {formatBytes(d.total_bytes || 0)})</span>
                          </div>
                          <div style={{ display: 'flex', gap: '0.4rem' }}>
                            <button type="button" className="btn-sm" onClick={() => openDatasetWorkbench(d.id)}>Captions & Check</button>
                            <button type="button" className="btn-sm" onClick={() => handleDeleteDataset(d.id)}>Delete</button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <form className="card" onSubmit={handleTrain}>
                <h3 style={{ marginBottom: '1rem' }}>02 · Configure LoRA & Rights</h3>
                <label className="label">LoRA Name</label>
                <input className="input" value={loraName} onChange={e => setLoraName(e.target.value)} maxLength={120} />

                <div className="grid grid-2" style={{ marginTop: '0.9rem', gap: '0.75rem' }}>
                  <div>
                    <label className="label">Dataset</label>
                    <select className="input" value={selectedDataset} onChange={e => setSelectedDataset(e.target.value)}>
                      <option value="">Select dataset…</option>
                      {datasets.map(d => (
                        <option key={d.id} value={d.id}>{d.name} ({d.count} imgs)</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="label">Execution Target</label>
                    <select className="input" value={trainMode} onChange={e => setTrainMode(e.target.value as 'mock' | 'worker')}>
                      <option value="mock">Mock Demo (Instant)</option>
                      <option value="worker">Remote GPU Worker (Queue)</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-2" style={{ marginTop: '0.9rem', gap: '0.75rem' }}>
                  <div>
                    <label className="label">LoRA Type</label>
                    <select className="input" value={loraType} onChange={e => setLoraType(e.target.value as 'character' | 'style' | 'concept')}>
                      <option value="character">Character</option>
                      <option value="style">Style</option>
                      <option value="concept">Concept</option>
                    </select>
                  </div>
                  <div>
                    <label className="label">Base Model</label>
                    <select className="input" value={baseModel} onChange={e => setBaseModel(e.target.value)}>
                      <option value="stabilityai/stable-diffusion-xl-base-1.0">SDXL 1.0</option>
                      <option value="runwayml/stable-diffusion-v1-5">SD 1.5</option>
                      <option value="black-forest-labs/FLUX.1-dev">FLUX.1-dev</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-2" style={{ marginTop: '0.9rem', gap: '0.75rem' }}>
                  <div>
                    <label className="label">Rank / Alpha</label>
                    <select className="input" value={rank} onChange={e => setRank(Number(e.target.value))}>
                      <option value={8}>8 (Lightweight)</option>
                      <option value={16}>16 (Balanced)</option>
                      <option value={32}>32 (Detailed)</option>
                      <option value={64}>64 (High Capacity)</option>
                    </select>
                  </div>
                  <div>
                    <label className="label">Training Steps</label>
                    <select className="input" value={steps} onChange={e => setSteps(Number(e.target.value))}>
                      <option value={100}>100 (Quick)</option>
                      <option value={500}>500 (Standard)</option>
                      <option value={1000}>1000 (Extended)</option>
                    </select>
                  </div>
                </div>

                <label className="label" style={{ marginTop: '0.9rem' }}>Trigger Word (Optional)</label>
                <input className="input" placeholder="e.g. ohwx_style" value={triggerWord} onChange={e => setTriggerWord(e.target.value)} maxLength={64} />

                <div style={{ marginTop: '1.1rem', borderTop: '1px solid var(--cd-border)', paddingTop: '1rem' }}>
                  <label className="label">Rights Declaration (Self-Declared Metadata)</label>
                  <div className="grid grid-2" style={{ gap: '0.75rem' }}>
                    <input className="input" placeholder="Creator name" value={creatorName} onChange={e => setCreatorName(e.target.value)} maxLength={100} />
                    <select className="input" value={license} onChange={e => setLicense(e.target.value)}>
                      <option value="CC-BY-4.0">CC-BY-4.0</option>
                      <option value="CC0-1.0">CC0-1.0 (Public Domain)</option>
                      <option value="CreativeML OpenRAIL++-M">OpenRAIL++-M</option>
                      <option value="Non-Commercial">Custom Non-Commercial</option>
                    </select>
                  </div>
                  <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginTop: '0.75rem', fontSize: '0.85rem' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
                      <input type="checkbox" checked={commercialUse} onChange={e => setCommercialUse(e.target.checked)} />
                      Commercial Use
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
                      <input type="checkbox" checked={allowDerivatives} onChange={e => setAllowDerivatives(e.target.checked)} />
                      Derivatives Allowed
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
                      <input type="checkbox" checked={attributionRequired} onChange={e => setAttributionRequired(e.target.checked)} />
                      Attribution Required
                    </label>
                  </div>
                </div>

                <p className="muted" style={{ fontSize: '0.8rem', marginTop: '0.85rem' }}>
                  {trainMode === 'worker'
                    ? 'Queues the job for a paired PC/Colab GPU worker running workers/lora_worker.py with live SSE progress updates.'
                    : 'Runs an instant simulated demo pipeline that exports a placeholder .safetensors + Rights Manifest.'}
                </p>
                <button type="submit" style={{ marginTop: '1rem' }} disabled={training || !selectedDataset}>
                  {training ? 'Submitting…' : trainMode === 'worker' ? 'Queue Worker Job' : 'Start Mock Training'}
                </button>
              </form>
            </div>

            {job && (
              <div className="card" style={{ marginTop: '1.5rem' }}>
                <div className="row-between">
                  <h3>Job {job.job_id} ({job.mode || 'mock'})</h3>
                  <span className={`badge ${job.status === 'completed' ? 'success' : job.status === 'failed' ? 'danger' : 'running'}`}>
                    {job.status}
                  </span>
                </div>
                <p className="muted" style={{ marginTop: '0.5rem' }}>{job.message}</p>
                {job.license_warnings && job.license_warnings.length > 0 && (
                  <div style={{ marginTop: '0.75rem', padding: '0.6rem 0.8rem', borderRadius: '8px', border: '1px solid #e8a83e66', color: '#f0c06d', fontSize: '0.85rem' }}>
                    {job.license_warnings.map((w, idx) => <div key={idx}>{w}</div>)}
                  </div>
                )}
                <div style={{ marginTop: '0.75rem', height: '6px', background: 'var(--cd-border)', borderRadius: 999 }}>
                  <div style={{ width: `${Math.round(job.progress * 100)}%`, height: '100%', background: 'var(--cd-gold)', borderRadius: 999, transition: 'width 0.4s' }} />
                </div>
                {job.logs && job.logs.length > 0 && (
                  <pre style={{ marginTop: '0.9rem', fontSize: '0.75rem', color: 'var(--cd-platinum)', background: 'var(--cd-midnight)', padding: '0.75rem', borderRadius: '8px', maxHeight: '150px', overflow: 'auto' }}>
                    {job.logs.join('\n')}
                  </pre>
                )}
                {job.model_id && (
                  <p style={{ marginTop: '0.75rem' }}>
                    Model published: <span className="gold">{job.model_id}</span>
                  </p>
                )}
              </div>
            )}

            <div className="card" style={{ marginTop: '1.5rem' }}>
              <h3 style={{ marginBottom: '0.75rem' }}>03 · Remote GPU Workers ({workers.length})</h3>
              <p className="muted" style={{ fontSize: '0.85rem', marginBottom: '1rem' }}>
                Pair a PC or cloud GPU workstation so you can manage datasets and trigger real Diffusers/PEFT LoRA training from your phone or browser.
              </p>
              <form onSubmit={handleRegisterWorker} style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
                <input
                  className="input"
                  style={{ flex: '1 1 220px' }}
                  value={newWorkerName}
                  onChange={e => setNewWorkerName(e.target.value)}
                  placeholder="Worker label (e.g. Home RTX 4090)"
                  maxLength={80}
                />
                <button type="submit">Generate Pairing Token</button>
              </form>

              {pairedToken && (
                <div style={{ marginBottom: '1rem', padding: '0.9rem', borderRadius: '10px', border: '1px solid var(--cd-gold)', background: 'var(--cd-midnight)' }}>
                  <div className="row-between" style={{ marginBottom: '0.5rem' }}>
                    <strong className="gold">One-Time Worker Command ({pairedToken.name})</strong>
                    <button type="button" className="btn-sm" onClick={() => setPairedToken(null)}>Dismiss</button>
                  </div>
                  <code style={{ display: 'block', fontSize: '0.78rem', color: 'var(--cd-silver)', wordBreak: 'break-all' }}>
                    python workers/lora_worker.py --server {window.location.origin} --token {pairedToken.token}
                  </code>
                </div>
              )}

              {workers.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  {workers.map(w => (
                    <div key={w.worker_id} className="row-between" style={{ fontSize: '0.85rem', padding: '0.5rem 0.75rem', background: 'var(--cd-midnight)', borderRadius: '8px', border: '1px solid var(--cd-border)' }}>
                      <div>
                        <strong>{w.name}</strong> <span className="muted">({w.worker_id})</span>
                        {w.hardware?.gpu && <span className="muted"> · {w.hardware.gpu}{w.hardware.vram_gb ? ` (${w.hardware.vram_gb} GB)` : ''}</span>}
                      </div>
                      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                        <span className={`badge ${w.status === 'online' ? 'success' : ''}`}>{w.status}</span>
                        <button type="button" className="btn-sm" onClick={() => handleRevokeWorker(w.worker_id)}>Revoke</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {jobs.length > 0 && (
              <div className="card" style={{ marginTop: '1.5rem' }}>
                <h3 style={{ marginBottom: '0.75rem' }}>Persisted Training History ({jobs.length})</h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  {jobs.slice(0, 8).map(j => (
                    <div key={j.job_id} className="row-between" style={{ fontSize: '0.85rem', padding: '0.5rem 0.75rem', background: 'var(--cd-midnight)', borderRadius: '8px', border: '1px solid var(--cd-border)' }}>
                      <div>
                        <span style={{ fontFamily: 'monospace' }}>{j.job_id}</span> [{j.mode || 'mock'}] · {j.message}
                      </div>
                      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                        {j.model_id && <span className="gold">Model {j.model_id}</span>}
                        <span className={`badge ${j.status === 'completed' ? 'success' : j.status === 'failed' ? 'danger' : 'running'}`}>{j.status}</span>
                        <button type="button" className="btn-sm" onClick={() => setJob(j)}>Monitor</button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {page === 'library' && (
          <section style={{ padding: '2.5rem 0' }}>
            <div className="row-between" style={{ marginBottom: '1.25rem' }}>
              <h2 className="section-title" style={{ marginBottom: 0 }}>Commons Library</h2>
              <span className="muted" style={{ fontSize: '0.85rem' }}>{filteredModels.length} of {models.length} models</span>
            </div>

            <div className="card" style={{ marginBottom: '1.25rem', display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
              <input
                className="input"
                style={{ flex: '1 1 220px' }}
                placeholder="Search by name, creator, base model, or license…"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
              />
              <select className="input" style={{ width: 'auto', minWidth: '140px' }} value={typeFilter} onChange={e => setTypeFilter(e.target.value)}>
                <option value="all">All Types</option>
                <option value="character">Character</option>
                <option value="style">Style</option>
                <option value="concept">Concept</option>
              </select>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem', cursor: 'pointer' }}>
                <input type="checkbox" checked={commercialFilter} onChange={e => setCommercialFilter(e.target.checked)} />
                Commercial OK
              </label>
            </div>

            {filteredModels.length === 0 ? (
              <p className="muted">No matching models found.</p>
            ) : (
              <div className="grid grid-2">
                {filteredModels.map(m => {
                  const isPlaceholder = m.safetensors_info?.is_placeholder ?? true
                  const isWithdrawn = m.status === 'withdrawn'
                  return (
                    <div key={m.id} className="card" style={{ opacity: isWithdrawn ? 0.72 : 1 }}>
                      <div className="row-between">
                        <h3>{m.name}</h3>
                        <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                          <span className="badge">{m.type}</span>
                          {isWithdrawn ? (
                            <span className="badge danger">Withdrawn</span>
                          ) : (
                            <span className={`badge ${m.signature_valid ? 'success' : 'warn'}`}>
                              {m.signature_valid ? 'Ed25519 Signed' : 'Unsigned'}
                            </span>
                          )}
                          <span className={`badge ${isPlaceholder ? 'warn' : 'success'}`}>
                            {isPlaceholder ? 'Demo Placeholder' : `${m.safetensors_info?.tensor_count} Tensors`}
                          </span>
                        </div>
                      </div>
                      <p className="muted" style={{ fontSize: '0.85rem', marginTop: '0.4rem' }}>
                        {m.base_model} · {m.creator}
                        {m.source_node && m.source_node !== 'local' ? ` · Mirrored from ${m.source_node}` : ''}
                      </p>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.6rem' }}>
                        <span className="badge">{m.license || 'CC-BY-4.0'}</span>
                        <span className={`badge ${m.commercial_use ? 'success' : ''}`}>
                          {m.commercial_use ? 'Commercial OK' : 'Non-Commercial'}
                        </span>
                        <span className="badge">{formatBytes(m.size_bytes)}</span>
                      </div>
                      <p style={{ fontSize: '0.75rem', fontFamily: 'monospace', marginTop: '0.6rem', color: 'var(--cd-platinum)' }}>
                        {m.file_hash?.slice(0, 28)}…
                      </p>
                      <div style={{ marginTop: '1rem', display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                        <button type="button" className="btn-sm" onClick={() => openModelDetail(m.id)}>Inspect</button>
                        {!isWithdrawn && (
                          <a className="btn btn-sm" href={`${API}/models/${m.id}/download`} target="_blank" rel="noreferrer">Download</a>
                        )}
                        <a className="btn btn-sm" href={`${API}/models/${m.id}/manifest`} target="_blank" rel="noreferrer">Manifest</a>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            <div className="card" style={{ marginTop: '1.75rem' }}>
              <h3 style={{ marginBottom: '0.5rem' }}>Safetensors Header Inspector</h3>
              <p className="muted" style={{ fontSize: '0.85rem', marginBottom: '0.85rem' }}>
                Safely inspect any local .safetensors file header (reads metadata and tensor keys only; never executes weights).
              </p>
              <input
                type="file"
                accept=".safetensors"
                disabled={inspectingFile}
                onChange={e => handleInspectSafetensors(e.target.files?.[0] ?? null)}
              />
              {inspectFileResult && (
                <pre style={{ marginTop: '1rem', fontSize: '0.8rem', color: 'var(--cd-silver)', overflow: 'auto', maxHeight: '260px' }}>
                  {JSON.stringify(inspectFileResult, null, 2)}
                </pre>
              )}
            </div>
          </section>
        )}

        {page === 'composer' && (
          <section style={{ padding: '2.5rem 0' }}>
            <h2 className="section-title">Rights-Aware LoRA Composer (RACE)</h2>
            <div className="card">
              <p className="muted" style={{ marginBottom: '1rem' }}>
                Select published LoRAs, tune weights, evaluate technical vs. licensing compatibility across 6 operations, and generate a signed Rights Manifest v2.0 with full provenance preservation.
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '1.25rem' }}>
                {models.filter(m => m.status !== 'withdrawn').map(m => {
                  const on = m.id in composerWeights
                  return (
                    <button
                      key={m.id}
                      type="button"
                      className="btn-sm"
                      style={{ borderColor: on ? 'var(--cd-gold)' : undefined, color: on ? 'var(--cd-gold)' : undefined }}
                      onClick={() => toggleComposerModel(m.id)}
                    >
                      {on ? '✓ ' : ''}{m.name} ({m.license || 'CC-BY-4.0'})
                    </button>
                  )
                })}
              </div>

              {composerIds.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginBottom: '1.25rem' }}>
                  {composerIds.map(id => {
                    const model = models.find(m => m.id === id)
                    if (!model) return null
                    const w = composerWeights[id] ?? 0.8
                    return (
                      <div key={id} style={{ padding: '0.75rem 1rem', background: 'var(--cd-midnight)', borderRadius: '10px', border: '1px solid var(--cd-border)' }}>
                        <div className="row-between" style={{ marginBottom: '0.4rem' }}>
                          <div>
                            <strong>{model.name}</strong>{' '}
                            <span className="muted" style={{ fontSize: '0.8rem' }}>
                              ({model.base_model} · {model.license || 'CC-BY-4.0'})
                            </span>
                          </div>
                          <span className="gold" style={{ fontFamily: 'monospace' }}>weight: {w.toFixed(2)}</span>
                        </div>
                        <input
                          type="range"
                          min={-1}
                          max={2}
                          step={0.05}
                          value={w}
                          onChange={e => {
                            const val = Number(e.target.value)
                            setComposerWeights(prev => ({ ...prev, [id]: val }))
                          }}
                        />
                      </div>
                    )
                  })}
                </div>
              )}

              <div className="grid grid-2" style={{ gap: '0.85rem', marginBottom: '1rem', alignItems: 'end' }}>
                <div>
                  <label className="label">Target Operation</label>
                  <select
                    className="input"
                    value={requestedOperation}
                    onChange={e => setRequestedOperation(e.target.value as OperationType)}
                  >
                    <option value="local_composition">Local Composition (Personal / Research)</option>
                    <option value="saving_recipe">Saving Composition Recipe</option>
                    <option value="weight_export">Weight Export (Safetensors)</option>
                    <option value="model_publishing">Model Publishing (Catalog / Hub)</option>
                    <option value="commercial_use">Commercial Use</option>
                    <option value="redistribution">Redistribution</option>
                  </select>
                </div>
                <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.85rem', cursor: 'pointer' }}>
                    <input type="checkbox" checked={strictTrust} onChange={e => setStrictTrust(e.target.checked)} />
                    Strict Trust Mode (Require Ed25519 Signed Parents)
                  </label>
                  <button onClick={runComposer} disabled={composerIds.length === 0 || raceLoading}>
                    {raceLoading ? 'Evaluating…' : 'Evaluate Rights & Preview'}
                  </button>
                </div>
              </div>

              {raceEvaluation && (
                <div style={{ marginTop: '1.5rem', borderTop: '1px solid var(--cd-border)', paddingTop: '1.25rem' }}>
                  {/* Clear Decision Banner */}
                  <div
                    style={{
                      padding: '1rem',
                      borderRadius: '10px',
                      marginBottom: '1.25rem',
                      background: 'var(--cd-midnight)',
                      border: `1px solid ${
                        raceEvaluation.overall_decision === 'ALLOW'
                          ? '#3EE89A66'
                          : raceEvaluation.overall_decision === 'BLOCK'
                            ? '#c8505088'
                            : '#e8a83e88'
                      }`,
                    }}
                  >
                    <div className="row-between">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                        <span className={`badge ${decisionBadgeClass(raceEvaluation.overall_decision)}`}>
                          {raceEvaluation.overall_decision.replace('_', ' ')}
                        </span>
                        <strong>
                          Target Operation: {raceEvaluation.operations[raceEvaluation.requested_operation]?.label}
                        </strong>
                      </div>
                      <span className="muted" style={{ fontSize: '0.75rem', fontFamily: 'monospace' }}>
                        {raceEvaluation.evaluation_id} · {raceEvaluation.engine_version}
                      </span>
                    </div>
                    <p className="muted" style={{ fontSize: '0.85rem', marginTop: '0.5rem' }}>
                      {raceEvaluation.operations[raceEvaluation.requested_operation]?.reasons.join(' ')}
                    </p>
                  </div>

                  {/* Technical vs Licensing Compatibility (Strictly Separated) */}
                  <div className="grid grid-2" style={{ marginBottom: '1.25rem' }}>
                    <div style={{ padding: '1rem', background: 'var(--cd-midnight)', borderRadius: '10px', border: '1px solid var(--cd-border)' }}>
                      <div className="row-between" style={{ marginBottom: '0.6rem' }}>
                        <label className="label" style={{ marginBottom: 0 }}>Technical Compatibility</label>
                        <span className={`badge ${raceEvaluation.technical_compatibility.compatible ? 'success' : 'danger'}`}>
                          {raceEvaluation.technical_compatibility.compatible ? 'Compatible' : 'Incompatible'}
                        </span>
                      </div>
                      <div style={{ fontSize: '0.84rem' }}>
                        <strong>Families:</strong> {raceEvaluation.technical_compatibility.base_model_families.join(', ')}
                      </div>
                      {raceEvaluation.technical_compatibility.notes.length > 0 ? (
                        <ul style={{ marginTop: '0.5rem', paddingLeft: '1.1rem', fontSize: '0.8rem', color: '#f0c06d' }}>
                          {raceEvaluation.technical_compatibility.notes.map((n, i) => <li key={i}>{n}</li>)}
                        </ul>
                      ) : (
                        <p className="muted" style={{ fontSize: '0.8rem', marginTop: '0.4rem' }}>
                          All parent Safetensors headers and base architectures passed technical checks.
                        </p>
                      )}
                    </div>

                    <div style={{ padding: '1rem', background: 'var(--cd-midnight)', borderRadius: '10px', border: '1px solid var(--cd-border)' }}>
                      <div className="row-between" style={{ marginBottom: '0.6rem' }}>
                        <label className="label" style={{ marginBottom: 0 }}>Licensing Compatibility</label>
                        <span className={`badge ${decisionBadgeClass(raceEvaluation.licensing_compatibility.decision)}`}>
                          {raceEvaluation.licensing_compatibility.decision.replace('_', ' ')}
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', fontSize: '0.78rem', marginBottom: '0.5rem' }}>
                        <span className="badge">Commercial: {formatPerm(raceEvaluation.licensing_compatibility.commercial_use_allowed)}</span>
                        <span className="badge">Redistribution: {formatPerm(raceEvaluation.licensing_compatibility.redistribution_allowed)}</span>
                        <span className="badge">Derivatives: {formatPerm(raceEvaluation.licensing_compatibility.derivatives_allowed)}</span>
                      </div>
                      {raceEvaluation.licensing_compatibility.conflicts.map((c, i) => (
                        <div key={i} style={{ fontSize: '0.8rem', color: '#ff9c9c', marginTop: '0.3rem' }}>• {c}</div>
                      ))}
                      {raceEvaluation.licensing_compatibility.warnings.map((w, i) => (
                        <div key={i} style={{ fontSize: '0.8rem', color: '#f0c06d', marginTop: '0.3rem' }}>• {w}</div>
                      ))}
                      {raceEvaluation.licensing_compatibility.missing_information.map((m, i) => (
                        <div key={i} style={{ fontSize: '0.8rem', color: 'var(--cd-platinum)', marginTop: '0.3rem' }}>• Missing: {m}</div>
                      ))}
                    </div>
                  </div>

                  {/* 6-Operation Decision Matrix */}
                  <label className="label">Per-Operation Rights Matrix</label>
                  <div className="grid grid-2" style={{ gap: '0.75rem', marginBottom: '1.25rem' }}>
                    {Object.values(raceEvaluation.operations).map(op => (
                      <div key={op.operation} style={{ padding: '0.75rem', background: 'var(--cd-midnight)', borderRadius: '8px', border: '1px solid var(--cd-border)' }}>
                        <div className="row-between">
                          <strong style={{ fontSize: '0.88rem' }}>{op.label}</strong>
                          <span className={`badge ${decisionBadgeClass(op.decision)}`}>{op.decision.replace('_', ' ')}</span>
                        </div>
                        <p className="muted" style={{ fontSize: '0.78rem', marginTop: '0.35rem' }}>{op.reasons[0]}</p>
                      </div>
                    ))}
                  </div>

                  {/* Per-Adapter Explanations */}
                  <label className="label">Parent Adapter Provenance & License Breakdown</label>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginBottom: '1.25rem' }}>
                    {raceEvaluation.adapters.map(ad => (
                      <div key={ad.source_adapter_id} style={{ padding: '0.9rem', background: 'var(--cd-midnight)', borderRadius: '10px', border: '1px solid var(--cd-border)' }}>
                        <div className="row-between">
                          <div>
                            <strong>{ad.name}</strong>{' '}
                            <span className="muted" style={{ fontSize: '0.82rem' }}>by {ad.creator} · weight {ad.weight}</span>
                          </div>
                          <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                            <span className="badge">{ad.original_license_id}</span>
                            <span className={`badge ${ad.verification.hash_verified ? 'success' : 'danger'}`}>
                              {ad.verification.hash_verified ? 'SHA-256 OK' : 'Hash Mismatch'}
                            </span>
                            <span className={`badge ${ad.verification.signature_status === 'valid' ? 'success' : ad.verification.signature_status === 'invalid' ? 'danger' : 'warn'}`}>
                              Sig: {ad.verification.signature_status}
                            </span>
                            <span className={`badge ${decisionBadgeClass(ad.evaluation_result)}`}>
                              {ad.evaluation_result.replace('_', ' ')}
                            </span>
                          </div>
                        </div>
                        <div style={{ fontSize: '0.78rem', color: 'var(--cd-silver)', marginTop: '0.45rem' }}>
                          Confidence: <strong>{ad.confidence}</strong> · Commercial: {formatPerm(ad.permissions.commercial_use)} · Redistribution: {formatPerm(ad.permissions.redistribution)} · Derivatives: {formatPerm(ad.permissions.derivatives)}
                        </div>
                        <div className="muted" style={{ fontSize: '0.78rem', marginTop: '0.35rem' }}>
                          {ad.reasoning.join(' ')}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Rights Review Summary & Manifest v2.0 Creation */}
                  <div style={{ padding: '1rem', background: 'var(--cd-midnight)', borderRadius: '10px', border: '1px solid var(--cd-border)', marginBottom: '1.25rem' }}>
                    <h3 style={{ marginBottom: '0.6rem', fontSize: '1.1rem' }}>Rights Review Summary & Manifest v2.0</h3>
                    <div className="grid grid-2" style={{ gap: '0.75rem', marginBottom: '0.85rem' }}>
                      <div>
                        <label className="label">Composition Name</label>
                        <input
                          className="input"
                          value={compositionName}
                          onChange={e => setCompositionName(e.target.value)}
                          maxLength={120}
                        />
                      </div>
                      <div>
                        <label className="label">Composer / Maintainer</label>
                        <input
                          className="input"
                          value={compositionCreator}
                          onChange={e => setCompositionCreator(e.target.value)}
                          maxLength={100}
                        />
                      </div>
                    </div>

                    {raceEvaluation.required_acknowledgements.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: '0.9rem' }}>
                        <label className="label" style={{ marginBottom: 0 }}>Mandatory Rights Acknowledgements</label>
                        {raceEvaluation.required_acknowledgements.map(ack => (
                          <label key={ack.id} style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', fontSize: '0.83rem', cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={Boolean(raceAcks[ack.id])}
                              onChange={e => setRaceAcks(prev => ({ ...prev, [ack.id]: e.target.checked }))}
                            />
                            <span>{ack.label}</span>
                          </label>
                        ))}
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
                      <button
                        type="button"
                        disabled={
                          creatingManifest ||
                          !raceEvaluation.can_create_composition ||
                          (raceEvaluation.strict_trust && raceEvaluation.overall_decision === 'REVIEW_REQUIRED') ||
                          raceEvaluation.required_acknowledgements.some(a => a.required && !raceAcks[a.id])
                        }
                        onClick={handleCreateCompositionManifest}
                      >
                        {creatingManifest ? 'Signing Manifest v2.0…' : 'Create Rights Manifest v2.0'}
                      </button>
                      {composerResult && (
                        <button type="button" className="btn-sm" onClick={downloadComposerRecipe}>Export ComfyUI Recipe</button>
                      )}
                    </div>
                  </div>

                  {createdComposition && (
                    <div style={{ padding: '1rem', background: 'var(--cd-midnight)', borderRadius: '10px', border: '1px solid var(--cd-gold)', marginBottom: '1.25rem' }}>
                      <div className="row-between" style={{ marginBottom: '0.5rem' }}>
                        <strong className="gold">Signed Rights Manifest v2.0 Created ({createdComposition.composition_id})</strong>
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                          <button
                            type="button"
                            className="btn-sm"
                            onClick={() => downloadJsonFile(`${createdComposition.composition_id}.manifest-v2.json`, createdComposition.manifest)}
                          >
                            Download Manifest v2.0
                          </button>
                          <button
                            type="button"
                            className="btn-sm"
                            onClick={() => handleInspectProvenance(createdComposition.composition_id)}
                          >
                            Inspect Provenance
                          </button>
                        </div>
                      </div>
                      <p className="muted" style={{ fontSize: '0.78rem' }}>
                        Manifest SHA-256: <span style={{ fontFamily: 'monospace' }}>{createdComposition.manifest_hash}</span> · Ed25519 signature establishes manifest integrity and node key control (not legal copyright ownership).
                      </p>
                    </div>
                  )}
                </div>
              )}

              {composerResult && (
                <div style={{ marginTop: '1rem' }}>
                  <label className="label">Prompt Token Snippet</label>
                  <div className="row-between" style={{ padding: '0.6rem 0.8rem', background: 'var(--cd-midnight)', borderRadius: '8px', border: '1px solid var(--cd-border)' }}>
                    <code style={{ fontSize: '0.8rem', color: 'var(--cd-silver)', wordBreak: 'break-all' }}>
                      {composerResult.a1111_prompt}
                    </code>
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => {
                        navigator.clipboard?.writeText(composerResult.a1111_prompt)
                        setCopiedPrompt(true)
                      }}
                    >
                      {copiedPrompt ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {savedCompositions.length > 0 && (
              <div className="card" style={{ marginTop: '1.5rem' }}>
                <h3 style={{ marginBottom: '0.85rem' }}>Persisted Composition Manifests (v2.0)</h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                  {savedCompositions.map(c => (
                    <div key={c.composition_id} className="row-between" style={{ padding: '0.75rem', background: 'var(--cd-midnight)', borderRadius: '8px', border: '1px solid var(--cd-border)', fontSize: '0.85rem' }}>
                      <div>
                        <strong>{c.name}</strong> <span className="muted">({c.composition_id} · {c.requested_operation})</span>
                        <div className="muted" style={{ fontSize: '0.75rem' }}>
                          {c.creator} · {c.base_model}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center', flexWrap: 'wrap' }}>
                        <span className={`badge ${decisionBadgeClass(c.overall_decision)}`}>{c.overall_decision}</span>
                        <a className="btn btn-sm" href={`${API}/rights/composition/${c.composition_id}/manifest`} target="_blank" rel="noreferrer">Manifest</a>
                        <button type="button" className="btn-sm" onClick={() => handleInspectProvenance(c.composition_id)}>Provenance</button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {inspectedProvenance && page === 'composer' && (
              <div className="card" style={{ marginTop: '1.5rem' }}>
                <div className="row-between" style={{ marginBottom: '0.75rem' }}>
                  <h3 style={{ marginBottom: 0 }}>Immutable Provenance Record</h3>
                  <button type="button" className="btn-sm" onClick={() => setInspectedProvenance(null)}>Close</button>
                </div>
                <pre style={{ fontSize: '0.78rem', color: 'var(--cd-silver)', background: 'var(--cd-midnight)', padding: '0.75rem', borderRadius: '8px', overflow: 'auto', maxHeight: '320px' }}>
                  {JSON.stringify(inspectedProvenance, null, 2)}
                </pre>
              </div>
            )}
          </section>
        )}
        {page === 'federation' && (
          <section style={{ padding: '2.5rem 0' }}>
            <h2 className="section-title">Federation & Cryptographic Trust</h2>

            {fedNotice && (
              <div className="card" style={{ marginBottom: '1.25rem', borderColor: 'var(--cd-gold)', color: '#f0d8a8' }}>
                {fedNotice}
              </div>
            )}

            <div className="grid grid-2">
              <div className="card">
                <h3 style={{ marginBottom: '0.75rem' }}>01 · Local Node Identity (Ed25519)</h3>
                <p className="muted" style={{ fontSize: '0.85rem', marginBottom: '1rem' }}>
                  Every trained LoRA manifest on this node is canonically signed with this Ed25519 keypair to verify file integrity across federation mirrors.
                </p>
                <div style={{ padding: '0.8rem', background: 'var(--cd-midnight)', borderRadius: '8px', border: '1px solid var(--cd-border)', fontSize: '0.82rem' }}>
                  <div><strong>Node:</strong> {localNode?.name || 'Local Cloud Dynasty Node'}</div>
                  <div style={{ marginTop: '0.35rem' }}>
                    <strong>Key ID:</strong>{' '}
                    <span className="gold" style={{ fontFamily: 'monospace' }}>{localNode?.key_id || 'loading…'}</span>
                  </div>
                  <div style={{ marginTop: '0.35rem' }}>
                    <strong>Active Catalog Models:</strong> {localNode?.models ?? models.length}
                  </div>
                </div>
                <div style={{ marginTop: '1rem', display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                  <a className="btn btn-sm" href={`${API}/federation/catalog.json`} target="_blank" rel="noreferrer">
                    View Public Catalog JSON
                  </a>
                </div>
              </div>

              <form className="card" onSubmit={handleAddPeerNode}>
                <h3 style={{ marginBottom: '0.75rem' }}>02 · Connect Peer Node</h3>
                <p className="muted" style={{ fontSize: '0.85rem', marginBottom: '1rem' }}>
                  Enter a public LoRA Commons node URL (private, loopback, and metadata IPs are automatically blocked).
                </p>
                <label className="label">Peer Node Base URL</label>
                <input
                  className="input"
                  placeholder="https://commons.example.org"
                  value={peerUrl}
                  onChange={e => setPeerUrl(e.target.value)}
                />
                <div className="grid grid-2" style={{ marginTop: '0.8rem', gap: '0.75rem' }}>
                  <div>
                    <label className="label">Display Name (Optional)</label>
                    <input
                      className="input"
                      placeholder="Studio Alpha Node"
                      value={peerName}
                      onChange={e => setPeerName(e.target.value)}
                      maxLength={100}
                    />
                  </div>
                  <div>
                    <label className="label">Trust Tier</label>
                    <select className="input" value={peerTrust} onChange={e => setPeerTrust(e.target.value as 'community' | 'verified' | 'sandbox')}>
                      <option value="community">Community</option>
                      <option value="verified">Verified Partner</option>
                      <option value="sandbox">Sandbox</option>
                    </select>
                  </div>
                </div>
                <button type="submit" style={{ marginTop: '1rem' }} disabled={fedBusy || !peerUrl.trim()}>
                  {fedBusy ? 'Syncing…' : 'Connect & Sync Catalog'}
                </button>
              </form>
            </div>

            <div className="card" style={{ marginTop: '1.5rem' }}>
              <h3 style={{ marginBottom: '0.85rem' }}>Connected Peer Nodes ({peerNodes.length})</h3>
              {peerNodes.length === 0 ? (
                <p className="muted" style={{ fontSize: '0.9rem' }}>
                  No peer nodes connected yet. Add a remote LoRA Commons instance above to discover and mirror community adapters.
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                  {peerNodes.map(n => (
                    <div key={n.node_id} className="row-between" style={{ padding: '0.75rem 0.9rem', background: 'var(--cd-midnight)', borderRadius: '8px', border: '1px solid var(--cd-border)', fontSize: '0.85rem' }}>
                      <div>
                        <strong>{n.name}</strong>{' '}
                        <span className="muted" style={{ fontFamily: 'monospace' }}>{n.url}</span>
                        {n.last_error && (
                          <div style={{ color: '#ff9c9c', fontSize: '0.78rem', marginTop: '0.2rem' }}>{n.last_error}</div>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center', flexWrap: 'wrap' }}>
                        <span className="badge">{n.trust_level}</span>
                        <span className="badge">{n.model_count} models</span>
                        <span className={`badge ${n.status === 'online' ? 'success' : 'danger'}`}>{n.status}</span>
                        <button type="button" className="btn-sm" disabled={fedBusy} onClick={() => handleSyncPeerNode(n.node_id)}>Sync</button>
                        <button type="button" className="btn-sm" onClick={() => handleDeletePeerNode(n.node_id)}>Remove</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card" style={{ marginTop: '1.5rem' }}>
              <div className="row-between" style={{ marginBottom: '1rem' }}>
                <h3 style={{ marginBottom: 0 }}>Federated Model Discovery ({filteredFederatedModels.length})</h3>
                <input
                  className="input"
                  style={{ maxWidth: '300px' }}
                  placeholder="Filter remote LoRAs…"
                  value={fedSearch}
                  onChange={e => setFedSearch(e.target.value)}
                />
              </div>

              {filteredFederatedModels.length === 0 ? (
                <p className="muted" style={{ fontSize: '0.9rem' }}>No remote federated models synced yet.</p>
              ) : (
                <div className="grid grid-2">
                  {filteredFederatedModels.map(fm => (
                    <div key={fm.uid} style={{ padding: '1rem', background: 'var(--cd-midnight)', borderRadius: '10px', border: '1px solid var(--cd-border)' }}>
                      <div className="row-between">
                        <strong>{fm.name}</strong>
                        <span className={`badge ${fm.signature_valid ? 'success' : 'warn'}`}>
                          {fm.signature_valid ? 'Ed25519 Verified' : 'Unsigned'}
                        </span>
                      </div>
                      <p className="muted" style={{ fontSize: '0.82rem', marginTop: '0.35rem' }}>
                        {fm.node_name} · {fm.base_model} · {fm.creator}
                      </p>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
                        <span className="badge">{fm.license}</span>
                        <span className="badge">{formatBytes(fm.size_bytes)}</span>
                      </div>
                      <p style={{ fontSize: '0.73rem', fontFamily: 'monospace', color: 'var(--cd-platinum)', marginTop: '0.5rem' }}>
                        {fm.file_hash.slice(0, 30)}…
                      </p>
                      <div style={{ marginTop: '0.85rem' }}>
                        <button type="button" className="btn-sm" disabled={fedBusy} onClick={() => handleMirrorFederatedModel(fm.uid)}>
                          Mirror to Local Library
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}
      </main>

      {activeDatasetDetail && (
        <div className="modal-backdrop" onClick={() => setActiveDatasetDetail(null)}>
          <div className="card modal-panel" onClick={e => e.stopPropagation()}>
            <div className="row-between" style={{ marginBottom: '1rem' }}>
              <div>
                <h3>{activeDatasetDetail.dataset.name} · Dataset Workbench</h3>
                <p className="muted" style={{ fontSize: '0.85rem' }}>
                  {activeDatasetDetail.readiness.image_count} images · {activeDatasetDetail.readiness.captioned_count} captioned
                </p>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                <span className={`badge ${activeDatasetDetail.readiness.readiness_score >= 75 ? 'success' : 'warn'}`}>
                  Readiness {activeDatasetDetail.readiness.readiness_score}/100
                </span>
                <button type="button" className="btn-sm" onClick={() => setActiveDatasetDetail(null)}>Close</button>
              </div>
            </div>

            {activeDatasetDetail.readiness.warnings.length > 0 && (
              <div style={{ marginBottom: '1rem', padding: '0.7rem 0.9rem', borderRadius: '8px', border: '1px solid #e8a83e66', color: '#f0c06d', fontSize: '0.82rem' }}>
                {activeDatasetDetail.readiness.warnings.map((w, idx) => <div key={idx}>• {w}</div>)}
              </div>
            )}

            <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
              <input
                className="input"
                style={{ flex: '1 1 200px' }}
                placeholder="Bulk trigger word / prefix (e.g. ohwx person)"
                value={bulkPrefix}
                onChange={e => setBulkPrefix(e.target.value)}
              />
              <button type="button" className="btn-sm" onClick={applyBulkTriggerPrefix}>Apply Prefix</button>
              <button type="button" className="btn-sm" onClick={saveDatasetCaptions} disabled={savingCaptions}>
                {savingCaptions ? 'Saving…' : 'Save Captions'}
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              {activeDatasetDetail.readiness.images.map(img => (
                <div key={img.filename} style={{ display: 'flex', gap: '0.85rem', alignItems: 'center', padding: '0.6rem', background: 'var(--cd-midnight)', borderRadius: '8px', border: '1px solid var(--cd-border)' }}>
                  <img
                    src={`${API}/datasets/${activeDatasetDetail.dataset.id}/files/${encodeURIComponent(img.filename)}`}
                    alt={img.filename}
                    style={{ width: '56px', height: '56px', objectFit: 'cover', borderRadius: '6px', flexShrink: 0 }}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="row-between" style={{ marginBottom: '0.35rem', fontSize: '0.8rem' }}>
                      <strong>{img.filename}</strong>
                      <span className="muted">
                        {img.width && img.height ? `${img.width}×${img.height}` : img.format} · {formatBytes(img.size_bytes)}
                        {img.duplicate_of ? ` · DUP of ${img.duplicate_of}` : ''}
                      </span>
                    </div>
                    <input
                      className="input"
                      style={{ padding: '0.45rem 0.7rem', fontSize: '0.85rem' }}
                      placeholder="Describe subject, pose, lighting, or style…"
                      value={captionEdits[img.filename] ?? ''}
                      onChange={e => setCaptionEdits(prev => ({ ...prev, [img.filename]: e.target.value }))}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {inspectedModel && (
        <div className="modal-backdrop" onClick={() => setInspectedModel(null)}>
          <div className="card modal-panel" onClick={e => e.stopPropagation()}>
            <div className="row-between" style={{ marginBottom: '1rem' }}>
              <div>
                <h3>{inspectedModel.entry.name}</h3>
                <p className="muted" style={{ fontSize: '0.85rem' }}>
                  ID: {inspectedModel.entry.id} · {inspectedModel.entry.base_model}
                </p>
              </div>
              <button type="button" className="btn-sm" onClick={() => setInspectedModel(null)}>Close</button>
            </div>

            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
              <span className="badge">{inspectedModel.entry.type}</span>
              <span className="badge">{inspectedModel.entry.license || 'CC-BY-4.0'}</span>
              <span className={`badge ${inspectedModel.entry.status === 'withdrawn' ? 'danger' : inspectedModel.signature_verification?.valid ? 'success' : 'warn'}`}>
                {inspectedModel.entry.status === 'withdrawn'
                  ? 'Withdrawn'
                  : inspectedModel.signature_verification?.valid
                    ? `Ed25519 Verified (${inspectedModel.signature_verification.key_id})`
                    : inspectedModel.signature_verification?.reason || 'Unsigned'}
              </span>
              <span className={`badge ${inspectedModel.safetensors_info?.is_placeholder ? 'warn' : 'success'}`}>
                {inspectedModel.safetensors_info?.inferred_architecture || 'Unknown'}
              </span>
            </div>

            <div style={{ padding: '0.85rem', background: 'var(--cd-midnight)', borderRadius: '8px', border: '1px solid var(--cd-border)', marginBottom: '1rem' }}>
              <label className="label">Trust, Validation & Consent Governance</label>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn-sm"
                  disabled={trustActionBusy}
                  onClick={() => handleValidateModelManifest(inspectedModel)}
                >
                  Validate Manifest & Hash
                </button>
                <button
                  type="button"
                  className="btn-sm"
                  onClick={() => handleInspectProvenance(inspectedModel.entry.id)}
                >
                  Inspect Provenance
                </button>
                {!inspectedModel.signature_verification?.valid && (
                  <button
                    type="button"
                    className="btn-sm"
                    disabled={trustActionBusy}
                    onClick={() => handleSignModel(inspectedModel.entry.id)}
                  >
                    Sign Manifest (Ed25519)
                  </button>
                )}
                {inspectedModel.entry.status !== 'withdrawn' && (
                  <>
                    <input
                      className="input"
                      style={{ flex: '1 1 200px', padding: '0.45rem 0.7rem', fontSize: '0.82rem' }}
                      placeholder="Reason for withdrawal (optional)"
                      value={withdrawReason}
                      onChange={e => setWithdrawReason(e.target.value)}
                      maxLength={300}
                    />
                    <button
                      type="button"
                      className="btn-sm"
                      style={{ borderColor: '#c85050', color: '#ff9c9c' }}
                      disabled={trustActionBusy}
                      onClick={() => handleWithdrawModel(inspectedModel.entry.id)}
                    >
                      Withdraw / Takedown
                    </button>
                  </>
                )}
              </div>
              {manifestValidation && (
                <div style={{ marginTop: '0.75rem', fontSize: '0.8rem', borderTop: '1px solid var(--cd-border)', paddingTop: '0.65rem' }}>
                  <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginBottom: '0.35rem' }}>
                    <span className={`badge ${manifestValidation.valid ? 'success' : 'danger'}`}>
                      {manifestValidation.valid ? 'Manifest Valid' : 'Validation Failed'}
                    </span>
                    <span className="badge">v{manifestValidation.manifest_version}</span>
                    <span className={`badge ${manifestValidation.hash_verification.valid ? 'success' : 'danger'}`}>
                      {manifestValidation.hash_verification.reason}
                    </span>
                  </div>
                  {manifestValidation.errors.map((err, i) => <div key={i} style={{ color: '#ff9c9c' }}>• {err}</div>)}
                  {manifestValidation.warnings.map((w, i) => <div key={i} style={{ color: '#f0c06d' }}>• {w}</div>)}
                </div>
              )}
              {inspectedProvenance && page === 'library' && (
                <pre style={{ marginTop: '0.75rem', fontSize: '0.75rem', color: 'var(--cd-silver)', overflow: 'auto', maxHeight: '160px' }}>
                  {JSON.stringify(inspectedProvenance, null, 2)}
                </pre>
              )}
            </div>

            <label className="label">Full SHA-256 Digest</label>
            <p style={{ fontFamily: 'monospace', fontSize: '0.78rem', wordBreak: 'break-all', marginBottom: '1rem', color: 'var(--cd-silver)' }}>
              {inspectedModel.entry.file_hash}
            </p>

            <label className="label">Safetensors Inspection</label>
            <pre style={{ fontSize: '0.78rem', color: 'var(--cd-silver)', background: 'var(--cd-midnight)', padding: '0.75rem', borderRadius: '8px', overflow: 'auto', marginBottom: '1rem' }}>
              {JSON.stringify(inspectedModel.safetensors_info, null, 2)}
            </pre>

            <label className="label">Rights & Provenance Manifest (Self-Declared)</label>
            <pre style={{ fontSize: '0.78rem', color: 'var(--cd-silver)', background: 'var(--cd-midnight)', padding: '0.75rem', borderRadius: '8px', overflow: 'auto', maxHeight: '220px' }}>
              {JSON.stringify(inspectedModel.manifest, null, 2)}
            </pre>
          </div>
        </div>
      )}

      <footer>
        <div className="dynasty">CLOUD DYNASTY</div>
        <div>Beyond Boundaries. Beyond Time.</div>
        <div style={{ marginTop: '0.5rem' }}>LoRA Commons · Open · Federated · Rights-Aware · Offline PWA</div>
      </footer>
      <OfflineIndicator />
    </>
  )
}

export default App
