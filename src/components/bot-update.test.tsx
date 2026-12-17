import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, type BotUpdateEvent } from '../lib/api'
import { StoreProvider } from '../lib/store'
import { BotUpdateBanner } from './BotUpdateBanner'
import { ToastProvider } from './ui'

afterEach(() => vi.restoreAllMocks())

describe('bots que se actualizan solos', () => {
  it('enseña qué bot se actualiza y cómo va, y lo quita al terminar', async () => {
    let emit: (e: BotUpdateEvent) => void = () => {}
    vi.spyOn(api, 'overview').mockResolvedValue({ usuario: 'A', modules: [], errors: [], uploads: [] } as never)
    vi.spyOn(api, 'onBotUpdate').mockImplementation(async (cb) => { emit = cb; return () => {} })
    render(<ToastProvider><StoreProvider><BotUpdateBanner /></StoreProvider></ToastProvider>)
    await vi.waitFor(() => expect(api.onBotUpdate).toHaveBeenCalled())
    act(() => emit({ bot: 'twitch-autoeditor', nombre: 'Editor de vídeo', version: '0.6.0', detalle: 'Descargando', percent: 40, hecho: false }))
    expect(screen.getByText(/Actualizando Editor de vídeo a 0.6.0/)).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40')
    expect(screen.getByText(/se conservan/)).toBeInTheDocument()
    act(() => emit({ bot: 'twitch-autoeditor', nombre: 'Editor de vídeo', version: '0.6.0', hecho: true, ok: true, detalle: 'Editor de vídeo actualizado a 0.6.0' }))
    expect(screen.queryByTestId('actualizando-bots')).toBeNull()
    expect(await screen.findByText('Editor de vídeo actualizado a 0.6.0')).toBeInTheDocument()
  })

  it('si el bot está ocupado no enseña barra y avisa una sola vez', async () => {
    let emit: (e: BotUpdateEvent) => void = () => {}
    vi.spyOn(api, 'overview').mockResolvedValue({ usuario: 'A', modules: [], errors: [], uploads: [] } as never)
    vi.spyOn(api, 'onBotUpdate').mockImplementation(async (cb) => { emit = cb; return () => {} })
    render(<ToastProvider><StoreProvider><BotUpdateBanner /></StoreProvider></ToastProvider>)
    await vi.waitFor(() => expect(api.onBotUpdate).toHaveBeenCalled())
    const espera = { bot: 'twitch-autoeditor', nombre: 'Editor de vídeo', version: '0.6.3', hecho: true, ok: true, espera: true,
                     detalle: 'Editor de vídeo: Versión 0.6.3: se actualizará en cuanto termine (está editando)' }
    act(() => emit({ ...espera, aviso: true }))
    expect(await screen.findByText(/en cuanto termine/)).toBeInTheDocument()
    act(() => emit({ ...espera, aviso: false }))
    expect(screen.getAllByText(/en cuanto termine/)).toHaveLength(1)
    expect(screen.queryByTestId('actualizando-bots')).toBeNull()
  })
})
