// Aviso arriba mientras Lirio actualiza un bot solo (después de actualizarse Lirio): qué bot, a qué versión y cómo va.
import { useEffect, useState } from 'react'
import { api, type BotUpdateEvent } from '../lib/api'
import { useStore } from '../lib/store'
import { Icon, ProgressBar, useToast } from './ui'

export function BotUpdateBanner() {
  const toast = useToast()
  const { refresh } = useStore()
  const [now, setNow] = useState<Record<string, BotUpdateEvent>>({})
  useEffect(() => {
    const un = api.onBotUpdate((e) => {
      if (e.hecho) {
        setNow(({ [e.bot]: _, ...rest }) => rest)
        if (e.aviso !== false) toast(e.ok && !e.espera ? 'ok' : 'info', e.detalle ?? (e.ok ? `${e.nombre} actualizado.` : `${e.nombre}: ${e.error ?? 'se actualizará más tarde'}`))
        void refresh()
      } else setNow((n) => ({ ...n, [e.bot]: e }))
    })
    return () => { void un.then((f) => f()) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const items = Object.values(now)
  if (items.length === 0) return null
  return (
    <div className="panel banner-update" data-testid="actualizando-bots">
      {items.map((e) => (
        <div key={e.bot}>
          <div className="row small"><Icon name="refresh" size={16} /> <b>Actualizando {e.nombre} a {e.version}</b> · {e.detalle}</div>
          {typeof e.percent === 'number' && <ProgressBar percent={e.percent} label={`Actualizando ${e.nombre}`} />}
        </div>
      ))}
      <p className="muted small">Tus ajustes, permisos, vídeos y datos se conservan. Si estaba en marcha, vuelve a arrancar solo al terminar.</p>
    </div>
  )
}
