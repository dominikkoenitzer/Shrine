// What the page asks of the graphics before it loads the scene. No three.js in here: it is part of the first script.

/** The names a browser gives a renderer that draws on the processor. */
export const SOFTWARE = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i

/** The settings asked for in the address, or null. A forced tier also builds the scene without a graphics chip. */
export function forcedTier(): 'ultra' | 'high' | 'phone' | null {
  const forced = new URLSearchParams(location.search).get('tier')
  return forced === 'ultra' || forced === 'high' || forced === 'phone' ? forced : null
}

export function rendererName(gl: WebGL2RenderingContext | WebGLRenderingContext): string {
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  return info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : ''
}

/**
 * Whether this device can carry the scene at all, so one that cannot shows
 * the still page at once instead of after the whole scene code has loaded.
 */
export function canDrawScene(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    return !!gl && (forcedTier() !== null || !SOFTWARE.test(rendererName(gl)))
  } catch {
    return false
  }
}
