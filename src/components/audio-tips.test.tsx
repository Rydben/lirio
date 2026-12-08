import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { AudioTips } from './AudioTips'

afterEach(() => vi.restoreAllMocks())

describe('consejos de audio en privado', () => {
  it('pide solo los de audio y marca los urgentes', async () => {
    vi.spyOn(api, 'onCambio').mockResolvedValue(() => {})
    const get = vi.spyOn(api, 'botAlerts').mockResolvedValue([
      { at: new Date().toISOString(), level: 'urgente', kind: 'audio', title: 'No se oye tu micrófono' },
      { at: new Date().toISOString(), level: 'info', kind: 'audio', title: 'El juego tapa tu voz', body: 'Baja el juego 3 dB' },
    ])
    render(<AudioTips botId="twitch-moderator" />)
    expect(await screen.findByText('No se oye tu micrófono')).toHaveClass('error-text')
    expect(screen.getByText('Baja el juego 3 dB')).toBeInTheDocument()
    expect(get).toHaveBeenCalledWith('twitch-moderator', ['audio'], 6)
  })
})
