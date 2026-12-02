// Lirio solo abre enlaces de una lista (capabilities/default.json). Todo enlace que la interfaz o los datos quieran
// abrir tiene que estar en ella; si no, el botón no hace nada en la app de verdad (en las pruebas sí funciona).
import { describe, expect, it } from 'vitest'
import caps from '../src-tauri/capabilities/default.json'

const sources = import.meta.glob(['./**/*.ts', './**/*.tsx', './**/*.json', '!./**/*.test.ts', '!./**/*.test.tsx'],
  { query: '?raw', import: 'default', eager: true }) as Record<string, string>

const allowed: string[] = (caps.permissions as unknown[])
  .filter((p): p is { identifier: string; allow: { url: string }[] } =>
    typeof p === 'object' && p !== null && (p as { identifier?: string }).identifier === 'opener:allow-open-url')
  .flatMap((p) => p.allow.map((a) => a.url))

const covered = (url: string) => allowed.some((pat) => url.startsWith(pat.replace(/\*$/, '')))

describe('enlaces que se pueden abrir', () => {
  it('hay archivos que revisar', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(20)
  })

  it('cada enlace https de la interfaz y de los datos está permitido', () => {
    const urls = new Set<string>()
    for (const text of Object.values(sources)) for (const m of text.matchAll(/https:\/\/[a-z0-9.-]+\/[^\s'"`)]*/g)) urls.add(m[0])
    expect([...urls].filter((u) => !covered(u))).toEqual([])
  })
})
