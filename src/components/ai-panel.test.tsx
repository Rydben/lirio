import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, type BotView } from '../lib/api'
import { AiPanel, aiLabel } from './AiPanel'
import { ToastProvider } from './ui'

afterEach(() => vi.restoreAllMocks())

const ok = (data: Record<string, unknown>) => ({ ok: true, code: 0, message: '', data })
const editor = (status: Record<string, unknown> = {}) =>
  ({ id: 'twitch-autoeditor', name: 'Editor', commands: [], approvals_pending: [], status }) as unknown as BotView

describe('IA del editor', () => {
  it('dice claro qué IA hay y qué le falta', () => {
    expect(aiLabel({ backend: 'claude_code', lista: true }).text).toBe('IA: Claude')
    expect(aiLabel({ backend: 'claude_code', codigo: 'claude_sin_sesion', lista: false }).tone).toBe('error')
    expect(aiLabel({ backend: 'ollama', ollama: { instalado: false } }).text).toBe('IA: Ollama no instalado')
    expect(aiLabel({ backend: 'ollama', ollama: { instalado: true, responde: false } }).text).toBe('IA: Ollama cerrado')
    expect(aiLabel({ backend: 'ollama', ollama: { instalado: true, responde: true, modelo: 'qwen2.5:7b', modelo_presente: false } }).text).toBe('IA: falta el modelo qwen2.5:7b')
    expect(aiLabel({ backend: 'ollama', ollama: { instalado: true, responde: true, modelo: 'qwen2.5:7b', modelo_presente: true } }).tone).toBe('ok')
    expect(aiLabel(null, { estado: 'descargando_modelo', pct: 40 }).text).toBe('IA: bajando el modelo (40 %)')
  })

  it('Ollama cerrado: «Abrir Ollama» lo abre', async () => {
    vi.spyOn(api, 'runWith').mockResolvedValue(ok({ backend: 'ollama', lista: false, ollama: { instalado: true, responde: false, modelo: 'qwen2.5:3b' } }))
    vi.spyOn(api, 'onPull').mockResolvedValue(() => {})
    vi.spyOn(api, 'onCambio').mockResolvedValue(() => {})
    const start = vi.spyOn(api, 'ollamaStart').mockResolvedValue(undefined)
    render(<ToastProvider><AiPanel bot={editor()} /></ToastProvider>)
    fireEvent.click(await screen.findByRole('button', { name: 'Abrir Ollama' }))
    await waitFor(() => expect(start).toHaveBeenCalled())
  })

  it('los directos que esperan a la IA salen con Reintentar y Editar sin IA', async () => {
    vi.spyOn(api, 'runWith').mockResolvedValue(ok({ backend: 'ollama', lista: false, ollama: { instalado: true, responde: true, modelo_presente: false, modelo: 'qwen2.5:3b' } }))
    vi.spyOn(api, 'onPull').mockResolvedValue(() => {})
    vi.spyOn(api, 'onCambio').mockResolvedValue(() => {})
    vi.spyOn(api, 'jobsStatus').mockResolvedValue({})
    vi.spyOn(api, 'onJob').mockResolvedValue(() => {})
    const job = vi.spyOn(api, 'jobStart').mockResolvedValue('twitch-autoeditor:ia-preparar')
    const bot = editor({ esperando_ia: [{ video: 'C:\\b\\downloads\\twitch_123.mp4', codigo: 'modelo_falta', motivo: 'Falta el modelo qwen2.5:3b' }] })
    render(<ToastProvider><AiPanel bot={bot} /></ToastProvider>)
    expect(await screen.findByText('Esperando IA (1)')).toBeInTheDocument()
    expect(screen.getByText('twitch_123.mp4')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(job).toHaveBeenCalledWith('twitch-autoeditor', 'ia-preparar', {})
    expect(screen.getByText(/mantén pulsado/)).toBeInTheDocument()
  })
})
