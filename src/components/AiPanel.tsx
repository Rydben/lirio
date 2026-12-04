// IA del editor: qué IA usa y si está lista, botones para arreglarlo (abrir o instalar Ollama, bajar el modelo) y los
// directos que esperan a la IA. El editor ya no edita sin IA en silencio: conserva el directo y espera, salvo que el
// usuario pulse «Editar sin IA» (peor calidad).
import { useCallback, useEffect, useState } from 'react'
import { api, type BotView, type PullEvent } from '../lib/api'
import { useJob } from '../lib/jobs'
import { useLive } from '../lib/live'
import { HoldButton } from './HoldButton'
import { JobProgress } from './JobProgress'
import { Icon, ProgressBar, useToast } from './ui'

interface IaEstado {
  backend?: string; lista?: boolean; codigo?: string | null; motivo?: string | null
  ollama?: { instalado?: boolean; responde?: boolean; modelo?: string; modelo_presente?: boolean }
  claude?: { instalado?: boolean }
}
type Tono = 'ok' | 'warning' | 'error'

const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p

/** «IA: Claude» / «IA: Ollama listo» / «Ollama cerrado» / «Ollama no instalado» / «falta el modelo X». */
export function aiLabel(s: IaEstado | null, live?: { estado?: string; pct?: number | null }): { text: string; tone: Tono } {
  if (live?.estado === 'arrancando') return { text: 'IA: abriendo Ollama…', tone: 'warning' }
  if (live?.estado === 'descargando_modelo') return { text: `IA: bajando el modelo${typeof live.pct === 'number' ? ` (${live.pct} %)` : '…'}`, tone: 'warning' }
  if (!s) return { text: 'IA: comprobando…', tone: 'warning' }
  if (s.backend === 'ollama') {
    const o = s.ollama ?? {}
    if (!o.instalado) return { text: 'IA: Ollama no instalado', tone: 'error' }
    if (!o.responde) return { text: 'IA: Ollama cerrado', tone: 'warning' }
    if (!o.modelo_presente) return { text: `IA: falta el modelo ${o.modelo ?? ''}`.trim(), tone: 'warning' }
    return { text: `IA: Ollama listo${o.modelo ? ` (${o.modelo})` : ''}`, tone: 'ok' }
  }
  if (s.backend === 'claude_code' || s.backend === 'claude') {
    if (s.codigo === 'claude_no_instalado' || s.claude?.instalado === false) return { text: 'IA: Claude no instalado', tone: 'error' }
    if (s.codigo === 'claude_sin_sesion') return { text: 'IA: Claude sin sesión', tone: 'error' }
    return { text: s.lista === false ? 'IA: Claude no responde' : 'IA: Claude', tone: s.lista === false ? 'warning' : 'ok' }
  }
  return { text: 'IA: sin IA (plan automático)', tone: 'warning' }
}

export function AiPanel({ bot }: { bot: BotView }) {
  const toast = useToast()
  const [s, setS] = useState<IaEstado | null>(null)
  const [busy, setBusy] = useState(false)
  const [pull, setPull] = useState<PullEvent | null>(null)
  const load = useCallback(() => api.runWith(bot.id, 'ia-estado').then((r) => { if (r.data) setS(r.data) }).catch(() => {}), [bot.id])
  useLive(load, [bot.id], 60_000, 5_000)
  const prepare = useJob(bot.id, 'ia-preparar', (e) => {
    toast(e.ok ? 'ok' : 'error', e.ok ? 'IA lista: los directos que esperaban se editarán en la próxima vuelta.' : e.resultado?.motivo ?? e.mensaje ?? 'La IA sigue sin estar lista.')
    void load()
  })
  useEffect(() => {
    const un = api.onPull((e) => { setPull(e); if (e.hecho) { void load(); toast(e.ok ? 'ok' : 'error', e.ok ? 'Ollama instalado.' : `No se pudo instalar Ollama: ${e.error ?? ''}`) } })
    return () => { void un.then((f) => f()) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const st = bot.status ?? {}
  const live = st.ia as { estado?: string; pct?: number | null; motivo?: string } | undefined
  const label = aiLabel(s, live)
  const o = s?.ollama ?? {}
  const waiting = (Array.isArray(st.esperando_ia) ? st.esperando_ia : []) as { video: string; codigo?: string; motivo?: string; desde?: string }[]

  const open = async () => {
    setBusy(true)
    try { await api.ollamaStart(); toast('ok', 'Ollama abierto.') } catch (e) { toast('error', String(e)) }
    setBusy(false); void load()
  }
  const install = () => { setPull({ hecho: false, percent: 0, fase: 'descarga' }); api.ollamaSetup(o.modelo || 'qwen2.5:3b').catch((e) => setPull({ hecho: true, ok: false, error: String(e) })) }
  const noAi = async (video: string) => {
    const r = await api.runWith(bot.id, 'editar-sin-ia', { '@ruta': video })
    toast(r.ok ? 'info' : 'error', r.ok ? 'En cola sin IA: el vídeo saldrá peor que con IA.' : r.data?.error ?? r.message)
  }

  return (
    <section className="panel stack" data-testid="ia-editor">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className={`ia-badge ia-badge--${label.tone}`} data-testid="ia-estado">{label.text}</span>
        <div className="row">
          {s?.backend === 'ollama' && o.instalado && !o.responde && <button className="btn btn--outline" disabled={busy} onClick={open}>{busy ? 'Abriendo…' : 'Abrir Ollama'}</button>}
          {s?.backend === 'ollama' && !o.instalado && !(pull && !pull.hecho) && <button className="btn btn--outline" onClick={install}>Instalar Ollama</button>}
          {s?.backend === 'ollama' && o.instalado && !o.modelo_presente && !prepare.running && (
            <button className="btn btn--outline" onClick={() => prepare.start({})}>Descargar modelo</button>)}
        </div>
      </div>
      {s?.motivo && !s.lista && <p className="muted small">{s.motivo}</p>}
      {live?.estado === 'descargando_modelo' && typeof live.pct === 'number' && <ProgressBar percent={live.pct} label="Modelo de IA" />}
      {pull && !pull.hecho && <ProgressBar percent={pull.percent ?? 0} label={pull.estado ?? 'Instalando Ollama'} />}
      {prepare.running && <JobProgress job={prepare.job} label="Preparando la IA" onCancel={prepare.cancel} />}

      {waiting.length > 0 && (
        <div className="esperando-ia" data-testid="esperando-ia">
          <div className="cell-title"><Icon name="alert" size={16} /> Esperando IA ({waiting.length})</div>
          <p className="muted small">El editor guarda estos directos y lo vuelve a intentar solo cada 10 minutos. No se ha editado nada sin IA.</p>
          <ul className="list">
            {waiting.map((w) => (
              <li key={w.video}>
                <div>
                  <div className="cell-title small">{fileName(w.video)}</div>
                  {w.motivo && <div className="muted small">{w.motivo}</div>}
                </div>
                <div className="row">
                  <button className="btn btn--primary" disabled={prepare.running} onClick={() => prepare.start({})}>Reintentar</button>
                  <HoldButton tone="ghost" onBegin={api.gestureBegin} onComplete={() => noAi(w.video)}>Editar sin IA</HoldButton>
                </div>
              </li>
            ))}
          </ul>
          <p className="muted small">«Editar sin IA» (mantén pulsado) hace un vídeo con cortes automáticos: sale peor que con IA.</p>
        </div>
      )}
    </section>
  )
}
