// YouTube en el moderador y el editor: la cuota gratuita de hoy (suma de los dos bots) y una ayuda corta para emitir
// a la vez en Twitch y YouTube con OBS. Lirio solo informa: los ajustes de OBS los cambias tú.
import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { AuthCountdownRow, YT_AUTH } from './AuthCountdown'
import { Icon, ProgressBar } from './ui'

const BOTS = ['twitch-autoeditor', 'twitch-moderator']
const LIMITE = 10_000

/** `por_bot`: el editor ya escribe el TOTAL de los dos bots (cuota compartida); entonces no se suma otra vez. */
export interface Quota { date?: string; used?: number; limit?: number; por_bot?: Record<string, number> }

/** Suma lo gastado hoy (fecha del Pacífico, como YouTube) por cada bot; si un bot es de otro día, no cuenta. */
export function sumQuota(qs: (Quota | null | undefined)[]): { used: number; limit: number; date: string | null } {
  const valid = qs.filter((q): q is Quota => !!q && typeof q.used === 'number' && !!q.date)
  const date = valid.map((q) => q.date!).sort().pop() ?? null
  const today = valid.filter((q) => q.date === date)
  const shared = today.find((q) => q.por_bot)
  if (shared) return { used: shared.used ?? 0, limit: Math.max(LIMITE, shared.limit ?? 0), date }
  return { used: today.reduce((a, q) => a + (q.used ?? 0), 0), limit: Math.max(LIMITE, ...today.map((q) => q.limit ?? 0)), date }
}

export function QuotaToday() {
  const [q, setQ] = useState<ReturnType<typeof sumQuota> | null>(null)
  useEffect(() => {
    let alive = true
    // el editor da la cuota de hoy compartida con el moderador (`cuota`); si no lo sabe, se suman los dos bots
    api.runWith(BOTS[0], 'cuota').then((r) => {
      if (r.ok && typeof r.data?.usado === 'number') return { used: r.data.usado, limit: r.data.limite ?? LIMITE, date: r.data.fecha ?? null }
      throw new Error('sin cuota compartida')
    }).catch(() => Promise.all(BOTS.map((id) => api.details(id).then((d) => d.quota as Quota).catch(() => null))).then(sumQuota))
      .then((v) => { if (alive) setQ(v) })
    return () => { alive = false }
  }, [])
  if (!q || !q.date) return <p className="muted small">Cuota de YouTube de hoy: todavía sin usar.</p>
  return (
    <div data-testid="cuota-youtube">
      <div className="row small"><span>Cuota gratuita de YouTube hoy</span><span className="monet__val">{q.used.toLocaleString('es-ES')} / {q.limit.toLocaleString('es-ES')}</span></div>
      <ProgressBar percent={(q.used / q.limit) * 100} label="Cuota de YouTube" />
      <p className="muted small">Es de tu proyecto de Google y se reinicia cada día a medianoche (hora del Pacífico). Subir un vídeo gasta unas 1600.</p>
    </div>
  )
}

export function SimulcastHelp() {
  return (
    <details className="simulcast" data-testid="ayuda-simulcast">
      <summary><b>Emitir a la vez en Twitch y YouTube</b></summary>
      <ol className="small">
        <li>En OBS instala un plugin gratis para varias salidas:{' '}
          <button className="link" onClick={() => api.openUrl('https://obsproject.com/forum/resources/multiple-rtmp-outputs-plugin.964/')}>Multiple RTMP Outputs</button>
          {' '}o{' '}<button className="link" onClick={() => api.openUrl('https://aitum.tv/')}>Aitum Multistream</button>.</li>
        <li>Deja Twitch como salida principal y añade YouTube con la clave de emisión de YouTube Studio («Emitir en directo»).</li>
        <li>Twitch lo permite a cualquier streamer sin un acuerdo de exclusividad, con dos condiciones: que en Twitch no se vea peor
          que en otro sitio y que no invites desde Twitch a ver el directo en otra plataforma.{' '}
          <button className="link" onClick={() => api.openUrl('https://help.twitch.tv/s/article/simulcasting-guidelines?language=es')}>Normas de Twitch</button></li>
        <li>Pon el moderador en «Ambos» para que modere los dos chats.</li>
        <li>Si el mismo directo se emitió a la vez en Twitch y en YouTube, se edita UNA sola vez. Se usa la grabación de más
          calidad (más resolución y, si empatan, más imágenes por segundo; si son iguales, la de Twitch) y se juntan los dos
          chats para encontrar los mejores momentos. Nunca se hacen ni se suben dos vídeos del mismo directo.</li>
      </ol>
    </details>
  )
}

export function YouTubeLiveCard() {
  return (
    <section className="panel stack" data-testid="youtube-directo">
      <h3><Icon name="yt" size={18} /> YouTube</h3>
      {Object.entries(YT_AUTH).map(([id, cmd]) => <AuthCountdownRow key={id} botId={id} name={id === 'twitch-moderator' ? 'Moderador' : 'Editor'} authCommand={cmd} />)}
      <QuotaToday />
      <SimulcastHelp />
    </section>
  )
}
