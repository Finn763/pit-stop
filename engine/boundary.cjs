'use strict'

// Trusted-local verification must resolve packages from its actual inputs.
// This loader controls Node resolution. It does not contain arbitrary code.
const Module = require('node:module')
const { realpathSync } = require('node:fs')
const { isAbsolute, join, relative, sep } = require('node:path')
const { fileURLToPath, pathToFileURL } = require('node:url')
const root = realpathSync.native(process.cwd())
const observer = join(__dirname,'observer.cjs')

function checkPath(path) {
  const target = realpathSync.native(path)
  const part = relative(root,target)
  if (target === observer || target === __filename) return
  if (part === '..' || part.startsWith('..'+sep) || isAbsolute(part)) {
    const error = new Error('Dependency outside verification input')
    error.code = 'MODULE_NOT_FOUND'
    throw error
  }
}

function inspect(result) {
  if (result.url.startsWith('file:')) checkPath(fileURLToPath(result.url))
  return result
}
if (Module.registerHooks) {
  Module.registerHooks({ resolve: (specifier,context,next) => inspect(next(specifier,context)) })
} else if (require('node:worker_threads').isMainThread) {
  // Earlier Node 22 releases expose separate CommonJS and ESM loaders.
  const resolveFile = Module._resolveFilename
  Module._resolveFilename = function (...args) {
    const file = Reflect.apply(resolveFile,this,args)
    if (isAbsolute(file)) checkPath(file)
    return file
  }
  Module.register(pathToFileURL(__filename))
} else {
  exports.resolve = async (specifier,context,next) => inspect(await next(specifier,context))
}
