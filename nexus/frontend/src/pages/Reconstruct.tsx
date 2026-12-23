// Reconstruction studio: film a real machine, pick the good frames, let COLMAP find the 3D structure.
import { FormEvent, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Empty, ErrorNote, Icon, Loading, Note, Panel, Seg, useFetch } from '../components/ui'
import { act, api, fmtDateTime, getApiUrl, getState, toast } from '../lib/store'
import PointCloud, { Camera, View } from '../three/PointCloud'

type Source = { kind: 'video' | 'photos'; file?: string; bytes: number; count: number; width?: number; height?: number; fps?: number; duration_s?: number | null }
type Job = { step: 'frames' | 'sparse'; state: 'RUNNING' | 'DONE' | 'FAILED' | 'CANCELLED' | 'INTERRUPTED'; progress: number; text: string; started: number; finished: number | null; error: string | null }
type Frame = { file: string; t: number; sharpness: number; brightness: number; verdict: string; selected: boolean; gap: boolean; overlap: number | null }
type Sparse = { quality: string; frames: number; placed: number; pieces: number; points: number; reprojection_error_px: number; verdict: 'GOOD' | 'PARTIAL'; notes: string[]; cameras: Camera[]; view: View; outdated?: boolean }
type FrameSet = { ordered: boolean; interval_s: number | null; interval_changed: boolean; max_frames: number; advice: string[] }
type Project = { id: string; name: string; created: number; source: Source | null; job: Job | null; frames: Frame[]; frame_set: FrameSet | null; sparse: Sparse | null }
type Summary = Pick<Project, 'id' | 'name' | 'created' | 'source' | 'job'> & { frames: number; sparse: { verdict: string; points: number } | null }
type Overview = {
  capabilities: { processors: number; memory_gb: number | null; nvidia_gpu: string | null; frames: boolean; sparse: boolean }
  running: string | null; limits: { video_bytes: number; photo_bytes: number; photos: number; min_frames: number }; projects: Summary[]
}

const GUIDE = ['Walk once around the machine. Turning on the spot gives no depth.', 'Move slowly. Neighbouring views should show mostly the same parts.',
  'Film front, back, both sides, and the top if you can reach it.', 'Use even light and no flash. Lock the exposure if your phone can.',
  'Keep people and moving things out of the picture. Stop the machine.', 'Shiny or plain surfaces are hard. Stickers or chalk marks help.']
const VERDICT: Record<string, string> = { OK: 'Used', BLURRED: 'Blurred', DUPLICATE: 'Same view', DARK: 'Too dark', BRIGHT: 'Too bright' }
const STEP = { frames: 'Taking frames', sparse: 'Reconstructing' }
const bytes = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.max(0.1, b / 1024 ** 2).toFixed(1)} MB`)
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const stateOf = (p: Summary) => p.job?.state === 'RUNNING' ? `${STEP[p.job.step]} ${Math.round(p.job.progress * 100)}%`
  : p.job && p.job.state !== 'DONE' ? { FAILED: 'Failed', CANCELLED: 'Stopped', INTERRUPTED: 'Interrupted' }[p.job.state]
    : p.sparse ? `${p.sparse.points.toLocaleString()} points` : p.frames ? plural(p.frames, 'frame') : p.source ? 'Footage uploaded' : 'No footage yet'

/** Sends one file as it is. XMLHttpRequest, because fetch cannot report upload progress. */
function send(url: string, file: File, onProgress: (share: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const x = new XMLHttpRequest()
    x.open('PUT', getApiUrl(`/api${url}/file`))
    const token = getState().auth?.token
    if (token) x.setRequestHeader('Authorization', `Bearer ${token}`)
    x.setRequestHeader('Content-Type', 'application/octet-stream')
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total) }
    x.onload = () => {
      if (x.status < 300) return resolve()
      let detail = `${x.status} ${x.statusText}`
      try { detail = JSON.parse(x.responseText).detail || detail } catch { /* not JSON */ }
      reject(new Error(`${file.name}: ${detail}`))
    }
    x.onerror = () => reject(new Error(`${file.name}: the upload was interrupted.`))
    x.send(file)
  })
}

function Bar({ text, share }: { text: string; share: number }) {
  const percent = Math.round(share * 100)
  return (
    <div className="rec-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={text}>
      <div className="row"><span className="grow">{text}</span><span className="mono small">{percent}%</span></div>
      <div className="bar-track"><div className="bar-fill" style={{ width: `${percent}%` }} /></div>
    </div>
  )
}

/** Progress of one step, or why it did not finish. */
function JobState({ p, step, url, reload }: { p: Project; step: Job['step']; url: string; reload: () => void }) {
  const j = p.job
  if (!j || j.step !== step || j.state === 'DONE') return null
  if (j.state === 'RUNNING') return <div className="row"><div className="grow"><Bar text={j.text} share={j.progress} /></div><button className="btn sm" onClick={() => act(() => api(`${url}/cancel`, { method: 'POST' })).then(reload)}><Icon name="stop" />Stop</button></div>
  return <Note kind={j.state === 'FAILED' ? 'crit' : 'warn'}><b>{{ FAILED: 'This step failed.', CANCELLED: 'Stopped.', INTERRUPTED: 'Interrupted.' }[j.state]}</b> {j.error || 'Start it again when you are ready.'}</Note>
}

// ------------------------------------------------------------------ 1. footage
function Footage({ p, url, limits, busy, reload }: { p: Project; url: string; limits: Overview['limits']; busy: boolean; reload: () => void }) {
  const [upload, setUpload] = useState<{ text: string; share: number } | null>(null)
  const [over, setOver] = useState(false), [cannotPlay, setCannotPlay] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const s = p.source
  useEffect(() => setCannotPlay(false), [s?.bytes])
  const take = async (list: FileList | null) => {
    const files = [...(list || [])]
    if (!files.length || upload || busy) return
    const video = files.some((f) => f.type.startsWith('video/') || /\.(mp4|mov|avi)$/i.test(f.name))
    if (video && files.length > 1) return toast('Choose one video, or several photos.', 'error')
    const limit = video ? limits.video_bytes : limits.photo_bytes
    const large = files.find((f) => f.size > limit)
    if (large) return toast(`${large.name} is larger than ${bytes(limit)}.`, 'error')
    const replaces = !!s && (video || s.kind === 'video')
    if ((replaces || p.frames.length > 0) && !confirm(`${replaces ? 'This replaces the footage' : 'This adds photos'} and removes the frames and the 3D result of this project. Continue?`)) return
    setUpload({ text: files[0].name, share: 0 })
    try {
      for (const [i, f] of files.entries()) {
        const text = files.length > 1 ? `Photo ${i + 1} of ${files.length}` : f.name
        await send(url, f, (share) => setUpload({ text: share === 1 ? 'Checking the file' : text, share: (i + share) / files.length }))
      }
    } catch (e: any) { toast(e.message, 'error') }
    setUpload(null); reload()
  }
  return (
    <Panel title="1. Footage" actions={s && <span className="small muted">{s.kind === 'video' ? `${s.width} × ${s.height} · ${s.duration_s ? `${s.duration_s.toFixed(1)} s · ` : ''}${s.fps} frames/s · ${bytes(s.bytes)}` : `${plural(s.count, 'photo')} · ${bytes(s.bytes)}`}</span>}>
      <div className="rec-foot">
        <div className="stack">
          {s?.kind === 'video' && (cannotPlay
            ? <Note>This browser cannot play this video format. Taking frames from it can still work.</Note>
            : <video key={s.bytes} className="rec-video" controls muted preload="metadata" src={getApiUrl(`/api${url}/files/source/${s.file}?v=${s.bytes}`)} onError={() => setCannotPlay(true)} />)}
          <div className={`rec-drop ${over ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files) }}>
            {upload ? <Bar text={upload.text} share={upload.share} /> : <>
              <button className={`btn ${s ? '' : 'primary'}`} disabled={busy} onClick={() => input.current?.click()}><Icon name="download" style={{ transform: 'rotate(180deg)' }} />{!s ? 'Choose a video or photos' : s.kind === 'photos' ? 'Add photos or use a video' : 'Use other footage'}</button>
              <span className="small muted">or drop files here. MP4, MOV or AVI up to {bytes(limits.video_bytes)}, or up to {limits.photos} JPG or PNG photos.</span></>}
            <input ref={input} type="file" hidden multiple accept="video/mp4,video/quicktime,video/x-msvideo,.mp4,.mov,.avi,image/jpeg,image/png" onChange={(e) => { take(e.target.files); e.target.value = '' }} />
          </div>
        </div>
        <div><div className="caps">How to film</div><ul className="dev-checks">{GUIDE.map((g) => <li key={g} className="info"><Icon name="check" /><span>{g}</span></li>)}</ul></div>
      </div>
    </Panel>
  )
}

// ------------------------------------------------------------------ 2. frames
function Frames({ p, url, busy, ready, marked, onMark, reload }: { p: Project; url: string; busy: boolean; ready: boolean; marked: string | null; onMark: (f: string | null) => void; reload: () => void }) {
  const [every, setEvery] = useState('0.5'), [max, setMax] = useState('120'), [side, setSide] = useState('1600')
  const [show, setShow] = useState('all')
  const used = p.frames.filter((f) => f.selected).length
  const video = p.source?.kind === 'video'
  const start = (e: FormEvent) => {
    e.preventDefault()
    if (p.sparse && !confirm('This removes the current frames and the 3D result. Continue?')) return
    act(() => api(`${url}/frames`, { method: 'POST', body: { interval_s: +every, max_frames: +max, max_side: +side } })).then(reload)
  }
  const toggle = (f: Frame) => act(() => api(`${url}/frames/${f.file}`, { method: 'PUT', body: { selected: !f.selected } })).then(reload)
  return (
    <Panel title="2. Frames" actions={p.frames.length > 0 && <Seg label="Show frames" value={show} onChange={setShow} options={[['all', `All ${p.frames.length}`], ['used', `Used ${used}`], ['out', `Left out ${p.frames.length - used}`]]} />}>
      <div className="stack">
        <form className="row rec-form" onSubmit={start}>
          {video && <label className="field">One every (seconds)<input className="input" type="number" min={0.05} max={10} step={0.05} required value={every} onChange={(e) => setEvery(e.target.value)} /></label>}
          <label className="field">At most (frames)<input className="input" type="number" min={5} max={300} required value={max} onChange={(e) => setMax(e.target.value)} /></label>
          <label className="field">Longest side<select className="input" value={side} onChange={(e) => setSide(e.target.value)}><option value="1000">1000 px, fast</option><option value="1600">1600 px</option><option value="2400">2400 px, slow</option></select></label>
          <button className={`btn ${p.frames.length ? '' : 'primary'}`} disabled={!p.source || busy || !ready}>{p.frames.length ? 'Take frames again' : 'Take frames'}</button>
        </form>
        <JobState p={p} step="frames" url={url} reload={reload} />
        {p.frame_set?.interval_changed && <Note>One frame every {p.frame_set.interval_s!.toFixed(2)} s was taken, so that {p.frame_set.max_frames} frames cover the whole video.</Note>}
        {p.frame_set?.advice.map((a) => <Note key={a} kind="warn">{a}</Note>)}
        {p.frames.length > 0 ? <>
          <p className="small muted">Click a frame to use it or leave it out. The automatic checks are rules of thumb.</p>
          <div className="rec-frames">{p.frames.filter((f) => show === 'all' || f.selected === (show === 'used')).map((f) => (
            <button key={f.file} aria-pressed={f.selected} disabled={busy} className={f.file === marked ? 'marked' : ''} onClick={() => toggle(f)} onMouseEnter={() => onMark(f.file)} onMouseLeave={() => onMark(null)}
              title={`Sharpness ${f.sharpness}, brightness ${f.brightness}${f.overlap !== null ? `, ${Math.round(f.overlap * 100)}% found again from the frame before` : ''}`}>
              <img loading="lazy" alt="" src={getApiUrl(`/api${url}/files/thumbs/${f.file}?v=${f.t}-${f.sharpness}`)} />
              <span>{video ? `${f.t.toFixed(1)} s` : `Photo ${f.t + 1}`}<b>{f.selected ? (f.verdict === 'OK' ? 'Used' : 'Used by you') : f.verdict === 'OK' ? 'Left out by you' : VERDICT[f.verdict]}</b></span>
            </button>
          ))}</div></>
          : p.job?.state !== 'RUNNING' && <p className="small muted">{p.source ? 'Blurred frames and repeated views are left out automatically.' : 'Upload footage first.'}</p>}
      </div>
    </Panel>
  )
}

// ------------------------------------------------------------------ 3. reconstruction
function Result({ p, url, busy, ready, min, marked, onMark, reload }: { p: Project; url: string; busy: boolean; ready: boolean; min: number; marked: string | null; onMark: (f: string | null) => void; reload: () => void }) {
  const [quality, setQuality] = useState('normal')
  const used = p.frames.filter((f) => f.selected).length
  const s = p.sparse
  const shown = s && marked && s.cameras.some((c) => c.file === marked) ? p.frames.find((f) => f.file === marked) : undefined
  return (
    <Panel title={<>3. 3D reconstruction{s && <span className={`chip ${s.verdict === 'GOOD' ? 'ok' : 'warn'}`}>{s.verdict === 'PARTIAL' ? 'PARTIAL' : s.placed < s.frames ? 'MOSTLY COMPLETE' : 'COMPLETE'}</span>}</>}>
      <div className="stack">
        <div className="row">
          <Seg label="Quality" value={quality} onChange={setQuality} options={[['fast', 'Fast'], ['normal', 'Normal'], ['high', 'High']]} />
          <button className={`btn ${s && !s.outdated ? '' : 'primary'}`} disabled={busy || !ready || used < min} onClick={() => act(() => api(`${url}/sparse`, { method: 'POST', body: { quality } })).then(reload)}>{s ? 'Reconstruct again' : 'Reconstruct'}</button>
          <span className="small muted">{used < min ? `Needs at least ${min} used frames.` : `${plural(used, 'frame')}. This can take several minutes. Live monitoring keeps running.`}</span>
        </div>
        <JobState p={p} step="sparse" url={url} reload={reload} />
        {s && <>
          {s.outdated && <Note kind="warn">You changed the frames after this result was made. Reconstruct again to use them.</Note>}
          {s.notes.map((n) => <Note key={n} kind="warn">{n}</Note>)}
          <div className="row rec-stats">
            {[['Cameras placed', `${s.placed} of ${s.frames}`], ['Points', s.points.toLocaleString()], ['Average error', `${s.reprojection_error_px.toFixed(2)} px`]].map(([k, v]) => <div key={k} className="stat plain"><div className="caps">{k}</div><div className="value">{v}</div></div>)}
            {shown && <img alt={`Frame ${shown.file}`} src={getApiUrl(`/api${url}/files/thumbs/${shown.file}?v=${shown.t}-${shown.sharpness}`)} />}
          </div>
          <PointCloud url={getApiUrl(`/api${url}/files/sparse/points.ply?v=${s.points}-${s.reprojection_error_px}`)} view={s.view} cameras={s.cameras} selected={marked} onSelect={onMark} />
          <p className="small muted">This is a sparse point cloud, not a solid model. Blue pyramids are camera positions; click one to see its frame. The cloud has no real-world scale, does not know the parts of the machine, and is not connected to sensors yet.</p>
        </>}
      </div>
    </Panel>
  )
}

function Studio({ id, overview, reloadAll }: { id: string; overview: Overview; reloadAll: () => void }) {
  const url = `/reconstruction/${id}`
  const [running, setRunning] = useState(false)
  const [marked, setMarked] = useState<string | null>(null)
  const view = useFetch<Project>(() => api(url), [url, running], running ? 1000 : 0)
  const p = view.data
  const now = p?.job?.state === 'RUNNING'
  useEffect(() => { setRunning(now); reloadAll() }, [now, p?.source?.bytes])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!p) return view.error ? <ErrorNote error={view.error} /> : <Loading rows={5} />
  const common = { p, url, reload: view.reload }
  const other = !!overview.running && overview.running !== id
  return <>
    {view.error && <ErrorNote error={view.error} />}
    {other && <Note>Another project is being processed. Only one runs at a time.</Note>}
    <Footage {...common} busy={now} limits={overview.limits} />
    <Frames {...common} busy={now || other} ready={overview.capabilities.frames} marked={marked} onMark={setMarked} />
    <Result {...common} busy={now || other} ready={overview.capabilities.sparse} min={overview.limits.min_frames} marked={marked} onMark={setMarked} />
  </>
}

// ------------------------------------------------------------------ page
export default function Reconstruct() {
  const [params, setParams] = useSearchParams()
  const view = useFetch<Overview>(() => api('/reconstruction'), [], 4000)
  const [name, setName] = useState('')
  const o = view.data
  if (!o) return view.error ? <ErrorNote error={view.error} /> : <Loading rows={5} />
  const id = params.get('project') || o.projects[0]?.id
  const current = o.projects.find((x) => x.id === id)
  const create = async (e: FormEvent) => {
    e.preventDefault()
    const made = await act(() => api('/reconstruction', { method: 'POST', body: { name } }))
    if (made) { setName(''); setParams({ project: made.id }); view.reload() }
  }
  const remove = async () => {
    if (!current || !confirm(`Delete "${current.name}" with its footage, frames and 3D result? This cannot be undone.`)) return
    if (await act(() => api(`/reconstruction/${current.id}`, { method: 'DELETE' }), 'Project deleted')) { setParams({}); view.reload() }
  }
  const c = o.capabilities
  return (
    <div className="page">
      <div className="page-head">
        <div className="grow"><h1>3D Reconstruction</h1><p>Turn a video of a real machine into 3D. Everything is computed and stored on the computer that runs NEXUS.</p></div>
        <form className="row" onSubmit={create}><input className="input" placeholder="Name of the machine" aria-label="Name of the machine" maxLength={80} required value={name} onChange={(e) => setName(e.target.value)} /><button className={`btn ${o.projects.length ? '' : 'primary'}`}>New project</button></form>
      </div>
      {(!c.frames || !c.sparse) && <Note kind="crit"><b>Something is missing.</b> {!c.frames && 'OpenCV is not installed. '}{!c.sparse && 'COLMAP (pycolmap) is not installed. '}Run <span className="mono">python -m pip install -r requirements.txt</span> in <span className="mono">nexus/backend</span> and restart NEXUS.</Note>}
      {o.projects.length > 0 && <div className="cards dev-cards">{o.projects.map((x) => (
        <button key={x.id} className="mcard rec-card" aria-pressed={x.id === id} onClick={() => setParams({ project: x.id })}>
          <div style={{ minWidth: 0 }}><div className="mcard-name">{x.name}</div><div className="mcard-st" title={fmtDateTime(x.created)}><i className={`dot ${x.job?.state === 'FAILED' ? 'crit' : x.sparse ? 'ok' : ''}`} />{stateOf(x)}</div></div>
        </button>))}</div>}
      {id ? <Studio key={id} id={id} overview={o} reloadAll={view.reload} /> : <Panel><Empty icon="layers" title="No project yet">Give the machine a name above to start.</Empty></Panel>}
      <div className="row small faint">
        <span className="grow">This computer: {c.processors} processor threads{c.memory_gb ? `, ${c.memory_gb} GB memory` : ''}, {c.nvidia_gpu || 'no NVIDIA graphics card found'}. Reconstruction uses the processor only.</span>
        {current && <button className="btn sm danger" disabled={o.running === current.id} onClick={remove}>Delete project</button>}
      </div>
    </div>
  )
}
