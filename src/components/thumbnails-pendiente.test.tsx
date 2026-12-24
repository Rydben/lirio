import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import { ThumbnailsPanel } from './ThumbnailsPanel'
import { ToastProvider } from './ui'

afterEach(() => vi.restoreAllMocks())

const show = (video: object) => {
  vi.spyOn(api, 'thumbnails').mockResolvedValue({ ok: true, message: '', data: { videos: [{ carpeta: 'C:/v', video: 'v1', titulo: 'Directo', ...video }] } } as never)
  render(<ToastProvider><ThumbnailsPanel botId="twitch-autoeditor" /></ToastProvider>)
}

describe('miniaturas con nota mínima', () => {
  it('si ninguna llega, avisa y deja elegir cualquiera, también la que el editor marcó de muestra', async () => {
    const elegir = vi.spyOn(api, 'runWith').mockResolvedValue({ ok: true, message: '', data: {} } as never)
    show({ pendiente: 'ninguna llega a 7.5: elige tú la miniatura', miniaturas: [
      { archivo: 'a.jpg', ruta: 'C:/v/a.jpg', tipo: 'escena', apta: false, critica: 'poco contraste', elegida: true },
      { archivo: 'b.jpg', ruta: 'C:/v/b.jpg', tipo: 'juego', apta: false, critica: null }] })
    expect(await screen.findByTestId('miniatura-pendiente')).toHaveTextContent(/sin miniatura hasta que elijas una/)
    expect(screen.getAllByText('No llega al mínimo')).toHaveLength(2)
    expect(screen.getByText('Escena nueva')).toBeInTheDocument()
    expect(screen.getByText('Qué mejorar: poco contraste')).toBeInTheDocument()
    expect(screen.queryByText('Elegida')).toBeNull()
    fireEvent.click(screen.getAllByRole('button', { name: 'Usar esta' })[0])
    await waitFor(() => expect(elegir).toHaveBeenCalledWith('twitch-autoeditor', 'miniatura-elegir', { '@video': 'v1', '@archivo': 'C:/v/a.jpg' }))
  })
  it('con un editor antiguo (sin esos campos) o sin nota (null) sale como siempre', async () => {
    show({ miniaturas: [{ archivo: 'a.jpg', ruta: 'a', elegida: true }, { archivo: 'b.jpg', ruta: 'b', apta: null, critica: null }] })
    expect(await screen.findByText('Elegida')).toBeInTheDocument()
    expect(screen.queryByTestId('miniatura-pendiente')).toBeNull()
    expect(screen.queryByText('No llega al mínimo')).toBeNull()
  })
})
