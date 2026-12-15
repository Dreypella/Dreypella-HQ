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


test('every visible navigation item has a rendered route or dedicated module', async () => {
  const source = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const navigationStart = source.indexOf('const navigation =')
  const appStart = source.indexOf('\n\n\nfunction App', navigationStart)
  assert.ok(navigationStart >= 0 && appStart > navigationStart, 'Navigation configuration must be present')
  const navigationSource = source.slice(navigationStart, appStart)
  const labels = [...navigationSource.matchAll(/name: '([^']+)'/g)].map(match => match[1])
  const routeSource = source.split('\n')
    .filter(line => /active ===|includes\(active\)|WorkspaceModule|StrategicWorkspacesModule|TradingDeskModule/.test(line))
    .join('\n')
  assert.ok(labels.length >= 20, 'Expected the headquarters navigation to be populated')
  for (const label of labels) {
    assert.ok(routeSource.includes("'" + label + "'") || routeSource.includes('"' + label + '"'), 'Navigation item has no route renderer: ' + label)
  }
})
