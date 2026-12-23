import { createEmbed } from '@pin/core/search/embed'
import { browser } from 'wxt/browser'

export const embed = createEmbed(browser.runtime.getURL('/ort-wasm-simd-threaded.wasm'))
