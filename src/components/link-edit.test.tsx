import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, type BotView } from '../lib/api'
import { cleanLink, LinkEditPanel } from './LinkEditPanel'
import { ToastProvider } from './ui'

afterEach(() => vi.restoreAllMocks())

const editor = { id: 'twitch-autoeditor', name: 'Editor', commands: [], approvals_pending: [], status: {} } as unknown as BotView

describe('editar un directo por enlace', () => {
  it('solo acepta vídeos de Twitch y YouTube, y los deja limpios', () => {
    expect(cleanLink('https://www.twitch.tv/videos/2801014593?t=1h')?.url).toBe('https://www.twitch.tv/videos/2801014593')
    expect(cleanLink('https://youtu.be/dQw4w9WgXcQ')?.url).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(cleanLink('https://www.youtube.com/live/dQw4w9WgXcQ')?.plataforma).toBe('youtube')
    for (const bad of ['C:\\v.mp4', 'https://evil.com/videos/123456', 'https://twitch.tv.evil.com/videos/123456',
                       'https://www.twitch.tv/yomismocarlos', 'javascript:alert(1)', 'https://www.youtube.com/watch?v=corto']) {
      expect(cleanLink(bad)).toBeNull()
    }
  })

  it('lo manda al editor sin subir y como versión nueva', async () => {
    const run = vi.spyOn(api, 'runWith').mockResolvedValue({ ok: true, code: 0, message: '', data: { ok: true, modo: 'cola', mensaje: 'En cola' } })
    render(<ToastProvider><LinkEditPanel bot={editor} /></ToastProvider>)
    const btn = screen.getByRole('button', { name: /Editar este directo/ })
    expect(btn).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Enlace del directo'), { target: { value: 'https://evil.com/x' } })
    expect(screen.getByText(/no es de un vídeo de Twitch o de YouTube/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Enlace del directo'), { target: { value: 'https://www.twitch.tv/videos/2801014593' } })
    fireEvent.click(btn)
    await waitFor(() => expect(run).toHaveBeenCalledWith('twitch-autoeditor', 'editar-enlace',
      { '@url': 'https://www.twitch.tv/videos/2801014593', '--nueva-salida': true, '--sin-subir': true }))
    expect(await screen.findByText(/En la cola del editor/)).toBeInTheDocument()
  })
})
