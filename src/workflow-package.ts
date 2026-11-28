import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const ROOT = path.resolve(import.meta.dirname, '..')
const PACKAGES = path.join(ROOT, 'node-packages')
const OUTPUT = path.join(ROOT, 'dist-workflows')

function fail(message: string): never {
  console.error(`WORKFLOW_PACKAGE=RED ${message}`)
  process.exit(1)
}

function readJson(file: string): Record<string, any> {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function check(slug: string): void {
  const dir = path.join(PACKAGES, slug)
  const pkg = readJson(path.join(dir, 'package.json'))
  const workflow = readJson(path.join(dir, 'workflow.json'))
  const runtime = readJson(path.join(dir, 'runtime.json'))
  if (pkg.name !== `@ninfer/${slug}`) fail(`${slug} package name mismatch`)
  if (workflow.package !== slug) fail(`${slug} workflow.package mismatch`)
  if (runtime.package !== slug || runtime.workflow !== workflow.id) fail(`${slug} runtime identity mismatch`)
  if (runtime.dataRoot !== 'data' || runtime.modelsRoot !== 'models') fail(`${slug} data/models roots must be repository roots`)
  const nodes = fs.readdirSync(path.join(dir, 'nodes'), { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort()
  const declared = workflow.nodes.map((node: { node: string }) => node.node).sort()
  if (JSON.stringify(nodes) !== JSON.stringify(declared)) fail(`${slug} nodes directory differs from workflow.json`)
  for (const node of nodes) {
    for (const file of ['node.json', 'index.ts', 'executor.ts']) {
      if (!fs.existsSync(path.join(dir, 'nodes', node, file))) fail(`${slug}/${node} missing ${file}`)
    }
  }
  console.log(`WORKFLOW_PACKAGE=OK ${slug} nodes=${nodes.length} data=${runtime.dataRoot} models=${runtime.modelsRoot}`)
}

function pack(slug: string): void {
  check(slug)
  fs.mkdirSync(OUTPUT, { recursive: true })
  const npmCli = process.env.npm_execpath || path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
  const result = spawnSync(process.execPath, [npmCli, 'pack', '--json', '--ignore-scripts', '--pack-destination', OUTPUT], {
    cwd: path.join(PACKAGES, slug),
    encoding: 'utf8',
  })
  if (result.status !== 0) {
    process.stderr.write(result.stderr || result.stdout)
    fail(`${slug} npm pack failed`)
  }
  const payload = JSON.parse(result.stdout.trim())[0]
  if (!payload?.filename) fail(`${slug} npm pack returned no artifact`)
  const artifact = path.join(OUTPUT, payload.filename)
  const stat = fs.statSync(artifact)
  console.log(`WORKFLOW_PACKAGE=PACKED ${slug} file=${artifact} bytes=${stat.size}`)
}

const [command, slug] = process.argv.slice(2)
if (!['check', 'pack'].includes(command || '') || !slug) {
  fail('usage: node src/workflow-package.ts <check|pack> <dsh-workflow|model-monitor>')
}
if (command === 'check') check(slug)
else pack(slug)
