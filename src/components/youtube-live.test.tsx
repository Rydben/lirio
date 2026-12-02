import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { findPlatformKey, PlatformSelector } from './PlatformSelector'
import { ToastProvider } from './ui'
import { SimulcastHelp, sumQuota } from './YouTubeLiveCard'

afterEach(() => vi.restoreAllMocks())

const schema = (k = 'plataforma') => ({ ok: true, code: 0, message: '', data: { grupos: [{ id: 'g', campos: [
  { clave: k, tipo: 'opcion', opciones: ['twitch', 'youtube', 'ambos'] }] }] } })

describe('Twitch / YouTube / Ambos', () => {
  it('encuentra el ajuste aunque vaya dentro de un grupo', () => {
    expect(findPlatformKey(schema().data)).toBe('plataforma')
    expect(findPlatformKey(schema('canal.plataforma').data)).toBe('canal.plataforma')
    expect(findPlatformKey({ grupos: [] })).toBeNull()
  })

  it('enseña la plataforma actual y la guarda como cualquier ajuste', async () => {
    vi.spyOn(api, 'runWith').mockImplementation(async (_id, cmd) => cmd === 'ajustes-esquema'
      ? schema() : { ok: true, code: 0, message: '', data: { valores: { plataforma: 'twitch' } } })
    const save = vi.spyOn(api, 'saveSettings').mockResolvedValue({ ok: true, code: 0, message: '', data: { cambiados: ['plataforma'] } })
    const changed = vi.fn()
    render(<ToastProvider><PlatformSelector botId="twitch-moderator" onChange={changed} /></ToastProvider>)
    expect(await screen.findByRole('radio', { name: /Twitch/ })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('radio', { name: /Ambos/ }))
    await waitFor(() => expect(save).toHaveBeenCalledWith('twitch-moderator', { plataforma: 'ambos' }))
    expect(changed).toHaveBeenCalledWith('ambos')
    expect(screen.getByRole('radio', { name: /Ambos/ })).toHaveAttribute('aria-checked', 'true')
  })

  it('si el bot aún no tiene el ajuste, no sale', async () => {
    const run = vi.spyOn(api, 'runWith').mockResolvedValue({ ok: true, code: 0, message: '', data: { grupos: [] } })
    const { container } = render(<ToastProvider><PlatformSelector botId="x" /></ToastProvider>)
    await waitFor(() => expect(run).toHaveBeenCalled())
    expect(container.querySelector('[data-testid="plataforma"]')).toBeNull()
  })
})

describe('cuota y simulcast', () => {
  it('suma la cuota de hoy de los dos bots e ignora la de otro día', () => {
    expect(sumQuota([{ date: '2026-12-01', used: 1650 }, { date: '2026-12-01', used: 40 }, null])).toEqual({ used: 1690, limit: 10000, date: '2026-12-01' })
    expect(sumQuota([{ date: '2026-11-30', used: 9000 }, { date: '2026-12-01', used: 5 }]).used).toBe(5)
    expect(sumQuota([]).date).toBeNull()
  })

  it('la ayuda enlaza a los plugins y a las normas oficiales de Twitch', () => {
    const open = vi.spyOn(api, 'openUrl').mockResolvedValue(undefined)
    render(<SimulcastHelp />)
    fireEvent.click(screen.getByRole('button', { name: 'Normas de Twitch' }))
    expect(open).toHaveBeenCalledWith('https://help.twitch.tv/s/article/simulcasting-guidelines?language=es')
    expect(screen.getByText(/cualquier streamer sin un acuerdo de exclusividad/)).toBeInTheDocument()
  })
})

describe('cuota compartida', () => {
  it('usa la cuota de hoy que da el editor para los dos bots', async () => {
    const { QuotaToday } = await import('./YouTubeLiveCard')
    vi.spyOn(api, 'runWith').mockResolvedValue({ ok: true, code: 0, message: '', data: { fecha: '2026-12-01', limite: 10000, usado: 1700 } })
    render(<QuotaToday />)
    expect(await screen.findByText('1700 / 10.000')).toBeInTheDocument()
  })
})

describe('cuota compartida (respaldo)', () => {
  it('si un bot ya trae el total de los dos, no se suma otra vez', () => {
    expect(sumQuota([{ date: '2026-12-01', used: 1700, por_bot: { editor: 1650, moderador: 50 } }, { date: '2026-12-01', used: 50 }]).used).toBe(1700)
  })
})
