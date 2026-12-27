/** Whether a mouse event belongs to a Control-click on macOS, which opens the context menu. */
export function isMacControlClick(event: { ctrlKey?: boolean }): boolean {
  return event.ctrlKey === true && navigator.userAgent.includes('Macintosh');
}
