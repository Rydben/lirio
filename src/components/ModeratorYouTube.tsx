// YouTube en el moderador: estado (sin gastar cuota), la app de Google y «Conectar YouTube».
// La app de Google (client_secret de escritorio) es la de cada amigo: se copia a la carpeta del moderador y el ajuste
// `youtube.client_secret` apunta a esa copia. Si el editor ya la tiene, se reutiliza con un clic.
import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { YouTubeAuth } from './YouTubeAuth'
import { Icon, useToast } from './ui'

const MOD = 'twitch-moderator'
const EDITOR = 'twitch-autoeditor'

interface Estado {
  conectado?: boolean; app_google?: boolean; canal_id?: string | null
  cuota?: { usadas?: number; max?: number; quedan?: number }
  bot?: { modo?: string; chat_activo?: boolean; mensajes?: number }
}

export function ModeratorYouTube() {
  const toast = useToast()
  const [e, setE] = useState<Estado | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [editorSecret, setEditorSecret] = useState<string | null>(null)
  const [projectId, setProjectId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    api.runWith(MOD, 'youtube-estado').then((r) => {
      if (r.ok || r.data) { setE(r.data ?? {}); setErr(null) } else setErr(r.message)
    }).catch((x) => setErr(String(x)))
    api.youtubeStatus(EDITOR).then((s) => { setEditorSecret(s.client_secret_ruta ?? null); setProjectId(s.project_id ?? null) }).catch(() => {})
  }, [])
  useEffect(load, [load])

  /** Copia el archivo de Google al moderador y apunta su ajuste a la copia. */
  const useSecret = async (src: string) => {
    setBusy(true)
    try {
      const info = await api.youtubeCheckFile(src)
      if (info.tipo !== 'installed') { toast('error', 'Ese archivo no es de una «Aplicación de escritorio» de Google.'); return }
      await api.installClientSecret(MOD, src)
      const st = await api.youtubeStatus(MOD)
      if (!st.client_secret_ruta) throw new Error('no se pudo copiar el archivo')
      const r = await api.saveSettings(MOD, { 'youtube.client_secret': st.client_secret_ruta })
      if (!r.ok) throw new Error(r.data?.error ?? r.message)
      toast('ok', 'App de Google lista para el moderador. Ahora pulsa «Conectar YouTube».')
      load()
    } catch (x) { toast('error', String(x)) } finally { setBusy(false) }
  }
  const pick = async () => { const p = await api.pickJson('Elige el archivo JSON de tu app de Google'); if (p) await useSecret(p) }

  if (err && !e) return <p className="muted small">{err}</p>
  if (!e) return null
  return (
    <section className="panel stack" data-testid="moderador-youtube">
      <h3><Icon name="yt" size={18} /> YouTube del moderador</h3>
      {e.conectado
        ? <p className="ok-text small">Conectado{e.canal_id ? ` (canal ${e.canal_id})` : ''}.{e.bot?.chat_activo ? ' Moderando el chat en directo.' : ''}</p>
        : <p className="warning-text small">Sin conectar: el moderador no puede leer ni moderar tu chat de YouTube.</p>}
      {e.cuota && typeof e.cuota.usadas === 'number' && (
        <p className="muted small">Cuota que usa hoy: {e.cuota.usadas} de {e.cuota.max ?? '—'} reservadas para el moderador.</p>
      )}
      {!e.app_google ? (
        <div className="stack">
          <p className="small">Primero, la app de Google (la misma «Aplicación de escritorio» que usa el editor sirve).</p>
          <div className="row">
            {editorSecret && <button className="btn btn--primary" disabled={busy} onClick={() => useSecret(editorSecret)}>Usar la de mi editor</button>}
            <button className="btn btn--outline" disabled={busy} onClick={pick}>Elegir el archivo JSON…</button>
          </div>
        </div>
      ) : (
        <YouTubeAuth botId={MOD} command="connect-youtube" projectId={projectId} again={!!e.conectado} onDone={load} />
      )}
    </section>
  )
}
