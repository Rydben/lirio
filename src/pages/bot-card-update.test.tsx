import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, type BotView } from '../lib/api'
import { StoreProvider } from '../lib/store'
import { ToastProvider } from '../components/ui'
import { BotHeader } from './BotPage'

afterEach(() => vi.restoreAllMocks())

const base = { id: 'twitch-autoeditor', name: 'Editor de vídeo', version: '0.6.3', state: 'watching', commands: [] } as unknown as BotView

function show(bot: BotView) {
  vi.spyOn(api, 'overview').mockResolvedValue({ usuario: 'A', modules: [], errors: [], uploads: [] } as never)
  render(<ToastProvider><StoreProvider><BotHeader bot={bot} /></StoreProvider></ToastProvider>)
}

describe('tarjeta del bot tras actualizarse solo', () => {
  it('cuenta que se actualizó y se reinició', () => {
    show({ ...base, actualizacion: { texto: 'Actualizado a 0.6.3, reiniciado', tono: 'ok' } })
    expect(screen.getByTestId('bot-actualizacion')).toHaveTextContent('Actualizado a 0.6.3, reiniciado')
  })
  it('avisa si espera a que termine, y en rojo si falló', () => {
    show({ ...base, actualizacion: { texto: 'Versión 0.6.3 lista: se reiniciará en cuanto termine (está editando)', tono: 'espera' } })
    expect(screen.getByTestId('bot-actualizacion')).toHaveClass('muted')
  })
  it('sin novedades no enseña nada', () => {
    show(base)
    expect(screen.queryByTestId('bot-actualizacion')).toBeNull()
  })
})
