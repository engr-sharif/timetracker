import 'fake-indexeddb/auto'
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer'
import { webcrypto } from 'node:crypto'

/**
 * jsdom's Blob can't be structured-cloned, so IndexedDB (fake-indexeddb) would store an empty
 * object in its place. Node's own Blob and File clone properly and have arrayBuffer() and slice().
 */
Object.assign(globalThis, { Blob: NodeBlob, File: NodeFile })
if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true })

/** jsdom has no layout, so everything counts as in view. */
globalThis.IntersectionObserver ??= class {
  constructor(private cb: IntersectionObserverCallback) {}
  observe(target: Element) {
    this.cb([{ isIntersecting: true, target } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
  }
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return []
  }
} as unknown as typeof IntersectionObserver
if (typeof Element !== 'undefined') Element.prototype.scrollIntoView ??= () => {}
