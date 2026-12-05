import type { LuckyApi } from './index'

declare global {
  interface Window {
    api: LuckyApi
  }
}
