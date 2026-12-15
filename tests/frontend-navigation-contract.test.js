import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('Trading Desk is rendered only by its dedicated module', async () => {
  const source = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const dedicatedRenderCount = (source.match(/<TradingDeskModule user=\{user\} \/>/g) || []).length
  assert.equal(dedicatedRenderCount, 1, 'Trading Desk must have exactly one dedicated renderer')

  const genericWorkspaceFallback = source.match(/\(\['Finance'[\s\S]*?\]\.includes\(active\)\)/)?.[0]
  assert.ok(genericWorkspaceFallback, 'The generic workspace fallback must remain discoverable')
  assert.doesNotMatch(genericWorkspaceFallback, /Trading Desk/, 'Trading Desk must not also render through the generic workspace fallback')
})
