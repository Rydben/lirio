import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { AuthCountdownRow, left } from './AuthCountdown'
import { ToastProvider } from './ui'

afterEach(() => vi.restoreAllMocks())

const H = 3600_000
const at = (ms: number) => new Date(Date.now() + ms).toISOString()

describe('cronómetro del permiso de YouTube', () => {
  it('días, horas y minutos; verde, amarillo con menos de 24 h, rojo con menos de 2 h', () => {
    const now = Date.now()
    expect(left(new Date(now + (6 * 24 + 4) * H + 12 * 60_000 + 5000).toISOString(), now)).toMatchObject({ texto: '6 d 4 h 12 min', tono: 'ok' })
    expect(left(new Date(now + 23 * H).toISOString(), now).tono).toBe('warning')
    expect(left(new Date(now + 90 * 60_000).toISOString(), now)).toMatchObject({ texto: '1 h 30 min', tono: 'error' })
    expect(left(new Date(now - 1000).toISOString(), now)).toMatchObject({ texto: 'Caducada: reautoriza', tono: 'error' })
  })

  it('cada bot enseña su cuenta atrás y «Reautorizar ahora» abre el asistente con su comando', async () => {
    vi.spyOn(api, 'youtubeStatus').mockResolvedValue({ estado: 'caduca_pronto', token: true, client_secret: true,
      caduca_en: at(5 * H), project_id: 'lirio-123456' } as never)
    vi.spyOn(api, 'jobsStatus').mockResolvedValue({})
    vi.spyOn(api, 'onJob').mockResolvedValue(() => {})
    const start = vi.spyOn(api, 'jobStart').mockResolvedValue('m:connect-youtube')
    render(<ToastProvider><AuthCountdownRow botId="twitch-moderator" name="Moderador" authCommand="connect-youtube" compact /></ToastProvider>)
    expect(await screen.findByTestId('cuenta-atras')).toHaveClass('countdown--warning')
    fireEvent.click(screen.getByRole('button', { name: 'Reautorizar ahora' }))
    fireEvent.click(await screen.findByRole('button', { name: /Volver a autorizar/ }))
    expect(start).toHaveBeenCalledWith('twitch-moderator', 'connect-youtube', {})
  })

  it('sin permiso de YouTube no sale nada', async () => {
    const st = vi.spyOn(api, 'youtubeStatus').mockResolvedValue({ estado: 'sin_archivo', token: false, client_secret: false } as never)
    const { container } = render(<ToastProvider><AuthCountdownRow botId="x" name="X" /></ToastProvider>)
    await vi.waitFor(() => expect(st).toHaveBeenCalled())
    expect(container.textContent).toBe('')
  })
})
