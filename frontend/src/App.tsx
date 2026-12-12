import { useState, useEffect, useCallback } from 'react'
import './index.css'

const API = import.meta.env.VITE_API_URL || 'http://localhost:8000'

type Model = {
  id: string
  name: string
  type: string
  base_model: string
  creator: string
  file_hash: string
  created_at: string
  size_bytes: number
}

type Dataset = {
  id: string
  name: string
  count: number
  files: string[]
}

type Job = {
  job_id: string
  status: string
  progress: number
  message: string
  model_id?: string
}

function App() {
  const [page, setPage] = useState<'home' | 'train' | 'library' | 'composer'>('home')
  const [models, setModels] = useState<Model[]>([])
  const [datasets, setDatasets] = useState<Dataset[]>([])
  const [health, setHealth] = useState<string>('checking...')
  const [job, setJob] = useState<Job | null>(null)
  const [uploading, setUploading] = useState(false)
  const [training, setTraining] = useState(false)
  const [datasetName, setDatasetName] = useState('My Character Dataset')
  const [loraName, setLoraName] = useState('My Character LoRA')
  const [selectedDataset, setSelectedDataset] = useState('')
  const [files, setFiles] = useState<FileList | null>(null)
  const [composerIds, setComposerIds] = useState<string[]>([])
  const [composerResult, setComposerResult] = useState<any>(null)
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    try {
      const [h, m, d] = await Promise.all([
        fetch(`${API}/health`).then(r => r.json()),
        fetch(`${API}/models`).then(r => r.json()),
        fetch(`${API}/datasets`).then(r => r.json()),
      ])
      setHealth(h.status)
      setModels(m.models || [])
      setDatasets(d.datasets || [])
    } catch {
      setHealth('offline')
    }
  }, [])

  useEffect(() => {
    refresh()
    const t = setInterval(refresh, 8000)
    return () => clearInterval(t)
  }, [refresh])

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault()
    if (!files || files.length === 0) return
    setUploading(true)
    setError('')
    const fd = new FormData()
    fd.append('name', datasetName)
    Array.from(files).forEach(f => fd.append('files', f))
    try {
      const r = await fetch(`${API}/datasets/upload`, { method: 'POST', body: fd })
      if (!r.ok) throw new Error(await r.text())
      const data = await r.json()
      setSelectedDataset(data.dataset_id)
      await refresh()
    } catch (err: any) {
      setError(err.message || 'Upload failed')
    } finally {
      setUploading(false)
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
          type: 'character',
          rank: 16,
          alpha: 16,
          steps: 500,
          base_model: 'stabilityai/stable-diffusion-xl-base-1.0',
        }),
      })
      if (!r.ok) throw new Error(await r.text())
      const data = await r.json()
      setJob(data)
      await refresh()
    } catch (err: any) {
      setError(err.message || 'Training failed')
    } finally {
      setTraining(false)
    }
  }

  async function runComposer() {
    if (composerIds.length === 0) return
    setError('')
    try {
      const r = await fetch(`${API}/composer/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lora_ids: composerIds, weights: composerIds.map(() => 0.8) }),
      })
      if (!r.ok) throw new Error(await r.text())
      setComposerResult(await r.json())
    } catch (err: any) {
      setError(err.message || 'Composer failed')
    }
  }

  return (
    <>
      <header className="app-header">
        <div className="container" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div className="brand">CLOUD <span>DYNASTY</span> · LORA COMMONS</div>
          <nav>
            <a href="#" className={page === 'home' ? 'active' : ''} onClick={() => setPage('home')}>Home</a>
            <a href="#" className={page === 'train' ? 'active' : ''} onClick={() => setPage('train')}>Train</a>
            <a href="#" className={page === 'library' ? 'active' : ''} onClick={() => setPage('library')}>Library</a>
            <a href="#" className={page === 'composer' ? 'active' : ''} onClick={() => setPage('composer')}>Composer</a>
          </nav>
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
              Train lightweight adapters, declare rights, share across independent nodes.
            </p>
            <div style={{ display: 'flex', gap: '1rem', justifyContent: 'center', flexWrap: 'wrap' }}>
              <button onClick={() => setPage('train')}>Start Training</button>
              <button onClick={() => setPage('library')}>Explore Library</button>
            </div>
            <div style={{ marginTop: '2.5rem' }}>
              <span className="badge">API {health}</span>
              <span className="badge" style={{ marginLeft: '0.5rem' }}>{models.length} models</span>
              <span className="badge" style={{ marginLeft: '0.5rem' }}>{datasets.length} datasets</span>
            </div>
          </section>
        )}

        {page === 'train' && (
          <section style={{ padding: '2.5rem 0' }}>
            <h2 className="section-title">Dataset & Training</h2>
            <div className="grid grid-2">
              <form className="card" onSubmit={handleUpload}>
                <h3 style={{ marginBottom: '1rem' }}>01 · Upload Dataset</h3>
                <label className="label">Dataset Name</label>
                <input className="input" value={datasetName} onChange={e => setDatasetName(e.target.value)} />
                <label className="label" style={{ marginTop: '1rem' }}>Images</label>
                <input type="file" accept="image/*" multiple onChange={e => setFiles(e.target.files)} />
                <button type="submit" style={{ marginTop: '1.25rem' }} disabled={uploading}>
                  {uploading ? 'Uploading…' : 'Upload'}
                </button>
              </form>

              <form className="card" onSubmit={handleTrain}>
                <h3 style={{ marginBottom: '1rem' }}>02 · Configure LoRA</h3>
                <label className="label">LoRA Name</label>
                <input className="input" value={loraName} onChange={e => setLoraName(e.target.value)} />
                <label className="label" style={{ marginTop: '1rem' }}>Dataset</label>
                <select className="input" value={selectedDataset} onChange={e => setSelectedDataset(e.target.value)}>
                  <option value="">Select dataset…</option>
                  {datasets.map(d => (
                    <option key={d.id} value={d.id}>{d.name} ({d.count} images)</option>
                  ))}
                </select>
                <p className="muted" style={{ fontSize: '0.8rem', marginTop: '0.75rem' }}>
                  Note: Full diffusion training requires compatible GPU. This MVP runs a verified mock pipeline that exports a .safetensors + Rights Manifest.
                </p>
                <button type="submit" style={{ marginTop: '1.25rem' }} disabled={training || !selectedDataset}>
                  {training ? 'Training…' : 'Start Mock Training'}
                </button>
              </form>
            </div>

            {job && (
              <div className="card" style={{ marginTop: '1.5rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h3>Job {job.job_id}</h3>
                  <span className={`badge ${job.status === 'completed' ? 'success' : 'running'}`}>{job.status}</span>
                </div>
                <p className="muted" style={{ marginTop: '0.5rem' }}>{job.message}</p>
                <div style={{ marginTop: '0.75rem', height: '6px', background: 'var(--cd-border)', borderRadius: 999 }}>
                  <div style={{ width: `${job.progress * 100}%`, height: '100%', background: 'var(--cd-gold)', borderRadius: 999, transition: 'width 0.4s' }} />
                </div>
                {job.model_id && (
                  <p style={{ marginTop: '0.75rem' }}>
                    Model published: <span className="gold">{job.model_id}</span>
                  </p>
                )}
              </div>
            )}
          </section>
        )}

        {page === 'library' && (
          <section style={{ padding: '2.5rem 0' }}>
            <h2 className="section-title">Commons Library</h2>
            {models.length === 0 ? (
              <p className="muted">No models yet. Train one to publish it here.</p>
            ) : (
              <div className="grid grid-2">
                {models.map(m => (
                  <div key={m.id} className="card">
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <h3>{m.name}</h3>
                      <span className="badge">{m.type}</span>
                    </div>
                    <p className="muted" style={{ fontSize: '0.85rem', marginTop: '0.4rem' }}>
                      {m.base_model} · {m.creator}
                    </p>
                    <p style={{ fontSize: '0.75rem', fontFamily: 'monospace', marginTop: '0.5rem', color: 'var(--cd-platinum)' }}>
                      {m.file_hash?.slice(0, 24)}…
                    </p>
                    <div style={{ marginTop: '1rem', display: 'flex', gap: '0.75rem' }}>
                      <a className="btn" href={`${API}/models/${m.id}/download`} target="_blank" rel="noreferrer">Download</a>
                      <a className="btn" href={`${API}/models/${m.id}/manifest`} target="_blank" rel="noreferrer">Manifest</a>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {page === 'composer' && (
          <section style={{ padding: '2.5rem 0' }}>
            <h2 className="section-title">LoRA Composer</h2>
            <div className="card">
              <p className="muted" style={{ marginBottom: '1rem' }}>
                Select one or more published LoRAs for a composition preview (metadata only in MVP).
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '1rem' }}>
                {models.map(m => {
                  const on = composerIds.includes(m.id)
                  return (
                    <button
                      key={m.id}
                      type="button"
                      style={{ borderColor: on ? 'var(--cd-gold)' : undefined, color: on ? 'var(--cd-gold)' : undefined }}
                      onClick={() =>
                        setComposerIds(prev =>
                          on ? prev.filter(id => id !== m.id) : [...prev, m.id]
                        )
                      }
                    >
                      {m.name}
                    </button>
                  )
                })}
              </div>
              <button onClick={runComposer} disabled={composerIds.length === 0}>Preview Composition</button>
              {composerResult && (
                <pre style={{ marginTop: '1.25rem', fontSize: '0.8rem', color: 'var(--cd-silver)', overflow: 'auto' }}>
                  {JSON.stringify(composerResult, null, 2)}
                </pre>
              )}
            </div>
          </section>
        )}
      </main>

      <footer>
        <div className="dynasty">CLOUD DYNASTY</div>
        <div>Beyond Boundaries. Beyond Time.</div>
        <div style={{ marginTop: '0.5rem' }}>LoRA Commons · Open · Federated · Rights-Aware · Mobile-First</div>
      </footer>
    </>
  )
}

export default App
