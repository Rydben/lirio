// Cronómetro del permiso de YouTube: mientras la app de Google esté en modo «Pruebas», el permiso dura 7 días desde
// la última autorización. Verde; amarillo con menos de 24 h; rojo con menos de 2 h; «Caducada» al acabar.
// Cada bot (editor y moderador) tiene el suyo, y cada amigo los de sus bots.
import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { links, type YouTubeStatus } from '../lib/youtube'
import { YouTubeAuth } from './YouTubeAuth'

export type Tono = 'ok' | 'warning' | 'error'

/** Bots que autorizan YouTube y con qué comando. */
export const YT_AUTH: Record<string, string> = { 'twitch-autoeditor': 'auth', 'twitch-moderator': 'connect-youtube' }

export function left(caducaEn: string, now = Date.now()): { ms: number; tono: Tono; texto: string } {
  const ms = new Date(caducaEn).getTime() - now
  if (!Number.isFinite(ms) || ms <= 0) return { ms: 0, tono: 'error', texto: 'Caducada: reautoriza' }
  const m = Math.floor(ms / 60000)
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), min = m % 60
  const texto = d > 0 ? `${d} d ${h} h ${min} min` : h > 0 ? `${h} h ${min} min` : `${min} min`
  return { ms, tono: ms < 2 * 3600_000 ? 'error' : ms < 24 * 3600_000 ? 'warning' : 'ok', texto }
}

/** Solo el número, que se actualiza solo cada 30 s. */
export function Countdown({ caducaEn }: { caducaEn: string }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t) }, [])
  const l = left(caducaEn, now)
  return <span className={`countdown countdown--${l.tono}`} data-testid="cuenta-atras">{l.texto}</span>
}

/** Una línea por bot con permiso de YouTube: «YouTube (Editor): 6 d 4 h 12 min» y, si hace falta, reautorizar. */
export function AuthCountdownRow({ botId, name, authCommand = 'auth', compact = false }: {
  botId: string; name: string; authCommand?: string; compact?: boolean
}) {
  const [s, setS] = useState<YouTubeStatus | null>(null)
  const [open, setOpen] = useState(false)
  const load = () => api.youtubeStatus(botId).then(setS).catch(() => setS(null))
  useEffect(() => { void load() }, [botId])
  if (!s || !s.token) return null
  const caduca = s.caduca_en
  const l = caduca ? left(caduca) : null
  const urgent = s.estado === 'caducado' || (l && l.tono !== 'ok')
  return (
    <div className="countdown-row" data-testid={`permiso-${botId}`}>
      <span className="small">Permiso de YouTube ({name}):</span>{' '}
      {caduca ? <Countdown caducaEn={caduca} /> : <span className="countdown countdown--warning">no sé desde cuándo</span>}
      {s.estado === 'caducado' && caduca && l && l.ms > 0 && <span className="countdown countdown--error"> · Caducada: reautoriza</span>}
      {(urgent || !compact) && <button className="btn btn--ghost small" onClick={() => setOpen(!open)}>Reautorizar ahora</button>}
      {open && <YouTubeAuth botId={botId} projectId={s.project_id} again command={authCommand} onDone={() => { setOpen(false); void load() }} />}
      {!compact && (
        <p className="muted small">
          Truco: si en Google Cloud pasas tu app de «Pruebas» a «En producción», el permiso ya no caduca cada 7 días
          (Google avisará de «app no verificada»; para uso personal con pocos usuarios no pasa nada).{' '}
          <button className="link" onClick={() => api.openUrl(links(s.project_id).publico)}>Abrir mi pantalla de público</button>
        </p>
      )}
    </div>
  )
}
