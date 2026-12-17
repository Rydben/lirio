// «Editar un directo por enlace»: pegas el enlace de un directo de TU canal (Twitch o YouTube) y el editor lo baja y
// lo edita como uno normal. Solo enlaces de vídeo de Twitch o YouTube (nada de rutas ni otras webs); que sea de tu
// canal lo comprueba el editor. Si ya se editó, sale una versión NUEVA sin pisar la anterior.
import { useState } from 'react'
import { api, type BotView } from '../lib/api'
import { jobDetail, stageName } from '../lib/progress'
import { Icon, ProgressBar, useToast } from './ui'

/** Devuelve el enlace limpio si es un vídeo de Twitch o de YouTube; si no, null. */
export function cleanLink(raw: string): { url: string; plataforma: 'twitch' | 'youtube'; id: string } | null {
  let u: URL
  try { u = new URL(raw.trim()) } catch { return null }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  const host = u.hostname.toLowerCase().replace(/^(www\.|m\.)/, '')
  if (host === 'twitch.tv') {
    const m = u.pathname.match(/^\/videos\/(\d{6,})\/?$/)
    return m ? { url: `https://www.twitch.tv/videos/${m[1]}`, plataforma: 'twitch', id: m[1] } : null
  }
  const ytId = (s: string | null) => (s && /^[A-Za-z0-9_-]{11}$/.test(s) ? s : null)
  if (host === 'youtube.com') {
    const id = u.pathname === '/watch' ? ytId(u.searchParams.get('v')) : ytId(u.pathname.match(/^\/live\/([^/]+)\/?$/)?.[1] ?? null)
    return id ? { url: `https://www.youtube.com/watch?v=${id}`, plataforma: 'youtube', id } : null
  }
  if (host === 'youtu.be') {
    const id = ytId(u.pathname.slice(1).split('/')[0])
    return id ? { url: `https://www.youtube.com/watch?v=${id}`, plataforma: 'youtube', id } : null
  }
  return null
}

export function LinkEditPanel({ bot }: { bot: BotView }) {
  const toast = useToast()
  const [raw, setRaw] = useState('')
  const [noUpload, setNoUpload] = useState(true)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState<{ id: string; cancel?: string } | null>(null)
  const link = cleanLink(raw)

  const go = async () => {
    if (!link) return
    setBusy(true)
    const flags: Record<string, unknown> = { '@url': link.url, '--nueva-salida': true }
    if (noUpload) flags['--sin-subir'] = true
    const r = await api.runWith(bot.id, 'editar-enlace', flags)
    setBusy(false)
    if (r.ok) {
      setSent({ id: link.id, cancel: r.data?.cancelar ?? r.data?.ruta ?? undefined })
      toast('ok', r.data?.mensaje ?? 'El editor se pone con ese directo.')
    } else toast('error', r.data?.error ?? r.data?.mensaje ?? r.message)
  }
  const cancel = async () => {
    if (!sent?.cancel) { toast('info', 'Para pararlo usa «Parar» arriba (termina la etapa en curso).'); return }
    const r = await api.runWith(bot.id, 'editar-cancelar', { '@que': sent.cancel })
    toast(r.ok ? 'info' : 'error', r.data?.mensaje ?? (r.ok ? 'Cancelado.' : r.message))
    if (r.ok) setSent(null)
  }

  const job = bot.status?.current_job
  const mine = !!sent && !!job && String(job.source ?? job.vod ?? '').includes(sent.id)
  return (
    <section className="panel stack" data-testid="editar-enlace">
      <h3><Icon name="film" size={18} /> Editar un directo por enlace</h3>
      <p className="muted small">Pega el enlace de un directo de tu canal de Twitch (twitch.tv/videos/…) o de YouTube. El editor lo descarga y lo edita como uno normal. Si ya estaba editado, hace una versión nueva sin borrar la anterior.</p>
      <input className="input" placeholder="https://www.twitch.tv/videos/1234567890" value={raw} maxLength={200}
             onChange={(e) => setRaw(e.target.value)} aria-label="Enlace del directo" />
      {raw.trim() && !link && <p className="error-text small">Ese enlace no es de un vídeo de Twitch o de YouTube.</p>}
      <label className="row small">
        <input type="checkbox" checked={noUpload} onChange={(e) => setNoUpload(e.target.checked)} />
        No subir a YouTube (solo para comparar)
      </label>
      <div className="row">
        <button className="btn btn--primary" disabled={!link || busy} onClick={go}><Icon name="play" size={16} /> {busy ? 'Un momento…' : 'Editar este directo'}</button>
        {sent && <button className="btn btn--ghost" onClick={cancel}>Cancelar</button>}
      </div>
      {mine && (
        <div>
          <p className="small"><b>{stageName(job.stage)}</b></p>
          <ProgressBar percent={job.percent ?? 0} label={stageName(job.stage)} />
          {jobDetail(job) && <p className="muted small">{jobDetail(job)}</p>}
        </div>
      )}
      {sent && !mine && <p className="muted small">En la cola del editor. El resultado saldrá en «Último trabajo».</p>}
    </section>
  )
}
