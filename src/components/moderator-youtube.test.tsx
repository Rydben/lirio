import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { ModeratorYouTube } from './ModeratorYouTube'
import { ToastProvider } from './ui'

afterEach(() => vi.restoreAllMocks())

const estado = (extra: Record<string, unknown>) => ({ ok: true, code: 0, message: '', data: { ok: true, plataforma: 'ambos', conectado: false,
  app_google: false, canal_id: null, cuota: { dia: '2026-12-01', usadas: 0, max: 2500, quedan: 2500 }, bot: { modo: 'parado' }, ...extra } })

describe('YouTube del moderador', () => {
  it('sin app de Google, reutiliza la del editor: la copia y apunta el ajuste a la copia', async () => {
    let appGoogle = false
    vi.spyOn(api, 'runWith').mockImplementation(async () => estado({ app_google: appGoogle }))
    vi.spyOn(api, 'youtubeStatus').mockImplementation(async (id) => ({ estado: 'ok', token: true, client_secret: true, project_id: 'lirio-123456',
      client_secret_ruta: id === 'twitch-autoeditor' ? 'C:/b/ed/secrets/client_secret.json' : 'C:/b/mod/secrets/client_secret.json' }) as never)
    vi.spyOn(api, 'youtubeCheckFile').mockResolvedValue({ tipo: 'installed', project_id: 'lirio-123456' })
    const install = vi.spyOn(api, 'installClientSecret').mockResolvedValue('ok')
    const save = vi.spyOn(api, 'saveSettings').mockImplementation(async () => { appGoogle = true; return { ok: true, code: 0, message: '', data: {} } })
    render(<ToastProvider><ModeratorYouTube /></ToastProvider>)
    expect(await screen.findByText(/Sin conectar/)).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: 'Usar la de mi editor' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith('twitch-moderator', { 'youtube.client_secret': 'C:/b/mod/secrets/client_secret.json' }))
    expect(install).toHaveBeenCalledWith('twitch-moderator', 'C:/b/ed/secrets/client_secret.json')
    expect(await screen.findByRole('button', { name: /Autorizar YouTube/ })).toBeInTheDocument()
  })

  it('conectado: lo dice y ofrece volver a autorizar con connect-youtube', async () => {
    vi.spyOn(api, 'runWith').mockResolvedValue(estado({ app_google: true, conectado: true, canal_id: 'UC123' }))
    vi.spyOn(api, 'youtubeStatus').mockResolvedValue({ estado: 'ok', token: true, client_secret: true } as never)
    vi.spyOn(api, 'jobsStatus').mockResolvedValue({})
    vi.spyOn(api, 'onJob').mockResolvedValue(() => {})
    const start = vi.spyOn(api, 'jobStart').mockResolvedValue('m:connect-youtube')
    render(<ToastProvider><ModeratorYouTube /></ToastProvider>)
    expect(await screen.findByText(/Conectado \(canal UC123\)/)).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: /Volver a autorizar/ }))
    expect(start).toHaveBeenCalledWith('twitch-moderator', 'connect-youtube', {})
  })
})
