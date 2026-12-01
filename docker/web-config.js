// Runtime configuration for the static Web Shell image.
// The Electron preload bridge is absent here; these values keep the renderer
// on same-origin endpoints and in external package mode (no packages loaded).
window.__ICESY_CONFIG__ = {
  dev: false,
  packaged: false,
  nodePackagesMode: 'external',
  httpBase: window.location.origin,
  wsUrl: window.location.protocol === 'https:'
    ? 'wss://' + window.location.host
    : 'ws://' + window.location.host,
  token: 'mock',
  autoConnect: false,
}
