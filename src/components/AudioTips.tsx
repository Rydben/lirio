// Consejos de audio del moderador: ya no van al chat público, llegan en privado (state/alerts.jsonl, kind "audio").
// Los urgentes (micro roto o silenciado) en rojo; los consejos, discretos.
import { useCallback, useState } from 'react'
import { api } from '../lib/api'
import { useLive } from '../lib/live'
import { Icon, timeAgo } from './ui'

interface Alerta { at?: string; level?: string; kind?: string; title?: string; body?: string }

export function AudioTips({ botId }: { botId: string }) {
  const [items, setItems] = useState<Alerta[]>([])
  const load = useCallback(() => api.botAlerts(botId, ['audio'], 6).then(setItems).catch(() => {}), [botId])
  useLive(load, [botId], 60_000, 5_000)
  if (items.length === 0) return null
  return (
    <section className="panel" data-testid="consejos-audio">
      <h3><Icon name="bolt" size={18} /> Consejos de audio (solo para ti)</h3>
      <ul className="activity">
        {items.map((a, i) => (
          <li key={`${a.at}-${i}`} className={a.level === 'urgente' ? 'audio-tip is-urgent' : 'audio-tip'}>
            <div>
              <div className={a.level === 'urgente' ? 'error-text' : 'activity__name'}>{a.title}</div>
              {a.body && <div className="muted small">{a.body}</div>}
              {a.at && <div className="muted small">{timeAgo(a.at)}</div>}
            </div>
          </li>
        ))}
      </ul>
      <p className="muted small">Se eligen en Ajustes → Audio: en privado (por defecto), en el chat o nunca. Los avisos de micro roto llegan siempre.</p>
    </section>
  )
}
