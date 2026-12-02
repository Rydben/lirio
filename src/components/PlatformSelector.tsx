// Twitch / YouTube / Ambos para el moderador y el editor. Es un ajuste más del bot (`plataforma`): se lee con
// `ajustes` y se guarda con `ajustes-guardar`, como el resto. Si el bot aún no lo tiene, no se enseña.
import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { Icon, useToast } from './ui'

export const PLATAFORMA_KEY = 'plataforma'
export type Plataforma = 'twitch' | 'youtube' | 'ambos'
const OPTS: { v: Plataforma; label: string }[] = [
  { v: 'twitch', label: 'Twitch' }, { v: 'youtube', label: 'YouTube' }, { v: 'ambos', label: 'Ambos' },
]

/** Busca el campo `plataforma` (o el que termine en `.plataforma`) en el esquema de ajustes del bot. */
export function findPlatformKey(schema: any): string | null {
  for (const g of schema?.grupos ?? []) for (const c of g?.campos ?? []) {
    const k = String(c?.clave ?? '')
    if (k === PLATAFORMA_KEY || k.endsWith(`.${PLATAFORMA_KEY}`)) return k
  }
  return null
}

export function PlatformSelector({ botId, onChange, onLoad }: { botId: string; onChange?: (p: Plataforma) => void; onLoad?: (p: Plataforma | null) => void }) {
  const toast = useToast()
  const [key, setKey] = useState<string | null>(null)
  const [value, setValue] = useState<Plataforma | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const [s, v] = await Promise.all([api.runWith(botId, 'ajustes-esquema').catch(() => null), api.runWith(botId, 'ajustes').catch(() => null)])
    const k = s?.ok ? findPlatformKey(s.data) : null
    setKey(k)
    const cur = k ? v?.data?.valores?.[k] : null
    const val: Plataforma | null = cur === 'youtube' || cur === 'ambos' || cur === 'twitch' ? cur : k ? 'twitch' : null
    setValue(val)
    onLoad?.(val)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [botId])
  useEffect(() => { void load() }, [load])

  if (!key || !value) return null
  const pick = async (p: Plataforma) => {
    if (p === value || busy) return
    setBusy(true)
    const r = await api.saveSettings(botId, { [key]: p }).catch((e) => ({ ok: false, message: String(e), data: null } as any))
    setBusy(false)
    if (r.ok) { setValue(p); onChange?.(p); toast('ok', `Ahora trabaja con ${OPTS.find((o) => o.v === p)!.label}.`) }
    else toast('error', r.data?.error ?? r.message)
  }
  return (
    <div className="platform" data-testid="plataforma">
      <span className="small muted">Plataforma</span>
      <div className="segmented" role="radiogroup" aria-label="Plataforma">
        {OPTS.map((o) => (
          <button key={o.v} role="radio" aria-checked={value === o.v} className={value === o.v ? 'is-active' : ''}
                  disabled={busy} onClick={() => pick(o.v)}>
            {o.v === 'youtube' ? <Icon name="yt" size={14} /> : null} {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}
